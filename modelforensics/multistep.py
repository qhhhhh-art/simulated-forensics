"""Deterministic multi-step synthetic merge rollouts and activation patching.

The dynamics are intentionally small and transparent. They extend the pipeline
validator; they are not a driving simulator or a real-world safety benchmark.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .model import TinyMLP
from .scenarios import Scenario


def scenario_from_dict(value: dict[str, Any]) -> Scenario:
    """Rebuild a scenario from the JSON representation used by the pipeline."""
    return Scenario(
        scenario_id=value["scenario_id"],
        gap_m=float(value["gap_m"]),
        ego_speed_mps=float(value["ego_speed_mps"]),
        rear_speed_mps=float(value["rear_speed_mps"]),
        seed=int(value["seed"]),
    )


def patched_merge_probability(
    model: TinyMLP,
    source_model: TinyMLP,
    features: np.ndarray,
    units: list[int] | tuple[int, ...],
) -> float:
    """Replace selected h2 units with source activations for one forward pass."""
    if not units:
        raise ValueError("At least one h2 unit must be selected")
    if model.hidden_dim != source_model.hidden_dim:
        raise ValueError("Patched models must have the same hidden dimension")
    if any(unit < 0 or unit >= model.hidden_dim for unit in units):
        raise ValueError("Patch unit index is out of range")

    cache = model._forward(features)
    source_cache = source_model._forward(features)
    h2 = cache["h2"].copy()
    h2[:, list(units)] = source_cache["h2"][:, list(units)]
    logits = h2 @ model.W3 + model.b3
    return float(model._sigmoid(logits).reshape(-1)[0])


def _wait_update(state: Scenario, step: int) -> Scenario:
    """Resolve the current conflict and expose a later, simpler merge opportunity."""
    next_ego = max(8.0, state.ego_speed_mps - 1.5)
    next_rear = max(10.0, state.rear_speed_mps - 2.5)
    next_gap = state.gap_m + 8.0 + max(state.ego_speed_mps - next_rear, 0.0) * 0.5
    return Scenario(
        scenario_id=state.scenario_id,
        gap_m=float(next_gap),
        ego_speed_mps=float(next_ego),
        rear_speed_mps=float(next_rear),
        seed=state.seed + step + 1,
    )


def rollout(
    model: TinyMLP,
    initial: Scenario,
    *,
    horizon: int = 6,
    source_model: TinyMLP | None = None,
    intervention: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run a collision-focused episode with an optional one-step h2 patch.

    intervention has keys ``step`` and ``units``. The patch is applied only at
    that decision step; subsequent states evolve from the patched action.
    """
    if horizon < 1:
        raise ValueError("horizon must be positive")
    if intervention is not None and source_model is None:
        raise ValueError("An intervention requires a source model")

    state = initial
    trajectory: list[dict[str, Any]] = []
    outcome = "safe_wait"
    for step in range(horizon):
        features = state.features()
        base_probability = float(model.predict_proba(features)[0])
        probability = base_probability
        applied = bool(intervention is not None and int(intervention["step"]) == step)
        if applied:
            probability = patched_merge_probability(
                model,
                source_model,
                features,
                tuple(int(unit) for unit in intervention["units"]),
            )
        action = "merge" if probability >= 0.5 else "wait"
        record = {
            "step": step,
            "decision_time_s": float(step),
            "state": state.to_dict(),
            "base_merge_probability": base_probability,
            "merge_probability": probability,
            "action": action,
            "intervention_applied": applied,
        }
        trajectory.append(record)

        if action == "merge":
            outcome = "safe_merge" if state.merge_is_safe else "collision"
            break
        state = _wait_update(state, step)

    return {
        "scenario_id": initial.scenario_id,
        "outcome": outcome,
        "collision": outcome == "collision",
        "steps": len(trajectory),
        "actions": [record["action"] for record in trajectory],
        "trajectory": trajectory,
    }


def first_divergence_step(old: dict[str, Any], new: dict[str, Any]) -> int | None:
    """Return the first step where the two policies choose different actions."""
    old_actions = old["actions"]
    new_actions = new["actions"]
    for step, (old_action, new_action) in enumerate(zip(old_actions, new_actions)):
        if old_action != new_action:
            return step
    if len(old_actions) != len(new_actions):
        return min(len(old_actions), len(new_actions))
    return None


def compare_rollouts(
    old_model: TinyMLP,
    new_model: TinyMLP,
    scenario: Scenario,
    *,
    horizon: int = 6,
) -> dict[str, Any]:
    old = rollout(old_model, scenario, horizon=horizon)
    new = rollout(new_model, scenario, horizon=horizon)
    return {
        "scenario": scenario.to_dict(),
        "old": old,
        "new": new,
        "first_divergence_step": first_divergence_step(old, new),
        "is_target_regression": not old["collision"] and new["collision"],
    }
