import tempfile
import unittest
from pathlib import Path

import numpy as np

from modelforensics.experiment import run_experiment
from modelforensics.model import TinyMLP
from modelforensics.scenarios import Scenario, compare_models, evaluate_policy


class ScenarioTests(unittest.TestCase):
    def test_safety_rule(self):
        safe = Scenario("safe", 80.0, 20.0, 35.0, 1)
        unsafe = Scenario("unsafe", 15.0, 20.0, 35.0, 1)
        self.assertTrue(safe.merge_is_safe)
        self.assertFalse(unsafe.merge_is_safe)

    def test_comparison_is_deterministic(self):
        scenario = Scenario("fixed", 25.0, 20.0, 40.0, 3)
        model = TinyMLP(seed=3)
        first = evaluate_policy(model, scenario)
        second = evaluate_policy(model, scenario)
        self.assertEqual(first, second)
        comparison = compare_models(model, model, [scenario])[0]
        self.assertFalse(comparison["is_target_regression"])


class ModelTests(unittest.TestCase):
    def test_save_load_preserves_predictions(self):
        model = TinyMLP(seed=5)
        x = np.array([0.3, 0.5, 0.8, 0.4])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "model.npz"
            model.save(path)
            loaded = TinyMLP.load(path)
            np.testing.assert_allclose(model.predict_proba(x), loaded.predict_proba(x))


class ExperimentTests(unittest.TestCase):
    def test_tiny_experiment_writes_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_experiment(
                tmp,
                train_size=120,
                test_size=12,
                old_epochs=2,
                update_epochs=1,
                batch_size=32,
            )
            self.assertIn("target_regression_count", summary["metrics"])
            for name in ("old_model.npz", "new_model.npz", "summary.json", "comparison.json", "regression_cases.json"):
                self.assertTrue((Path(tmp) / name).exists())


if __name__ == "__main__":
    unittest.main()
