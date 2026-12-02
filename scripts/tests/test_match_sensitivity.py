"""Counting historical and ambiguous matches from lesion histories.

  .venv/bin/python -m unittest scripts.tests.test_match_sensitivity -v
"""
import unittest

import numpy as np
from scipy import ndimage

from scripts import match_sensitivity as ms

TPS = ["01", "02", "03", "04"]


class Count(unittest.TestCase):
    def test_a_lesion_back_after_a_scan_without_it_is_a_historical_match_and_a_first_time_lesion_is_only_eligible(self):
        back = {"01": 1, "03": 1}          # on scan 1, not on 2, back on 3
        fresh = {"03": 1}                  # first outlined on scan 3
        early = {"02": 1}                  # first outlined on scan 2: no older scan to look back to
        c = ms.count([back, fresh, early], TPS)
        self.assertEqual((c["lesions"], c["historical_eligible"], c["historical_matches"]), (3, 2, 1))

    def test_a_lesion_back_twice_is_counted_each_time(self):
        c = ms.count([{"01": 1, "03": 1, "04": 1}, {"01": 1, "02": 1, "04": 1}], TPS)
        self.assertEqual((c["historical_eligible"], c["historical_matches"]), (2, 2))

    def test_a_link_is_ambiguous_when_either_scan_holds_the_lesion_in_more_than_one_part(self):
        plain = {"01": 1, "02": 1, "03": 1}            # two links, both one to one
        split = {"01": 1, "02": 2}                     # one link, split
        merge = {"02": 3, "03": 1, "04": 1}            # merge, then one to one
        gap = {"01": 2, "03": 2}                       # never on two consecutive scans: no link at all
        c = ms.count([plain, split, merge, gap], TPS)
        self.assertEqual((c["links"], c["ambiguous_matches"], c["lesions_with_an_ambiguous_match"]), (5, 2, 2))


class Tracks(unittest.TestCase):
    def labs(self, *volumes):
        labs, dists = {}, {}
        for tp, v in zip(TPS, volumes):
            lab = ndimage.label(v, structure=ms.S26)
            labs[tp] = lab
            dists[tp] = ndimage.distance_transform_edt(lab[0] == 0, sampling=[1, 1, 1], return_indices=True) if lab[1] else None
        return labs, dists, TPS[: len(volumes)]

    def line(self, *spans):
        v = np.zeros((40, 3, 3), bool)
        for a, b in spans:
            v[a:b, 1, 1] = True
        return v

    def test_a_wider_link_distance_joins_outlines_a_narrower_one_keeps_apart(self):
        labs, dists, tps = self.labs(self.line((5, 10)), self.line((12, 15)))   # 3 voxels of gap, 1 mm voxels
        self.assertEqual(len(ms.tracks_for(labs, dists, tps, 2.0)), 2)
        self.assertEqual(ms.tracks_for(labs, dists, tps, 3.0), [{"01": 1, "02": 1}])

    def test_two_outlines_joined_to_one_later_outline_are_one_lesion_in_two_parts(self):
        labs, dists, tps = self.labs(self.line((5, 8), (11, 14)), self.line((5, 14)))
        self.assertEqual(ms.tracks_for(labs, dists, tps, 1.0), [{"01": 2, "02": 1}])


if __name__ == "__main__":
    unittest.main()
