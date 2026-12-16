"""Multi-step regression diagnosis with targeted and random h2 patching."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from .model import TinyMLP
from .multistep import compare_rollouts, rollout, scenario_from_dict
from .scenarios import Scenario


def _write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def _activation_difference(
    old_model: TinyMLP,
    new_model: TinyMLP,
    scenario: Scenario,
) -> np.ndarray:
    features = scenario.features()
    old_h2 = old_model._forward(features)["h2"][0]
    new_h2 = new_model._forward(features)["h2"][0]
    return old_h2 - new_h2


def _patched_at_step(
    old_model: TinyMLP,
    new_model: TinyMLP,
    scenario: Scenario,
    *,
    horizon: int,
    step: int,
    units: list[int] | tuple[int, ...],
) -> dict[str, Any]:
    return rollout(
        new_model,
        scenario,
        horizon=horizon,
        source_model=old_model,
        intervention={"step": step, "units": list(units)},
    )


def _side_effects(
    old_model: TinyMLP,
    new_model: TinyMLP,
    holdout: list[dict[str, Any]],
    *,
    horizon: int,
    step: int,
    units: tuple[int, ...],
) -> dict[str, Any]:
    changed_behavior = 0
    introduced_collisions = 0
    changed_examples: list[str] = []
    for baseline in holdout:
        scenario = scenario_from_dict(baseline["scenario"])
        patched = _patched_at_step(
            old_model,
            new_model,
            scenario,
            horizon=horizon,
            step=min(step, horizon - 1),
            units=units,
        )
        changed = patched["actions"] != baseline["new"]["actions"]
        changed_behavior += int(changed)
        introduced_collisions += int(patched["collision"] and not baseline["new"]["collision"])
        if changed and len(changed_examples) < 5:
            changed_examples.append(scenario.scenario_id)
    total = len(holdout)
    return {
        "scenario_count": total,
        "changed_behavior_count": changed_behavior,
        "changed_behavior_rate": changed_behavior / total if total else 0.0,
        "introduced_collision_count": introduced_collisions,
        "introduced_collision_rate": introduced_collisions / total if total else 0.0,
        "changed_example_ids": changed_examples,
    }


def diagnose_case(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparison: dict[str, Any],
    holdout: list[dict[str, Any]],
    *,
    horizon: int,
    patch_size: int,
    random_trials: int,
    seed: int,
    case_index: int,
) -> dict[str, Any]:
    scenario = scenario_from_dict(comparison["scenario"])
    divergence = comparison["first_divergence_step"]
    if divergence is None:
        raise ValueError("A target regression must have a behavioral divergence")

    # Before divergence the state is shared. Reconstruct the state at the exact
    #分叉 step rather than assuming it is always the initial observation.
    state_record = comparison["new"]["trajectory"][divergence]["state"]
    divergence_scenario = scenario_from_dict(state_record)
    delta = _activation_difference(old_model, new_model, divergence_scenario)
    contribution_delta = delta * new_model.W3[:, 0]
    units = tuple(int(unit) for unit in np.argsort(-np.abs(contribution_delta))[:patch_size])

    targeted = _patched_at_step(
        old_model,
        new_model,
        scenario,
        horizon=horizon,
        step=divergence,
        units=units,
    )
    baseline_step = comparison["new"]["trajectory"][divergence]
    targeted_step = targeted["trajectory"][divergence]
    targeted_reduction = baseline_step["merge_probability"] - targeted_step["merge_probability"]
    targeted_flip = targeted_step["action"] != baseline_step["action"]
    targeted_rescue = not targeted["collision"]

    random_results = []
    for trial in range(random_trials):
        rng = np.random.default_rng([seed, case_index, trial])
        random_units = tuple(
            int(unit) for unit in sorted(rng.choice(new_model.hidden_dim, patch_size, replace=False))
        )
        patched = _patched_at_step(
            old_model,
            new_model,
            scenario,
            horizon=horizon,
            step=divergence,
            units=random_units,
        )
        patched_step = patched["trajectory"][divergence]
        random_results.append(
            {
                "trial": trial,
                "units": list(random_units),
                "action_flipped": patched_step["action"] != baseline_step["action"],
                "collision_avoided": not patched["collision"],
                "probability_reduction": baseline_step["merge_probability"]
                - patched_step["merge_probability"],
                "outcome": patched["outcome"],
            }
        )

    random_flip_rate = float(np.mean([result["action_flipped"] for result in random_results]))
    random_rescue_rate = float(np.mean([result["collision_avoided"] for result in random_results]))
    random_reductions = [result["probability_reduction"] for result in random_results]
    side_effects = _side_effects(
        old_model,
        new_model,
        holdout,
        horizon=horizon,
        step=divergence,
        units=units,
    )
    targeted_exceeds_random = targeted_reduction > max(random_reductions)
    promising = (
        targeted_flip
        and targeted_rescue
        and targeted_exceeds_random
        and side_effects["introduced_collision_count"] == 0
    )
    return {
        "scenario_id": scenario.scenario_id,
        "first_divergence_step": divergence,
        "hypothesis": {
            "layer": "h2",
            "selection_rule": "largest_absolute_h2_to_output_logit_contribution_difference",
            "units": list(units),
            "activation_delta_old_minus_new": [float(delta[unit]) for unit in units],
            "logit_contribution_delta": [float(contribution_delta[unit]) for unit in units],
            "scope": "exploratory unit-group hypothesis, not a complete circuit explanation",
        },
        "baseline": comparison,
        "targeted_intervention": {
            "trajectory": targeted,
            "action_flipped_at_divergence": targeted_flip,
            "collision_avoided": targeted_rescue,
            "probability_reduction": targeted_reduction,
        },
        "random_controls": {
            "trial_count": random_trials,
            "action_flip_rate": random_flip_rate,
            "collision_avoidance_rate": random_rescue_rate,
            "probability_reduction_mean": float(np.mean(random_reductions)),
            "probability_reduction_max": float(np.max(random_reductions)),
            "targeted_reduction_exceeds_all_random": targeted_exceeds_random,
            "trials": random_results,
        },
        "side_effects": side_effects,
        "evidence_assessment": "promising_intervention_evidence" if promising else "mixed_or_negative",
    }


def run_diagnosis(
    artifacts_dir: str | Path = "artifacts-quick",
    output_dir: str | Path = "artifacts-multistep",
    *,
    horizon: int = 6,
    patch_size: int = 4,
    random_trials: int = 32,
    side_effect_limit: int = 80,
    seed: int = 7,
) -> dict[str, Any]:
    artifacts = Path(artifacts_dir)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    if patch_size < 1 or patch_size > new_model.hidden_dim:
        raise ValueError("patch_size must be between 1 and the model hidden dimension")
    if random_trials < 1:
        raise ValueError("random_trials must be positive")

    source_comparisons = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    scenarios = [scenario_from_dict(record["scenario"]) for record in source_comparisons]
    comparisons = [compare_rollouts(old_model, new_model, scenario, horizon=horizon) for scenario in scenarios]
    targets = [record for record in comparisons if record["is_target_regression"]]
    holdout = [record for record in comparisons if not record["old"]["collision"] and not record["new"]["collision"]]
    holdout = holdout[:side_effect_limit]

    cases = [
        diagnose_case(
            old_model,
            new_model,
            comparison,
            holdout,
            horizon=horizon,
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
        values = cases
        for key in path:
            values = [value[key] for value in values]
        return float(np.mean(values))

    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "synthetic_multi_step_merge_intervention_validation",
        "source_artifacts": str(artifacts),
        "seed": seed,
        "config": {
            "horizon": horizon,
            "patch_layer": "h2",
            "patch_size": patch_size,
            "random_trials_per_case": random_trials,
            "side_effect_scenarios_per_case": len(holdout),
            "intervention_schedule": "single patch at first behavioral divergence, then full replay",
        },
        "metrics": {
            "scenario_count": len(comparisons),
            "old_collision_count": sum(record["old"]["collision"] for record in comparisons),
            "new_collision_count": sum(record["new"]["collision"] for record in comparisons),
            "target_regression_count": len(targets),
            "immediate_collision_regression_count": sum(
                record["new"]["steps"] == 1 for record in targets
            ),
            "delayed_collision_regression_count": sum(
                record["new"]["steps"] > 1 for record in targets
            ),
            "targeted_action_flip_rate": mean_case(["targeted_intervention", "action_flipped_at_divergence"]),
            "targeted_collision_avoidance_rate": mean_case(["targeted_intervention", "collision_avoided"]),
            "mean_random_action_flip_rate": mean_case(["random_controls", "action_flip_rate"]),
            "mean_random_collision_avoidance_rate": mean_case(["random_controls", "collision_avoidance_rate"]),
            "mean_side_effect_behavior_change_rate": mean_case(["side_effects", "changed_behavior_rate"]),
            "mean_side_effect_introduced_collision_rate": mean_case(["side_effects", "introduced_collision_rate"]),
            "targeted_effect_exceeds_all_random_case_count": sum(
                case["random_controls"]["targeted_reduction_exceeds_all_random"] for case in cases
            ),
            "promising_evidence_case_count": sum(
                case["evidence_assessment"] == "promising_intervention_evidence" for case in cases
            ),
        },
        "interpretation": [
            "Targeted patching is compared with matched-size random unit groups on the same cases.",
            "Side effects are measured separately on baseline collision-free scenarios.",
            "A promising result supports the tested intervention hypothesis; it does not prove a complete mechanism.",
        ],
        "limitations": [
            "Multi-step dynamics are synthetic and deterministic, not highway-env or real vehicle dynamics.",
            "Units are ranked by exploratory h2-to-output contribution differences, not validated circuit discovery.",
            "Activation patching evidence is not real-world safety certification or proof of a unique causal circuit.",
        ],
    }
    _write_json(output / "multistep_summary.json", summary)
    _write_json(output / "multistep_comparison.json", comparisons)
    _write_json(output / "diagnostic_cases.json", cases)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run multi-step ModelForensics intervention diagnosis")
    parser.add_argument("--artifacts", default="artifacts-quick")
    parser.add_argument("--output-dir", default="artifacts-multistep")
    parser.add_argument("--horizon", type=int, default=6)
    parser.add_argument("--patch-size", type=int, default=4)
    parser.add_argument("--random-trials", type=int, default=32)
    parser.add_argument("--side-effect-limit", type=int, default=80)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()
    summary = run_diagnosis(
        args.artifacts,
        args.output_dir,
        horizon=args.horizon,
        patch_size=args.patch_size,
        random_trials=args.random_trials,
        side_effect_limit=args.side_effect_limit,
        seed=args.seed,
    )
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    if summary["metrics"]["target_regression_count"] == 0:
        print("No multi-step target regression found; no diagnostic success was fabricated.")


if __name__ == "__main__":
    main()
