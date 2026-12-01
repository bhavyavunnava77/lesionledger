"""The 3 mm matching rule (scripts/model_slot.py compare), shared by the reading screen and the batch.

  .venv/bin/python -m unittest scripts.batch.tests.test_model_slot -v
"""
import unittest

import numpy as np

from scripts.model_slot import compare

Z = np.array([0.5, 0.5, 1.0])  # anisotropic, like the scans


def cube(a, x, y, z, r, v=1):
    a[x - r:x + r + 1, y - r:y + r + 1, z - r:z + r + 1] = v
    return a


class Compare(unittest.TestCase):
    def test_a_mark_at_3_mm_matches_and_one_at_4_mm_does_not(self):
        expert = cube(np.zeros((80, 80, 40), np.int64), 20, 20, 20, 2)            # one lesion, x 18..22
        near = cube(np.zeros((80, 80, 40), np.uint8), 29, 20, 20, 1)             # x 28..30: nearest voxels 6 apart, 3.0 mm: within the rule
        rows, _ = compare(expert, near, Z)
        self.assertEqual([r["status"] for r in rows], ["both"])
        far = cube(np.zeros((80, 80, 40), np.uint8), 31, 20, 20, 1)              # x 30..32: nearest voxels 8 apart, 4.0 mm: beyond it
        rows, _ = compare(expert, far, Z)
        self.assertEqual(sorted(r["status"] for r in rows), ["expert_only", "model_only"])

    def test_positions_and_the_label_map_are_in_whole_scan_coordinates(self):
        expert = cube(np.zeros((90, 90, 30), np.int64), 70, 70, 25, 2, v=4)      # track id 4, near a corner
        model = cube(np.zeros((90, 90, 30), np.uint8), 5, 6, 3, 1)               # a mark far away, near the opposite corner
        model = cube(model, 70, 70, 25, 2)                                       # and one on the lesion
        rows, lab = compare(expert, model, Z)
        by = {r["lesion"]: r for r in rows}
        self.assertEqual(by["L4"]["status"], "both")
        self.assertEqual(by["L4"]["dice"], 1.0)
        extra = [r for r in rows if r["status"] == "model_only"]
        self.assertEqual(len(extra), 1)
        self.assertEqual(extra[0]["centre_voxel"], [5, 6, 3])
        self.assertEqual(extra[0]["image"], 4)
        self.assertEqual(lab.shape, expert.shape)
        self.assertEqual(int(lab[5, 6, 3]), 1)                                  # numbered in scan order, as before
        self.assertEqual(int(lab[70, 70, 25]), 2)

    def test_nothing_on_either_side(self):
        rows, lab = compare(np.zeros((10, 10, 10), np.int64), np.zeros((10, 10, 10), np.uint8), Z)
        self.assertEqual((rows, int(lab.max())), ([], 0))


if __name__ == "__main__":
    unittest.main()
