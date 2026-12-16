"""Export verified v0.5 highway-env evidence for the static diagnostic workbench."""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np

from .model import TinyMLP
from .robustness import evaluate_units


def _pack_rollout(result: dict[str, Any]) -> dict[str, Any]:
    steps = []
    for record in result["trajectory"]:
        steps.append(
            {
                "step": int(record["step"]),
                "time_s": float(record["decision_time_s"]),
                "p": float(record["proceed_probability"]),
                "action": record["action"],
                "observation": [
                    [float(value) for value in row]
                    for row in record["observation"]["raw_observation"]
                ],
                "intervened": "intervention" in record,
            }
        )
    return {
        "seed": int(result["seed"]),
        "outcome": result["outcome"],
        "collision": bool(result["collision"]),
        "completed": bool(result["completed"]),
        "steps": steps,
        "final_ego_x_m": float(result["final_ego_x_m"]),
    }


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_workbench_data(data: dict[str, Any]) -> None:
    cases = data["cases"]
    if len(cases) != 11:
        raise ValueError("The workbench must contain six original and five extended cases")
    if sum(case["source"] == "original" for case in cases) != 6:
        raise ValueError("Original case count mismatch")
    if sum(case["source"] == "extended" for case in cases) != 5:
        raise ValueError("Extended case count mismatch")
    for case in cases:
        old = case["old"]
        new = case["new"]
        patched = case["patched"]
        if not old["completed"] or old["collision"] or not new["collision"]:
            raise ValueError(f"Case {case['seed']} is not a verified target regression")
        if not patched["completed"] or patched["collision"]:
            raise ValueError(f"Case {case['seed']} lacks a safe unit-1 intervention")
        if len(case["unit_results"]) != 24:
            raise ValueError(f"Case {case['seed']} lacks exhaustive single-unit controls")
        step = case["first_divergence_step"]
        old_observation = np.asarray(old["steps"][step]["observation"], dtype=np.float64)
        new_observation = np.asarray(new["steps"][step]["observation"], dtype=np.float64)
        if not np.allclose(old_observation, new_observation, rtol=0.0, atol=1e-10):
            raise ValueError(f"Case {case['seed']} divergence observations differ")


def build_workbench_data(
    artifacts_dir: str | Path = "artifacts-highway",
    robustness_dir: str | Path = "artifacts-highway-robustness",
) -> dict[str, Any]:
    artifacts = Path(artifacts_dir)
    robustness = Path(robustness_dir)
    old_model = TinyMLP.load(artifacts / "old_model.npz")
    new_model = TinyMLP.load(artifacts / "new_model.npz")
    original = json.loads((artifacts / "comparison.json").read_text(encoding="utf-8"))
    original_targets = [record for record in original if record["is_target_regression"]]
    extended_records = json.loads(
        (robustness / "extended_regression_cases.json").read_text(encoding="utf-8")
    )
    extended_targets = [record["comparison"] for record in extended_records]
    original_units = json.loads((robustness / "single_unit_exhaustive.json").read_text(encoding="utf-8"))
    extended_units = json.loads((robustness / "single_unit_extended.json").read_text(encoding="utf-8"))
    unit_records = {
        (("original" if index < len(original_units) else "extended"), int(record["seed"])): record
        for index, record in enumerate(original_units + extended_units)
    }
    perturbation_records = json.loads(
        (robustness / "single_unit_perturbations.json").read_text(encoding="utf-8")
    )
    perturbations = {int(record["original_seed"]): record["metrics"] for record in perturbation_records}
    robustness_summary = json.loads((robustness / "robustness_summary.json").read_text(encoding="utf-8"))
    unit_summary = json.loads((robustness / "single_unit_summary.json").read_text(encoding="utf-8"))

    cases = []
    for source, comparisons in [("original", original_targets), ("extended", extended_targets)]:
        for comparison in comparisons:
            seed = int(comparison["seed"])
            unit_record = unit_records[(source, seed)]
            intervention = evaluate_units(
                old_model,
                new_model,
                comparison,
                (1,),
                include_trajectory=True,
            )
            if not intervention["completed_without_collision"]:
                raise ValueError(f"Frozen unit-1 intervention failed for case {seed}")
            cases.append(
                {
                    "id": f"{source}-{seed}",
                    "seed": seed,
                    "source": source,
                    "source_label": "原机制选择集" if source == "original" else "独立迁移集",
                    "first_divergence_step": int(comparison["first_divergence_step"]),
                    "targeted_unit": 1,
                    "targeted_shift_rank": int(unit_record["targeted_shift_rank"]),
                    "targeted_shift_strictly_largest": bool(unit_record["targeted_shift_strictly_largest"]),
                    "other_unit_mean_rescue_rate": float(unit_record["other_unit_mean_rescue_rate"]),
                    "old": _pack_rollout(comparison["old"]),
                    "new": _pack_rollout(comparison["new"]),
                    "patched": _pack_rollout(intervention["trajectory"]),
                    "intervention": {
                        "layer": "h2",
                        "units": [1],
                        "step": int(comparison["first_divergence_step"]),
                        "probability_shift_toward_old": float(intervention["probability_shift_toward_old"]),
                        "patched_probability": float(intervention["patched_probability"]),
                    },
                    "unit_results": unit_record["all_unit_results"],
                    "perturbation": perturbations.get(seed),
                }
            )
    data = {
        "meta": {
            "project": "模鉴 · ModelForensics",
            "version": "0.6.0-workbench",
            "generated_on": date.today().isoformat(),
            "environment": "highway-env 1.12.2 / merge-v1",
            "visualization_notice": "车辆画面为依据真实运动学观测绘制的俯视示意图，不是 highway-env 原生渲染。",
            "selection_notice": "单元 1 仅在原 6 个案例上选择；新增 5 个案例冻结该单元进行迁移评估。",
            "sources": {
                "artifacts-highway/old_model.npz": _sha256(artifacts / "old_model.npz"),
                "artifacts-highway/new_model.npz": _sha256(artifacts / "new_model.npz"),
                "artifacts-highway-robustness/robustness_summary.json": _sha256(
                    robustness / "robustness_summary.json"
                ),
                "artifacts-highway-robustness/single_unit_summary.json": _sha256(
                    robustness / "single_unit_summary.json"
                ),
            },
        },
        "summary": {
            "original_case_count": len(original_targets),
            "extended_case_count": len(extended_targets),
            "total_case_count": len(cases),
            "patch_size_metrics": robustness_summary["patch_size_metrics"],
            "extended_behavior": robustness_summary["extended_behavior_and_fixed_unit_transfer"],
            "original_single_unit": unit_summary["original_exhaustive_single_unit"],
            "extended_single_unit": unit_summary["extended_fixed_unit_1_with_exhaustive_controls"],
            "perturbation": unit_summary["perturbation_fixed_unit_1"],
        },
        "cases": cases,
    }
    validate_workbench_data(data)
    return data


def export_workbench_data(
    artifacts_dir: str | Path = "artifacts-highway",
    robustness_dir: str | Path = "artifacts-highway-robustness",
    output_path: str | Path = "workbench/data/workbench_data.js",
) -> dict[str, Any]:
    data = build_workbench_data(artifacts_dir, robustness_dir)
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    output.write_text(
        "/* Generated from verified ModelForensics v0.5 artifacts. Do not edit by hand. */\n"
        f"window.MODELFORENSICS_DATA = {payload};\n",
        encoding="utf-8",
    )
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description="Export real v0.5 evidence for the workbench")
    parser.add_argument("--artifacts", default="artifacts-highway")
    parser.add_argument("--robustness-dir", default="artifacts-highway-robustness")
    parser.add_argument("--output", default="workbench/data/workbench_data.js")
    args = parser.parse_args()
    data = export_workbench_data(args.artifacts, args.robustness_dir, args.output)
    print(json.dumps({"case_count": len(data["cases"]), "output": args.output}, ensure_ascii=False))


if __name__ == "__main__":
    main()
