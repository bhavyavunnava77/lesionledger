"""Brings a finished AURORA job's outlines back from AWS and compares them with the expert's.

  .venv/bin/python scripts/aws/fetch_aurora.py            (job name from scripts/aws/.job)
  .venv/bin/python scripts/aws/fetch_aurora.py --mode t1c_only

What it does:
  1. Downloads the job's output (model.tar.gz) into results/aws/<job>/ and unpacks it.
  2. Stops if the job's own checks look wrong (a scan that did not land on the atlas, or
     did not come back to its own grid).
  3. Puts each mask on the grid the app displays (the build crops the scans; this is the
     same voxels, cut to the same box, no interpolation).
  4. Runs scripts/model_slot.py for each scan, which writes <scan>_model.json and
     <scan>_model_lesions.nii.gz beside the scan. That record is what lets the app say a
     model has run.
"""
import argparse
import json
import subprocess
import sys
import tarfile
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
REGION = "us-east-2"
# The round trip is two linear interpolations on a 0.6 mm grid, so 0.94 is a clean result;
# a registration that went wrong gives far less.
MIN_OVERLAP, MIN_ROUND_TRIP = 0.85, 0.90


def aws(*args):
    return subprocess.run(["aws", *args, "--region", REGION], check=True, capture_output=True, text=True).stdout.strip()


def to_display_grid(mask_path, ref_path, out_path):
    """Cut the native-grid mask to the display grid: an integer shift, checked, never a resample."""
    m, ref = nib.load(str(mask_path)), nib.load(str(ref_path))
    shift = np.linalg.inv(m.affine) @ ref.affine  # display voxel -> native voxel
    if not np.allclose(shift[:3, :3], np.eye(3), atol=1e-4):
        sys.exit(f"{mask_path.name}: the display grid is not a plain crop of the scan's grid.")
    off = np.round(shift[:3, 3]).astype(int)
    if not np.allclose(shift[:3, 3], off, atol=1e-3):
        sys.exit(f"{mask_path.name}: the crop is not a whole number of voxels.")
    data = np.asarray(m.dataobj)
    lo, hi = off, off + np.array(ref.shape)
    if (lo < 0).any() or (hi > np.array(data.shape)).any():
        sys.exit(f"{mask_path.name}: the display box does not sit inside the scan.")
    outside = int(data.sum()) - int(data[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]].sum())
    nib.save(nib.Nifti1Image(data[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]].astype(np.uint8), ref.affine), str(out_path))
    return outside


def ring(ids, zooms, width_mm=0.8):
    """A ring just outside each outlined region on every axial slice (as build_cases.py draws the expert's)."""
    n = int(max(1, round(width_mm / float(min(zooms[:2])))))
    grown = ndimage.grey_dilation(ids, footprint=np.ones((2 * n + 1, 2 * n + 1, 1), bool))
    grown[ids > 0] = 0
    return grown.astype(np.uint8)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--job", default=(ROOT / "scripts/aws/.job").read_text().strip())
    a.add_argument("--mode", default="t1_t1c_flair", choices=["t1_t1c_flair", "t1c_only"])
    x = a.parse_args()
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    out = ROOT / "results/aws" / x.job
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "run.json").exists():
        subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/aurora/output/{x.job}/output/model.tar.gz", str(out / "model.tar.gz"), "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(out / "model.tar.gz") as t:
            t.extractall(out, filter="data")
    run = json.loads((out / "run.json").read_text())
    print(f"{run['model']} {run['version']} on {run['device']}: {len(run['scans'])} scans, {len(run['failed'])} failed")
    for sid, why in run["failed"].items():
        print("  failed", sid, why)
    inputs = {"t1_t1c_flair": "T1, contrast T1 and FLAIR", "t1c_only": "contrast T1 only"}[x.mode]
    version = f"{run['version']} ({inputs}; test-time augmentation; threshold {run['threshold']}; rigid to SRI-24 and back)"
    totals = {"both": 0, "expert_only": 0, "model_only": 0}
    for sid, info in sorted(run["scans"].items()):
        patient, tp = sid.split("_")
        if info["brain_overlap_with_atlas"] < MIN_OVERLAP or info["round_trip_correlation"] < MIN_ROUND_TRIP:
            print(f"  {sid}: SKIPPED, the registration check failed ({info['brain_overlap_with_atlas']}, {info['round_trip_correlation']})")
            continue
        if x.mode not in info:
            print(f"  {sid}: no {x.mode} output")
            continue
        d = ROOT / "webdata/ucsd" / patient
        cut = out / f"{sid}_{x.mode}_display.nii.gz"
        outside = to_display_grid(out / f"{sid}_aurora_{x.mode}_core.nii.gz", d / f"{tp}_lesions.nii.gz", cut)
        r = subprocess.run([sys.executable, str(ROOT / "scripts/model_slot.py"), str(ROOT), patient, tp, str(cut), "--model", "AURORA", "--version", version], capture_output=True, text=True)
        if r.returncode:
            sys.exit(f"{sid}: {r.stdout}{r.stderr}")
        counts = json.loads(r.stdout.strip().splitlines()[-1])
        # The model's outline as one thin ring for the viewer (every component the same value: one colour).
        lab = nib.load(str(d / f"{tp}_model_lesions.nii.gz"))
        ids = (np.asarray(lab.dataobj) > 0).astype(np.uint8)
        nib.save(nib.Nifti1Image(ring(ids, lab.header.get_zooms()[:3]), lab.affine), str(d / f"{tp}_model_edges.nii.gz"))
        # The same marks, numbered, one byte per voxel: the editable layer the trainer starts from.
        nib.save(nib.Nifti1Image(np.minimum(np.asarray(lab.dataobj), 255).astype(np.uint8), lab.affine), str(d / f"{tp}_model_marks.nii.gz"))
        # What the app needs to know about the run, beside the comparison itself.
        rec = json.loads((d / f"{tp}_model.json").read_text())
        rec.update({"ran_at": run.get("finished", rec["ran_at"]), "job": x.job, "inputs": inputs, "device": run["device"], "weights": run.get("weights"), "checks": {k: info[k] for k in ("brain_overlap_with_atlas", "round_trip_correlation")}})
        (d / f"{tp}_model.json").write_text(json.dumps(rec, indent=1))
        for k in totals:
            totals[k] += counts[k]
        print(f"  {sid}: {counts}  model volume {info[x.mode]['core_ml_native']} mL" + (f"  ({outside} model voxels fall outside the display box)" if outside else ""))
    print("all scans:", totals)


if __name__ == "__main__":
    main()
