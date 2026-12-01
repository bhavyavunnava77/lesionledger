"""QTIM Brain-Mets-Seg (github.com/QTIM-Lab/Brain-Mets-Seg, Apache-2.0, code and weights) on every
scan in the "scans" channel, inside the image built from its own Dockerfile.

Its README asks for this preprocessing, done here exactly in that order:
  1. resample to 1 mm isotropic          (linear, same origin and direction)
  2. N4 bias correction                  (SimpleITK, inside the head)
  3. skull strip                         (already done by the data provider, HD-BET)
  4. register timepoints to the baseline (already done by the data provider: every series is
                                          registered to the first scan's contrast T1)
  5. zero mean, unit variance on the foreground
Then its own predict.py (a five-model ensemble on contrast T1), and the label is put back on
the scan's own grid by nearest neighbour (same physical space, so no registration is needed).
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import time
import traceback
from pathlib import Path

import nibabel as nib
import numpy as np
import SimpleITK as sitk

IN = Path("/opt/ml/input/data/scans")
OUT = Path("/opt/ml/model")
WORK = Path("/tmp/qtim")
APP = Path("/workspace/brain_mets_seg")


def preprocess(src: Path, dst: Path) -> None:
    img = sitk.ReadImage(str(src), sitk.sitkFloat32)
    spacing = img.GetSpacing()
    size = [int(round(n * s)) for n, s in zip(img.GetSize(), spacing)]
    iso = sitk.Resample(img, size, sitk.Transform(), sitk.sitkLinear, img.GetOrigin(), (1.0, 1.0, 1.0), img.GetDirection(), 0.0, sitk.sitkFloat32)
    head = sitk.Cast(iso > 0, sitk.sitkUInt8)
    small = sitk.Shrink(iso, [4, 4, 4])
    small_mask = sitk.Shrink(head, [4, 4, 4])
    n4 = sitk.N4BiasFieldCorrectionImageFilter()
    n4.Execute(small, small_mask)
    field = n4.GetLogBiasFieldAsImage(iso)
    corrected = iso / sitk.Exp(field)
    a = sitk.GetArrayFromImage(corrected)
    fg = sitk.GetArrayFromImage(head) > 0
    a = np.where(fg, (a - a[fg].mean()) / (a[fg].std() + 1e-8), 0.0).astype(np.float32)
    out = sitk.GetImageFromArray(a)
    out.CopyInformation(corrected)
    dst.parent.mkdir(parents=True, exist_ok=True)
    sitk.WriteImage(out, str(dst))


def back_to_native(label: Path, native: Path, dst: Path) -> float:
    ref = sitk.ReadImage(str(native))
    lab = sitk.ReadImage(str(label))
    on_native = sitk.Resample(lab, ref, sitk.Transform(), sitk.sitkNearestNeighbor, 0, sitk.sitkUInt8)
    arr = sitk.GetArrayFromImage(on_native) > 0
    # Written with nibabel on the native file's own header, so the grid matches the expert annotation exactly.
    nat = nib.load(str(native))
    data = np.transpose(arr, (2, 1, 0)).astype(np.uint8)  # SimpleITK z,y,x to nibabel x,y,z
    hdr = nat.header.copy()
    hdr.set_data_dtype(np.uint8)
    nib.save(nib.Nifti1Image(data, nat.affine, hdr), str(dst))
    return float(data.sum()) * float(np.prod(nat.header.get_zooms()[:3])) / 1000.0


def segment_list(rows: list[tuple[Path, str]]) -> str:
    """The CSV predict.py reads. It checks a file at folder + "/" + name but loads and saves at
    folder + name (plain string joins), so the folder must end in "/" or every scan is lost."""
    return "Full_Patient_File_Path,T1_CE_Volume_Name\n" + "".join(f"{str(folder).rstrip('/')}/,{name}\n" for folder, name in rows)


def main() -> int:
    ids = sorted(p.name[: -len("-t1c.nii.gz")] for p in IN.glob("*-t1c.nii.gz"))
    run = {"model": "QTIM Brain-Mets-Seg", "source": "github.com/QTIM-Lab/Brain-Mets-Seg", "licence": "Apache-2.0 (code and weights)",
           "input": "contrast T1 only", "ensemble": "five models (its predict.py)", "scans": {}, "failed": {}, "started": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}
    rows = []
    for sid in ids:
        try:
            preprocess(IN / f"{sid}-t1c.nii.gz", WORK / sid / "t1c_pre.nii.gz")
            rows.append((WORK / sid, "t1c_pre.nii.gz"))
        except Exception as e:
            run["failed"][sid] = f"preprocessing: {type(e).__name__}: {e}"
            traceback.print_exc()
    (APP / "data").mkdir(parents=True, exist_ok=True)
    (APP / "data" / "files_to_segment.csv").write_text(segment_list(rows))
    t0 = time.time()
    r = subprocess.run([sys.executable, "predict.py"], cwd=APP)
    run["predict_seconds"] = round(time.time() - t0)
    if r.returncode:
        run["predict_exit_code"] = r.returncode
    for sid in ids:
        if sid in run["failed"]:
            continue
        label = WORK / sid / "model_ensemble-label.nii.gz"
        try:
            if not label.exists():
                raise RuntimeError("predict.py wrote no label for this scan")
            ml = back_to_native(label, IN / f"{sid}-t1c.nii.gz", OUT / f"{sid}_qtim_core.nii.gz")
            run["scans"][sid] = {"core_ml_native": round(ml, 4)}
        except Exception as e:
            run["failed"][sid] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
    run["finished"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    (OUT / "run.json").write_text(json.dumps(run, indent=1))
    print(f"done: {len(run['scans'])} scans, {len(run['failed'])} failed", flush=True)
    return 0 if run["scans"] else 1


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    sys.exit(main())
