"""The cycle's decisions, the fold plan, collection of a cross-fit run, and the gate on its results.

  .venv/bin/python -m unittest retrain.tests.test_cycle -v
"""
import tempfile
import unittest
from pathlib import Path

import nibabel as nib
import numpy as np

from retrain import collect_crossfit, cycle, folds, mixture
from retrain.testset import is_test


def entry(slug, due_now, state=None, new=60):
    return {"slug": slug, "set": {"folder": f"/x/reader-{slug}-0123456789ab", "due": {"due": due_now, "why": "", "new_scans": new}},
            "state": state or {"exists": False}}


RUNNING = {"exists": True, "finished": False, "failed": [], "collected": False}
DONE = {"exists": True, "finished": True, "failed": [], "collected": False}


class Actions(unittest.TestCase):
    def test_what_a_pass_does_for_one_reader_follows_from_their_run(self):
        self.assertEqual(cycle.actions({}, {"exists": False}), [])
        self.assertEqual(cycle.actions({}, RUNNING), ["wait for the run"])
        self.assertEqual(cycle.actions({}, DONE), ["collect", "rebuild the mixture", "gate"])
        self.assertEqual(cycle.actions({}, {**DONE, "collected": True}), ["gate"])
        self.assertEqual(cycle.actions({}, {**DONE, "collected": True, "registered": True}), [])   # scored once, not every pass
        self.assertEqual(cycle.actions({}, {"exists": True, "finished": False, "failed": ["j"], "collected": False}), ["report the failed run"])


class ManyReaders(unittest.TestCase):
    def test_every_due_reader_is_queued_and_one_run_starts_at_a_time(self):
        entries = [entry("dr-a", True, new=60), entry("dr-b", True, new=200), entry("dr-c", False), entry("dr-d", True, new=90)]
        plan = cycle.plan_pass(entries, {"dr-b": 1})
        # readers without a curated model first (most new scans first), then those who have one
        self.assertEqual(plan["queue"], ["reader-dr-d-0123456789ab", "reader-dr-a-0123456789ab", "reader-dr-b-0123456789ab"])
        self.assertEqual(plan["launch"], "reader-dr-d-0123456789ab")
        self.assertEqual(set(plan["per_reader"]), {"dr-a", "dr-b", "dr-c", "dr-d"})

    def test_nothing_starts_while_any_readers_run_is_in_flight(self):
        entries = [entry("dr-a", True, {**RUNNING, "set": "reader-dr-a-0123456789ab"}), entry("dr-b", True)]
        plan = cycle.plan_pass(entries, {})
        self.assertEqual(plan["queue"], ["reader-dr-b-0123456789ab"])     # dr-b waits its turn
        self.assertIsNone(plan["launch"])
        self.assertEqual(plan["per_reader"]["dr-a"], ["wait for the run"])

    def test_a_readers_finished_run_is_collected_and_never_restarted_in_the_same_pass(self):
        entries = [entry("dr-a", True, {**DONE, "set": "reader-dr-a-0123456789ab"}), entry("dr-b", True)]
        plan = cycle.plan_pass(entries, {})
        self.assertEqual(plan["per_reader"]["dr-a"], ["collect", "rebuild the mixture", "gate"])
        self.assertEqual(plan["launch"], "reader-dr-b-0123456789ab")     # another reader may start
        failed = [entry("dr-a", True, {**DONE, "finished": False, "failed": ["j"], "set": "reader-dr-a-0123456789ab"})]
        self.assertEqual(cycle.plan_pass(failed, {})["launch"], "reader-dr-a-0123456789ab")   # a failed run may be tried again

    def test_when_aws_cannot_be_asked_nothing_waits_as_if_running_and_nothing_starts(self):
        unknown = {"exists": True, "finished": False, "failed": [], "collected": False, "unknown": ["j"], "set": "reader-dr-a-0123456789ab"}
        plan = cycle.plan_pass([entry("dr-a", False, unknown), entry("dr-b", True)], {})
        self.assertIn("cannot reach AWS", plan["per_reader"]["dr-a"][0])
        self.assertIsNone(plan["launch"])

    def test_a_collected_run_needs_no_call_to_aws(self):
        from retrain.readers import Workspace
        tmp = Path(tempfile.mkdtemp())
        ws = Workspace("dr-a", base=tmp)
        ws.curated.mkdir(parents=True)
        (ws.curated / "collected.json").write_text('{"folds": {"0": {"job": "ll-crossfit-20261201-100000-f0"}}}')
        ledger = tmp / "ledger"
        ledger.write_text("0 ll-crossfit-20261201-100000-f0 t reader-dr-a-0123456789ab\n")
        old = collect_crossfit.LEDGER
        collect_crossfit.LEDGER = ledger
        try:
            def boom(job):
                raise AssertionError("AWS was asked")
            st = cycle.run_state(ws, {"versions": []}, status=boom)
        finally:
            collect_crossfit.LEDGER = old
        self.assertTrue(st["finished"] and st["collected"])

    def test_each_reader_has_their_own_workspace_and_router(self):
        from retrain.readers import Workspace, slug_of_set
        a, b = Workspace("Dr A. Rao"), Workspace("dr-b")
        self.assertNotEqual(a.curated, b.curated)
        self.assertNotEqual(a.router, b.router)
        self.assertEqual(Workspace(None).slug, "shared")
        self.assertEqual(slug_of_set("reader-Dr-A-Rao-0123456789ab"), "Dr-A-Rao")
        self.assertEqual(slug_of_set("0123456789ab"), "shared")

    def test_reading_time_is_reported_only_from_what_was_recorded(self):
        from types import SimpleNamespace
        from retrain.readers import reading_time
        self.assertEqual(reading_time([])["median_seconds_per_scan"], None)
        r = reading_time([SimpleNamespace(active_seconds=40), SimpleNamespace(active_seconds=80), SimpleNamespace(active_seconds=0)])
        self.assertEqual((r["corrections"], r["timed"], r["median_seconds_per_scan"], r["total_minutes"]), (3, 2, 60, 2.0))


class ScoredOnTheirOwnOutlines(unittest.TestCase):
    def test_hard_calls_come_from_the_readers_own_previous_scan_and_are_unknown_without_it(self):
        tmp = Path(tempfile.mkdtemp())
        def save(name, blobs):
            a = np.zeros((40, 40, 20), np.uint8)
            for x, y in blobs:
                a[x - 1:x + 2, y - 1:y + 2, 9:12] = 1
            nib.save(nib.Nifti1Image(a, np.eye(4)), str(tmp / name))
            return tmp / name
        paths = {"P_01": save("P_01.nii.gz", [(10, 10)]), "P_02": save("P_02.nii.gz", [(10, 10), (30, 30)]), "Q_03": save("Q_03.nii.gz", [(20, 20)])}
        rows = mixture.lesion_table(sorted(paths), paths.__getitem__)
        p2 = [r for r in rows if r["scan"] == "P_02"]
        self.assertEqual(sorted(r["hard_call"] for r in p2), [False, True])        # the new one at (30, 30) only
        q3 = [r for r in rows if r["scan"] == "Q_03"]
        self.assertEqual([(r["hard_call"], r["previous_scan_read"]) for r in q3], [(False, False)])   # unknown, never guessed


class Folds(unittest.TestCase):
    def test_every_training_patient_is_outlined_once_by_a_fold_that_never_saw_it_and_test_patients_by_all(self):
        scans = [f"P{p:03d}_{t:02d}" for p in range(40) for t in (1, 2)]
        plan = folds.plan(scans)
        train_scans = [s for s in scans if not is_test(s.rsplit("_", 1)[0])]
        outlined = [s for f in plan for s in f["predict"] if not is_test(s.rsplit("_", 1)[0])]
        self.assertEqual(sorted(outlined), sorted(train_scans))
        for f in plan:
            self.assertFalse(set(f["train"]) & {s.rsplit("_", 1)[0] for s in f["predict"]})
            self.assertTrue(all(not is_test(p) for p in f["train"]))
        test_scans = [s for s in scans if is_test(s.rsplit("_", 1)[0])]
        self.assertTrue(test_scans)
        for f in plan:
            self.assertTrue(set(test_scans) <= set(f["predict"]))
        sizes = [len(f["left_out"]) for f in plan]
        self.assertLessEqual(max(sizes) - min(sizes), 1)
        self.assertEqual(folds.assign(["P001", "P002", "P003"]), folds.assign(["P003", "P002", "P001"]))


class Collect(unittest.TestCase):
    def test_training_patients_come_from_their_one_fold_and_test_patients_from_the_vote(self):
        tmp = Path(tempfile.mkdtemp())
        test_p = next(f"T{i:03d}" for i in range(500) if is_test(f"T{i:03d}"))
        train_p = next(f"R{i:03d}" for i in range(500) if not is_test(f"R{i:03d}"))
        folders, runs = {}, {}
        for f in range(4):
            d = tmp / f"f{f}"
            d.mkdir()
            a = np.zeros((10, 10, 10), np.uint8)
            if f < 2:
                a[2:4, 2:4, 2:4] = 1       # two of four folds mark this
            if f == 0:
                a[6:8, 6:8, 6:8] = 1       # one of four
            nib.save(nib.Nifti1Image(a, np.eye(4)), str(d / f"{test_p}_01_curated_core.nii.gz"))
            outlined = {f"{test_p}_01": {}}
            if f == 1:
                nib.save(nib.Nifti1Image(a, np.eye(4)), str(d / f"{train_p}_01_curated_core.nii.gz"))
                outlined[f"{train_p}_01"] = {}
            folders[f] = d
            runs[f] = {"outlined": outlined, "failed": {}, "weights_md5": "x", "trained_on_scans": [], "training_seconds": 1, "device": "t",
                       "label_snapshot": "s", "reader": "r", "job": f"j-f{f}"}
        rec = collect_crossfit.collect(runs, folders, tmp / "out")
        self.assertEqual(rec["kept"], 2)
        voted = np.asarray(nib.load(str(tmp / "out" / f"{test_p}_01_curated_core.nii.gz")).dataobj)
        self.assertEqual(int(voted.sum()), 8)                     # half the folds: kept; one fold alone: not
        self.assertIn("never trained on this patient", rec["source"][f"{train_p}_01"])
        ledger = ("0 ll-crossfit-20261201-100000-f0 t s\n0 ll-crossfit-20261201-110000-f0 a s\n1 ll-crossfit-20261201-110000-f1 a s\n"
                  "0 ll-crossfit-20261201-110000-r1-f0 b s\n")
        self.assertEqual(collect_crossfit.latest_run(ledger), [(0, "ll-crossfit-20261201-110000-r1-f0", "b", "s"), (1, "ll-crossfit-20261201-110000-f1", "a", "s")])
        two = ("0 ll-crossfit-20261201-100000-f0 t reader-dr-a-0123456789ab\n"
               "0 ll-crossfit-20261201-120000-f0 t reader-dr-b-0123456789ab\n")
        self.assertEqual(collect_crossfit.latest_run(two, "dr-a")[0][1], "ll-crossfit-20261201-100000-f0")   # each reader's own latest run
        self.assertEqual(collect_crossfit.latest_run(two, "dr-b")[0][1], "ll-crossfit-20261201-120000-f0")
        self.assertEqual(collect_crossfit.latest_run(two, "shared"), [])


class GateOnTheCrossFit(unittest.TestCase):
    def test_the_curated_model_is_gated_against_the_best_published_model_with_the_chance_rule(self):
        table, methods = [], {}
        for p in range(12):
            for i in range(9):  # three lesions in each of the gate's size bands
                table.append({"scan": f"P{p:02d}_01", "lesion": f"L{i}", "diameter_mm": (3.0, 7.0, 12.0)[i // 3], "band": "x", "hard_call": True,
                              "outlined_by": {"qtim": i == 0 or i >= 3, "nnunet24": i >= 3, mixture.CURATED: True, "mixture": i >= 3}})
        for k in ("qtim", "nnunet24", mixture.CURATED, "mixture"):
            methods[k] = {"name": k, "extra_marks_per_scan": 0.2}
        keys = ("qtim", "nnunet24", mixture.CURATED, "mixture")
        test_p = [p for p in range(12) if cycle.is_test(f"P{p:02d}")]
        # extra marks: the curated model makes one on every test patient's scan and none elsewhere
        by_scan = {k: {f"P{p:02d}_01": int(k == mixture.CURATED and p in test_p) for p in range(12)} for k in keys}
        g = cycle.gate_all({"lesions": table, "methods": methods, "scans": 12, "extra_marks_by_scan": by_scan})
        if test_p:  # the frozen-test gate is given the test scans' own extra marks, not every scan's
            frozen = g["curated against qtim"]["frozen_test_patients"]
            self.assertEqual(frozen["scans"], len(test_p))
        self.assertEqual(set(g), {"curated against nnunet24", "curated against qtim", "mixture against qtim"})   # no vetted model in this table: none is gated
        self.assertTrue(g["curated against qtim"]["every_patient_never_seen"]["passed"])
        self.assertTrue(any("beyond chance" in r for r in g["curated against nnunet24"]["every_patient_never_seen"]["reasons"]))
        self.assertFalse(g["mixture against qtim"]["every_patient_never_seen"]["passed"])


if __name__ == "__main__":
    unittest.main()


class CadencePerReader(unittest.TestCase):
    def test_a_readers_run_resets_that_readers_cadence_and_no_one_elses(self):
        from datetime import datetime, timezone
        from retrain.trigger import due
        cases = [{"patient": f"P{i:03d}", "scan": f"{t:02d}"} for i in range(12) for t in (1, 2, 3, 4, 5)]
        reader_set = {"scope": "reader", "reader": "dr-a", "kind": "reader-specific", "cases": cases}
        other = {"scope": "reader", "reader": "dr-b", "kind": "reader-specific", "cases": cases}
        shared = {"kind": "consensus", "cases": cases}
        now = datetime(2026, 12, 1, tzinfo=timezone.utc)
        empty = {"versions": []}
        self.assertTrue(due(reader_set, empty, now)["due"])
        reg = {"versions": [{"id": "curated-dr-a", "status": "candidate", "reader": "dr-a", "added": "2026-12-01 10:00 UTC",
                             "trained_on_scans": [f"{c['patient']}_{c['scan']}" for c in cases]}]}
        self.assertFalse(due(reader_set, reg, now)["due"])            # nothing new for dr-a
        self.assertTrue(due(other, reg, now)["due"])                  # dr-b has their own cadence
        self.assertTrue(due(shared, reg, now)["due"])                 # and so does the shared model


class LaunchRules(unittest.TestCase):
    NOW = None

    def setUp(self):
        from datetime import datetime, timezone
        self.now = datetime(2026, 12, 20, tzinfo=timezone.utc)

    def test_a_finished_run_is_registered_before_anything_new_starts_for_that_reader(self):
        # one more correction after the run finished gives the set a new name; it still may not start
        e = entry("dr-a", True, {**DONE, "collected": True, "registered": False, "set": "reader-dr-a-aaaaaaaaaaaa", "launched": ["20261219-100000"]})
        self.assertEqual(cycle.may_launch(e, self.now), (False, None))
        self.assertIsNone(cycle.plan_pass([e], {}, self.now)["launch"])

    def test_one_failed_fold_beside_running_folds_is_still_busy(self):
        st = {"exists": True, "finished": False, "failed": ["f0"], "collected": False, "machines_in_use": True, "launched": ["20261220-000000"]}
        self.assertTrue(cycle.in_flight(st))
        plan = cycle.plan_pass([entry("dr-a", True, st), entry("dr-b", True)], {}, self.now)
        self.assertIsNone(plan["launch"])
        self.assertEqual(plan["per_reader"]["dr-a"], ["report the failed run", "wait for the run"])

    def test_a_failed_run_is_started_once_more_then_waits_for_a_person(self):
        failed = {"exists": True, "finished": False, "failed": ["f0"], "collected": False, "machines_in_use": False}
        once = entry("dr-a", True, {**failed, "launched": ["20261218-100000"]})
        self.assertTrue(cycle.may_launch(once, self.now)[0])
        twice = entry("dr-a", True, {**failed, "launched": ["20261218-100000", "20261219-100000"]})
        ok, why = cycle.may_launch(twice, self.now)
        self.assertFalse(ok)
        self.assertIn("a person should look", why)
        self.assertIn("a person should look", cycle.plan_pass([twice], {}, self.now)["per_reader"]["dr-a"][-1])
        long_ago = entry("dr-a", True, {**failed, "launched": ["20261001-100000", "20261002-100000"]})
        self.assertTrue(cycle.may_launch(long_ago, self.now)[0])   # outside the 30-day window


class Ledger(unittest.TestCase):
    TEXT = ("0 ll-crossfit-20261201-110000-f0 a reader-dr-a-0123456789ab\n"
            "1 ll-crossfit-20261201-110000-f1 a reader-dr-a-0123456789ab\n"
            "0 ll-crossfit-20261201-110000-r1-f0 b reader-dr-a-0123456789ab\n"
            "a line that is not a job\n\n"
            "0 ll-crossfit-20261205-090000-f0 a reader-dr-b-0123456789ab\n")

    def test_a_fold_started_again_is_settled_by_which_job_completed(self):
        last = collect_crossfit.latest_run(self.TEXT, "dr-a")
        self.assertEqual([j for _, j, _, _ in last], ["ll-crossfit-20261201-110000-r1-f0", "ll-crossfit-20261201-110000-f1"])
        # the original got a machine and completed; its retry was stopped
        state = {"ll-crossfit-20261201-110000-f0": "Completed", "ll-crossfit-20261201-110000-r1-f0": "Stopped", "ll-crossfit-20261201-110000-f1": "Completed"}
        settled = collect_crossfit.latest_run(self.TEXT, "dr-a", state.get)
        self.assertEqual([j for _, j, _, _ in settled], ["ll-crossfit-20261201-110000-f0", "ll-crossfit-20261201-110000-f1"])

    def test_malformed_lines_are_skipped_and_launches_are_per_reader(self):
        self.assertEqual(len(collect_crossfit.ledger_rows(self.TEXT)), 4)
        self.assertEqual(collect_crossfit.launches(self.TEXT, "dr-a"), ["20261201-110000"])
        self.assertEqual(collect_crossfit.launches(self.TEXT, "dr-b"), ["20261205-090000"])

    def test_run_state_takes_the_completed_job_and_sees_a_machine_still_in_use(self):
        from retrain.readers import Workspace
        tmp = Path(tempfile.mkdtemp())
        ledger = tmp / "ledger"
        ledger.write_text(self.TEXT)
        old = collect_crossfit.LEDGER
        collect_crossfit.LEDGER = ledger
        try:
            state = {"ll-crossfit-20261201-110000-f0": "Completed", "ll-crossfit-20261201-110000-r1-f0": "InProgress", "ll-crossfit-20261201-110000-f1": "Completed"}
            st = cycle.run_state(Workspace("dr-a", base=tmp), {"versions": []}, status=state.get)
        finally:
            collect_crossfit.LEDGER = old
        self.assertEqual(sorted(st["jobs"]), ["ll-crossfit-20261201-110000-f0", "ll-crossfit-20261201-110000-f1"])
        self.assertTrue(st["finished"])
        self.assertTrue(st["machines_in_use"])     # the retry still holds a machine
        self.assertTrue(cycle.in_flight(st))


class WhoIsAReader(unittest.TestCase):
    def test_labels_that_would_share_a_workspace_are_refused_and_shared_is_reserved(self):
        from retrain.readers import collisions, identity
        self.assertEqual(identity("Dr Lee"), identity("Dr. Lee"))
        self.assertEqual(collisions(["Dr Lee", "Dr. Lee", "dr-b"]), {"dr-lee": ["Dr Lee", "Dr. Lee"]})
        self.assertEqual(collisions(["Dr. Müller", "Dr. Möller"]), {"dr-m-ller": ["Dr. Möller", "Dr. Müller"]})
        self.assertEqual(collisions(["shared", "dr-a"]), {"shared": ["shared"]})
        self.assertEqual(collisions(["dr-a", "dr-b"]), {})

    def test_a_readers_test_outline_passes_the_same_rule_as_a_training_label(self):
        from retrain.contract import Correction
        from retrain.testset import is_test
        tmp = Path(tempfile.mkdtemp())
        test_p = next(f"T{i:03d}" for i in range(500) if is_test(f"T{i:03d}"))
        mask = tmp / "m.nii.gz"
        nib.save(nib.Nifti1Image(np.zeros((4, 4, 4), np.uint8), np.eye(4)), str(mask))
        def c(scan, seconds, shown, reader="dr-a"):
            return Correction(test_p, scan, reader, mask, seconds, "nnU-Net 1", shown, f"2026-12-0{scan}")
        sets, refused = cycle.label_sets(False, [c("01", 3, False), c("02", 90, True), c("03", 90, False), c("01", 90, False, "Dr B"), c("01", 90, False, "dr b")], curated=tmp / "curated")
        mine = next(s for s in sets if s.get("reader") == "dr-a")
        self.assertEqual(sorted(mine["test_labels"]), [f"{test_p}_03"])     # 3 seconds, and expert outline on screen: set aside
        self.assertEqual(refused, {"dr-b": ["Dr B", "dr b"]})
        self.assertEqual([s.get("reader") for s in sets], [None, "dr-a"])   # neither colliding label gets a set
