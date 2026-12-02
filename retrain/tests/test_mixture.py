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


CTX = {"field_3t": 1.0, "radiation_since_previous": 0.0, "cavity": 0.0}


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


class EdgeCases(unittest.TestCase):
    def scans(self, patients=("P1", "P2", "P3")):
        out, lesions = {}, []
        for p in patients:
            sid = f"{p}_01"
            out[sid] = {"context": CTX, "regions": [region(sid, 1, 6.0, ["qtim"], ["qtim"])], "links": {"L1": {"qtim": [1]}}}
            lesions.append({"scan": sid, "lesion": "L1", "diameter_mm": 6.0, "band": "5 to under 10 mm", "hard_call": True})
        return out, lesions

    def test_a_scan_no_expert_marked_is_scored_as_everything_missed_not_dropped(self):
        scans, lesions = self.scans()
        scans["P1_02"] = {"context": CTX, "regions": [], "links": {}}       # the reader outlined a lesion; every expert left the scan empty
        lesions.insert(0, {"scan": "P1_02", "lesion": "L1", "diameter_mm": 3.0, "band": "2 to under 5 mm", "hard_call": True})
        rep = mx.evaluate({"reference": "t", "scans": scans}, lesions)
        self.assertIn(mx.MIXTURE, rep["methods"])
        small = rep["methods"][mx.MIXTURE]["hard_calls"]["2 to under 5 mm"]
        self.assertEqual((small["outlined"], small["of"]), (0, 1))
        self.assertEqual(rep["extra_marks_by_scan"][mx.MIXTURE]["P1_02"], 0)

    def test_fewer_than_two_patients_is_nothing_to_score_not_a_crash(self):
        scans, lesions = self.scans(("P1",))
        with self.assertRaises(mx.NothingToScore):
            mx.evaluate({"reference": "t", "scans": scans}, lesions)
        with self.assertRaises(mx.NothingToScore):
            mx.evaluate({"reference": "t", "scans": {}}, [])

    def test_a_patient_is_held_out_by_its_whole_id(self):
        scans, lesions = self.scans(("P1", "P1_b", "P2"))                    # "P1" is a prefix of "P1_b"
        rep = mx.evaluate({"reference": "t", "scans": scans}, lesions)
        self.assertEqual(rep["patients"], 3)
        self.assertEqual(len(rep["lesions"]), 3)                             # every lesion scored once
        self.assertEqual(sum(rep["methods"]["qtim"]["hard_calls"]["5 to under 10 mm"][k] for k in ("outlined",)), 3)


class ExtraMarks(unittest.TestCase):
    def test_an_experts_extra_marks_are_its_own_components_that_reach_no_lesion(self):
        shape, zooms = (60, 40, 20), np.ones(3)
        reference = cube(shape, 10, 10, 10, 2).astype(np.int32)
        masks = {e: np.zeros(shape, bool) for e in mx.PUBLISHED}
        # qtim: one mark on the lesion, and two separate marks far away that a second expert's
        # single large mark joins into one region
        masks["qtim"] = cube(shape, 10, 10, 10, 1) | cube(shape, 40, 10, 10, 1) | cube(shape, 46, 10, 10, 1)
        masks["nnunet24"] = np.zeros(shape, bool)
        masks["nnunet24"][38:49, 9:12, 9:12] = True
        regions, _ = mx.scan_rows(masks, reference, zooms, "P_01")
        far = next(r for r in regions if r["marked"]["nnunet24"])
        self.assertEqual(far["extra"], {"qtim": 2, "nnunet24": 1})           # two of qtim's marks, one of nnunet's, in one region
        on = next(r for r in regions if not r["marked"]["nnunet24"])
        self.assertEqual(on["extra"]["qtim"], 0)
        self.assertEqual(mx.false_marks(regions, [True] * len(regions), [["qtim"]] * len(regions)), 2)
        self.assertEqual(mx.extra_marks(far, ["qtim", "nnunet24"]), 1)       # several outlines together: one mark
        # the app's own comparison counts the same two
        from scripts.model_slot import compare
        rows, _ = compare(reference.astype(np.int64), masks["qtim"], zooms)
        self.assertEqual(sum(r["status"] == "model_only" for r in rows), 2)


class ReadersGrid(unittest.TestCase):
    def test_an_outline_saved_on_the_display_crop_is_put_back_on_the_scan_grid(self):
        import tempfile
        from pathlib import Path
        import nibabel as nib
        tmp = Path(tempfile.mkdtemp())
        native = np.zeros((40, 40, 20), np.uint8)
        native[20:23, 20:23, 10:12] = 1
        aff = np.diag([0.5, 0.5, 1.0, 1.0])
        crop_aff = aff.copy()
        crop_aff[:3, 3] = aff[:3, :3] @ np.array([8, 6, 4])                 # the crop starts at voxel (8, 6, 4)
        label = nib.Nifti1Image(native[8:36, 6:38, 4:18], crop_aff)
        ref = nib.Nifti1Image(np.zeros((40, 40, 20), np.uint8), aff)
        self.assertTrue(np.array_equal(mx.on_grid(label, ref), native))
        self.assertTrue(np.array_equal(mx.on_grid(nib.Nifti1Image(native, aff), ref), native))
        with self.assertRaises(ValueError):                                  # another voxel size is not a crop
            mx.on_grid(nib.Nifti1Image(native, np.diag([1.0, 1.0, 1.0, 1.0])), ref)
        # end to end: the cropped label and native-grid experts give the same rows as a native label
        for e in mx.PUBLISHED:
            nib.save(nib.Nifti1Image(native if e == "qtim" else np.zeros_like(native), aff), str(tmp / f"P_01_{e}.nii.gz"))
        nib.save(label, str(tmp / "crop.nii.gz"))
        nib.save(nib.Nifti1Image(native, aff), str(tmp / "full.nii.gz"))
        rows = {n: mx.build_rows_for(["P_01"], lambda s, n=n: tmp / f"{n}.nii.gz", lambda e, s: tmp / f"{s}_{e}.nii.gz", mx.PUBLISHED, {}, "t") for n in ("crop", "full")}
        self.assertEqual(rows["crop"]["left_out"], {})
        self.assertEqual(rows["crop"]["scans"], rows["full"]["scans"])
        self.assertEqual(rows["crop"]["scans"]["P_01"]["links"], {"L1": {"qtim": [1]}})

    def test_the_previous_scan_counts_as_read_even_when_it_could_not_be_scored(self):
        import tempfile
        from pathlib import Path
        import nibabel as nib
        tmp = Path(tempfile.mkdtemp())
        a = np.zeros((30, 30, 10), np.uint8)
        a[10:13, 10:13, 4:6] = 1
        b = a.copy()
        b[20:23, 20:23, 4:6] = 1
        paths = {"P_01": tmp / "1.nii.gz", "P_02": tmp / "2.nii.gz"}
        nib.save(nib.Nifti1Image(a, np.eye(4)), str(paths["P_01"]))
        nib.save(nib.Nifti1Image(b, np.eye(4)), str(paths["P_02"]))
        scored_only = mx.lesion_table(["P_02"], paths.__getitem__)                                   # scan 1 was left out of the rows
        self.assertEqual({r["previous_scan_read"] for r in scored_only}, {False})
        with_all = mx.lesion_table(["P_02"], paths.__getitem__, outlined_by_reader=set(paths))
        self.assertEqual(sorted(r["hard_call"] for r in with_all), [False, True])


class Vetting(unittest.TestCase):
    """A reader's own model may outline on its own authority only what a published model also marks."""

    def scans(self):
        experts = mx.PUBLISHED + (mx.CURATED,)
        def reg(sid, i, marked, hits, mm=3.0, extra=None):
            return {"scan": sid, "region": i, "diameter_mm": mm, "marked": {e: e in marked for e in experts},
                    "volume_ul": {e: 9.0 if e in marked else 0.0 for e in experts}, "part_hits": {e: e in hits for e in marked},
                    "extra": {e: (extra if extra is not None else int(e not in hits)) for e in marked}, "positive": bool(hits)}
        scans, lesions = {}, []
        for p in range(4):
            sid = f"P{p}_02"
            regs = [
                reg(sid, 1, ["curated", "qtim"], ["curated", "qtim"]),   # both mark the lesion: stands
                reg(sid, 2, ["curated"], ["curated"]),                   # the curated model alone, a real lesion: a question
                reg(sid, 3, ["curated"], []),                            # the curated model alone, nothing there: a question
                reg(sid, 4, ["curated", "nnunet24"], []),                # two models mark what the reader did not: stands, and counts as an extra mark
            ]
            scans[sid] = {"context": CTX, "regions": regs, "links": {"L1": {"curated": [1], "qtim": [1]}, "L2": {"curated": [2]}}}
            for i in (1, 2):
                lesions.append({"scan": sid, "lesion": f"L{i}", "diameter_mm": 3.0, "band": "2 to under 5 mm", "hard_call": True})
        return {"reference": "t", "experts": list(experts), "scans": scans}, lesions

    def test_a_mark_stands_only_when_a_published_model_also_makes_it(self):
        from retrain.vetting import alone, stands
        rows, _ = self.scans()
        regs = rows["scans"]["P0_02"]["regions"]
        self.assertEqual([stands(r, mx.CURATED, mx.PUBLISHED) for r in regs], [True, False, False, True])
        self.assertEqual([alone(r, mx.CURATED, mx.PUBLISHED) for r in regs], [False, True, True, False])
        # another reader's model, or the model itself, is not an independent witness
        self.assertFalse(stands({"marked": {"curated": True}}, mx.CURATED, mx.PUBLISHED))

    def test_the_vetted_model_is_scored_on_what_stands_and_loses_what_it_found_alone(self):
        rows, lesions = self.scans()
        rep = mx.evaluate(rows, lesions)
        as_trained, vetted = rep["methods"][mx.CURATED], rep["methods"][mx.CURATED_VETTED]
        band = "2 to under 5 mm"
        self.assertEqual(as_trained["hard_calls"][band]["outlined"], 8)          # both lesions on every scan
        self.assertEqual(vetted["hard_calls"][band]["outlined"], 4)              # the one found alone is held back
        self.assertEqual(as_trained["extra_marks_per_scan"], 2.0)                # regions 3 and 4
        self.assertEqual(vetted["extra_marks_per_scan"], 1.0)                    # region 4 stands; region 3 became a question
        self.assertEqual(rep["differences_on_hard_calls"]["curated_vetted minus curated"][band]["difference"], -4)

    def test_the_second_look_list_holds_every_lone_mark_and_says_how_many_the_reader_had_outlined(self):
        from retrain.vetting import second_look
        rows, _ = self.scans()
        look = second_look(rows["scans"], mx.CURATED, mx.PUBLISHED)
        self.assertEqual(look["summary"], {"questions": 8, "reader_had_outlined": 4, "reader_had_not": 4, "scans": 4, "questions_per_scan": 2.0})
        self.assertEqual({(q["scan"], q["region"]) for q in look["questions"]}, {(f"P{p}_02", i) for p in range(4) for i in (2, 3)})

    def test_without_a_curated_model_nothing_is_vetted(self):
        scans, lesions = EdgeCases().scans()
        rep = mx.evaluate({"reference": "t", "scans": scans}, lesions)
        self.assertNotIn(mx.CURATED_VETTED, rep["methods"])


if __name__ == "__main__":
    unittest.main()
