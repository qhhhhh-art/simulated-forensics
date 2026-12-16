"""Highway-env merge regression experiment using readable NumPy policies.

V1 learns from mixed merge interactions. V2 continues training only on
free-flow observations from the same simulator, which tests catastrophic
forgetting without manually corrupting model weights.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Iterable

import gymnasium as gym
import highway_env  # noqa: F401  # Registers highway-v1, merge-v1, etc.
import numpy as np

from .model import TinyMLP

ENV_ID = "merge-v1"
ACTION_IDLE = 1
ACTION_SLOWER = 4
OBSERVATION_SCALE = np.array([1.0, 200.0, 20.0, 40.0, 40.0], dtype=np.float64)


def environment_config() -> dict[str, Any]:
    """Return a fresh raw-observation config for the standard merge scenario."""
    return {
        "duration": 40,
        "policy_frequency": 1,
        "observation": {
            "type": "Kinematics",
            "vehicles_count": 6,
            "normalize": False,
            "absolute": True,
            "see_behind": True,
            "include_obstacles": False,
        },
    }


def make_environment():
    return gym.make(ENV_ID, render_mode=None, config=environment_config())


def perturb_initial_state(
    env,
    *,
    seed: int,
    position_std_m: float,
    speed_std_mps: float,
) -> list[dict[str, Any]]:
    """Apply small, deterministic longitudinal position and speed perturbations."""
    if position_std_m < 0 or speed_std_mps < 0:
        raise ValueError("Perturbation standard deviations must be non-negative")
    rng = np.random.default_rng(seed)
    records = []
    for index, vehicle in enumerate(env.unwrapped.road.vehicles):
        delta_x = float(rng.normal(0.0, position_std_m))
        delta_speed = float(rng.normal(0.0, speed_std_mps))
        vehicle.position[0] += delta_x
        vehicle.speed = float(np.clip(vehicle.speed + delta_speed, 0.0, 40.0))
        records.append(
            {
                "road_vehicle_index": index,
                "is_ego": vehicle is env.unwrapped.vehicle,
                "delta_x_m": delta_x,
                "delta_speed_mps": delta_speed,
            }
        )
    return records


def flatten_observation(observation: np.ndarray) -> np.ndarray:
    """Scale raw kinematic values while preserving a fixed 6x5 layout."""
    array = np.asarray(observation, dtype=np.float64)
    if array.shape != (6, 5):
        raise ValueError(f"Expected a 6x5 kinematic observation, got {array.shape}")
    return (array / OBSERVATION_SCALE).reshape(-1)


def reference_action(observation: np.ndarray) -> int:
    """A transparent safety heuristic used as behavior-cloning supervision.

    This is a teacher heuristic, not ground-truth safety certification.
    """
    obs = np.asarray(observation, dtype=np.float64)
    ego = obs[0]
    for vehicle in obs[1:]:
        if vehicle[0] < 0.5:
            continue
        dx = float(vehicle[1] - ego[1])
        dy = float(vehicle[2] - ego[2])
        relative_speed = float(ego[3] - vehicle[3])
        if 0 < dx < 35 + 2 * max(relative_speed, 0) and abs(dy) < 3:
            return ACTION_SLOWER
        if 2 < dy < 12 and -10 < dx < 100 and relative_speed > 2:
            return ACTION_SLOWER
    return ACTION_IDLE


def collect_reference_dataset(
    seeds: Iterable[int],
    *,
    free_flow_only: bool = False,
    max_steps: int = 60,
) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Collect observations from teacher-driven highway-env episodes."""
    features: list[np.ndarray] = []
    labels: list[float] = []
    teacher_collisions = 0
    episode_count = 0
    for seed in seeds:
        env = make_environment()
        try:
            observation, _ = env.reset(seed=int(seed))
            done = False
            steps = 0
            while not done and steps < max_steps:
                action = reference_action(observation)
                if not free_flow_only or action == ACTION_IDLE:
                    features.append(flatten_observation(observation))
                    labels.append(float(action == ACTION_IDLE))
                observation, _, terminated, truncated, _ = env.step(action)
                done = terminated or truncated
                steps += 1
            teacher_collisions += int(env.unwrapped.vehicle.crashed)
            episode_count += 1
        finally:
            env.close()
    if not features:
        raise ValueError("The requested highway-env dataset is empty")
    metadata = {
        "episode_count": episode_count,
        "sample_count": len(features),
        "free_flow_only": free_flow_only,
        "proceed_label_fraction": float(np.mean(labels)),
        "teacher_collision_count": teacher_collisions,
    }
    return np.stack(features), np.array(labels, dtype=np.float64), metadata


def _raw_observation_record(observation: np.ndarray) -> dict[str, Any]:
    obs = np.asarray(observation, dtype=np.float64)
    ego = obs[0]
    nearby = []
    for vehicle in obs[1:]:
        if vehicle[0] < 0.5:
            continue
        nearby.append(
            {
                "x_m": float(vehicle[1]),
                "y_m": float(vehicle[2]),
                "vx_mps": float(vehicle[3]),
                "vy_mps": float(vehicle[4]),
                "dx_from_ego_m": float(vehicle[1] - ego[1]),
                "dy_from_ego_m": float(vehicle[2] - ego[2]),
            }
        )
    return {
        "ego": {
            "x_m": float(ego[1]),
            "y_m": float(ego[2]),
            "vx_mps": float(ego[3]),
            "vy_mps": float(ego[4]),
        },
        "nearby_vehicles": nearby,
        "raw_observation": obs.tolist(),
    }


def patched_policy_output(
    model: TinyMLP,
    source_model: TinyMLP,
    observation: np.ndarray,
    units: Iterable[int],
) -> tuple[float, dict[str, Any]]:
    """Replace selected new-model h2 units with old-model values on one input."""
    unit_array = np.asarray(list(units), dtype=int)
    if unit_array.ndim != 1 or len(unit_array) == 0:
        raise ValueError("At least one hidden unit is required")
    if len(set(unit_array.tolist())) != len(unit_array):
        raise ValueError("Patched hidden units must be unique")
    if np.any(unit_array < 0) or np.any(unit_array >= model.hidden_dim):
        raise ValueError("Patched hidden unit is outside the model hidden dimension")
    features = flatten_observation(observation)
    new_cache = model._forward(features)
    old_cache = source_model._forward(features)
    patched_h2 = new_cache["h2"].copy()
    patched_h2[0, unit_array] = old_cache["h2"][0, unit_array]
    patched_logit = patched_h2 @ model.W3 + model.b3
    probability = float(model._sigmoid(patched_logit)[0, 0])
    record = {
        "layer": "h2",
        "units": unit_array.tolist(),
        "baseline_proceed_probability": float(model._sigmoid(new_cache["logits"])[0, 0]),
        "patched_proceed_probability": probability,
        "source_proceed_probability": float(source_model._sigmoid(old_cache["logits"])[0, 0]),
        "activation_delta_old_minus_new": (old_cache["h2"][0, unit_array] - new_cache["h2"][0, unit_array]).tolist(),
    }
    return probability, record


def ablated_policy_output(
    model: TinyMLP,
    observation: np.ndarray,
    units: Iterable[int],
) -> tuple[float, dict[str, Any]]:
    """Temporarily set selected h2 activations to zero for one input only."""
    unit_array = np.asarray(list(units), dtype=int)
    if unit_array.ndim != 1 or len(unit_array) == 0:
        raise ValueError("At least one hidden unit is required")
    if len(set(unit_array.tolist())) != len(unit_array):
        raise ValueError("Ablated hidden units must be unique")
    if np.any(unit_array < 0) or np.any(unit_array >= model.hidden_dim):
        raise ValueError("Ablated hidden unit is outside the model hidden dimension")
    cache = model._forward(flatten_observation(observation))
    ablated_h2 = cache["h2"].copy()
    original = ablated_h2[0, unit_array].copy()
    ablated_h2[0, unit_array] = 0.0
    logit = ablated_h2 @ model.W3 + model.b3
    probability = float(model._sigmoid(logit)[0, 0])
    return probability, {
        "layer": "h2",
        "mode": "zero_ablation",
        "units": unit_array.tolist(),
        "baseline_proceed_probability": float(model._sigmoid(cache["logits"])[0, 0]),
        "ablated_proceed_probability": probability,
        "original_activations": original.tolist(),
        "scope": "one temporary activation intervention; model parameters are unchanged",
    }


def rollout_policy(
    model: TinyMLP,
    seed: int,
    *,
    max_steps: int = 60,
    source_model: TinyMLP | None = None,
    intervention: dict[str, Any] | None = None,
    initial_perturbation: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run one deterministic episode, optionally patching h2 at one step."""
    env = make_environment()
    trajectory: list[dict[str, Any]] = []
    perturbation_record = None
    try:
        observation, _ = env.reset(seed=int(seed))
        if initial_perturbation is not None:
            perturbation_record = perturb_initial_state(
                env,
                seed=int(initial_perturbation["seed"]),
                position_std_m=float(initial_perturbation["position_std_m"]),
                speed_std_mps=float(initial_perturbation["speed_std_mps"]),
            )
            observation = env.unwrapped.observation_type.observe()
        done = False
        steps = 0
        while not done and steps < max_steps:
            probability = float(model.predict_proba(flatten_observation(observation))[0])
            patch_record = None
            if intervention is not None and steps == int(intervention["step"]):
                mode = str(intervention.get("mode", "patch"))
                if mode == "patch":
                    if source_model is None:
                        raise ValueError("source_model is required for an activation intervention")
                    probability, patch_record = patched_policy_output(
                        model,
                        source_model,
                        observation,
                        intervention["units"],
                    )
                elif mode == "zero":
                    probability, patch_record = ablated_policy_output(
                        model,
                        observation,
                        intervention["units"],
                    )
                else:
                    raise ValueError(f"Unsupported intervention mode: {mode}")
            action = ACTION_IDLE if probability >= 0.5 else ACTION_SLOWER
            record = {
                "step": steps,
                "decision_time_s": float(steps / env.unwrapped.config["policy_frequency"]),
                "proceed_probability": probability,
                "action_id": action,
                "action": "proceed" if action == ACTION_IDLE else "slow_down",
                "observation": _raw_observation_record(observation),
            }
            if patch_record is not None:
                record["intervention"] = patch_record
            trajectory.append(record)
            observation, reward, terminated, truncated, info = env.step(action)
            done = terminated or truncated
            steps += 1
        crashed = bool(env.unwrapped.vehicle.crashed)
        outcome = "collision" if crashed else ("completed" if done else "max_steps")
        result = {
            "seed": int(seed),
            "outcome": outcome,
            "collision": crashed,
            "completed": outcome == "completed",
            "steps": len(trajectory),
            "actions": [record["action"] for record in trajectory],
            "final_ego_x_m": float(env.unwrapped.vehicle.position[0]),
            "trajectory": trajectory,
        }
        if intervention is not None:
            result["intervention_schedule"] = {
                "step": int(intervention["step"]),
                "units": list(intervention["units"]),
                "mode": str(intervention.get("mode", "patch")),
                "scope": "single h2 intervention, then unmodified target-policy rollout",
            }
        if initial_perturbation is not None:
            result["initial_perturbation"] = {
                "config": dict(initial_perturbation),
                "vehicle_deltas": perturbation_record,
            }
        return result
    finally:
        env.close()


def _first_divergence(old: dict[str, Any], new: dict[str, Any]) -> int | None:
    for step, (old_action, new_action) in enumerate(zip(old["actions"], new["actions"])):
        if old_action != new_action:
            return step
    if len(old["actions"]) != len(new["actions"]):
        return min(len(old["actions"]), len(new["actions"]))
    return None


def compare_models(
    old_model: TinyMLP,
    new_model: TinyMLP,
    seeds: Iterable[int],
) -> list[dict[str, Any]]:
    comparisons = []
    for seed in seeds:
        old = rollout_policy(old_model, int(seed))
        new = rollout_policy(new_model, int(seed))
        comparisons.append(
            {
                "seed": int(seed),
                "old": old,
                "new": new,
                "first_divergence_step": _first_divergence(old, new),
                "is_target_regression": old["completed"] and not old["collision"] and new["collision"],
            }
        )
    return comparisons


def _write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def _proceed_accuracy(model: TinyMLP, X: np.ndarray, y: np.ndarray) -> float:
    predictions = model.predict_proba(X) >= 0.5
    return float(np.mean(predictions == (y >= 0.5)))


def run_highway_experiment(
    output_dir: str | Path = "artifacts-highway",
    *,
    seed: int = 7,
    train_episodes: int = 30,
    update_episodes: int = 30,
    test_episodes: int = 50,
    old_epochs: int = 100,
    update_epochs: int = 2,
    learning_rate: float = 0.01,
    update_learning_rate: float = 0.005,
) -> dict[str, Any]:
    if min(train_episodes, update_episodes, test_episodes, old_epochs, update_epochs) < 1:
        raise ValueError("Episode and epoch counts must be positive")
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)

    train_seeds = list(range(seed - 7, seed - 7 + train_episodes))
    update_seeds = list(range(100, 100 + update_episodes))
    test_seeds = list(range(200, 200 + test_episodes))
    X_train, y_train, train_metadata = collect_reference_dataset(train_seeds)
    X_update, y_update, update_metadata = collect_reference_dataset(update_seeds, free_flow_only=True)

    old_model = TinyMLP(input_dim=30, hidden_dim=24, seed=seed)
    old_history = old_model.fit(
        X_train,
        y_train,
        epochs=old_epochs,
        learning_rate=learning_rate,
        batch_size=128,
        seed=seed + 1,
    )
    old_path = output / "old_model.npz"
    old_model.save(old_path)

    # V2 is obtained only by continued training; no weights are manually edited.
    new_model = TinyMLP.load(old_path)
    update_history = new_model.fit(
        X_update,
        y_update,
        epochs=update_epochs,
        learning_rate=update_learning_rate,
        batch_size=64,
        seed=seed + 2,
    )
    new_path = output / "new_model.npz"
    new_model.save(new_path)

    comparisons = compare_models(old_model, new_model, test_seeds)
    regressions = [record for record in comparisons if record["is_target_regression"]]

    reloaded_old = TinyMLP.load(old_path)
    reloaded_new = TinyMLP.load(new_path)
    verified_replays = 0
    for case in regressions:
        replay = compare_models(reloaded_old, reloaded_new, [case["seed"]])[0]
        expected = (case["old"]["actions"], case["old"]["outcome"], case["new"]["actions"], case["new"]["outcome"])
        observed = (replay["old"]["actions"], replay["old"]["outcome"], replay["new"]["actions"], replay["new"]["outcome"])
        if replay["is_target_regression"] and observed == expected:
            verified_replays += 1

    summary = {
        "project": "模鉴 · ModelForensics",
        "experiment_type": "highway_env_merge_behavior_cloning_update_regression",
        "environment": {
            "id": ENV_ID,
            "highway_env_version": highway_env.__version__,
            "gymnasium_version": gym.__version__,
            "observation": "6 vehicles x 5 raw kinematic features, scaled to 30 model inputs",
            "actions": {"1": "proceed / idle", "4": "slow_down"},
            "policy_frequency_hz": environment_config()["policy_frequency"],
        },
        "seed": seed,
        "config": {
            "train_seeds": train_seeds,
            "update_seeds": update_seeds,
            "test_seeds": test_seeds,
            "old_epochs": old_epochs,
            "update_epochs": update_epochs,
            "learning_rate": learning_rate,
            "update_learning_rate": update_learning_rate,
            "update_data": "free-flow-only reference observations",
        },
        "data": {"train": train_metadata, "update": update_metadata},
        "metrics": {
            "old_collision_count": sum(record["old"]["collision"] for record in comparisons),
            "new_collision_count": sum(record["new"]["collision"] for record in comparisons),
            "old_completed_count": sum(record["old"]["completed"] for record in comparisons),
            "new_completed_count": sum(record["new"]["completed"] for record in comparisons),
            "behavior_divergence_count": sum(record["first_divergence_step"] is not None for record in comparisons),
            "target_regression_count": len(regressions),
            "verified_replay_count": verified_replays,
            "target_regression_seeds": [record["seed"] for record in regressions],
            "old_free_flow_update_accuracy": _proceed_accuracy(old_model, X_update, y_update),
            "new_free_flow_update_accuracy": _proceed_accuracy(new_model, X_update, y_update),
        },
        "training": {
            "old_initial_loss": old_history[0],
            "old_final_loss": old_history[-1],
            "update_initial_loss": update_history[0],
            "update_final_loss": update_history[-1],
        },
        "limitations": [
            "highway-env is a simplified simulator, not real vehicle dynamics or road safety certification.",
            "The teacher is an explicit heuristic; behavior cloning errors and teacher errors are separate.",
            "V2 intentionally continues training on free-flow-only data to test catastrophic forgetting.",
            "This experiment establishes behavioral regressions, not yet a highway-env mechanistic intervention result.",
        ],
    }
    _write_json(output / "summary.json", summary)
    _write_json(output / "comparison.json", comparisons)
    _write_json(output / "regression_cases.json", regressions)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run highway-env ModelForensics regression experiment")
    parser.add_argument("--output-dir", default="artifacts-highway")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--train-episodes", type=int, default=30)
    parser.add_argument("--update-episodes", type=int, default=30)
    parser.add_argument("--test-episodes", type=int, default=50)
    parser.add_argument("--old-epochs", type=int, default=100)
    parser.add_argument("--update-epochs", type=int, default=2)
    args = parser.parse_args()
    summary = run_highway_experiment(
        args.output_dir,
        seed=args.seed,
        train_episodes=args.train_episodes,
        update_episodes=args.update_episodes,
        test_episodes=args.test_episodes,
        old_epochs=args.old_epochs,
        update_epochs=args.update_epochs,
    )
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    if summary["metrics"]["target_regression_count"] == 0:
        print("No qualifying highway-env regression found; no case was fabricated.")


if __name__ == "__main__":
    main()
