"""Which lesion matches a reader is asked to check, on small made-up volumes.

  .venv/bin/python -m unittest scripts.tests.test_match_quality -v
"""
import unittest

import numpy as np

from scripts import match_quality as mq


def case(tracks, near_mm=10.0):
    return {"scans": [{"tp": "01"}, {"tp": "02"}, {"tp": "03"}], "voxel_mm": [1.0, 1.0, 1.0], "link_mm": 3.0, "near_mm": near_mm, "tracks": tracks}


def entry(parts, centre):
    return {"parts": parts, "centroid_mm": list(centre)}


def volume(*boxes):
    """A label volume: each box is (lesion id, x0, x1) on one line of voxels."""
    v = np.zeros((40, 3, 3), np.uint8)
    for lesion, a, b in boxes:
        v[a:b, 1, 1] = lesion
    return v


class Gap(unittest.TestCase):
    def test_touching_outlines_have_no_gap_and_separate_ones_are_measured_in_mm(self):
        a = volume((1, 5, 10)) == 1
        self.assertEqual(mq.gap_mm(a, volume((1, 8, 12)) == 1, [1, 1, 1]), 0.0)
        self.assertEqual(mq.gap_mm(a, volume((1, 14, 16)) == 1, [1, 1, 1]), 5.0)
        self.assertEqual(mq.gap_mm(a, volume((1, 14, 16)) == 1, [2, 1, 1]), 10.0)


class Questions(unittest.TestCase):
    def test_a_plain_overlap_with_the_same_number_of_parts_raises_no_question(self):
        c = case([{"id": 1, "scans": {"01": entry(1, (7, 1, 1)), "02": entry(1, (8, 1, 1))}}])
        ids = {"01": volume((1, 5, 10)), "02": volume((1, 6, 11)), "03": volume()}
        self.assertEqual(mq.questions(c, ids), {})

    def test_more_parts_later_is_a_split_and_fewer_is_a_merge(self):
        c = case([{"id": 1, "scans": {"01": entry(1, (7, 1, 1)), "02": entry(2, (8, 1, 1)), "03": entry(1, (8, 1, 1))}}])
        ids = {"01": volume((1, 5, 12)), "02": volume((1, 5, 7), (1, 10, 12)), "03": volume((1, 5, 12))}
        q = mq.questions(c, ids)
        self.assertEqual([(x["kind"], x["prior_parts"], x["current_parts"]) for x in q["01-02"]], [("split", 1, 2)])
        self.assertEqual([(x["kind"], x["prior_parts"], x["current_parts"]) for x in q["02-03"]], [("merge", 2, 1)])
        self.assertNotIn("01-03", q)  # one part on both, and they overlap

    def test_outlines_that_share_no_voxel_are_a_weak_match_with_their_gap(self):
        c = case([{"id": 4, "scans": {"01": entry(1, (7, 1, 1)), "02": entry(1, (13, 1, 1))}}])
        ids = {"01": volume((4, 5, 10)), "02": volume((4, 12, 15)), "03": volume()}
        (item,) = mq.questions(c, ids)["01-02"]
        self.assertEqual((item["lesion"], item["kind"], item["shared_voxels"], item["gap_mm"]), (4, "weak", 0, 3.0))

    def test_a_lesion_close_to_another_lesions_earlier_outline_is_a_possible_match_and_a_far_one_is_not(self):
        c = case([{"id": 1, "scans": {"01": entry(1, (7, 1, 1))}},
                  {"id": 2, "scans": {"02": entry(1, (13, 1, 1))}},
                  {"id": 3, "scans": {"02": entry(1, (35, 1, 1))}}])
        ids = {"01": volume((1, 5, 10)), "02": volume((2, 12, 15), (3, 34, 37)), "03": volume()}
        q = mq.questions(c, ids)
        self.assertEqual(q["01-02"], [{"lesion": 2, "kind": "near", "other": 1, "distance_mm": 6.0}])

    def test_every_pair_of_scans_is_looked_at_not_only_neighbours(self):
        c = case([{"id": 1, "scans": {"01": entry(1, (7, 1, 1)), "03": entry(3, (8, 1, 1))}}])
        ids = {"01": volume((1, 5, 12)), "02": volume(), "03": volume((1, 5, 6), (1, 8, 9), (1, 11, 12))}
        self.assertEqual(list(mq.questions(c, ids)), ["01-03"])


if __name__ == "__main__":
    unittest.main()
