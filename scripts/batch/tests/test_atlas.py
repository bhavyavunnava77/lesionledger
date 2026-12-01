"""Finding a BraTS container's output for one case (scripts/aws/brats_atlas/atlas.py).

  .venv/bin/python -m unittest scripts.batch.tests.test_atlas -v
"""
import importlib.util
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def load_atlas():
    """atlas.py runs on AWS with ANTs and requests; the lookup under test does not need it, so a stand-in is enough."""
    for name in ("ants", "requests"):
        sys.modules.setdefault(name, types.ModuleType(name))
    spec = importlib.util.spec_from_file_location("brats_atlas", ROOT / "scripts/aws/brats_atlas/atlas.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FindSeg(unittest.TestCase):
    def setUp(self):
        self.atlas = load_atlas()
        self.out = Path(tempfile.mkdtemp())

    def touch(self, rel):
        p = self.out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"")

    def test_the_input_images_are_never_taken_for_the_output(self):
        case = "BraTS-MET-00001-000"
        for m in ("t1c", "t1n", "t2f", "t2w"):
            self.touch(f"{case}/{case}-{m}.nii.gz")      # a container that copied its inputs across
        self.assertIsNone(self.atlas.find_seg(self.out, case))
        self.touch(f"{case}.nii.gz")
        self.assertEqual(self.atlas.find_seg(self.out, case).name, f"{case}.nii.gz")

    def test_a_case_never_takes_another_cases_output(self):
        self.touch("BraTS-MET-00011-000.nii.gz")
        self.assertIsNone(self.atlas.find_seg(self.out, "BraTS-MET-00001-000"))


if __name__ == "__main__":
    unittest.main()
