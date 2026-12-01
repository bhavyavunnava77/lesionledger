"""The download job's file matching and arrival check.

  .venv/bin/python -m unittest scripts.batch.tests.test_download -v
"""
import tempfile
import unittest
from pathlib import Path

from scripts.batch.download.pick import check, paths_for


class Pick(unittest.TestCase):
    def test_each_wanted_name_maps_to_its_one_package_path(self):
        listing = [{"path": "/UCSD/BMETS0001/BMETS0001_01-t1c.nii.gz"}, {"path": "/UCSD/BMETS0001/BMETS0001_01-seg.nii.gz"}]
        self.assertEqual(paths_for(listing, ["BMETS0001_01-t1c.nii.gz"]), ["/UCSD/BMETS0001/BMETS0001_01-t1c.nii.gz"])

    def test_a_missing_or_doubled_name_stops_the_job(self):
        with self.assertRaises(SystemExit):
            paths_for([{"path": "/a/x.nii.gz"}], ["y.nii.gz"])
        with self.assertRaises(SystemExit):
            paths_for([{"path": "/a/x.nii.gz"}, {"path": "/b/x.nii.gz"}], ["x.nii.gz"])

    def test_the_arrival_check_names_what_is_missing_or_empty(self):
        d = Path(tempfile.mkdtemp())
        (d / "a.nii.gz").write_bytes(b"x")
        (d / "b.nii.gz").write_bytes(b"")
        self.assertEqual(check(d, ["a.nii.gz", "b.nii.gz", "c.nii.gz"]), ["b.nii.gz", "c.nii.gz"])


if __name__ == "__main__":
    unittest.main()


class Browse(unittest.TestCase):
    """The listing walks down to the scan folders and lists only the wanted ones."""

    def test_it_finds_files_in_per_scan_folders_and_lists_nothing_else(self):
        import io
        from contextlib import redirect_stdout
        from unittest import mock

        from scripts.batch.download import browse

        tree = {
            "/": [{"path": "/UCSD-BMETS-Longitudinal", "type": "directory"}],
            "/UCSD-BMETS-Longitudinal": [{"path": f"/UCSD-BMETS-Longitudinal/BMETS000{i}_0{t}", "type": "directory"} for i in (1, 2) for t in (1, 2)],
            "/UCSD-BMETS-Longitudinal/BMETS0001_02": [{"path": f"/UCSD-BMETS-Longitudinal/BMETS0001_02/BMETS0001_02-{s}.nii.gz", "type": "file"} for s in ("t1c", "t2f", "seg")],
        }
        asked = []

        def listing(folder):
            asked.append(folder)
            return tree[folder]

        d = Path(tempfile.mkdtemp())
        (d / "files.txt").write_text("BMETS0001_02-t1c.nii.gz\nBMETS0001_02-t2f.nii.gz\n")
        out = io.StringIO()
        with mock.patch.object(browse, "listing", listing), redirect_stdout(out), mock.patch("sys.stderr", io.StringIO()):
            browse.main(d / "files.txt")
        self.assertEqual(out.getvalue().split(), ["/UCSD-BMETS-Longitudinal/BMETS0001_02/BMETS0001_02-t1c.nii.gz", "/UCSD-BMETS-Longitudinal/BMETS0001_02/BMETS0001_02-t2f.nii.gz"])
        self.assertEqual(asked, ["/", "/UCSD-BMETS-Longitudinal", "/UCSD-BMETS-Longitudinal/BMETS0001_02"])  # no other scan folder is listed
