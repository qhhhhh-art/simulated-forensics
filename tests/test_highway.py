import tempfile
import unittest
from pathlib import Path

import numpy as np

from modelforensics.highway_experiment import (
    ACTION_IDLE,
    ACTION_SLOWER,
    flatten_observation,
    make_environment,
    reference_action,
    rollout_policy,
    run_highway_experiment,
)
from modelforensics.model import TinyMLP


class HighwayEnvironmentTests(unittest.TestCase):
    def test_raw_observation_adapter(self):
        env = make_environment()
        try:
            observation, _ = env.reset(seed=7)
            features = flatten_observation(observation)
            self.assertEqual(features.shape, (30,))
            self.assertTrue(np.all(np.isfinite(features)))
            self.assertIn(reference_action(observation), (ACTION_IDLE, ACTION_SLOWER))
        finally:
            env.close()

    def test_rollout_is_reproducible(self):
        model = TinyMLP(input_dim=30, hidden_dim=24, seed=1)
        for name in ("W1", "b1", "W2", "b2", "W3", "b3"):
            getattr(model, name)[:] = 0.0
        model.b3[:] = -1.0
        first = rollout_policy(model, 3)
        second = rollout_policy(model, 3)
        self.assertEqual(first, second)
        self.assertGreater(first["steps"], 1)

    def test_tiny_experiment_writes_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_highway_experiment(
                tmp,
                train_episodes=2,
                update_episodes=2,
                test_episodes=2,
                old_epochs=1,
                update_epochs=1,
            )
            self.assertIn("target_regression_count", summary["metrics"])
            for name in ("old_model.npz", "new_model.npz", "summary.json", "comparison.json", "regression_cases.json"):
                self.assertTrue((Path(tmp) / name).exists())


if __name__ == "__main__":
    unittest.main()
