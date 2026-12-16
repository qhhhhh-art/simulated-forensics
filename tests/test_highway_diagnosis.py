import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from modelforensics.highway_diagnosis import run_highway_diagnosis, select_divergence_units
from modelforensics.highway_experiment import flatten_observation, patched_policy_output, rollout_policy
from modelforensics.model import TinyMLP


ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts-highway"


class HighwayDiagnosisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = TinyMLP.load(ARTIFACTS / "old_model.npz")
        cls.new = TinyMLP.load(ARTIFACTS / "new_model.npz")
        cls.comparisons = json.loads((ARTIFACTS / "comparison.json").read_text(encoding="utf-8"))
        cls.target = next(record for record in cls.comparisons if record["is_target_regression"])

    def test_full_h2_patch_uses_source_activations_with_new_output_layer(self):
        step = self.target["first_divergence_step"]
        observation = np.asarray(
            self.target["new"]["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        probability, _ = patched_policy_output(
            self.new,
            self.old,
            observation,
            range(self.new.hidden_dim),
        )
        features = flatten_observation(observation)
        old_h2 = self.old._forward(features)["h2"]
        expected = float(self.new._sigmoid(old_h2 @ self.new.W3 + self.new.b3)[0, 0])
        self.assertAlmostEqual(probability, expected)

    def test_selection_prioritizes_toward_old_contributions(self):
        step = self.target["first_divergence_step"]
        observation = np.asarray(
            self.target["new"]["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        units, details = select_divergence_units(self.old, self.new, observation, 4)
        self.assertEqual(len(units), 4)
        self.assertEqual(len(set(units)), 4)
        scores = details["toward_old_selection_score"]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertGreater(scores[0], 0.0)

    def test_single_step_patch_is_reproducible(self):
        step = self.target["first_divergence_step"]
        kwargs = {
            "source_model": self.old,
            "intervention": {"step": step, "units": [0, 1, 2, 3]},
        }
        first = rollout_policy(self.new, self.target["seed"], **kwargs)
        second = rollout_policy(self.new, self.target["seed"], **kwargs)
        self.assertEqual(first, second)
        patched_records = [record for record in first["trajectory"] if "intervention" in record]
        self.assertEqual(len(patched_records), 1)
        self.assertEqual(patched_records[0]["step"], step)

    def test_small_diagnosis_writes_negative_and_positive_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_highway_diagnosis(
                ARTIFACTS,
                tmp,
                random_trials=2,
                side_effect_limit=2,
            )
            self.assertEqual(summary["metrics"]["target_regression_count"], 6)
            self.assertTrue((Path(tmp) / "highway_diagnostic_summary.json").exists())
            cases = json.loads((Path(tmp) / "highway_diagnostic_cases.json").read_text(encoding="utf-8"))
            self.assertEqual(len(cases), 6)
            self.assertTrue(all(case["shared_observation_at_divergence_verified"] for case in cases))
            self.assertTrue(all(case["random_controls"]["trial_count"] == 2 for case in cases))


if __name__ == "__main__":
    unittest.main()
