import json
import re
import unittest
from pathlib import Path

from modelforensics.export_workbench import validate_workbench_data


ROOT = Path(__file__).resolve().parents[1]
WORKBENCH = ROOT / "workbench"


class WorkbenchTests(unittest.TestCase):
    def test_exported_evidence_is_complete_and_safe_in_all_interventions(self):
        text = (WORKBENCH / "data/workbench_data.js").read_text(encoding="utf-8")
        prefix = "window.MODELFORENSICS_DATA = "
        payload = text.split(prefix, 1)[1].rsplit(";", 1)[0]
        data = json.loads(payload)
        validate_workbench_data(data)
        self.assertEqual(data["summary"]["total_case_count"], 11)
        self.assertEqual(data["summary"]["original_case_count"], 6)
        self.assertEqual(data["summary"]["extended_case_count"], 5)
        for case in data["cases"]:
            step = case["first_divergence_step"]
            self.assertTrue(case["patched"]["steps"][step]["intervened"])
            self.assertEqual(case["intervention"]["units"], [1])

    def test_html_contains_every_javascript_element_id(self):
        html = (WORKBENCH / "index.html").read_text(encoding="utf-8")
        script = (WORKBENCH / "app.js").read_text(encoding="utf-8")
        html_ids = set(re.findall(r'\bid="([^"]+)"', html))
        literal_ids = set(re.findall(r'\$\("([A-Za-z0-9_-]+)"\)', script))
        self.assertEqual(literal_ids - html_ids, set())
        for required in ["view-replay", "view-mechanism", "view-robustness", "case-select", "probability-chart"]:
            self.assertIn(required, html_ids)


if __name__ == "__main__":
    unittest.main()
