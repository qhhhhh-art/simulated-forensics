import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from modelforensics.causal_followup import (
    evaluate_reverse_unit,
    evaluate_zero_ablation,
    run_causal_followup,
)
from modelforensics.highway_experiment import (
    ablated_policy_output,
    flatten_observation,
    rollout_policy,
)
from modelforensics.model import TinyMLP


ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts-highway"


class CausalFollowupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = TinyMLP.load(ARTIFACTS / "old_model.npz")
        cls.new = TinyMLP.load(ARTIFACTS / "new_model.npz")
        cls.comparisons = json.loads((ARTIFACTS / "comparison.json").read_text(encoding="utf-8"))
        cls.target = next(record for record in cls.comparisons if record["is_target_regression"])

    def test_zero_ablation_matches_manual_output_without_changing_parameters(self):
        step = self.target["first_divergence_step"]
        observation = np.asarray(
            self.target["old"]["trajectory"][step]["observation"]["raw_observation"],
            dtype=np.float64,
        )
        before = self.old.W3.copy()
        probability, record = ablated_policy_output(self.old, observation, (1,))
        cache = self.old._forward(flatten_observation(observation))
        h2 = cache["h2"].copy()
        h2[0, 1] = 0.0
        expected = float(self.old._sigmoid(h2 @ self.old.W3 + self.old.b3)[0, 0])
        self.assertAlmostEqual(probability, expected)
        self.assertEqual(record["mode"], "zero_ablation")
        np.testing.assert_array_equal(before, self.old.W3)

    def test_reverse_noop_reuses_baseline_and_zero_rollout_is_reproducible(self):
        reverse = evaluate_reverse_unit(self.old, self.new, self.target, 1)
        self.assertFalse(reverse["action_flipped"])
        self.assertTrue(reverse["baseline_reused_because_action_unchanged"])
        self.assertEqual(reverse["actions"], self.target["old"]["actions"])
        ablation = evaluate_zero_ablation(self.old, self.target, 1)
        self.assertFalse(ablation["action_flipped"])
        config = {"step": 0, "units": [1], "mode": "zero"}
        first = rollout_policy(self.old, 200, intervention=config)
        second = rollout_policy(self.old, 200, intervention=config)
        self.assertEqual(first, second)

    def test_small_followup_writes_complete_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            summary = run_causal_followup(
                ARTIFACTS,
                ROOT / "artifacts-highway-robustness",
                tmp,
                search_count=2,
                side_effect_limit=2,
                case_limit=1,
            )
            self.assertEqual(summary["reverse_v2_to_v1"]["evaluated_units_per_case"], 24)
            self.assertEqual(summary["old_zero_ablation"]["evaluated_units_per_case"], 24)
            self.assertEqual(summary["delayed_search"]["search_scenario_count"], 2)
            for name in [
                "causal_followup_summary.json",
                "reverse_unit_interventions.json",
                "old_unit_ablation.json",
                "intervention_side_effects.json",
                "delayed_search.json",
                "delayed_regression_cases.json",
            ]:
                self.assertTrue((Path(tmp) / name).exists(), name)
            reverse = json.loads((Path(tmp) / "reverse_unit_interventions.json").read_text(encoding="utf-8"))
            self.assertEqual(len(reverse[0]["all_unit_results"]), 24)


if __name__ == "__main__":
    unittest.main()
