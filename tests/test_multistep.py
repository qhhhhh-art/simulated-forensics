import unittest

import numpy as np

from modelforensics.model import TinyMLP
from modelforensics.multistep import (
    compare_rollouts,
    first_divergence_step,
    patched_merge_probability,
    rollout,
)
from modelforensics.scenarios import Scenario


class SafeRulePolicy:
    def predict_proba(self, X):
        results = []
        for features in np.asarray(X).reshape(-1, 4):
            gap = features[0] * 100.0
            closing = features[3] * 30.0
            required = 12.0 + 2.2 * closing
            results.append(0.9 if gap >= required else 0.1)
        return np.array(results)


class FixedPolicy:
    def __init__(self, probability):
        self.probability = probability

    def predict_proba(self, X):
        return np.full(len(np.asarray(X).reshape(-1, 4)), self.probability)


class MultiStepTests(unittest.TestCase):
    def test_waiting_can_lead_to_a_later_safe_merge(self):
        scenario = Scenario("delayed", 15.0, 20.0, 35.0, 1)
        result = rollout(SafeRulePolicy(), scenario, horizon=6)
        self.assertGreater(result["steps"], 1)
        self.assertEqual(result["outcome"], "safe_merge")
        self.assertEqual(result["actions"][0], "wait")

    def test_first_divergence_is_recorded(self):
        scenario = Scenario("unsafe", 15.0, 20.0, 35.0, 1)
        comparison = compare_rollouts(FixedPolicy(0.1), FixedPolicy(0.9), scenario)
        self.assertTrue(comparison["is_target_regression"])
        self.assertEqual(comparison["first_divergence_step"], 0)
        self.assertEqual(comparison["old"]["outcome"], "safe_wait")
        self.assertEqual(comparison["new"]["outcome"], "collision")

    def test_no_divergence_for_identical_policies(self):
        scenario = Scenario("same", 50.0, 20.0, 20.0, 1)
        old = rollout(FixedPolicy(0.1), scenario)
        new = rollout(FixedPolicy(0.1), scenario)
        self.assertIsNone(first_divergence_step(old, new))

    def test_full_h2_patch_uses_source_activations(self):
        old = TinyMLP(seed=10)
        new = TinyMLP(seed=11)
        scenario = Scenario("patch", 25.0, 20.0, 40.0, 3)
        patched = patched_merge_probability(
            new,
            old,
            scenario.features(),
            tuple(range(new.hidden_dim)),
        )
        source_h2 = old._forward(scenario.features())["h2"]
        expected = float(new._sigmoid(source_h2 @ new.W3 + new.b3)[0, 0])
        self.assertAlmostEqual(patched, expected)


if __name__ == "__main__":
    unittest.main()
