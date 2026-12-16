"""Bidirectional and delayed-divergence follow-up checks for unit 1.

Forward V1-to-V2 rescue was evaluated in v0.5. This module freezes unit 1 and
asks whether V2-to-V1 transfer induces errors, whether temporary zero ablation
changes V1 behavior, and whether delayed target regressions occur in a fixed
new seed range. Negative results are retained explicitly.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from .highway_experiment import (
    ablated_policy_output,
    compare_models,
    patched_policy_output,
    rollout_policy,
)
from .model import TinyMLP
from .robustness import _compact_comparison, _mean, _write_json
from .unit1_validation import exhaustive_single_units


def _divergence_observation(comparison: dict[str, Any], role: str) -> tuple[int, np.ndarray]:
    step = comparison["first_divergence_step"]
    if step is None or step >= len(comparison[role]["trajectory"]):
        raise ValueError("An observable first divergence is required")
    old_observation = np.asarray(
        comparison["old"]["trajectory"][step]["observation"]["raw_observation"],
        dtype=np.float64,
    )
    new_observation = np.asarray(
        comparison["new"]["trajectory"][step]["observation"]["raw_observation"],
        dtype=np.float64,
    )
    if not np.allclose(old_observation, new_observation, rtol=0.0, atol=1e-10):
        raise ValueError("Observations at first action divergence must be identical")
    return int(step), old_observation if role == "old" else new_observation


def evaluate_reverse_unit(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparison: dict[str, Any],
    unit: int,
) -> dict[str, Any]:
    """Copy one V2 h2 activation into V1 at the first divergence."""
    step, observation = _divergence_observation(comparison, "old")
    baseline = comparison["old"]
    baseline_step = baseline["trajectory"][step]
    new_step = comparison["new"]["trajectory"][step]
    probability, patch_record = patched_policy_output(old_model, new_model, observation, (unit,))
    action = "proceed" if probability >= 0.5 else "slow_down"
    flipped = action != baseline_step["action"]
    if flipped:
        patched = rollout_policy(
            old_model,
            int(comparison["seed"]),
            source_model=new_model,
            intervention={"step": step, "units": [unit]},
        )
    else:
        patched = baseline
    old_probability = float(baseline_step["proceed_probability"])
    new_probability = float(new_step["proceed_probability"])
    return {
        "seed": int(comparison["seed"]),
        "step": step,
        "unit": int(unit),
        "baseline_probability": old_probability,
        "source_probability": new_probability,
        "patched_probability": float(probability),
        "baseline_action": baseline_step["action"],
        "patched_action": action,
        "action_flipped": flipped,
        "probability_shift_toward_new": abs(old_probability - new_probability)
        - abs(float(probability) - new_probability),
        "collision_induced": not baseline["collision"] and patched["collision"],
        "completed_without_collision": patched["completed"] and not patched["collision"],
        "outcome": patched["outcome"],
        "actions": patched["actions"],
        "baseline_reused_because_action_unchanged": not flipped,
        "patch_record": patch_record,
    }


def evaluate_zero_ablation(
    old_model: TinyMLP,
    comparison: dict[str, Any],
    unit: int,
) -> dict[str, Any]:
    """Temporarily zero one V1 h2 unit at the first divergence."""
    step, observation = _divergence_observation(comparison, "old")
    baseline = comparison["old"]
    baseline_step = baseline["trajectory"][step]
    probability, ablation_record = ablated_policy_output(old_model, observation, (unit,))
    action = "proceed" if probability >= 0.5 else "slow_down"
    flipped = action != baseline_step["action"]
    if flipped:
        ablated = rollout_policy(
            old_model,
            int(comparison["seed"]),
            intervention={"step": step, "units": [unit], "mode": "zero"},
        )
    else:
        ablated = baseline
    return {
        "seed": int(comparison["seed"]),
        "step": step,
        "unit": int(unit),
        "baseline_probability": float(baseline_step["proceed_probability"]),
        "ablated_probability": float(probability),
        "baseline_action": baseline_step["action"],
        "ablated_action": action,
        "action_flipped": flipped,
        "signed_probability_change": float(probability) - float(baseline_step["proceed_probability"]),
        "collision_induced": not baseline["collision"] and ablated["collision"],
        "completed_without_collision": ablated["completed"] and not ablated["collision"],
        "outcome": ablated["outcome"],
        "actions": ablated["actions"],
        "baseline_reused_because_action_unchanged": not flipped,
        "ablation_record": ablation_record,
    }


def exhaustive_reverse_units(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparisons: list[dict[str, Any]],
    *,
    targeted_unit: int = 1,
) -> list[dict[str, Any]]:
    records = []
    for comparison in comparisons:
        results = [
            evaluate_reverse_unit(old_model, new_model, comparison, unit)
            for unit in range(old_model.hidden_dim)
        ]
        targeted = results[targeted_unit]
        others = [result for result in results if result["unit"] != targeted_unit]
        rank = 1 + sum(
            result["probability_shift_toward_new"] > targeted["probability_shift_toward_new"]
            for result in results
        )
        records.append(
            {
                "seed": int(comparison["seed"]),
                "first_divergence_step": targeted["step"],
                "targeted_unit": targeted_unit,
                "targeted_action_flipped": targeted["action_flipped"],
                "targeted_collision_induced": targeted["collision_induced"],
                "targeted_shift_toward_new_rank": rank,
                "other_unit_mean_action_flip_rate": _mean(result["action_flipped"] for result in others),
                "other_unit_mean_collision_induction_rate": _mean(
                    result["collision_induced"] for result in others
                ),
                "all_unit_results": results,
            }
        )
    return records


def exhaustive_old_ablation(
    old_model: TinyMLP,
    comparisons: list[dict[str, Any]],
    *,
    targeted_unit: int = 1,
) -> list[dict[str, Any]]:
    records = []
    for comparison in comparisons:
        results = [evaluate_zero_ablation(old_model, comparison, unit) for unit in range(old_model.hidden_dim)]
        targeted = results[targeted_unit]
        others = [result for result in results if result["unit"] != targeted_unit]
        records.append(
            {
                "seed": int(comparison["seed"]),
                "first_divergence_step": targeted["step"],
                "targeted_unit": targeted_unit,
                "targeted_action_flipped": targeted["action_flipped"],
                "targeted_collision_induced": targeted["collision_induced"],
                "targeted_signed_probability_change": targeted["signed_probability_change"],
                "other_unit_mean_action_flip_rate": _mean(result["action_flipped"] for result in others),
                "other_unit_mean_collision_induction_rate": _mean(
                    result["collision_induced"] for result in others
                ),
                "all_unit_results": results,
            }
        )
    return records


def _old_policy_side_effects(
    old_model: TinyMLP,
    new_model: TinyMLP,
    holdout: list[dict[str, Any]],
    *,
    step: int,
    unit: int,
    mode: str,
) -> dict[str, Any]:
    if mode not in {"reverse", "zero"}:
        raise ValueError("mode must be reverse or zero")
    immediate_flips = 0
    changed_behavior = 0
    introduced_collisions = 0
    flip_seeds = []
    changed_seeds = []
    collision_seeds = []
    eligible = 0
    for comparison in holdout:
        baseline = comparison["old"]
        if len(baseline["trajectory"]) <= step:
            continue
        eligible += 1
        observation = np.asarray(
            baseline["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        if mode == "reverse":
            probability, _ = patched_policy_output(old_model, new_model, observation, (unit,))
        else:
            probability, _ = ablated_policy_output(old_model, observation, (unit,))
        action = "proceed" if probability >= 0.5 else "slow_down"
        flipped = action != baseline["trajectory"][step]["action"]
        immediate_flips += int(flipped)
        if not flipped:
            continue
        seed = int(comparison["seed"])
        flip_seeds.append(seed)
        if mode == "reverse":
            intervened = rollout_policy(
                old_model,
                seed,
                source_model=new_model,
                intervention={"step": step, "units": [unit]},
            )
        else:
            intervened = rollout_policy(
                old_model,
                seed,
                intervention={"step": step, "units": [unit], "mode": "zero"},
            )
        changed = intervened["actions"] != baseline["actions"]
        introduced = intervened["collision"] and not baseline["collision"]
        changed_behavior += int(changed)
        introduced_collisions += int(introduced)
        if changed:
            changed_seeds.append(seed)
        if introduced:
            collision_seeds.append(seed)
    total = len(holdout)
    return {
        "mode": mode,
        "unit": int(unit),
        "step": int(step),
        "scenario_count": total,
        "eligible_scenario_count": eligible,
        "immediate_action_flip_count": immediate_flips,
        "immediate_action_flip_rate": immediate_flips / eligible if eligible else 0.0,
        "changed_behavior_count": changed_behavior,
        "changed_behavior_rate": changed_behavior / total if total else 0.0,
        "introduced_collision_count": introduced_collisions,
        "introduced_collision_rate": introduced_collisions / total if total else 0.0,
        "immediate_action_flip_seeds": flip_seeds,
        "changed_behavior_seeds": changed_seeds,
        "introduced_collision_seeds": collision_seeds,
    }


def _reverse_metrics(records: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "case_count": len(records),
        "evaluated_units_per_case": 24,
        "unit_1_action_flip_count": sum(record["targeted_action_flipped"] for record in records),
        "unit_1_action_flip_rate": _mean(record["targeted_action_flipped"] for record in records),
        "unit_1_collision_induction_count": sum(record["targeted_collision_induced"] for record in records),
        "mean_other_unit_action_flip_rate": _mean(
            record["other_unit_mean_action_flip_rate"] for record in records
        ),
        "mean_other_unit_collision_induction_rate": _mean(
            record["other_unit_mean_collision_induction_rate"] for record in records
        ),
        "unit_1_shift_toward_new_rank_1_count": sum(
            record["targeted_shift_toward_new_rank"] == 1 for record in records
        ),
    }


def _ablation_metrics(records: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "case_count": len(records),
        "evaluated_units_per_case": 24,
        "unit_1_action_flip_count": sum(record["targeted_action_flipped"] for record in records),
        "unit_1_action_flip_rate": _mean(record["targeted_action_flipped"] for record in records),
        "unit_1_collision_induction_count": sum(record["targeted_collision_induced"] for record in records),
        "mean_other_unit_action_flip_rate": _mean(
            record["other_unit_mean_action_flip_rate"] for record in records
        ),
        "mean_other_unit_collision_induction_rate": _mean(
            record["other_unit_mean_collision_induction_rate"] for record in records
        ),
        "unit_1_mean_signed_probability_change": _mean(
            record["targeted_signed_probability_change"] for record in records
        ),
    }


def run_causal_followup(
    artifacts_dir: str | Path = "artifacts-highway",
    robustness_dir: str | Path = "artifacts-highway-robustness",
    output_dir: str | Path = "artifacts-highway-causal-followup",
    *,
    targeted_unit: int = 1,
    search_start: int = 300,
    search_count: int = 100,
    side_effect_limit: int = 32,
    case_limit: int | None = None,
) -> dict[str, Any]:
    if min(search_count, side_effect_limit) < 1:
        raise ValueError("Search and side-effect scenario counts must be positive")
    artifacts = Path(artifacts_dir)
    robustness = Path(robustness_dir)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    if old_model.hidden_dim != 24 or not 0 <= targeted_unit < old_model.hidden_dim:
        raise ValueError("This follow-up expects the saved 24-unit policy and a valid target unit")

    original = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    extended = json.loads((robustness / "extended_regression_cases.json").read_text(encoding="utf-8"))
    targets = [record for record in original if record["is_target_regression"]]
    targets += [record["comparison"] for record in extended]
    if case_limit is not None:
        targets = targets[:case_limit]
    if not targets:
        raise ValueError("No target cases are available")
    holdout = [
        record
        for record in original
        if record["old"]["completed"]
        and not record["old"]["collision"]
        and record["new"]["completed"]
        and not record["new"]["collision"]
    ][:side_effect_limit]

    reverse = exhaustive_reverse_units(old_model, new_model, targets, targeted_unit=targeted_unit)
    ablation = exhaustive_old_ablation(old_model, targets, targeted_unit=targeted_unit)
    reverse_metrics = _reverse_metrics(reverse)
    ablation_metrics = _ablation_metrics(ablation)
    _write_json(output / "reverse_unit_interventions.json", reverse)
    _write_json(output / "old_unit_ablation.json", ablation)

    side_effects = {
        "selection_rule": "unit 1 and step 0 frozen before holdout evaluation",
        "holdout_rule": "both V1 and V2 completed without collision in original paired scenarios",
        "reverse_v2_to_v1": _old_policy_side_effects(
            old_model,
            new_model,
            holdout,
            step=0,
            unit=targeted_unit,
            mode="reverse",
        ),
        "old_zero_ablation": _old_policy_side_effects(
            old_model,
            new_model,
            holdout,
            step=0,
            unit=targeted_unit,
            mode="zero",
        ),
    }
    _write_json(output / "intervention_side_effects.json", side_effects)

    search = compare_models(old_model, new_model, range(search_start, search_start + search_count))
    search_targets = [record for record in search if record["is_target_regression"]]
    delayed = [
        record
        for record in search_targets
        if record["first_divergence_step"] is not None and record["first_divergence_step"] > 0
    ]
    delayed_results = exhaustive_single_units(old_model, new_model, delayed, targeted_unit=targeted_unit)
    _write_json(output / "delayed_search.json", [_compact_comparison(record) for record in search])
    _write_json(output / "delayed_regression_cases.json", delayed_results)
    delayed_metrics = {
        "search_seed_start": search_start,
        "search_scenario_count": len(search),
        "behavior_divergence_count": sum(record["first_divergence_step"] is not None for record in search),
        "delayed_behavior_divergence_count": sum(
            record["first_divergence_step"] is not None and record["first_divergence_step"] > 0
            for record in search
        ),
        "target_regression_count": len(search_targets),
        "target_regression_seeds": [int(record["seed"]) for record in search_targets],
        "delayed_target_regression_count": len(delayed),
        "delayed_target_regression_seeds": [int(record["seed"]) for record in delayed],
        "unit_1_delayed_rescue_count": sum(record["targeted_unit_rescued"] for record in delayed_results),
        "mean_other_unit_delayed_rescue_rate": _mean(
            record["other_unit_mean_rescue_rate"] for record in delayed_results
        ),
    }

    interpretation = []
    if reverse_metrics["unit_1_action_flip_count"] == 0:
        interpretation.append(
            "No V2-to-V1 unit-1 patch flipped the evaluated V1 action; forward rescue does not imply reverse transfer."
        )
    else:
        interpretation.append(
            "Some V2-to-V1 unit-1 patches changed V1 actions; collision and control results must be inspected separately."
        )
    if ablation_metrics["unit_1_action_flip_count"] == 0:
        interpretation.append(
            "Temporary zero ablation of V1 unit 1 did not flip the evaluated actions, so necessity is not established."
        )
    else:
        interpretation.append(
            "Temporary zero ablation changed some V1 actions; off-distribution ablation effects remain a confound."
        )
    if not delayed:
        interpretation.append(
            "No delayed target regression was found in the fixed search range; this is a coverage boundary, not proof of absence."
        )
    else:
        interpretation.append(
            "Delayed target regressions were found and evaluated with the frozen unit; all positive and negative cases are saved."
        )

    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "highway_env_bidirectional_ablation_and_delayed_divergence_v0_7",
        "source_artifacts": str(artifacts),
        "selection_and_evaluation_separation": {
            "targeted_unit": targeted_unit,
            "unit_origin": "frozen from v0.5 original-case selection",
            "reverse_and_ablation_controls": "exhaustive all 24 single units on the same observations",
            "delayed_search": "fixed seed range; no unit reselection or search extension based on outcomes",
        },
        "reverse_v2_to_v1": reverse_metrics,
        "old_zero_ablation": ablation_metrics,
        "side_effects": side_effects,
        "delayed_search": delayed_metrics,
        "interpretation": interpretation,
        "limitations": [
            "Reverse transfer and zero ablation test different interventions and do not jointly prove necessity or sufficiency.",
            "Zeroing a hidden activation can produce off-distribution internal states.",
            "Effects remain specific to the current tiny network, output weights, state distribution, and single-step h2 intervention.",
            "The fixed delayed search has limited coverage and highway-env remains a simplified simulator.",
        ],
    }
    _write_json(output / "causal_followup_summary.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run v0.7 bidirectional and delayed-divergence checks")
    parser.add_argument("--artifacts", default="artifacts-highway")
    parser.add_argument("--robustness-dir", default="artifacts-highway-robustness")
    parser.add_argument("--output-dir", default="artifacts-highway-causal-followup")
    parser.add_argument("--targeted-unit", type=int, default=1)
    parser.add_argument("--search-start", type=int, default=300)
    parser.add_argument("--search-count", type=int, default=100)
    parser.add_argument("--side-effect-limit", type=int, default=32)
    args = parser.parse_args()
    summary = run_causal_followup(
        args.artifacts,
        args.robustness_dir,
        args.output_dir,
        targeted_unit=args.targeted_unit,
        search_start=args.search_start,
        search_count=args.search_count,
        side_effect_limit=args.side_effect_limit,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
