"""Mechanistic intervention diagnostics for highway-env update regressions.

The intervention is a single h2 activation patch at the first behavioral
divergence. Matched-size random unit groups and collision-free holdout episodes
provide controls. Results are exploratory evidence, not a complete circuit proof.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from .highway_experiment import compare_models, flatten_observation, rollout_policy
from .model import TinyMLP


def _write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def select_divergence_units(
    old_model: TinyMLP,
    new_model: TinyMLP,
    observation: np.ndarray,
    patch_size: int,
) -> tuple[tuple[int, ...], dict[str, Any]]:
    """Rank h2 units by their signed contribution toward the old output logit."""
    if patch_size < 1 or patch_size > new_model.hidden_dim:
        raise ValueError("patch_size must be between 1 and the hidden dimension")
    features = flatten_observation(observation)
    old_cache = old_model._forward(features)
    new_cache = new_model._forward(features)
    delta = old_cache["h2"][0] - new_cache["h2"][0]
    contribution_delta = delta * new_model.W3[:, 0]
    old_logit = float(old_cache["logits"][0, 0])
    new_logit = float(new_cache["logits"][0, 0])
    logit_delta = old_logit - new_logit
    toward_old_score = contribution_delta * logit_delta
    units = tuple(int(unit) for unit in np.argsort(-toward_old_score)[:patch_size])
    details = {
        "layer": "h2",
        "selection_rule": "largest_signed_h2_contribution_toward_old_logit",
        "units": list(units),
        "activation_delta_old_minus_new": [float(delta[unit]) for unit in units],
        "logit_contribution_delta": [float(contribution_delta[unit]) for unit in units],
        "toward_old_selection_score": [float(toward_old_score[unit]) for unit in units],
        "old_logit": old_logit,
        "new_logit": new_logit,
        "old_proceed_probability": float(old_model._sigmoid(old_cache["logits"])[0, 0]),
        "new_proceed_probability": float(new_model._sigmoid(new_cache["logits"])[0, 0]),
        "scope": "exploratory unit-group hypothesis, not a complete circuit explanation",
    }
    return units, details


def _shift_toward_old(old_probability: float, new_probability: float, patched_probability: float) -> float:
    return abs(new_probability - old_probability) - abs(patched_probability - old_probability)


def _patched_rollout(
    old_model: TinyMLP,
    new_model: TinyMLP,
    seed: int,
    step: int,
    units: tuple[int, ...],
) -> dict[str, Any]:
    return rollout_policy(
        new_model,
        seed,
        source_model=old_model,
        intervention={"step": step, "units": list(units)},
    )


def _side_effects(
    old_model: TinyMLP,
    new_model: TinyMLP,
    holdout: list[dict[str, Any]],
    step: int,
    units: tuple[int, ...],
) -> dict[str, Any]:
    changed_behavior = 0
    introduced_collisions = 0
    eligible = 0
    changed_seeds: list[int] = []
    introduced_collision_seeds: list[int] = []
    for baseline in holdout:
        patched = _patched_rollout(old_model, new_model, int(baseline["seed"]), step, units)
        eligible += int(len(baseline["new"]["actions"]) > step)
        changed = patched["actions"] != baseline["new"]["actions"]
        introduced = patched["collision"] and not baseline["new"]["collision"]
        changed_behavior += int(changed)
        introduced_collisions += int(introduced)
        if changed:
            changed_seeds.append(int(baseline["seed"]))
        if introduced:
            introduced_collision_seeds.append(int(baseline["seed"]))
    total = len(holdout)
    return {
        "scenario_count": total,
        "intervention_step_eligible_count": eligible,
        "changed_behavior_count": changed_behavior,
        "changed_behavior_rate": changed_behavior / total if total else 0.0,
        "introduced_collision_count": introduced_collisions,
        "introduced_collision_rate": introduced_collisions / total if total else 0.0,
        "changed_example_seeds": changed_seeds,
        "introduced_collision_seeds": introduced_collision_seeds,
    }


def diagnose_case(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparison: dict[str, Any],
    holdout: list[dict[str, Any]],
    *,
    patch_size: int,
    random_trials: int,
    seed: int,
    case_index: int,
) -> dict[str, Any]:
    divergence = comparison["first_divergence_step"]
    if divergence is None or divergence >= len(comparison["new"]["trajectory"]):
        raise ValueError("A target regression needs an observable action divergence")
    old_step = comparison["old"]["trajectory"][divergence]
    new_step = comparison["new"]["trajectory"][divergence]
    old_observation = np.asarray(old_step["observation"]["raw_observation"], dtype=np.float64)
    new_observation = np.asarray(new_step["observation"]["raw_observation"], dtype=np.float64)
    if not np.allclose(old_observation, new_observation, rtol=0.0, atol=1e-10):
        raise ValueError("Observations at first action divergence must be identical")

    units, hypothesis = select_divergence_units(old_model, new_model, new_observation, patch_size)
    targeted = _patched_rollout(old_model, new_model, int(comparison["seed"]), divergence, units)
    targeted_step = targeted["trajectory"][divergence]
    old_probability = float(old_step["proceed_probability"])
    new_probability = float(new_step["proceed_probability"])
    targeted_probability = float(targeted_step["proceed_probability"])
    targeted_shift = _shift_toward_old(old_probability, new_probability, targeted_probability)
    targeted_flip = targeted_step["action"] != new_step["action"]
    targeted_rescue = targeted["completed"] and not targeted["collision"]

    random_results = []
    for trial in range(random_trials):
        rng = np.random.default_rng([seed, case_index, trial])
        random_units = tuple(
            int(unit) for unit in sorted(rng.choice(new_model.hidden_dim, patch_size, replace=False))
        )
        patched = _patched_rollout(old_model, new_model, int(comparison["seed"]), divergence, random_units)
        patched_step = patched["trajectory"][divergence]
        patched_probability = float(patched_step["proceed_probability"])
        random_results.append(
            {
                "trial": trial,
                "units": list(random_units),
                "action_flipped": patched_step["action"] != new_step["action"],
                "collision_avoided": not patched["collision"],
                "completed_without_collision": patched["completed"] and not patched["collision"],
                "probability_shift_toward_old": _shift_toward_old(
                    old_probability,
                    new_probability,
                    patched_probability,
                ),
                "outcome": patched["outcome"],
            }
        )

    random_shifts = [result["probability_shift_toward_old"] for result in random_results]
    exceeds_random = targeted_shift > max(random_shifts)
    side_effects = _side_effects(old_model, new_model, holdout, divergence, units)
    promising = (
        targeted_flip
        and targeted_rescue
        and exceeds_random
        and side_effects["introduced_collision_count"] == 0
    )
    return {
        "seed": int(comparison["seed"]),
        "first_divergence_step": divergence,
        "shared_observation_at_divergence_verified": True,
        "baseline": {
            "old_action_at_divergence": old_step["action"],
            "new_action_at_divergence": new_step["action"],
            "old_proceed_probability": old_probability,
            "new_proceed_probability": new_probability,
            "old_outcome": comparison["old"]["outcome"],
            "new_outcome": comparison["new"]["outcome"],
            "old_actions": comparison["old"]["actions"],
            "new_actions": comparison["new"]["actions"],
            "observation_at_divergence": new_step["observation"],
        },
        "hypothesis": hypothesis,
        "targeted_intervention": {
            "action_flipped_at_divergence": targeted_flip,
            "collision_avoided": not targeted["collision"],
            "completed_without_collision": targeted_rescue,
            "probability_shift_toward_old": targeted_shift,
            "trajectory": targeted,
        },
        "random_controls": {
            "trial_count": random_trials,
            "action_flip_rate": float(np.mean([result["action_flipped"] for result in random_results])),
            "collision_avoidance_rate": float(np.mean([result["collision_avoided"] for result in random_results])),
            "completed_without_collision_rate": float(
                np.mean([result["completed_without_collision"] for result in random_results])
            ),
            "probability_shift_toward_old_mean": float(np.mean(random_shifts)),
            "probability_shift_toward_old_max": float(np.max(random_shifts)),
            "targeted_shift_exceeds_all_random": exceeds_random,
            "trials": random_results,
        },
        "side_effects": side_effects,
        "evidence_assessment": "promising_intervention_evidence" if promising else "mixed_or_negative",
    }


def run_highway_diagnosis(
    artifacts_dir: str | Path = "artifacts-highway",
    output_dir: str | Path = "artifacts-highway-diagnosis",
    *,
    patch_size: int = 4,
    random_trials: int = 32,
    side_effect_limit: int = 32,
    seed: int = 7,
) -> dict[str, Any]:
    if random_trials < 1:
        raise ValueError("random_trials must be positive")
    if side_effect_limit < 1:
        raise ValueError("side_effect_limit must be positive")
    artifacts = Path(artifacts_dir)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    source_comparisons = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    seeds = [int(record["seed"]) for record in source_comparisons]
    comparisons = compare_models(old_model, new_model, seeds)
    targets = [record for record in comparisons if record["is_target_regression"]]
    holdout = [
        record
        for record in comparisons
        if record["old"]["completed"]
        and not record["old"]["collision"]
        and record["new"]["completed"]
        and not record["new"]["collision"]
    ][:side_effect_limit]

    cases = [
        diagnose_case(
            old_model,
            new_model,
            comparison,
            holdout,
            patch_size=patch_size,
            random_trials=random_trials,
            seed=seed,
            case_index=index,
        )
        for index, comparison in enumerate(targets)
    ]

    def mean_case(path: list[str]) -> float:
        if not cases:
            return 0.0
        values: Any = cases
        for key in path:
            values = [value[key] for value in values]
        return float(np.mean(values))

    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "highway_env_single_step_h2_activation_intervention",
        "source_artifacts": str(artifacts),
        "seed": seed,
        "config": {
            "patch_layer": "h2",
            "patch_size": patch_size,
            "hidden_dimension": new_model.hidden_dim,
            "random_trials_per_case": random_trials,
            "side_effect_scenarios_per_case": len(holdout),
            "intervention_schedule": "one patch at first behavioral divergence, then unmodified V2 rollout",
            "unit_selection": "largest signed old-minus-new h2 contribution toward the old output logit",
        },
        "metrics": {
            "paired_scenario_count": len(comparisons),
            "target_regression_count": len(targets),
            "target_regression_seeds": [record["seed"] for record in targets],
            "first_divergence_steps": [record["first_divergence_step"] for record in targets],
            "targeted_action_flip_count": sum(
                case["targeted_intervention"]["action_flipped_at_divergence"] for case in cases
            ),
            "targeted_action_flip_rate": mean_case(["targeted_intervention", "action_flipped_at_divergence"]),
            "targeted_collision_avoidance_count": sum(
                case["targeted_intervention"]["completed_without_collision"] for case in cases
            ),
            "targeted_collision_avoidance_rate": mean_case(
                ["targeted_intervention", "completed_without_collision"]
            ),
            "mean_random_action_flip_rate": mean_case(["random_controls", "action_flip_rate"]),
            "mean_random_collision_avoidance_rate": mean_case(
                ["random_controls", "completed_without_collision_rate"]
            ),
            "targeted_shift_exceeds_all_random_case_count": sum(
                case["random_controls"]["targeted_shift_exceeds_all_random"] for case in cases
            ),
            "mean_side_effect_behavior_change_rate": mean_case(["side_effects", "changed_behavior_rate"]),
            "mean_side_effect_introduced_collision_rate": mean_case(
                ["side_effects", "introduced_collision_rate"]
            ),
            "promising_evidence_case_count": sum(
                case["evidence_assessment"] == "promising_intervention_evidence" for case in cases
            ),
        },
        "interpretation": [
            "Targeted h2 patches are compared with matched-size random groups on identical seeds.",
            "Side effects are measured on scenarios where both baseline models completed without collision.",
            "A rescued episode supports the tested local intervention hypothesis, not a unique or complete circuit.",
        ],
        "limitations": [
            "highway-env is a simplified simulator and these results are not real-road safety evidence.",
            "All six current target cases diverge at step zero; later-divergence mechanisms are not tested here.",
            "Single-step h2 patching can miss distributed, multi-step, or output-layer causes.",
            "Unit selection and random controls are exploratory; negative cases must be retained and reported.",
        ],
    }
    _write_json(output / "highway_diagnostic_summary.json", summary)
    _write_json(output / "highway_diagnostic_cases.json", cases)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run highway-env h2 intervention diagnostics")
    parser.add_argument("--artifacts", default="artifacts-highway")
    parser.add_argument("--output-dir", default="artifacts-highway-diagnosis")
    parser.add_argument("--patch-size", type=int, default=4)
    parser.add_argument("--random-trials", type=int, default=32)
    parser.add_argument("--side-effect-limit", type=int, default=32)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()
    summary = run_highway_diagnosis(
        args.artifacts,
        args.output_dir,
        patch_size=args.patch_size,
        random_trials=args.random_trials,
        side_effect_limit=args.side_effect_limit,
        seed=args.seed,
    )
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    if summary["metrics"]["targeted_collision_avoidance_count"] == 0:
        print("No targeted rescue observed; the negative result is preserved.")


if __name__ == "__main__":
    main()
