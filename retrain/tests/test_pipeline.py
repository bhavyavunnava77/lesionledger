"""Checks of the retraining loop's rules. The masks here are small made-up grids for the
tests only: no reader's correction exists yet.

  .venv/bin/python -m unittest retrain.tests.test_pipeline -v
"""
import json
import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

import nibabel as nib
import numpy as np

from retrain import registry
from retrain.config import MIN_ACTIVE_SECONDS, MIN_LESIONS_PER_BAND, MIN_NEW_PATIENTS, MIN_NEW_SCANS
from retrain.contract import load_corrections
from retrain.curate import curate, reader_set
from retrain.gate import decide, score
from retrain.pull import command, pull
from retrain.review import is_review_day, next_review_day, review
from retrain.testset import is_test, split
from retrain.trigger import due

TRAIN_PATIENT = next(f"P{i:03d}" for i in range(1000) if not is_test(f"P{i:03d}"))
TEST_PATIENT = next(f"P{i:03d}" for i in range(1000) if is_test(f"P{i:03d}"))


def mask(*blobs):
    a = np.zeros((40, 40, 20), np.uint8)
    for x, y, z, r in blobs:
        a[x - r:x + r + 1, y - r:y + r + 1, z - r:z + r + 1] = 1
    return a


class Curation(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def correction(self, patient, scan, reader, data, seconds=120, shown=False):
        d = self.tmp / "corrections" / reader
        d.mkdir(parents=True, exist_ok=True)
        f = d / f"{patient}_{scan}.nii.gz"
        nib.save(nib.Nifti1Image(data, np.eye(4)), str(f))
        rec = {"record": "outline correction", "patient": patient, "scan": int(scan), "reader": reader, "mask_file": f.name, "expert_outline_shown": shown,
               "started_from": {"model": "M", "version": "1"}, "reading_time": {"active_seconds": seconds}, "recorded_at": "2026-12-01T00:00:00Z"}
        (d / f"{patient}_{scan}.json").write_text(json.dumps(rec))

    def run_curation(self):
        return curate(load_corrections(self.tmp / "corrections"), self.tmp / "curated")

    def test_two_readers_who_agree_make_a_label_of_what_both_marked(self):
        self.correction(TRAIN_PATIENT, "02", "A", mask((10, 10, 10, 3)))
        self.correction(TRAIN_PATIENT, "02", "B", mask((10, 11, 10, 3)))
        m = self.run_curation()
        self.assertEqual(len(m["cases"]), 1)
        self.assertEqual(m["cases"][0]["source"], "consensus of 2 readers")
        label = np.asarray(nib.load(str(Path(m["folder"]) / m["cases"][0]["mask"])).dataobj)
        self.assertEqual(int(label.sum()), int((mask((10, 10, 10, 3)) & mask((10, 11, 10, 3))).sum()))

    def test_one_person_under_two_spellings_of_their_label_is_one_reader(self):
        self.correction(TRAIN_PATIENT, "02", "Dr Lee", mask((10, 10, 10, 3)))
        self.correction(TRAIN_PATIENT, "02", "Dr. Lee", mask((10, 10, 10, 3)))
        m = self.run_curation()
        self.assertEqual(m["cases"], [])                                     # not a consensus of two
        self.assertEqual(len(m["waiting_for_a_second_reader"][0]["readers"]), 1)

    def test_a_small_focus_both_outlined_a_voxel_apart_goes_to_adjudication_and_is_never_lost(self):
        big = (10, 10, 10, 6)
        a_mask, b_mask = mask(big), mask(big)
        a_mask[30:32, 30:32, 10] = 1                                         # the same 2 mm focus,
        b_mask[32:34, 30:32, 10] = 1                                         # outlined side by side: linked, no voxel shared
        self.correction(TRAIN_PATIENT, "02", "A", a_mask)
        self.correction(TRAIN_PATIENT, "02", "B", b_mask)
        m = self.run_curation()
        self.assertEqual(m["cases"], [])
        self.assertIn("no voxel in common", m["needs_adjudication"][0]["why"])

    def test_a_record_missing_a_field_is_skipped_and_the_rest_still_load(self):
        self.correction(TRAIN_PATIENT, "02", "A", mask((10, 10, 10, 3)))
        self.correction(TRAIN_PATIENT, "03", "A", mask((10, 10, 10, 3)))
        f = self.tmp / "corrections" / "A" / f"{TRAIN_PATIENT}_03.json"
        rec = json.loads(f.read_text())
        del rec["reading_time"]
        f.write_text(json.dumps(rec))
        (self.tmp / "corrections" / "A" / "list.json").write_text("[1, 2]")
        got = load_corrections(self.tmp / "corrections")
        self.assertEqual([(c.patient, c.scan) for c in got], [(TRAIN_PATIENT, "02")])

    def test_one_reader_is_not_a_label(self):
        self.correction(TRAIN_PATIENT, "02", "A", mask((10, 10, 10, 3)))
        m = self.run_curation()
        self.assertEqual(m["cases"], [])
        self.assertEqual(m["waiting_for_a_second_reader"][0]["readers"], ["A"])

    def test_readers_who_differ_on_a_lesion_go_to_adjudication(self):
        self.correction(TRAIN_PATIENT, "02", "A", mask((10, 10, 10, 3), (30, 30, 10, 2)))  # A outlines a second lesion
        self.correction(TRAIN_PATIENT, "02", "B", mask((10, 10, 10, 3)))
        m = self.run_curation()
        self.assertEqual(m["cases"], [])
        self.assertIn("differ on 1 region", m["needs_adjudication"][0]["why"])

    def test_a_test_patient_a_rushed_save_and_a_shown_expert_outline_are_set_aside(self):
        self.correction(TEST_PATIENT, "01", "A", mask((10, 10, 10, 3)))
        self.correction(TEST_PATIENT, "01", "B", mask((10, 10, 10, 3)))
        self.correction(TRAIN_PATIENT, "03", "A", mask((10, 10, 10, 3)), seconds=MIN_ACTIVE_SECONDS - 1)
        self.correction(TRAIN_PATIENT, "03", "B", mask((10, 10, 10, 3)), shown=True)
        m = self.run_curation()
        self.assertEqual(m["cases"], [])
        self.assertEqual(sorted(s["why"].split(":")[0].split(" after")[0] for s in m["set_aside"]), ["saved", "test patient", "test patient", "the expert outline was on screen"])

    def test_the_same_labels_always_get_the_same_snapshot_id(self):
        self.correction(TRAIN_PATIENT, "02", "A", mask((10, 10, 10, 3)))
        self.correction(TRAIN_PATIENT, "02", "B", mask((10, 10, 10, 3)))
        self.assertEqual(self.run_curation()["snapshot"], self.run_curation()["snapshot"])


class TestSet(unittest.TestCase):
    def test_a_patient_is_in_or_out_for_good_and_about_one_in_five_is_in(self):
        ids = [f"BMETS{i:04d}" for i in range(1, 301)]
        train, test = split(ids)
        self.assertEqual(split(reversed(ids)), (train, test))
        self.assertTrue(45 <= len(test) <= 75, len(test))
        self.assertFalse(set(train) & set(test))


def table(under5, mid, big, extra, scans=40):
    """A scored model from 'found of total' per band."""
    recs = [{"lesions": [], "extra_marks": 0} for _ in range(scans)]
    for mm, (found, total) in ((3.0, under5), (7.0, mid), (15.0, big)):
        for i in range(total):
            recs[i % scans]["lesions"].append({"mm": mm, "found": i < found})
    recs[0]["extra_marks"] = extra
    return score(recs)


class Gate(unittest.TestCase):
    def test_it_does_not_decide_on_too_few_lesions(self):
        d = decide(table((0, 23), (9, 19), (15, 16), 6), table((10, 23), (14, 19), (16, 16), 4))
        self.assertEqual(d["decision"], "not enough test data")
        self.assertFalse(d["passed"])

    def test_it_passes_a_candidate_that_finds_more_small_lesions_and_loses_nothing(self):
        n = MIN_LESIONS_PER_BAND
        self.assertTrue(decide(table((5, n), (20, n), (28, n), 10), table((12, n), (21, n), (28, n), 10))["passed"])

    def test_it_fails_a_candidate_that_is_no_better_on_small_lesions_or_worse_on_large_ones_or_noisier(self):
        n = MIN_LESIONS_PER_BAND
        cur = table((5, n), (20, n), (28, n), 10)
        self.assertFalse(decide(cur, table((5, n), (25, n), (30, n), 10))["passed"])    # no better where it matters
        self.assertFalse(decide(cur, table((12, n), (20, n), (24, n), 10))["passed"])   # lost large lesions
        self.assertFalse(decide(cur, table((12, n), (20, n), (28, n), 40))["passed"])   # many more extra marks


class Trigger(unittest.TestCase):
    def cases(self, scans, patients):
        return {"kind": "reader corrections", "cases": [{"patient": f"P{i % patients}", "scan": f"{i:02d}"} for i in range(scans)]}

    def test_a_run_is_due_only_with_enough_new_scans_from_enough_patients(self):
        self.assertFalse(due(self.cases(MIN_NEW_SCANS - 1, MIN_NEW_PATIENTS), {"versions": []})["due"])
        self.assertFalse(due(self.cases(MIN_NEW_SCANS, MIN_NEW_PATIENTS - 1), {"versions": []})["due"])
        self.assertTrue(due(self.cases(MIN_NEW_SCANS, MIN_NEW_PATIENTS), {"versions": []})["due"])

    def test_not_twice_in_a_month_and_never_on_a_smoke_set(self):
        m = self.cases(MIN_NEW_SCANS, MIN_NEW_PATIENTS)
        reg = {"versions": [{"id": "v1", "status": "candidate", "added": "2026-12-01 00:00 UTC", "trained_on_scans": []}]}
        self.assertFalse(due(m, reg, datetime(2026, 12, 10, tzinfo=timezone.utc))["due"])
        self.assertTrue(due(m, reg, datetime(2027, 1, 15, tzinfo=timezone.utc))["due"])
        self.assertFalse(due({**m, "kind": "SMOKE TEST: expert outlines"}, {"versions": []})["due"])


class MonthlyReview(unittest.TestCase):
    def test_the_check_is_on_the_first_monday_and_only_then(self):
        self.assertTrue(is_review_day(date(2026, 12, 7)))
        self.assertFalse(is_review_day(date(2026, 12, 14)))  # a Monday, but the second
        self.assertFalse(is_review_day(date(2026, 12, 1)))   # the first, but a Tuesday
        self.assertEqual(next_review_day(date(2026, 12, 8)), date(2027, 1, 4))
        self.assertEqual(next_review_day(date(2026, 12, 7)), date(2026, 12, 7))

    def test_with_no_corrections_the_review_says_so_and_starts_nothing(self):
        tmp = Path(tempfile.mkdtemp())
        r = review(date(2026, 12, 7), tmp / "corrections", tmp / "curated", {"versions": []})
        self.assertEqual((r["corrections_on_file"], r["labels"], r["run_due"], r["action"]), (0, 0, False, "none"))
        self.assertIn("0 new curated scans", r["why"])
        self.assertTrue(r["scheduled_review_day"])


class ReaderSet(unittest.TestCase):
    """One reader's own corrections, for that reader's own model: never the shared one."""

    def corr(self, root, reader, seconds=60, patient=None):
        d = root / reader
        d.mkdir(parents=True, exist_ok=True)
        p = patient or TRAIN_PATIENT
        nib.save(nib.Nifti1Image(mask((10, 10, 5, 3)), np.eye(4)), str(d / f"{p}_02.nii.gz"))
        (d / f"{p}_02.json").write_text(json.dumps({"record": "outline correction", "patient": p, "scan": "02", "reader": reader, "mask_file": f"{p}_02.nii.gz",
                                                     "reading_time": {"active_seconds": seconds}, "started_from": None, "expert_outline_shown": False, "recorded_at": "2026-12-01T00:00:00Z"}))

    def test_a_reader_set_holds_only_that_reader_and_says_whose_it_is(self):
        tmp = Path(tempfile.mkdtemp())
        self.corr(tmp / "c", "dr-a")
        self.corr(tmp / "c", "dr-b")
        m = reader_set(load_corrections(tmp / "c"), "dr-a", tmp / "out")
        self.assertEqual(([c["readers"] for c in m["cases"]], m["scope"], m["reader"], m["synthetic"]), ([["dr-a"]], "reader", "dr-a", False))
        self.assertIn("never the shared model", m["kind"])

    def test_synthetic_only_for_a_synthetic_reader_and_kept_out_of_the_shared_set(self):
        tmp = Path(tempfile.mkdtemp())
        self.corr(tmp / "c", "test-synthetic-reader-A", seconds=0)
        with self.assertRaises(ValueError):
            reader_set(load_corrections(tmp / "c"), "test-synthetic-reader-A", tmp / "out", synthetic=False)
        with self.assertRaises(ValueError):
            reader_set(load_corrections(tmp / "c"), "dr-a", tmp / "out", synthetic=True)
        m = reader_set(load_corrections(tmp / "c"), "test-synthetic-reader-A", tmp / "out", synthetic=True)
        self.assertEqual(len(m["cases"]), 1)  # a synthetic edit may skip the time rule, and is marked as such
        self.assertTrue(m["kind"].startswith("SYNTHETIC"))
        shared = curate(load_corrections(tmp / "c"), tmp / "shared")
        self.assertEqual((len(shared["cases"]), shared["set_aside"][0]["why"]), (0, "made by an automated test, not a reader"))

    def test_a_real_reader_still_needs_a_real_read_and_never_a_test_patient(self):
        tmp = Path(tempfile.mkdtemp())
        self.corr(tmp / "c", "dr-a", seconds=3)
        self.assertEqual(reader_set(load_corrections(tmp / "c"), "dr-a", tmp / "out")["set_aside"][0]["why"], "saved after 3 s")
        tmp = Path(tempfile.mkdtemp())
        self.corr(tmp / "c", "dr-a", patient=TEST_PATIENT)
        self.assertEqual(reader_set(load_corrections(tmp / "c"), "dr-a", tmp / "out")["cases"], [])


class Collection(unittest.TestCase):
    def test_the_pull_only_copies_down_and_never_takes_a_test_save_for_a_reader(self):
        tmp = Path(tempfile.mkdtemp())
        calls = []

        def fake(cmd, check):
            calls.append(cmd)
            # What the bucket would hand over: one reader's record, and a folder an automated check left.
            for who in ("dr-a", "e2e-trainer-check"):
                (tmp / who).mkdir(parents=True, exist_ok=True)
                (tmp / who / "P001_01_x.json").write_text("{}")

        got = pull("lesionledger-models-test", tmp, run=fake)
        cmd = calls[0]
        self.assertEqual(cmd[:4], ["aws", "s3", "sync", "s3://lesionledger-models-test/corrections/"])
        self.assertNotIn("--delete", cmd)  # nothing is removed on either side
        for skipped in ("e2e-*", "test-*", "selftest-*"):
            self.assertEqual(cmd[cmd.index(skipped) - 1], "--exclude")
        self.assertEqual(got["readers"], ["dr-a"])  # the automated check is not a reader
        self.assertEqual(command("b" * 5, tmp)[4], str(tmp))

    def test_the_pull_refuses_something_that_is_not_a_bucket_name(self):
        with self.assertRaises(ValueError):
            pull("s3://x; rm -rf /", Path(tempfile.mkdtemp()), run=lambda *a, **k: None)


class Registry(unittest.TestCase):
    def test_a_version_needs_its_lineage_a_passed_gate_and_a_person_to_be_released(self):
        path = Path(tempfile.mkdtemp()) / "registry.json"
        with self.assertRaises(ValueError):
            registry.add({"id": "v1", "status": "candidate"}, path)  # no base, labels or job
        registry.add({"id": "v1", "status": "candidate", "base": "b", "data_snapshot": "s", "job": "j"}, path)
        with self.assertRaises(ValueError):
            registry.promote("v1", "shadow", {"passed": False}, "A person", path)
        with self.assertRaises(ValueError):
            registry.promote("v1", "released", {"passed": True}, "A person", path)  # shadow comes first
        with self.assertRaises(ValueError):
            registry.promote("v1", "shadow", {"passed": True}, " ", path)  # nobody signed
        registry.promote("v1", "shadow", {"passed": True}, "A person", path)
        reg = registry.promote("v1", "released", {"passed": True}, "A person", path)
        self.assertEqual(reg["versions"][0]["status"], "released")


if __name__ == "__main__":
    unittest.main()


class GateChance(unittest.TestCase):
    def test_a_gain_inside_chance_does_not_pass_and_a_clear_gain_does(self):
        from retrain.gate import decide
        def scored(found_small):
            return {"scans": 10, "extra_marks_per_scan": 0.2, "bands": {"under 5 mm": {"found": found_small, "lesions": 40},
                    "5 to under 10 mm": {"found": 30, "lesions": 40}, "10 mm or more": {"found": 38, "lesions": 40}}}
        cur, cand = scored(20), scored(21)
        one_lucky = [("P1", True, False)] + [(f"P{i}", True, True) for i in range(2, 21)]
        self.assertTrue(decide(cur, cand)["passed"])                    # without pairs: the old, lenient answer
        d = decide(cur, cand, one_lucky)
        self.assertFalse(d["passed"])
        self.assertTrue(any("within chance" in r for r in d["reasons"]))
        clear = [(f"P{i}", True, False) for i in range(1, 21)]
        self.assertTrue(decide(cur, scored(40), clear)["passed"])
        # A clear loss is called a loss, never "within chance".
        worse = decide(cur, scored(5), [(f"P{i}", False, True) for i in range(1, 21)])
        self.assertFalse(worse["passed"])
        self.assertTrue(worse["gain"]["worse_beyond_chance"])
        self.assertTrue(any("worse, beyond chance" in r for r in worse["reasons"]))


class RegistryRescore(unittest.TestCase):
    def test_only_a_candidates_gate_answer_can_be_replaced_and_it_says_when(self):
        path = Path(tempfile.mkdtemp()) / "registry.json"
        path.write_text(json.dumps({"versions": [
            {"id": "c", "status": "candidate", "gate": {"old": 1}},
            {"id": "s", "status": "shadow", "gate": {"signed": 1}, "promoted_by": "Dr X"}]}))
        self.assertTrue(registry.rescore("c", {"new": 2}, path))
        self.assertFalse(registry.rescore("c", {"new": 2}, path))            # nothing changed: nothing rewritten
        self.assertFalse(registry.rescore("s", {"new": 2}, path))            # a signed gate answer is never rewritten
        self.assertFalse(registry.rescore("missing", {"new": 2}, path))
        got = {v["id"]: v for v in json.loads(path.read_text())["versions"]}
        self.assertEqual(got["c"]["gate"], {"new": 2})
        self.assertIn("gate_rescored", got["c"])
        self.assertEqual(got["s"]["gate"], {"signed": 1})
