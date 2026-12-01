"""Scoring a model against the expert outlines, on small made-up scans.

  .venv/bin/python -m unittest scripts.batch.tests.test_score -v
"""
import tempfile
import unittest
from pathlib import Path

import nibabel as nib
import numpy as np

from scripts.batch.score import patient_bootstrap, score, wilson


def blob(a, x, y, z, r):
    a[x - r:x + r + 1, y - r:y + r + 1, z - r:z + r + 1] = 3
    return a


def save(a, path):
    nib.save(nib.Nifti1Image(a.astype(np.uint8), np.eye(4)), str(path))


class Score(unittest.TestCase):
    def test_wilson_interval_is_the_textbook_one(self):
        self.assertEqual(wilson(0, 0), None)
        lo, hi = wilson(5, 10)
        self.assertAlmostEqual(lo, 0.237, places=3)
        self.assertAlmostEqual(hi, 0.763, places=3)

    def test_a_model_is_scored_by_size_band_and_the_hard_calls_are_the_foci_new_against_the_scan_before(self):
        tmp = Path(tempfile.mkdtemp())
        seg, res = tmp / "seg", tmp / "results" / "aurora"
        seg.mkdir(); res.mkdir(parents=True)
        first = blob(np.zeros((60, 60, 30), np.uint8), 15, 15, 15, 7)      # a 15 mm lesion
        second = blob(first.copy(), 45, 45, 15, 1)                          # plus a 3 mm focus, absent before
        save(first, seg / "P1_01-seg.nii.gz"); save(second, seg / "P1_02-seg.nii.gz")
        model1 = blob(np.zeros_like(first), 15, 15, 15, 6)                  # finds the big one
        model2 = blob(np.zeros_like(first), 15, 15, 15, 6)                  # misses the small new focus,
        model2 = blob(model2, 30, 5, 15, 1)                                 # and marks something the expert did not
        save(model1 > 0, res / "P1_01_aurora_core.nii.gz"); save(model2 > 0, res / "P1_02_aurora_core.nii.gz")
        out = score({"rule": "test", "chosen": [{"patient": "P1", "scans": 2}]}, tmp / "results", seg)
        m = out["models"]["aurora"]
        self.assertEqual(m["scans_scored"], 2)
        self.assertEqual(m["all_lesions"]["10 mm or more"]["outlined"], 2)
        self.assertEqual((m["all_lesions"]["2 to under 5 mm"]["outlined"], m["all_lesions"]["2 to under 5 mm"]["of"]), (0, 1))
        self.assertEqual((m["hard_calls"]["2 to under 5 mm"]["outlined"], m["hard_calls"]["2 to under 5 mm"]["of"]), (0, 1))
        self.assertEqual(list(m["hard_calls"]), ["under 2 mm", "2 to under 5 mm", "5 to under 10 mm"])
        self.assertEqual(m["marks_the_expert_did_not_make"], 1)
        self.assertNotIn("qtim", out["models"])  # a model with no results is not reported
        # one row per expert lesion, so any view of the batch can be made later without rerunning it
        rows = {(r["scan"], r["diameter_mm"] < 5): r for r in out["lesions"]}
        self.assertEqual(len(out["lesions"]), 3)
        small = rows[("P1_02", True)]
        self.assertEqual((small["band"], small["hard_call"], small["outlined_by"]), ("2 to under 5 mm", True, {"aurora": False}))
        self.assertEqual(rows[("P1_02", False)]["outlined_by"], {"aurora": True})


    def test_the_patient_interval_is_wider_when_one_patient_holds_most_lesions(self):
        # 10 patients, one lesion each, all found; and one patient with 90 lesions, none found
        rows = [{"scan": f"P{i}_01", "outlined_by": {"m": True}} for i in range(10)]
        rows += [{"scan": "BIG_01", "outlined_by": {"m": False}} for _ in range(90)]
        lo, hi = patient_bootstrap(rows, "m")
        wlo, whi = wilson(10, 100)
        self.assertLess(lo, wlo)
        self.assertGreater(hi, whi)
        self.assertEqual(patient_bootstrap(rows, "m"), (lo, hi))   # a fixed seed: the same interval every run
        self.assertIsNone(patient_bootstrap(rows[:1], "m"))       # one patient: no interval


if __name__ == "__main__":
    unittest.main()
