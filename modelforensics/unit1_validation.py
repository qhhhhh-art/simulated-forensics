"""Exhaustive single-unit and fixed-unit-1 follow-up validation.

Unit 1 was selected on the original six cases. Extended cases and perturbed
scenarios freeze that choice; no favorable unit is reselected on those tests.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from .model import TinyMLP
from .robustness import (
    _immediate_holdout_flips,
    _mean,
    _write_json,
    evaluate_units,
    run_perturbation_evaluation,
)


def exhaustive_single_units(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparisons: list[dict[str, Any]],
    *,
    targeted_unit: int = 1,
    holdout: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    records = []
    for comparison in comparisons:
        step = int(comparison["first_divergence_step"])
        unit_results = []
        for unit in range(new_model.hidden_dim):
            result = evaluate_units(old_model, new_model, comparison, (unit,))
            record = {
                "unit": unit,
                "action_flipped": result["action_flipped"],
                "completed_without_collision": result["completed_without_collision"],
                "outcome": result["outcome"],
                "probability_shift_toward_old": result["probability_shift_toward_old"],
                "patched_probability": result["patched_probability"],
            }
            if holdout is not None:
                side = _immediate_holdout_flips(old_model, new_model, holdout, step, (unit,))
                record["immediate_holdout_action_flip_rate"] = side["immediate_action_flip_rate"]
            unit_results.append(record)
        targeted = unit_results[targeted_unit]
        targeted_shift = targeted["probability_shift_toward_old"]
        greater = sum(
            result["probability_shift_toward_old"] > targeted_shift
            for result in unit_results
        )
        equal = sum(
            abs(result["probability_shift_toward_old"] - targeted_shift) <= 1e-12
            for result in unit_results
        )
        records.append(
            {
                "seed": int(comparison["seed"]),
                "first_divergence_step": step,
                "targeted_unit": targeted_unit,
                "targeted_unit_rescued": targeted["completed_without_collision"],
                "targeted_shift_rank": greater + 1,
                "targeted_shift_strictly_largest": greater == 0 and equal == 1,
                "other_unit_mean_rescue_rate": _mean(
                    result["completed_without_collision"]
                    for result in unit_results
                    if result["unit"] != targeted_unit
                ),
                "all_unit_results": unit_results,
            }
        )
    return records


def _exhaustive_metrics(records: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "case_count": len(records),
        "unit_1_rescue_count": sum(record["targeted_unit_rescued"] for record in records),
        "unit_1_rescue_rate": _mean(record["targeted_unit_rescued"] for record in records),
        "mean_other_single_unit_rescue_rate": _mean(
            record["other_unit_mean_rescue_rate"] for record in records
        ),
        "unit_1_shift_rank_1_case_count": sum(record["targeted_shift_rank"] == 1 for record in records),
        "unit_1_shift_strictly_largest_case_count": sum(
            record["targeted_shift_strictly_largest"] for record in records
        ),
        "evaluated_units_per_case": 24,
        "control_type": "exhaustive_all_single_units_not_random_sampling",
    }


def run_unit1_validation(
    artifacts_dir: str | Path = "artifacts-highway",
    robustness_dir: str | Path = "artifacts-highway-robustness",
    output_dir: str | Path = "artifacts-highway-robustness",
    *,
    perturbation_replicates: int = 6,
    position_std_m: float = 1.0,
    speed_std_mps: float = 0.5,
    seed: int = 1707,
    original_case_limit: int | None = None,
    extended_case_limit: int | None = None,
) -> dict[str, Any]:
    if perturbation_replicates < 1:
        raise ValueError("perturbation_replicates must be positive")
    artifacts = Path(artifacts_dir)
    robustness = Path(robustness_dir)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    if new_model.hidden_dim != 24:
        raise ValueError("This follow-up expects the saved 24-unit highway policy")
    original = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    original_targets = [record for record in original if record["is_target_regression"]]
    if original_case_limit is not None:
        original_targets = original_targets[:original_case_limit]
    extended_records = json.loads(
        (robustness / "extended_regression_cases.json").read_text(encoding="utf-8")
    )
    extended_targets = [record["comparison"] for record in extended_records]
    if extended_case_limit is not None:
        extended_targets = extended_targets[:extended_case_limit]
    holdout = [
        record
        for record in original
        if record["old"]["completed"]
        and not record["old"]["collision"]
        and record["new"]["completed"]
        and not record["new"]["collision"]
    ]

    original_results = exhaustive_single_units(
        old_model,
        new_model,
        original_targets,
        holdout=holdout,
    )
    extended_results = exhaustive_single_units(
        old_model,
        new_model,
        extended_targets,
    )
    perturbations = run_perturbation_evaluation(
        old_model,
        new_model,
        original_targets,
        replicates=perturbation_replicates,
        position_std_m=position_std_m,
        speed_std_mps=speed_std_mps,
        seed=seed + 5000,
        fixed_units=(1,),
    )
    all_perturbed = [record for case in perturbations for record in case["replicates"]]
    retained = [record for record in all_perturbed if record["remains_target_regression"]]
    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "highway_env_exhaustive_single_unit_and_fixed_unit_1_validation",
        "selection_and_evaluation_separation": {
            "unit_selection": "unit 1 selected by the original six-case contribution rule",
            "extended_and_perturbation_rule": "freeze unit 1; no reselection on evaluation scenarios",
        },
        "original_exhaustive_single_unit": _exhaustive_metrics(original_results),
        "extended_fixed_unit_1_with_exhaustive_controls": _exhaustive_metrics(extended_results),
        "perturbation_fixed_unit_1": {
            "total_perturbed_scenarios": len(all_perturbed),
            "target_regression_retained_count": len(retained),
            "target_regression_retention_rate": len(retained) / len(all_perturbed),
            "unit_1_rescue_among_retained_count": sum(
                record["targeted_rescue_if_target"] for record in retained
            ),
            "unit_1_rescue_among_retained_rate": _mean(
                record["targeted_rescue_if_target"] for record in retained
            ),
            "replicates_per_original_case": perturbation_replicates,
            "position_std_m": position_std_m,
            "speed_std_mps": speed_std_mps,
        },
        "limitations": [
            "Exhaustive controls establish specificity within this 24-unit h2 layer only.",
            "Unit 1 was selected on original cases; original-case effect sizes remain exploratory.",
            "Extended transfer and perturbation results do not establish a unique or complete causal circuit.",
            "Loss of target-regression status under perturbation is reported separately from intervention failure.",
        ],
    }
    _write_json(output / "single_unit_summary.json", summary)
    _write_json(output / "single_unit_exhaustive.json", original_results)
    _write_json(output / "single_unit_extended.json", extended_results)
    _write_json(output / "single_unit_perturbations.json", perturbations)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run exhaustive single-unit follow-up validation")
    parser.add_argument("--artifacts", default="artifacts-highway")
    parser.add_argument("--robustness-dir", default="artifacts-highway-robustness")
    parser.add_argument("--output-dir", default="artifacts-highway-robustness")
    parser.add_argument("--perturbation-replicates", type=int, default=6)
    args = parser.parse_args()
    summary = run_unit1_validation(
        args.artifacts,
        args.robustness_dir,
        args.output_dir,
        perturbation_replicates=args.perturbation_replicates,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
