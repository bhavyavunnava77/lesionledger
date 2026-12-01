"""The list of scans handed to QTIM's predict.py (scripts/aws/qtim/run_qtim.py).

  .venv/bin/python -m unittest scripts.batch.tests.test_qtim -v
"""
import csv
import importlib.util
import io
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def load_runner():
    """run_qtim.py runs inside QTIM's image with SimpleITK; the list under test does not need it."""
    sys.modules.setdefault("SimpleITK", types.ModuleType("SimpleITK"))
    spec = importlib.util.spec_from_file_location("run_qtim", ROOT / "scripts/aws/qtim/run_qtim.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class SegmentList(unittest.TestCase):
    def test_predict_py_finds_loads_and_saves_beside_each_scan(self):
        run = load_runner()
        work = Path(tempfile.mkdtemp())
        (work / "BMETS0001_01").mkdir()
        (work / "BMETS0001_01" / "t1c_pre.nii.gz").write_bytes(b"")
        rows = list(csv.DictReader(io.StringIO(run.segment_list([(work / "BMETS0001_01", "t1c_pre.nii.gz")]))))
        self.assertEqual(len(rows), 1)
        folder, name = rows[0]["Full_Patient_File_Path"], rows[0]["T1_CE_Volume_Name"]
        # predict.py at 02d100e: the check, then the load and the save, exactly as it joins them
        self.assertTrue(os.path.exists(folder + "/" + name))
        self.assertTrue(os.path.exists(folder + name))
        self.assertEqual(Path(folder + "model_ensemble-label.nii.gz").parent, work / "BMETS0001_01")


if __name__ == "__main__":
    unittest.main()
