"""Robustness checks for highway-env mechanistic regression diagnostics.

The original models and v0.4 evidence are left unchanged. This module tests
multiple patch sizes, matched-size random controls, unseen scenario seeds,
fixed-unit transfer, and small initial-state perturbations.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any, Iterable

import numpy as np

from .highway_diagnosis import _shift_toward_old, select_divergence_units
from .highway_experiment import (
    ACTION_IDLE,
    compare_models,
    patched_policy_output,
    rollout_policy,
)
from .model import TinyMLP


def _write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def _mean(values: Iterable[float]) -> float:
    values = list(values)
    return float(np.mean(values)) if values else 0.0


def _compact_rollout(result: dict[str, Any]) -> dict[str, Any]:
    return {
        "seed": result["seed"],
        "outcome": result["outcome"],
        "collision": result["collision"],
        "completed": result["completed"],
        "steps": result["steps"],
        "actions": result["actions"],
        "final_ego_x_m": result["final_ego_x_m"],
    }


def _compact_comparison(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "seed": record["seed"],
        "old": _compact_rollout(record["old"]),
        "new": _compact_rollout(record["new"]),
        "first_divergence_step": record["first_divergence_step"],
        "is_target_regression": record["is_target_regression"],
    }


def _patched_decision(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparison: dict[str, Any],
    units: tuple[int, ...],
) -> dict[str, Any]:
    step = comparison["first_divergence_step"]
    if step is None or step >= len(comparison["new"]["trajectory"]):
        raise ValueError("An observable first divergence is required")
    old_step = comparison["old"]["trajectory"][step]
    new_step = comparison["new"]["trajectory"][step]
    observation = np.asarray(new_step["observation"]["raw_observation"], dtype=np.float64)
    old_observation = np.asarray(old_step["observation"]["raw_observation"], dtype=np.float64)
    if not np.allclose(observation, old_observation, rtol=0.0, atol=1e-10):
        raise ValueError("Observations at first action divergence must be identical")
    patched_probability, patch_record = patched_policy_output(
        new_model,
        old_model,
        observation,
        units,
    )
    new_action = new_step["action"]
    patched_action = "proceed" if patched_probability >= 0.5 else "slow_down"
    old_probability = float(old_step["proceed_probability"])
    new_probability = float(new_step["proceed_probability"])
    return {
        "step": step,
        "units": list(units),
        "old_probability": old_probability,
        "new_probability": new_probability,
        "patched_probability": float(patched_probability),
        "new_action": new_action,
        "patched_action": patched_action,
        "action_flipped": patched_action != new_action,
        "probability_shift_toward_old": _shift_toward_old(
            old_probability,
            new_probability,
            float(patched_probability),
        ),
        "patch_record": patch_record,
    }


def evaluate_units(
    old_model: TinyMLP,
    new_model: TinyMLP,
    comparison: dict[str, Any],
    units: tuple[int, ...],
    *,
    include_trajectory: bool = False,
) -> dict[str, Any]:
    """Evaluate one patch, reusing the baseline exactly when no action changes."""
    decision = _patched_decision(old_model, new_model, comparison, units)
    if decision["action_flipped"]:
        patched = rollout_policy(
            new_model,
            int(comparison["seed"]),
            source_model=old_model,
            intervention={"step": decision["step"], "units": list(units)},
        )
        reused = False
    else:
        # Same state, same action and same deterministic policy thereafter.
        patched = comparison["new"]
        reused = True
    result = {
        **decision,
        "outcome": patched["outcome"],
        "collision": patched["collision"],
        "completed_without_collision": patched["completed"] and not patched["collision"],
        "actions": patched["actions"],
        "steps": patched["steps"],
        "baseline_reused_because_action_unchanged": reused,
    }
    if include_trajectory:
        result["trajectory"] = patched
    return result


def _random_units(
    hidden_dim: int,
    patch_size: int,
    trial: int,
    *,
    seed: int,
    case_index: int,
    channel: int,
) -> tuple[int, ...]:
    rng = np.random.default_rng([seed, channel, case_index, patch_size, trial])
    return tuple(int(unit) for unit in sorted(rng.choice(hidden_dim, patch_size, replace=False)))


def _immediate_holdout_flips(
    old_model: TinyMLP,
    new_model: TinyMLP,
    holdout: list[dict[str, Any]],
    step: int,
    units: tuple[int, ...],
) -> dict[str, Any]:
    flipped = 0
    eligible = 0
    flipped_seeds = []
    for baseline in holdout:
        if len(baseline["new"]["trajectory"]) <= step:
            continue
        eligible += 1
        observation = np.asarray(
            baseline["new"]["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        probability, _ = patched_policy_output(new_model, old_model, observation, units)
        patched_action = "proceed" if probability >= 0.5 else "slow_down"
        changed = patched_action != baseline["new"]["trajectory"][step]["action"]
        flipped += int(changed)
        if changed:
            flipped_seeds.append(int(baseline["seed"]))
    return {
        "eligible_scenario_count": eligible,
        "immediate_action_flip_count": flipped,
        "immediate_action_flip_rate": flipped / eligible if eligible else 0.0,
        "immediate_action_flip_seeds": flipped_seeds,
    }


def _targeted_side_effects(
    old_model: TinyMLP,
    new_model: TinyMLP,
    holdout: list[dict[str, Any]],
    step: int,
    units: tuple[int, ...],
) -> dict[str, Any]:
    changed_behavior = 0
    introduced_collisions = 0
    changed_seeds = []
    collision_seeds = []
    immediate = _immediate_holdout_flips(old_model, new_model, holdout, step, units)
    immediate_seed_set = set(immediate["immediate_action_flip_seeds"])
    for baseline in holdout:
        seed = int(baseline["seed"])
        if seed not in immediate_seed_set:
            continue
        patched = rollout_policy(
            new_model,
            seed,
            source_model=old_model,
            intervention={"step": step, "units": list(units)},
        )
        changed = patched["actions"] != baseline["new"]["actions"]
        introduced = patched["collision"] and not baseline["new"]["collision"]
        changed_behavior += int(changed)
        introduced_collisions += int(introduced)
        if changed:
            changed_seeds.append(seed)
        if introduced:
            collision_seeds.append(seed)
    total = len(holdout)
    return {
        **immediate,
        "scenario_count": total,
        "changed_behavior_count": changed_behavior,
        "changed_behavior_rate": changed_behavior / total if total else 0.0,
        "introduced_collision_count": introduced_collisions,
        "introduced_collision_rate": introduced_collisions / total if total else 0.0,
        "changed_behavior_seeds": changed_seeds,
        "introduced_collision_seeds": collision_seeds,
    }


def run_patch_size_sweep(
    old_model: TinyMLP,
    new_model: TinyMLP,
    targets: list[dict[str, Any]],
    holdout: list[dict[str, Any]],
    full_side_effect_holdout: list[dict[str, Any]],
    *,
    patch_sizes: tuple[int, ...],
    random_trials: int,
    seed: int,
) -> list[dict[str, Any]]:
    sweep = []
    for patch_size in patch_sizes:
        cases = []
        for case_index, comparison in enumerate(targets):
            step = int(comparison["first_divergence_step"])
            observation = np.asarray(
                comparison["new"]["trajectory"][step]["observation"]["raw_observation"],
                dtype=np.float64,
            )
            units, hypothesis = select_divergence_units(
                old_model,
                new_model,
                observation,
                patch_size,
            )
            targeted = evaluate_units(old_model, new_model, comparison, units)
            immediate_holdout = _immediate_holdout_flips(
                old_model,
                new_model,
                holdout,
                step,
                units,
            )
            side_effects = _targeted_side_effects(
                old_model,
                new_model,
                full_side_effect_holdout,
                step,
                units,
            )
            random_results = []
            for trial in range(random_trials):
                random_group = _random_units(
                    new_model.hidden_dim,
                    patch_size,
                    trial,
                    seed=seed,
                    case_index=case_index,
                    channel=10,
                )
                result = evaluate_units(old_model, new_model, comparison, random_group)
                result["immediate_holdout"] = _immediate_holdout_flips(
                    old_model,
                    new_model,
                    holdout,
                    step,
                    random_group,
                )
                random_results.append(result)
            random_shifts = [result["probability_shift_toward_old"] for result in random_results]
            cases.append(
                {
                    "seed": int(comparison["seed"]),
                    "first_divergence_step": step,
                    "hypothesis": hypothesis,
                    "targeted": targeted,
                    "targeted_immediate_holdout": immediate_holdout,
                    "targeted_full_side_effects": side_effects,
                    "random_controls": {
                        "trial_count": random_trials,
                        "rescue_rate": _mean(result["completed_without_collision"] for result in random_results),
                        "action_flip_rate": _mean(result["action_flipped"] for result in random_results),
                        "mean_probability_shift_toward_old": _mean(random_shifts),
                        "max_probability_shift_toward_old": max(random_shifts),
                        "mean_immediate_holdout_action_flip_rate": _mean(
                            result["immediate_holdout"]["immediate_action_flip_rate"]
                            for result in random_results
                        ),
                        "targeted_shift_exceeds_all_random": targeted["probability_shift_toward_old"]
                        > max(random_shifts),
                        "trials": random_results,
                    },
                }
            )
        total_side_effect_scenarios = sum(
            case["targeted_full_side_effects"]["scenario_count"] for case in cases
        )
        sweep.append(
            {
                "patch_size": patch_size,
                "case_count": len(cases),
                "metrics": {
                    "targeted_rescue_count": sum(case["targeted"]["completed_without_collision"] for case in cases),
                    "targeted_rescue_rate": _mean(case["targeted"]["completed_without_collision"] for case in cases),
                    "mean_random_rescue_rate": _mean(case["random_controls"]["rescue_rate"] for case in cases),
                    "targeted_minus_random_rescue_rate": _mean(
                        case["targeted"]["completed_without_collision"]
                        - case["random_controls"]["rescue_rate"]
                        for case in cases
                    ),
                    "targeted_shift_exceeds_all_random_case_count": sum(
                        case["random_controls"]["targeted_shift_exceeds_all_random"] for case in cases
                    ),
                    "mean_targeted_immediate_holdout_action_flip_rate": _mean(
                        case["targeted_immediate_holdout"]["immediate_action_flip_rate"] for case in cases
                    ),
                    "mean_random_immediate_holdout_action_flip_rate": _mean(
                        case["random_controls"]["mean_immediate_holdout_action_flip_rate"] for case in cases
                    ),
                    "mean_targeted_full_behavior_change_rate": _mean(
                        case["targeted_full_side_effects"]["changed_behavior_rate"] for case in cases
                    ),
                    "targeted_introduced_collision_count": sum(
                        case["targeted_full_side_effects"]["introduced_collision_count"] for case in cases
                    ),
                    "targeted_introduced_collision_rate": (
                        sum(case["targeted_full_side_effects"]["introduced_collision_count"] for case in cases)
                        / total_side_effect_scenarios
                        if total_side_effect_scenarios
                        else 0.0
                    ),
                    "full_side_effect_scenarios_per_case": len(full_side_effect_holdout),
                    "immediate_holdout_scenarios_per_case": len(holdout),
                },
                "cases": cases,
            }
        )
    return sweep


def run_extended_evaluation(
    old_model: TinyMLP,
    new_model: TinyMLP,
    seeds: Iterable[int],
    *,
    fixed_units: tuple[int, ...],
    random_trials: int,
    seed: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    comparisons = compare_models(old_model, new_model, seeds)
    targets = [record for record in comparisons if record["is_target_regression"]]
    transfer_cases = []
    for case_index, comparison in enumerate(targets):
        targeted = evaluate_units(old_model, new_model, comparison, fixed_units)
        random_results = []
        for trial in range(random_trials):
            units = _random_units(
                new_model.hidden_dim,
                len(fixed_units),
                trial,
                seed=seed,
                case_index=case_index,
                channel=20,
            )
            random_results.append(evaluate_units(old_model, new_model, comparison, units))
        transfer_cases.append(
            {
                "comparison": comparison,
                "fixed_units": list(fixed_units),
                "targeted": targeted,
                "random_controls": {
                    "trial_count": random_trials,
                    "rescue_rate": _mean(result["completed_without_collision"] for result in random_results),
                    "max_probability_shift_toward_old": max(
                        result["probability_shift_toward_old"] for result in random_results
                    ),
                    "targeted_shift_exceeds_all_random": targeted["probability_shift_toward_old"]
                    > max(result["probability_shift_toward_old"] for result in random_results),
                    "trials": random_results,
                },
            }
        )
    summary = {
        "scenario_count": len(comparisons),
        "seeds": [int(record["seed"]) for record in comparisons],
        "old_collision_count": sum(record["old"]["collision"] for record in comparisons),
        "new_collision_count": sum(record["new"]["collision"] for record in comparisons),
        "target_regression_count": len(targets),
        "target_regression_seeds": [int(record["seed"]) for record in targets],
        "fixed_units_selected_only_on_original_cases": list(fixed_units),
        "fixed_unit_transfer_rescue_count": sum(
            case["targeted"]["completed_without_collision"] for case in transfer_cases
        ),
        "fixed_unit_transfer_rescue_rate": _mean(
            case["targeted"]["completed_without_collision"] for case in transfer_cases
        ),
        "mean_random_rescue_rate": _mean(case["random_controls"]["rescue_rate"] for case in transfer_cases),
        "fixed_unit_shift_exceeds_all_random_case_count": sum(
            case["random_controls"]["targeted_shift_exceeds_all_random"] for case in transfer_cases
        ),
        "random_trials_per_target": random_trials,
    }
    return comparisons, transfer_cases, summary


def run_perturbation_evaluation(
    old_model: TinyMLP,
    new_model: TinyMLP,
    targets: list[dict[str, Any]],
    *,
    replicates: int,
    position_std_m: float,
    speed_std_mps: float,
    seed: int,
    fixed_units: tuple[int, ...] | None = None,
) -> list[dict[str, Any]]:
    cases = []
    for case_index, comparison in enumerate(targets):
        original_step = int(comparison["first_divergence_step"])
        original_observation = np.asarray(
            comparison["new"]["trajectory"][original_step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        if fixed_units is None:
            units, _ = select_divergence_units(old_model, new_model, original_observation, 4)
        else:
            units = fixed_units
        replicates_record = []
        for replicate in range(replicates):
            perturbation = {
                "seed": seed + case_index * replicates + replicate,
                "position_std_m": position_std_m,
                "speed_std_mps": speed_std_mps,
            }
            old = rollout_policy(old_model, int(comparison["seed"]), initial_perturbation=perturbation)
            new = rollout_policy(new_model, int(comparison["seed"]), initial_perturbation=perturbation)
            patched = rollout_policy(
                new_model,
                int(comparison["seed"]),
                source_model=old_model,
                intervention={"step": original_step, "units": list(units)},
                initial_perturbation=perturbation,
            )
            is_target = old["completed"] and not old["collision"] and new["collision"]
            replicates_record.append(
                {
                    "replicate": replicate,
                    "perturbation": perturbation,
                    "vehicle_deltas": new["initial_perturbation"]["vehicle_deltas"],
                    "old": _compact_rollout(old),
                    "new": _compact_rollout(new),
                    "fixed_unit_intervention": _compact_rollout(patched),
                    "fixed_units": list(units),
                    "intervention_step": original_step,
                    "remains_target_regression": is_target,
                    "targeted_rescue_if_target": bool(
                        is_target and patched["completed"] and not patched["collision"]
                    ),
                }
            )
        retained = [record for record in replicates_record if record["remains_target_regression"]]
        cases.append(
            {
                "original_seed": int(comparison["seed"]),
                "original_fixed_units": list(units),
                "metrics": {
                    "replicate_count": len(replicates_record),
                    "target_regression_retained_count": len(retained),
                    "target_regression_retention_rate": len(retained) / len(replicates_record),
                    "targeted_rescue_among_retained_count": sum(
                        record["targeted_rescue_if_target"] for record in retained
                    ),
                    "targeted_rescue_among_retained_rate": _mean(
                        record["targeted_rescue_if_target"] for record in retained
                    ),
                },
                "replicates": replicates_record,
            }
        )
    return cases


def run_robustness_experiment(
    artifacts_dir: str | Path = "artifacts-highway",
    output_dir: str | Path = "artifacts-highway-robustness",
    *,
    patch_sizes: tuple[int, ...] = (1, 2, 4, 8),
    random_trials: int = 32,
    side_effect_limit: int = 8,
    extended_start: int = 250,
    extended_count: int = 50,
    extended_random_trials: int = 16,
    perturbation_replicates: int = 6,
    position_std_m: float = 1.0,
    speed_std_mps: float = 0.5,
    case_limit: int | None = None,
    seed: int = 1707,
) -> dict[str, Any]:
    if not patch_sizes or any(size < 1 for size in patch_sizes):
        raise ValueError("At least one positive patch size is required")
    if min(random_trials, side_effect_limit, extended_count, extended_random_trials, perturbation_replicates) < 1:
        raise ValueError("Trial, scenario and replicate counts must be positive")
    artifacts = Path(artifacts_dir)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    if any(size > new_model.hidden_dim for size in patch_sizes):
        raise ValueError("A patch size exceeds the model hidden dimension")
    original = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    targets = [record for record in original if record["is_target_regression"]]
    if case_limit is not None:
        targets = targets[:case_limit]
    if not targets:
        raise ValueError("No original target regression cases are available")
    holdout = [
        record
        for record in original
        if record["old"]["completed"]
        and not record["old"]["collision"]
        and record["new"]["completed"]
        and not record["new"]["collision"]
    ]
    full_side_effect_holdout = holdout[:side_effect_limit]

    sweep = run_patch_size_sweep(
        old_model,
        new_model,
        targets,
        holdout,
        full_side_effect_holdout,
        patch_sizes=patch_sizes,
        random_trials=random_trials,
        seed=seed,
    )
    _write_json(output / "patch_size_sweep.json", sweep)

    canonical_groups = []
    for comparison in targets:
        step = int(comparison["first_divergence_step"])
        observation = np.asarray(
            comparison["new"]["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        units, _ = select_divergence_units(old_model, new_model, observation, 4)
        canonical_groups.append(units)
    fixed_units = Counter(canonical_groups).most_common(1)[0][0]
    extended_seeds = range(extended_start, extended_start + extended_count)
    extended, transfer_cases, extended_summary = run_extended_evaluation(
        old_model,
        new_model,
        extended_seeds,
        fixed_units=fixed_units,
        random_trials=extended_random_trials,
        seed=seed,
    )
    _write_json(output / "extended_behavior.json", [_compact_comparison(record) for record in extended])
    _write_json(output / "extended_regression_cases.json", transfer_cases)

    perturbations = run_perturbation_evaluation(
        old_model,
        new_model,
        targets,
        replicates=perturbation_replicates,
        position_std_m=position_std_m,
        speed_std_mps=speed_std_mps,
        seed=seed + 5000,
    )
    _write_json(output / "perturbation_cases.json", perturbations)

    all_perturbed = [record for case in perturbations for record in case["replicates"]]
    retained = [record for record in all_perturbed if record["remains_target_regression"]]
    best_rescue = max(sweep, key=lambda row: row["metrics"]["targeted_rescue_rate"])
    lowest_side_effects = min(
        sweep,
        key=lambda row: row["metrics"]["mean_targeted_immediate_holdout_action_flip_rate"],
    )
    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "highway_env_mechanistic_intervention_robustness_v0_5",
        "source_artifacts": str(artifacts),
        "config": {
            "original_target_case_count": len(targets),
            "original_target_seeds": [int(record["seed"]) for record in targets],
            "patch_sizes": list(patch_sizes),
            "random_trials_per_case_and_size": random_trials,
            "immediate_holdout_scenarios": len(holdout),
            "full_side_effect_scenarios_per_case": len(full_side_effect_holdout),
            "extended_seed_start": extended_start,
            "extended_scenario_count": extended_count,
            "extended_random_trials_per_target": extended_random_trials,
            "perturbation_replicates_per_original_case": perturbation_replicates,
            "position_perturbation_std_m": position_std_m,
            "speed_perturbation_std_mps": speed_std_mps,
            "perturbation_scope": "independent longitudinal position and speed changes at reset, same for V1/V2/intervention",
            "seed": seed,
        },
        "patch_size_metrics": [
            {"patch_size": row["patch_size"], **row["metrics"]}
            for row in sweep
        ],
        "extended_behavior_and_fixed_unit_transfer": extended_summary,
        "perturbation_metrics": {
            "total_perturbed_scenarios": len(all_perturbed),
            "target_regression_retained_count": len(retained),
            "target_regression_retention_rate": len(retained) / len(all_perturbed),
            "targeted_rescue_among_retained_count": sum(
                record["targeted_rescue_if_target"] for record in retained
            ),
            "targeted_rescue_among_retained_rate": _mean(
                record["targeted_rescue_if_target"] for record in retained
            ),
        },
        "descriptive_comparisons": {
            "highest_targeted_rescue_patch_size": best_rescue["patch_size"],
            "lowest_immediate_side_effect_patch_size": lowest_side_effects["patch_size"],
            "note": "These are descriptive comparisons on a small case set, not a tuned or validated safety intervention.",
        },
        "interpretation": [
            "Patch-size controls have the same number of replaced units within each comparison.",
            "Extended transfer freezes the unit group selected on original cases before evaluating unseen seeds.",
            "Perturbation reuses the original fixed units and intervention step rather than reselecting favorable units.",
            "No-op decisions exactly reuse deterministic baseline outcomes; changed decisions are fully resimulated.",
        ],
        "limitations": [
            "The original unit-selection cases are also used for patch-size comparisons, so those results remain exploratory.",
            "Small Gaussian perturbations are not a formal coverage or safety guarantee.",
            "Behavior-sequence changes and immediate action flips are distinct side-effect measures.",
            "All results remain specific to a tiny behavior-cloned policy in simplified highway-env merge scenarios.",
        ],
    }
    _write_json(output / "robustness_summary.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run v0.5 highway-env robustness checks")
    parser.add_argument("--artifacts", default="artifacts-highway")
    parser.add_argument("--output-dir", default="artifacts-highway-robustness")
    parser.add_argument("--random-trials", type=int, default=32)
    parser.add_argument("--side-effect-limit", type=int, default=8)
    parser.add_argument("--extended-start", type=int, default=250)
    parser.add_argument("--extended-count", type=int, default=50)
    parser.add_argument("--extended-random-trials", type=int, default=16)
    parser.add_argument("--perturbation-replicates", type=int, default=6)
    args = parser.parse_args()
    summary = run_robustness_experiment(
        args.artifacts,
        args.output_dir,
        random_trials=args.random_trials,
        side_effect_limit=args.side_effect_limit,
        extended_start=args.extended_start,
        extended_count=args.extended_count,
        extended_random_trials=args.extended_random_trials,
        perturbation_replicates=args.perturbation_replicates,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
