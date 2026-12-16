import json
import tempfile
import unittest
from pathlib import Path

from modelforensics.highway_experiment import rollout_policy
from modelforensics.model import TinyMLP
from modelforensics.robustness import (
    _patched_decision,
    evaluate_units,
    run_robustness_experiment,
)
from modelforensics.unit1_validation import run_unit1_validation


ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts-highway"


class RobustnessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = TinyMLP.load(ARTIFACTS / "old_model.npz")
        cls.new = TinyMLP.load(ARTIFACTS / "new_model.npz")
        cls.comparisons = json.loads((ARTIFACTS / "comparison.json").read_text(encoding="utf-8"))
        cls.target = next(record for record in cls.comparisons if record["is_target_regression"])

    def test_initial_perturbation_is_reproducible(self):
        config = {"seed": 91, "position_std_m": 1.0, "speed_std_mps": 0.5}
        first = rollout_policy(self.new, 200, initial_perturbation=config)
        second = rollout_policy(self.new, 200, initial_perturbation=config)
        self.assertEqual(first, second)
        deltas = first["initial_perturbation"]["vehicle_deltas"]
        self.assertGreater(len(deltas), 1)
        self.assertTrue(any(abs(record["delta_x_m"]) > 0 for record in deltas))

    def test_unchanged_action_reuses_exact_baseline_outcome(self):
        no_op_units = None
        for unit in range(self.new.hidden_dim):
            decision = _patched_decision(self.old, self.new, self.target, (unit,))
            if not decision["action_flipped"]:
                no_op_units = (unit,)
                break
        self.assertIsNotNone(no_op_units)
        result = evaluate_units(self.old, self.new, self.target, no_op_units)
        self.assertTrue(result["baseline_reused_because_action_unchanged"])
        self.assertEqual(result["outcome"], self.target["new"]["outcome"])
        self.assertEqual(result["actions"], self.target["new"]["actions"])

    def test_small_robustness_pipeline_writes_all_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_robustness_experiment(
                ARTIFACTS,
                tmp,
                patch_sizes=(1, 4),
                random_trials=2,
                side_effect_limit=2,
                extended_count=2,
                extended_random_trials=2,
                perturbation_replicates=1,
                case_limit=1,
            )
            self.assertEqual(summary["config"]["original_target_case_count"], 1)
            self.assertEqual(len(summary["patch_size_metrics"]), 2)
            self.assertEqual(summary["perturbation_metrics"]["total_perturbed_scenarios"], 1)
            for name in [
                "robustness_summary.json",
                "patch_size_sweep.json",
                "extended_behavior.json",
                "extended_regression_cases.json",
                "perturbation_cases.json",
            ]:
                self.assertTrue((Path(tmp) / name).exists(), name)
    def test_small_unit1_followup_freezes_unit_and_exhausts_controls(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_unit1_validation(
                ARTIFACTS,
                ROOT / "artifacts-highway-robustness",
                tmp,
                perturbation_replicates=1,
                original_case_limit=1,
                extended_case_limit=1,
            )
            self.assertEqual(summary["original_exhaustive_single_unit"]["evaluated_units_per_case"], 24)
            self.assertEqual(
                summary["perturbation_fixed_unit_1"]["total_perturbed_scenarios"],
                1,
            )
            records = json.loads((Path(tmp) / "single_unit_exhaustive.json").read_text(encoding="utf-8"))
            self.assertEqual(len(records[0]["all_unit_results"]), 24)
            self.assertEqual(records[0]["targeted_unit"], 1)


if __name__ == "__main__":
    unittest.main()
