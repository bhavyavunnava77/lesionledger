"""The batch selection rule, on small made-up patients.

  .venv/bin/python -m unittest scripts.batch.tests.test_select -v
"""
import unittest

from scripts.batch.select_patients import pairs_of, select


def patient(pid, tracks, field=(1.5, 3.0), radiation=(False, False), volumes=None):
    n = len(field)
    return {"id": pid, "primary": "Lung", "scans": n, "field": list(field), "radiation": list(radiation),
            "tracks": [{"d": list(d), "v": list(volumes[i] if volumes else [None if x is None else 0.01 for x in d])} for i, d in enumerate(tracks)]}


class Rule(unittest.TestCase):
    def test_a_small_focus_first_outlined_after_a_field_rise_scores_for_both(self):
        p = patient("P1", [(None, 3.8)])
        pr = pairs_of(p)[0]
        self.assertEqual((pr.first_under_5, pr.field_rose, pr.score), (1, True, 4))

    def test_outlined_again_is_not_first_outlined(self):
        p = patient("P2", [(4.0, None, 4.5)], field=(3.0, 3.0, 3.0), radiation=(False, False, True))
        pr = pairs_of(p)[1]
        self.assertEqual((pr.again_under_10, pr.first_under_5, pr.radiation_between, pr.score), (1, 0, True, 3))

    def test_a_pair_with_nothing_small_and_new_does_not_qualify_whatever_else_happened(self):
        p = patient("P3", [(20.0, 12.0)], radiation=(False, True))
        self.assertEqual(pairs_of(p)[0].score, 0)

    def test_many_new_foci_at_once_are_plain_progression_not_the_hard_call(self):
        p = patient("P5", [(None, 3.0)] * 4)
        self.assertEqual((pairs_of(p)[0].small_foci, pairs_of(p)[0].score), (4, 0))

    def test_volume_fell_counts_only_with_a_qualifying_focus(self):
        p = patient("P4", [(30.0, 10.0), (None, 6.0)], field=(3.0, 3.0), volumes=[[2.0, 0.5], [None, 0.02]])
        pr = pairs_of(p)[0]
        self.assertEqual((pr.first_5_to_10, pr.volume_fell, pr.score), (1, True, 3))

    def test_choice_is_ordered_by_score_then_pairs_then_a_fixed_hash_and_leaves_out_the_demo_patients(self):
        reg = {"patients": [patient("BMETS0105", [(None, 3.8)]), patient("A", [(None, 3.8)]), patient("B", [(None, 7.0)], field=(3.0, 3.0)), patient("C", [(None, 3.0)])]}
        sel = select(reg, 2)
        ids = [c["patient"] for c in sel["chosen"]]
        self.assertNotIn("BMETS0105", ids)
        self.assertEqual(len(ids), 2)
        self.assertTrue(set(ids) <= {"A", "C"})  # both score 4; B scores 2
        self.assertEqual(select(reg, 2), sel)  # the same every time


if __name__ == "__main__":
    unittest.main()
