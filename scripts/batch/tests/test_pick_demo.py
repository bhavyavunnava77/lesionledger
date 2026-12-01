"""Choosing the demo cases: which scans qualify, how they rank, and the follow-up check.

  .venv/bin/python -m unittest scripts.batch.tests.test_pick_demo -v
"""
import unittest

import numpy as np

from scripts.batch import pick_demo as pd


def row(scan, n, mm, hard=False, ai=True):
    return {"scan": scan, "lesion": f"L{n}", "diameter_mm": mm, "hard_call": hard,
            "outlined_by": {"qtim": ai, "nnunet24": False, "brats23_1": False}}


class Candidate(unittest.TestCase):
    def test_a_scan_qualifies_when_the_ai_did_most_and_left_out_a_small_new_focus(self):
        rows = [row("P_02", 1, 12.0), row("P_02", 2, 7.0), row("P_02", 3, 4.0, hard=True, ai=False)]
        c = pd.small_focus_candidate(rows, 0, {"L3": pd.FollowUp(True, 6.0)}, {"L3": 2.5})
        self.assertEqual(c["focus"]["lesion"], "L3")
        self.assertTrue(c["pickable"])
        self.assertEqual(c["points"], 3 + 1 + 2 + 2 + 1 + 1)
        self.assertEqual(c["ai_outlined"], 2)

    def test_these_do_not_qualify(self):
        ok = [row("P_02", 1, 12.0), row("P_02", 2, 7.0)]
        new = row("P_02", 3, 4.0, hard=True, ai=False)
        cases = {
            "nothing left out": ok,
            "only a known lesion left out": ok + [row("P_02", 3, 4.0, hard=False, ai=False)],
            "a fragment under 2 mm on the screen": ok + [new, row("P_02", 4, 1.5)],
            "the AI left out most": [row("P_02", 1, 12.0, ai=False), new],
            "three left out": ok * 3 + [new, row("P_02", 5, 3, True, False), row("P_02", 6, 3, True, False)],
            "too many lesions to read": [row("P_02", i, 6.0) for i in range(1, 13)] + [new],
        }
        for why, rows in cases.items():
            with self.subTest(why):
                self.assertIsNone(pd.small_focus_candidate(rows, 0, {}))
        with self.subTest("two marks the expert did not make"):
            self.assertIsNone(pd.small_focus_candidate(ok + [new], 2, {}))

    def test_a_focus_that_cannot_be_seen_or_has_no_image_is_kept_on_the_list_but_never_picked(self):
        rows = [row("P_02", 1, 12.0), row("P_02", 2, 7.0), row("P_02", 3, 4.0, hard=True, ai=False)]
        faint = pd.small_focus_candidate(rows, 0, {}, {"L3": 1.2})
        self.assertFalse(faint["pickable"])
        self.assertIn("hard to see", faint["not_pickable_because"])
        self.assertEqual(pd.small_focus_candidate(rows, 0, {})["not_pickable_because"], "image not here")
        self.assertEqual(pd.pick_small([faint | {"share": 0.9}]), [])

    def test_a_focus_that_did_not_persist_scores_lower_and_says_so(self):
        rows = [row("P_02", 1, 12.0), row("P_02", 2, 7.0), row("P_02", 3, 2.5, hard=True, ai=False)]
        c = pd.small_focus_candidate(rows, 1, {"L3": pd.FollowUp(False, None)}, {"L3": 1.6})
        self.assertEqual(c["why"], ["only hard calls left out"])
        self.assertEqual(c["focus"]["next_scan"], {"outlined_again": False, "diameter_mm": None})


class Ranking(unittest.TestCase):
    def test_one_scan_per_patient_and_at_most_five(self):
        def c(scan, points):
            return {"scan": scan, "points": points, "share": 0.9, "pickable": True}
        cands = [c("A_02", 5), c("A_03", 8)] + [c(f"P{i}_02", i) for i in range(6)]
        picked = pd.pick_small(cands)
        self.assertEqual(len(picked), 5)
        self.assertEqual(picked[0]["scan"], "A_03")
        self.assertEqual(len({p["scan"].split("_")[0] for p in picked}), 5)


class Larger(unittest.TestCase):
    def test_larger_cases_are_on_readable_scans_not_already_picked_one_per_patient(self):
        def b(scan, cover, n=4, prior=True, tiny=False):
            return {"scan": scan, "lesion": "L1", "diameter_mm": 20.0, "ai_cover": cover, "has_prior": prior, "expert_lesions": n, "under_2mm_on_scan": tiny}
        big = [b("A_03", 0.0, n=65), b("B_01", 0.0, prior=False), b("C_02", 0.0, tiny=True), b("D_02", 0.0),
               b("E_02", 0.3), b("F_02", 0.1), b("F_03", 0.05)]
        self.assertEqual([x["scan"] for x in pd.pick_larger(big, {"D_02"})], ["F_03", "E_02"])  # one per patient
        self.assertEqual(pd.pick_larger(big[:3], set()), [])


class Enhancement(unittest.TestCase):
    def test_a_bright_focus_scores_high_and_a_focus_like_its_surroundings_scores_near_zero(self):
        rng = np.random.default_rng(0)
        img = (100 + 5 * rng.standard_normal((40, 40, 40))).astype(np.float32)
        focus = np.zeros(img.shape, bool)
        focus[18:22, 18:22, 18:22] = True
        lab = focus.astype(np.int32)
        self.assertLess(abs(pd.enhancement(img, focus, lab, np.ones(3))), 1.0)
        img[focus] += 20
        self.assertGreater(pd.enhancement(img, focus, lab, np.ones(3)), 3.0)


class FollowUpCheck(unittest.TestCase):
    def test_the_next_scan_is_linked_within_3_mm_and_measured(self):
        zooms = np.ones(3)
        lesion = np.zeros((30, 30, 10), bool)
        lesion[10:13, 10:13, 5] = True
        nxt = np.zeros((30, 30, 10), np.int32)
        nxt[14:20, 10:16, 5] = 1  # 2 mm away, 6 mm across
        self.assertEqual(pd.follow_up(lesion, nxt, zooms).outlined_again, True)
        self.assertGreaterEqual(pd.follow_up(lesion, nxt, zooms).diameter_mm, 6.0)
        far = np.zeros_like(nxt)
        far[25:28, 25:28, 5] = 1
        self.assertEqual(pd.follow_up(lesion, far, zooms), pd.FollowUp(False, None))
        self.assertIsNone(pd.follow_up(lesion, None, zooms))


if __name__ == "__main__":
    unittest.main()
