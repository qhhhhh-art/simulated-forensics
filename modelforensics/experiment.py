"""Train V1, continue training into V2, and save reproducible regressions."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from .model import TinyMLP
from .scenarios import accuracy, compare_models, dataset, make_scenarios


def _write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def run_experiment(
    output_dir: str | Path = "artifacts",
    *,
    seed: int = 7,
    train_size: int = 6000,
    test_size: int = 500,
    old_epochs: int = 300,
    update_epochs: int = 100,
    learning_rate: float = 0.01,
    update_learning_rate: float = 0.01,
    batch_size: int = 256,
) -> dict[str, Any]:
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)

    train_scenarios = make_scenarios(train_size, "base", seed + 10)
    update_scenarios = make_scenarios(train_size // 2, "update", seed + 20)
    update_eval = make_scenarios(max(100, test_size // 2), "update", seed + 30)
    evaluation = make_scenarios(test_size, "evaluation", seed + 40)

    X_train, y_train = dataset(train_scenarios)
    X_update, y_update = dataset(update_scenarios)

    old_model = TinyMLP(seed=seed)
    old_history = old_model.fit(
        X_train,
        y_train,
        epochs=old_epochs,
        learning_rate=learning_rate,
        batch_size=batch_size,
        seed=seed + 1,
    )
    old_path = output / "old_model.npz"
    old_model.save(old_path)

    new_model = TinyMLP.load(old_path)
    update_history = new_model.fit(
        X_update,
        y_update,
        epochs=update_epochs,
        learning_rate=update_learning_rate,
        batch_size=batch_size,
        seed=seed + 2,
    )
    new_path = output / "new_model.npz"
    new_model.save(new_path)

    comparisons = compare_models(old_model, new_model, evaluation, include_activations=True)
    regressions = [r for r in comparisons if r["is_target_regression"]]

    reloaded_old = TinyMLP.load(old_path)
    reloaded_new = TinyMLP.load(new_path)
    verified_replays = 0
    for case in regressions[:20]:
        scenario_id = case["scenario"]["scenario_id"]
        scenario = next(s for s in evaluation if s.scenario_id == scenario_id)
        replay = compare_models(reloaded_old, reloaded_new, [scenario])[0]
        expected = (case["old"]["action"], case["old"]["outcome"], case["new"]["action"], case["new"]["outcome"])
        observed = (replay["old"]["action"], replay["old"]["outcome"], replay["new"]["action"], replay["new"]["outcome"])
        if replay["is_target_regression"] and observed == expected:
            verified_replays += 1

    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "synthetic_one_step_merge_pipeline_validation",
        "seed": seed,
        "config": {
            "train_size": train_size,
            "update_size": len(update_scenarios),
            "test_size": test_size,
            "old_epochs": old_epochs,
            "update_epochs": update_epochs,
            "learning_rate": learning_rate,
            "update_learning_rate": update_learning_rate,
            "batch_size": batch_size,
        },
        "metrics": {
            "old_base_accuracy": accuracy(old_model, evaluation),
            "new_base_accuracy": accuracy(new_model, evaluation),
            "old_update_accuracy": accuracy(old_model, update_eval),
            "new_update_accuracy": accuracy(new_model, update_eval),
            "old_collision_count": sum(r["old"]["outcome"] == "collision" for r in comparisons),
            "new_collision_count": sum(r["new"]["outcome"] == "collision" for r in comparisons),
            "target_regression_count": len(regressions),
            "verified_replay_count": verified_replays,
        },
        "training": {
            "old_initial_loss": old_history[0],
            "old_final_loss": old_history[-1],
            "update_initial_loss": update_history[0],
            "update_final_loss": update_history[-1],
        },
        "limitations": [
            "Synthetic one-step merge decisions, not full vehicle dynamics.",
            "The safety rule is explicit and is not real-world safety certification.",
            "A saved regression is pipeline evidence, not yet a mechanistic causal explanation.",
        ],
    }

    _write_json(output / "summary.json", summary)
    _write_json(output / "comparison.json", comparisons)
    _write_json(output / "regression_cases.json", regressions)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run ModelForensics pipeline validation")
    parser.add_argument("--output-dir", default="artifacts")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--train-size", type=int, default=6000)
    parser.add_argument("--test-size", type=int, default=500)
    parser.add_argument("--old-epochs", type=int, default=300)
    parser.add_argument("--update-epochs", type=int, default=100)
    parser.add_argument("--quick", action="store_true", help="Run a small pipeline smoke test")
    args = parser.parse_args()

    kwargs = vars(args)
    quick = kwargs.pop("quick")
    if quick:
        kwargs.update(train_size=1500, test_size=200, old_epochs=100, update_epochs=50)
    summary = run_experiment(**kwargs)
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    if summary["metrics"]["target_regression_count"] == 0:
        print("No qualifying regression found. Results were saved; no case was fabricated.")
    else:
        print(f"Saved {summary['metrics']['target_regression_count']} reproducible candidates.")


if __name__ == "__main__":
    main()
