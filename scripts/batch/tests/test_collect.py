"""Bringing batch outlines back from AWS: which job, which scans are kept, and why others are left out.

  .venv/bin/python -m unittest scripts.batch.tests.test_collect -v
"""
import json
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import nibabel as nib
import numpy as np

from scripts.batch import collect
from scripts.batch.score import score


class Ledger(unittest.TestCase):
    def test_the_last_job_recorded_for_the_model_is_used(self):
        jobs = "lesionledger-aurora-batch-20261201-010000\nlesionledger-nnunet-met-batch-20261201-010100\nlesionledger-aurora-batch-20261201-020000\n"
        self.assertEqual(collect.latest_job(jobs, "lesionledger-aurora-batch-"), "lesionledger-aurora-batch-20261201-020000")
        steps = "prep ll-batch-prep-1\nrun_brats25_1 ll-batch-brats25-1-1\nback_brats25_1 ll-batch-back-brats25-1-1\nback_brats25_1 ll-batch-back-brats25-1-2\n"
        self.assertEqual(collect.latest_job(steps, "back_brats25_1"), "ll-batch-back-brats25-1-2")
        self.assertIsNone(collect.latest_job(steps, "back_brats23_1"))
        # a demo run (no batch tag) is never taken for the batch
        self.assertIsNone(collect.latest_job("lesionledger-aurora-20261130-183746\n", "lesionledger-aurora-batch-"))


class Plan(unittest.TestCase):
    def test_a_scan_is_kept_only_when_the_job_ran_it_its_registration_held_and_it_wrote_an_outline(self):
        run = {
            "scans": {
                "P_01": {"brain_overlap_with_atlas": 0.93, "round_trip_correlation": 0.99},
                "P_02": {"brain_overlap_with_atlas": 0.70, "round_trip_correlation": 0.99},
                "P_03": {"brain_overlap_with_atlas": 0.93, "round_trip_correlation": 0.80},
                "P_05": {"brain_overlap_with_atlas": 0.93, "round_trip_correlation": 0.99},
            },
            "failed": {"P_04": "RuntimeError: out of memory"},
        }
        present = {"P_01_aurora_t1c_only_core.nii.gz", "P_02_aurora_t1c_only_core.nii.gz", "P_03_aurora_t1c_only_core.nii.gz"}
        keep, skip = collect.plan("aurora", run, present, ["P_01", "P_02", "P_03", "P_04", "P_05", "P_06"])
        self.assertEqual(keep, {"P_01": "P_01_aurora_t1c_only_core.nii.gz"})
        self.assertIn("brain overlap", skip["P_02"])
        self.assertIn("round trip", skip["P_03"])
        self.assertIn("out of memory", skip["P_04"])
        self.assertIn("wrote no outline", skip["P_05"])
        self.assertIn("no record", skip["P_06"])

    def test_atlas_models_use_the_check_made_when_the_scans_were_registered(self):
        run = {"scans": {"P_01": {"registration_ok": True}, "P_02": {"registration_ok": False}}, "failed": {}}
        present = {"P_01_brats25_1_core.nii.gz", "P_02_brats25_1_core.nii.gz"}
        keep, skip = collect.plan("brats25_1", run, present, ["P_01", "P_02"])
        self.assertEqual(list(keep), ["P_01"])
        self.assertIn("registration check failed", skip["P_02"])

    def test_a_model_without_registration_keeps_every_scan_it_wrote(self):
        run = {"scans": {"P_01": {"core_ml_native": 0.4}}, "failed": {}}
        keep, skip = collect.plan("qtim", run, {"P_01_qtim_core.nii.gz"}, ["P_01"])
        self.assertEqual((list(keep), skip), (["P_01"], {}))


def blob(a, x, y, z, r):
    a[x - r:x + r + 1, y - r:y + r + 1, z - r:z + r + 1] = 3
    return a


def save(a, path):
    nib.save(nib.Nifti1Image(a.astype(np.uint8), np.eye(4)), str(path))


class EndToEnd(unittest.TestCase):
    def test_collected_outlines_land_under_the_scorers_names_and_left_out_scans_carry_their_reason(self):
        tmp = Path(tempfile.mkdtemp())
        job_dir = tmp / "job"
        job_dir.mkdir()
        seg = tmp / "seg"
        seg.mkdir()
        lesion = blob(np.zeros((40, 40, 20), np.uint8), 20, 20, 10, 6)
        save(lesion, seg / "P_01-seg.nii.gz"); save(lesion, seg / "P_02-seg.nii.gz")
        save(lesion > 0, job_dir / "P_01_aurora_t1c_only_core.nii.gz")
        save(lesion > 0, job_dir / "P_02_aurora_t1c_only_core.nii.gz")
        (job_dir / "run.json").write_text(json.dumps({"device": "test", "failed": {}, "scans": {
            "P_01": {"brain_overlap_with_atlas": 0.95, "round_trip_correlation": 0.99},
            "P_02": {"brain_overlap_with_atlas": 0.60, "round_trip_correlation": 0.99}}}))
        tarball = tmp / "model.tar.gz"
        with tarfile.open(tarball, "w:gz") as t:
            for p in job_dir.iterdir():
                t.add(p, arcname=p.name)
        (tmp / "scripts/aws").mkdir(parents=True)
        (tmp / "scripts/aws/.batch_jobs").write_text("lesionledger-aurora-batch-20261201-000000\n")

        def fake(cmd, **kw):
            if cmd[:2] == ["aws", "sagemaker"]:
                return subprocess.CompletedProcess(cmd, 0, stdout="Completed\n", stderr="")
            if cmd[:3] == ["aws", "s3", "cp"]:
                self.assertEqual(cmd[3], "s3://bucket/aurora/output/lesionledger-aurora-batch-20261201-000000/output/model.tar.gz")
                Path(cmd[4]).write_bytes(tarball.read_bytes())
                return subprocess.CompletedProcess(cmd, 0)
            raise AssertionError(cmd)

        results = tmp / "results"
        with mock.patch.object(collect, "ROOT", tmp), mock.patch.object(collect.subprocess, "run", fake), mock.patch("builtins.print"):
            rec = collect.collect("aurora", ["P_01", "P_02"], "rule", "bucket", results)
        self.assertEqual(rec["kept"], 1)
        self.assertEqual(sorted(p.name for p in (results / "aurora").glob("*_core.nii.gz")), ["P_01_aurora_core.nii.gz"])
        out = score({"rule": "test", "chosen": [{"patient": "P", "scans": 2}]}, results, seg)["models"]["aurora"]
        self.assertEqual(out["scans_scored"], 1)
        self.assertIn("brain overlap", out["scans_not_scored"]["P_02"])  # the reason reaches the scores


if __name__ == "__main__":
    unittest.main()
