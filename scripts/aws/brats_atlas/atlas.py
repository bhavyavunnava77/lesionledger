"""Moving scans into the BraTS atlas space and model outlines back out, for the BraTS
challenge containers (which only read four sequences in SRI-24 space, 1 mm, skull-stripped).

Two modes, each one SageMaker job in the AWS PyTorch container (ANTs installed at start):

  prep   in:  channel "scans", <patient>_<scan>-{t1n,t1c,t2w,t2f}.nii.gz (native space)
         out: atlas/BraTS-MET-<n>-000/BraTS-MET-<n>-000-{t1c,t1n,t2f,t2w}.nii.gz, the rigid
              transform of each scan, and cases.json (n -> scan, registration checks)
  back   in:  channel "atlas" (the prep output) and channel "segs" (a container's outputs,
              one label map per case, in atlas space); hyperparameter "model" names them
         out: <patient>_<scan>_<model>_core.nii.gz on each scan's own grid, and run.json

The registration is the nnU-Net job's (scripts/aws/nnunet_met/run_nnunet.py): ANTs rigid,
contrast T1 to the skull-stripped SRI-24 atlas, the same transform for the other three, and
on the way back the tumour core (labels 1 and 3) carried linearly and cut at 0.5. One
registration per scan, shared by every container, so their outlines differ only by model.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import time
import traceback
from pathlib import Path

os.environ.setdefault("ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS", "4")
os.environ.setdefault("ANTS_RANDOM_SEED", "1")

import ants
import nibabel as nib
import numpy as np
import requests

DATA = Path("/opt/ml/input/data")
OUT = Path("/opt/ml/model")
WORK = Path("/tmp/work")
ATLAS_URL = "https://zenodo.org/api/records/15927391/files/brats_sri24_skullstripped.nii/content"
ATLAS_MD5 = "c10d0d2cd64eff18c83c7ca1540a8c0e"
SEQS = ("t1c", "t1n", "t2f", "t2w")
CORE = (1, 3)                      # BraTS labels: 1 non-enhancing core, 3 enhancing (2 is oedema, 4 resection cavity)
MIN_OVERLAP = 0.85                 # brain overlap with the atlas below this: the registration failed


def case_name(n: int) -> str:
    return f"BraTS-MET-{n:05d}-000"


def fetch_atlas() -> ants.ANTsImage:
    data = requests.get(ATLAS_URL, timeout=300).content
    if hashlib.md5(data).hexdigest() != ATLAS_MD5:
        sys.exit("The atlas file is not the one expected.")
    path = WORK / "sri24.nii"
    path.write_bytes(data)
    return ants.image_read(str(path))


def dice(a: np.ndarray, b: np.ndarray) -> float | None:
    s = int(a.sum()) + int(b.sum())
    return None if s == 0 else round(2.0 * int((a & b).sum()) / s, 4)


def prep() -> int:
    atlas = fetch_atlas()
    scans = DATA / "scans"
    ids = sorted(p.name[: -len("-t1c.nii.gz")] for p in scans.glob("*-t1c.nii.gz"))
    cases, failed = {}, {}
    for n, sid in enumerate(ids, start=1):
        try:
            missing = [s for s in SEQS if not (scans / f"{sid}-{s}.nii.gz").exists()]
            if missing:
                raise RuntimeError(f"missing {missing}")
            native = {s: ants.image_read(str(scans / f"{sid}-{s}.nii.gz")) for s in SEQS}
            reg = ants.registration(fixed=atlas, moving=native["t1c"], type_of_transform="Rigid", random_seed=1)
            folder = OUT / "atlas" / case_name(n)
            folder.mkdir(parents=True, exist_ok=True)
            for s in SEQS:
                moved = ants.apply_transforms(fixed=atlas, moving=native[s], transformlist=reg["fwdtransforms"], interpolator="linear")
                ants.image_write(moved, str(folder / f"{case_name(n)}-{s}.nii.gz"))
            shutil.copy(reg["fwdtransforms"][0], OUT / "atlas" / f"{case_name(n)}.mat")
            overlap = dice(atlas.numpy() > 0, ants.image_read(str(folder / f"{case_name(n)}-t1c.nii.gz")).numpy() > 0)
            cases[case_name(n)] = {"scan": sid, "brain_overlap_with_atlas": overlap, "registration_ok": bool(overlap and overlap >= MIN_OVERLAP)}
            print(sid, case_name(n), overlap, flush=True)
        except Exception as e:
            failed[sid] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
    (OUT / "atlas" / "cases.json").write_text(json.dumps({"atlas": {"url": ATLAS_URL, "md5": ATLAS_MD5}, "cases": cases, "failed": failed}, indent=1))
    print(f"prepared {len(cases)}, failed {len(failed)}", flush=True)
    return 0 if cases else 1


def find_seg(segs: Path, case: str) -> Path | None:
    """A container's output for one case. Names differ between containers; each holds the case name.
    The case's own input images (<case>-t1c.nii.gz and the rest), should a container copy them into
    its output, lie on the same grid and would pass every later check, so they are never taken."""
    inputs = {f"{case}-{m}.nii.gz" for m in SEQS}
    hits = sorted(p for p in segs.rglob("*.nii.gz") if case in p.name and p.name not in inputs)
    return hits[0] if hits else None


def back(model: str) -> int:
    atlas_dir, segs = DATA / "atlas" / "atlas", DATA / "segs"
    index = json.loads((atlas_dir / "cases.json").read_text())
    atlas = fetch_atlas()
    run = {"model": model, "core": "labels 1 and 3, carried back linearly and cut at 0.5", "scans": {}, "failed": {}, "started": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}
    for case, info in sorted(index["cases"].items()):
        sid = info["scan"]
        try:
            seg_file = find_seg(segs, case)
            if not seg_file:
                raise RuntimeError("the container wrote no output for this case")
            seg_img = ants.image_read(str(seg_file))
            if seg_img.shape != atlas.shape:
                raise RuntimeError(f"output is not on the atlas grid: {seg_img.shape}")
            seg = seg_img.numpy().round().astype(int)
            core = np.isin(seg, CORE)
            native_t1c = ants.image_read(str(DATA / "scans" / f"{sid}-t1c.nii.gz"))
            moved = ants.apply_transforms(fixed=native_t1c, moving=seg_img.new_image_like(core.astype("float32")),
                                          transformlist=[str(atlas_dir / f"{case}.mat")], whichtoinvert=[True], interpolator="linear").numpy()
            ref = nib.load(str(DATA / "scans" / f"{sid}-t1c.nii.gz"))
            if moved.shape != ref.shape:
                raise RuntimeError(f"grid changed on the way back: {moved.shape} vs {ref.shape}")
            mask = moved >= 0.5
            hdr = ref.header.copy()
            hdr.set_data_dtype(np.uint8)
            nib.save(nib.Nifti1Image(mask.astype(np.uint8), ref.affine, hdr), str(OUT / f"{sid}_{model}_core.nii.gz"))
            run["scans"][sid] = {"case": case, "registration_ok": info["registration_ok"], "labels_in_atlas": {int(v): int((seg == v).sum()) for v in np.unique(seg) if v},
                                 "core_ml_native": round(float(mask.sum()) * float(np.prod(ref.header.get_zooms()[:3])) / 1000.0, 4)}
        except Exception as e:
            run["failed"][sid] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
    run["finished"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    (OUT / "run.json").write_text(json.dumps(run, indent=1))
    print(f"carried back {len(run['scans'])}, failed {len(run['failed'])}", flush=True)
    return 0 if run["scans"] else 1


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    h = json.loads(Path("/opt/ml/input/config/hyperparameters.json").read_text()) if Path("/opt/ml/input/config/hyperparameters.json").exists() else {}
    mode = h.get("mode", "prep")
    sys.exit(prep() if mode == "prep" else back(h.get("model", "model")))
