"""The mixture of experts: regions, the router, its threshold, and leave-one-patient-out scoring.

  .venv/bin/python -m unittest retrain.tests.test_mixture -v
"""
import unittest

import numpy as np

from retrain import mixture as mx


def cube(shape, x, y, z, r):
    m = np.zeros(shape, bool)
    m[x - r:x + r + 1, y - r:y + r + 1, z - r:z + r + 1] = True
    return m


def region(scan, i, mm, marked, hits):
    """A region row as scan_rows writes it. marked: experts that marked it; hits: those whose part reached a lesion."""
    return {"scan": scan, "region": i, "diameter_mm": mm,
            "marked": {e: e in marked for e in mx.EXPERTS}, "volume_ul": {e: 10.0 if e in marked else 0.0 for e in mx.EXPERTS},
            "part_hits": {e: e in hits for e in marked}, "positive": bool(hits)}


CTX = {"field_3t": 1.0, "radiation_before": 0.0, "cavity": 0.0}


class Regions(unittest.TestCase):
    def test_regions_link_each_experts_part_to_the_reference_lesion_it_reaches(self):
        shape, zooms = (40, 40, 20), np.ones(3)
        lesion = cube(shape, 10, 10, 10, 2)
        reference = lesion.astype(np.int32)
        masks = {e: np.zeros(shape, bool) for e in mx.EXPERTS}
        masks["qtim"] = cube(shape, 10, 10, 10, 1)                      # on the lesion
        masks["nnunet24"] = cube(shape, 10, 14, 10, 1)                  # 2 mm beside it: same region? no, but within 3 mm
        masks["aurora_t1_t1c_flair"] = cube(shape, 30, 30, 10, 1)       # far away: a mark nobody else made
        regions, links = mx.scan_rows(masks, reference, zooms, "P_01")
        by_pos = {tuple(sorted(e for e, m in r["marked"].items() if m)): r for r in regions}
        self.assertTrue(by_pos[("qtim",)]["positive"])
        self.assertTrue(by_pos[("nnunet24",)]["positive"])           # linked by the 3 mm rule
        self.assertFalse(by_pos[("aurora_t1_t1c_flair",)]["positive"])
        self.assertEqual(sorted(links["L1"]), ["nnunet24", "qtim"])
        self.assertEqual(by_pos[("qtim",)]["volume_ul"]["qtim"], 27.0)


class RouterParts(unittest.TestCase):
    def test_every_patient_weighs_the_same(self):
        rows = [region("A_01", i, 6, ["qtim"], ["qtim"]) for i in range(9)] + [region("B_01", 1, 6, ["qtim"], ["qtim"])]
        w = mx.patient_weights(rows)
        self.assertAlmostEqual(w[:9].sum(), w[9:].sum())

    def test_the_logistic_fit_learns_which_signal_predicts_a_lesion(self):
        rng = np.random.default_rng(1)
        X = rng.normal(size=(400, 3))
        y = (X[:, 0] + 0.2 * rng.normal(size=400) > 0).astype(float)
        beta, _, _ = mx.fit_logistic(X, y, np.ones(400), l2=0.1)
        self.assertGreater(beta[1], 2.0)
        self.assertLess(abs(beta[2]) + abs(beta[3]), 1.0)

    def test_the_outline_used_is_the_most_trusted_expert_for_that_size(self):
        trust = {e: {b: 0.5 for b, _, _ in mx.TRUST_BANDS} for e in mx.EXPERTS}
        trust["nnunet24"]["10 mm or more"] = 0.9
        trust["qtim"]["under 5 mm"] = 0.9
        r = mx.Router(np.zeros(1), np.zeros(1), np.ones(1), 0.5, trust)
        self.assertEqual(r.outline_from(region("A_01", 1, 3.0, ["qtim", "nnunet24"], [])), "qtim")
        self.assertEqual(r.outline_from(region("A_01", 1, 14.0, ["qtim", "nnunet24"], [])), "nnunet24")

    def test_the_threshold_keeps_extra_marks_within_the_budget(self):
        rows = [region("A_01", 1, 6, ["qtim"], ["qtim"]), region("A_01", 2, 6, ["qtim"], []), region("A_02", 1, 6, ["qtim"], ["qtim"]),
                region("A_02", 2, 6, ["qtim"], [])]
        trust = mx.trust_table(rows)
        prob = np.array([0.9, 0.6, 0.8, 0.3])
        self.assertEqual(mx.choose_threshold(prob, rows, budget=0.5, trust=trust), 0.6)   # one wrong mark on two scans
        self.assertEqual(mx.choose_threshold(prob, rows, budget=0.0, trust=trust), 0.8)


class LeaveOnePatientOut(unittest.TestCase):
    def test_the_mixture_is_scored_only_on_patients_it_never_saw_beside_each_expert(self):
        rng = np.random.default_rng(2)
        scans, lesions = {}, []
        for p in range(6):
            for t in (1, 2):
                sid = f"P{p}_{t:02d}"
                regs, links = [], {}
                for i in range(1, 9):
                    small = i <= 4
                    real = rng.random() < 0.6
                    # qtim finds small real ones; nnunet the larger; the three-sequence AURORA marks everything
                    marked = ["aurora_t1_t1c_flair"] + (["qtim"] if real and small else []) + (["nnunet24"] if real and not small else [])
                    hits = [e for e in marked if real]
                    regs.append(region(sid, i, 3.0 if small else 12.0, marked, hits))
                    if real:
                        links[f"L{i}"] = {e: [i] for e in hits}
                        lesions.append({"scan": sid, "lesion": f"L{i}", "diameter_mm": 3.0 if small else 12.0,
                                        "band": "2 to under 5 mm" if small else "10 mm or more", "hard_call": small})
                scans[sid] = {"context": CTX, "regions": regs, "links": links}
        rep = mx.evaluate({"reference": "test", "scans": scans}, lesions)
        m = rep["methods"]
        self.assertEqual(set(m), set(mx.EXPERTS) | {"any expert (the ceiling)", "vote, 2 or more experts", "mixture"})
        self.assertEqual(rep["missed_by_every_published_model"]["2 to under 5 mm"], 0)
        self.assertEqual(rep["patients"], 6)
        # the mixture learns to keep what QTIM or nnU-Net marked and drop AURORA's lone marks
        mix_small = m["mixture"]["all_lesions"]["2 to under 5 mm"]
        self.assertEqual(mix_small["outlined"], mix_small["of"])
        self.assertEqual(m["mixture"]["all_lesions"]["10 mm or more"]["outlined"], m["mixture"]["all_lesions"]["10 mm or more"]["of"])
        self.assertLessEqual(m["mixture"]["extra_marks_per_scan"], m["qtim"]["extra_marks_per_scan"] + 1e-9)
        self.assertGreater(m["aurora_t1_t1c_flair"]["extra_marks_per_scan"], 1.0)


if __name__ == "__main__":
    unittest.main()


class WithTheCuratedModel(unittest.TestCase):
    def test_the_curated_model_joins_as_one_more_expert_and_is_compared_with_qtim(self):
        experts = mx.PUBLISHED + (mx.CURATED,)
        scans, lesions = {}, []
        for p in range(5):
            sid = f"P{p}_02"
            regs, links = [], {}
            for i in range(1, 5):
                marked = [mx.CURATED] + (["qtim"] if i == 1 else [])
                regs.append({"scan": sid, "region": i, "diameter_mm": 3.0, "marked": {e: e in marked for e in experts},
                             "volume_ul": {e: 5.0 if e in marked else 0.0 for e in experts}, "part_hits": {e: True for e in marked}, "positive": True})
                links[f"L{i}"] = {e: [i] for e in marked}
                lesions.append({"scan": sid, "lesion": f"L{i}", "diameter_mm": 3.0, "band": "2 to under 5 mm", "hard_call": True})
            scans[sid] = {"context": CTX, "regions": regs, "links": links}
        rep = mx.evaluate({"reference": "test", "experts": list(experts), "scans": scans}, lesions)
        self.assertEqual(rep["methods"][mx.CURATED]["hard_calls"]["2 to under 5 mm"]["outlined"], 20)
        self.assertEqual(rep["methods"]["qtim"]["hard_calls"]["2 to under 5 mm"]["outlined"], 5)
        self.assertEqual(rep["minus_qtim_on_hard_calls"][mx.CURATED]["2 to under 5 mm"]["difference"], 15)
        # the ceiling stays the published models' own, so it means the same with or without a curated model
        self.assertEqual(rep["methods"]["any expert (the ceiling)"]["hard_calls"]["2 to under 5 mm"]["outlined"], 5)
