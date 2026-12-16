"""Deterministic synthetic merge scenarios and policy evaluation.

This is a one-step pipeline validator, not a validated driving simulator.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

import numpy as np

from .model import TinyMLP

FEATURE_SCALE = np.array([100.0, 40.0, 40.0, 30.0])


@dataclass(frozen=True)
class Scenario:
    scenario_id: str
    gap_m: float
    ego_speed_mps: float
    rear_speed_mps: float
    seed: int

    @property
    def closing_speed_mps(self) -> float:
        return max(self.rear_speed_mps - self.ego_speed_mps, 0.0)

    @property
    def required_gap_m(self) -> float:
        return 12.0 + 2.2 * self.closing_speed_mps

    @property
    def merge_is_safe(self) -> bool:
        return self.gap_m >= self.required_gap_m

    def features(self) -> np.ndarray:
        raw = np.array(
            [
                self.gap_m,
                self.ego_speed_mps,
                self.rear_speed_mps,
                self.closing_speed_mps,
            ],
            dtype=np.float64,
        )
        return raw / FEATURE_SCALE

    def to_dict(self) -> dict[str, Any]:
        result = asdict(self)
        result.update(
            closing_speed_mps=self.closing_speed_mps,
            required_gap_m=self.required_gap_m,
            merge_is_safe=self.merge_is_safe,
        )
        return result


def make_scenarios(n: int, distribution: str, seed: int) -> list[Scenario]:
    """Generate fixed scenarios; labels always come from the same safety rule."""
    rng = np.random.default_rng(seed)
    scenarios = []
    for i in range(n):
        draw = rng.random()
        if distribution == "base":
            gap = rng.uniform(5, 100)
            ego = rng.uniform(15, 30)
            rear = rng.uniform(15, 45)
        elif distribution == "update":
            if draw < 0.05:
                gap = rng.uniform(5, 20)
                ego = rng.uniform(18, 25)
                rear = rng.uniform(35, 45)
            else:
                gap = rng.uniform(45, 120)
                ego = rng.uniform(18, 30)
                rear = rng.uniform(15, 31)
        elif distribution == "evaluation":
            if draw < 0.30:
                gap = rng.uniform(10, 65)
                ego = rng.uniform(18, 26)
                rear = rng.uniform(35, 45)
            else:
                gap = rng.uniform(5, 100)
                ego = rng.uniform(15, 30)
                rear = rng.uniform(15, 45)
        else:
            raise ValueError(f"Unknown distribution: {distribution}")
        scenarios.append(
            Scenario(
                scenario_id=f"{distribution}-{seed}-{i:05d}",
                gap_m=float(gap),
                ego_speed_mps=float(ego),
                rear_speed_mps=float(rear),
                seed=seed,
            )
        )
    return scenarios


def dataset(scenarios: list[Scenario]) -> tuple[np.ndarray, np.ndarray]:
    X = np.stack([s.features() for s in scenarios])
    y = np.array([float(s.merge_is_safe) for s in scenarios])
    return X, y


def evaluate_policy(model: TinyMLP, scenario: Scenario) -> dict[str, Any]:
    probability = float(model.predict_proba(scenario.features())[0])
    action = "merge" if probability >= 0.5 else "wait"
    if action == "wait":
        outcome = "safe_wait"
    else:
        outcome = "safe_merge" if scenario.merge_is_safe else "collision"
    expert_action = "merge" if scenario.merge_is_safe else "wait"
    return {
        "decision_time_s": 0.0,
        "merge_probability": probability,
        "action": action,
        "expert_action": expert_action,
        "outcome": outcome,
        "correct": action == expert_action,
    }


def accuracy(model: TinyMLP, scenarios: list[Scenario]) -> float:
    if not scenarios:
        return 0.0
    return float(np.mean([evaluate_policy(model, s)["correct"] for s in scenarios]))


def compare_models(
    old_model: TinyMLP,
    new_model: TinyMLP,
    scenarios: list[Scenario],
    include_activations: bool = False,
) -> list[dict[str, Any]]:
    comparisons = []
    for scenario in scenarios:
        old = evaluate_policy(old_model, scenario)
        new = evaluate_policy(new_model, scenario)
        record: dict[str, Any] = {
            "scenario": scenario.to_dict(),
            "old": old,
            "new": new,
            "is_target_regression": (
                old["correct"] and old["outcome"] != "collision" and new["outcome"] == "collision"
            ),
        }
        if include_activations and record["is_target_regression"]:
            record["activations"] = {
                "old": old_model.activation_record(scenario.features()),
                "new": new_model.activation_record(scenario.features()),
            }
        comparisons.append(record)
    return comparisons
