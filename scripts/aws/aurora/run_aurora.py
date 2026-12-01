"""AURORA on every scan in /opt/ml/input/data/scans, written back on each scan's own grid.

For each <patient>_<scan>-t1c.nii.gz (with -t1n and -t2f beside it):
  1. Rigid registration of the contrast T1 to the skull-stripped BraTS SRI-24 atlas (ANTs).
     The scans are already skull-stripped and co-registered, as AURORA expects.
  2. AURORA twice: with T1, contrast T1 and FLAIR, and with contrast T1 alone.
  3. The metastasis-channel output is carried back to the scan's own grid (linear), then
     cut at the model's own threshold. So small lesions are thresholded once, in native space.
Checks written to run.json for every scan: how well the scan lands on the atlas, how well it
comes back, and which label of AURORA's own segmentation file is the metastasis.
"""
import hashlib
import json
import os
import sys
import time
import traceback
from importlib import metadata
from pathlib import Path

os.environ.setdefault("ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS", "4")
os.environ.setdefault("ANTS_RANDOM_SEED", "1")
# The weight files are full checkpoints from the model's own Zenodo record, checked by md5 below.
os.environ.setdefault("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1")

import ants
import nibabel as nib
import numpy as np
import requests
import torch

IN = Path("/opt/ml/input/data/scans")
OUT = Path("/opt/ml/model")
WORK = Path("/tmp/work")
ATLAS_URL = "https://zenodo.org/api/records/15927391/files/brats_sri24_skullstripped.nii/content"
ATLAS_MD5 = "c10d0d2cd64eff18c83c7ca1540a8c0e"
THRESHOLD = 0.5  # AURORA's default
# AURORA's own downloader asks Zenodo for one archive link that Zenodo no longer gives, so
# the two weight files used here are fetched one by one from the same record and checked.
WEIGHTS_RECORD = "https://zenodo.org/api/records/10557069"  # "AURORA segmentation model weights", version 1.0.0, CC BY 4.0
WEIGHTS = {"t1-t1c-fla_best.tar": "7610842d6b400ca332a6df0d79387b1e", "t1c-o_best.tar": "5cbb214b74196c985bde38401e0474df"}

OUT.mkdir(parents=True, exist_ok=True)
WORK.mkdir(parents=True, exist_ok=True)


def version(name):
    try:
        return metadata.version(name)
    except Exception:
        return None


def fetch_atlas():
    path = WORK / "brats_sri24_skullstripped.nii"
    data = requests.get(ATLAS_URL, timeout=300).content
    got = hashlib.md5(data).hexdigest()
    if got != ATLAS_MD5:
        sys.exit(f"The atlas file is not the one expected (md5 {got}).")
    path.write_bytes(data)
    return path


def fetch_weights():
    """Put the weight files where AURORA looks for them, and tell it not to ask Zenodo again."""
    import brainles_aurora
    import brainles_aurora.inferer.model as aurora_model

    folder = Path(brainles_aurora.__file__).parent / "weights_v1.0.0"
    folder.mkdir(exist_ok=True)
    for name, md5 in WEIGHTS.items():
        data = requests.get(f"{WEIGHTS_RECORD}/files/{name}/content", timeout=600).content
        got = hashlib.md5(data).hexdigest()
        if got != md5:
            sys.exit(f"{name} is not the published weight file (md5 {got}).")
        (folder / name).write_bytes(data)
    aurora_model.check_model_weights = lambda: folder
    return folder


def gpu_check():
    """One small 3D convolution on the GPU. If the fast library (cuDNN) cannot load, do without it."""
    if not torch.cuda.is_available():
        return "cpu"
    try:
        torch.nn.Conv3d(1, 2, 3).cuda()(torch.zeros(1, 1, 16, 16, 16).cuda())
        return "cudnn"
    except RuntimeError as e:
        print("cuDNN is not usable here, continuing without it:", str(e)[:200], flush=True)
        torch.backends.cudnn.enabled = False
        torch.nn.Conv3d(1, 2, 3).cuda()(torch.zeros(1, 1, 16, 16, 16).cuda())
        return "cuda without cudnn"


def as_prob(a):
    """The network output as probabilities; AURORA may write logits."""
    if a.min() < -0.01 or a.max() > 1.01:
        return 1.0 / (1.0 + np.exp(-a)), "logits"
    return a, "probabilities"


def dice(a, b):
    s = a.sum() + b.sum()
    return round(float(2 * (a & b).sum() / s), 4) if s else None


def corr(a, b, m):
    return round(float(np.corrcoef(a[m].ravel(), b[m].ravel())[0, 1]), 4) if m.sum() > 100 else None


def main():
    from brainles_aurora.inferer import AuroraInferer, AuroraInfererConfig

    gpu = gpu_check()
    atlas_path = fetch_atlas()
    fetch_weights()
    atlas = ants.image_read(str(atlas_path))
    inferer = AuroraInferer(config=AuroraInfererConfig(tta=True, cuda_devices="0"))
    run = {
        "model": "AURORA", "package": "brainles-aurora", "version": version("brainles_aurora") or version("brainles-aurora"),
        "torch": torch.__version__, "monai": version("monai"), "antspyx": version("antspyx"),
        "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu", "gpu_library": gpu,
        "atlas": {"file": atlas_path.name, "md5": ATLAS_MD5, "source": ATLAS_URL, "shape": list(atlas.shape), "spacing": list(atlas.spacing)},
        "weights": {"record": WEIGHTS_RECORD, "version": "1.0.0", "files": WEIGHTS},
        "registration": "ANTs rigid, contrast T1 to atlas", "test_time_augmentation": True, "threshold": THRESHOLD,
        "started": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()), "scans": {}, "failed": {},
    }
    ids = sorted(p.name[: -len("-t1c.nii.gz")] for p in IN.glob("*-t1c.nii.gz"))
    print(f"{len(ids)} scans; device {run['device']}; AURORA {run['version']}", flush=True)
    for sid in ids:
        t0 = time.time()
        try:
            info = one(sid, atlas, inferer)
            info["seconds"] = round(time.time() - t0, 1)
            run["scans"][sid] = info
            print(sid, json.dumps(info), flush=True)
        except Exception as e:  # keep going: one bad scan must not lose the others
            run["failed"][sid] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
        (OUT / "run.json").write_text(json.dumps(run, indent=1))
    run["finished"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    (OUT / "run.json").write_text(json.dumps(run, indent=1))
    print(f"done: {len(run['scans'])} scans, {len(run['failed'])} failed", flush=True)
    sys.exit(0 if run["scans"] else 1)


def one(sid, atlas, inferer):
    native = {m: ants.image_read(str(IN / f"{sid}-{m}.nii.gz")) for m in ("t1c", "t1n", "t2f") if (IN / f"{sid}-{m}.nii.gz").exists()}
    t1c = native["t1c"]
    reg = ants.registration(fixed=atlas, moving=t1c, type_of_transform="Rigid", random_seed=1)
    fwd, inv = reg["fwdtransforms"], reg["invtransforms"]
    in_atlas = {}
    for m, img in native.items():
        moved = ants.apply_transforms(fixed=atlas, moving=img, transformlist=fwd, interpolator="linear")
        in_atlas[m] = WORK / f"{sid}_{m}_atlas.nii.gz"
        ants.image_write(moved, str(in_atlas[m]))
    moved_t1c = ants.image_read(str(in_atlas["t1c"]))
    a, b = atlas.numpy() > 0, moved_t1c.numpy() > 0
    info = {"brain_overlap_with_atlas": dice(a, b)}
    # Does the way back work? The atlas-space scan, carried back, should match the original.
    back_t1c = ants.apply_transforms(fixed=t1c, moving=moved_t1c, transformlist=inv, whichtoinvert=[True], interpolator="linear")
    info["round_trip_correlation"] = corr(t1c.numpy(), back_t1c.numpy(), t1c.numpy() > 0)

    ref = nib.load(str(IN / f"{sid}-t1c.nii.gz"))
    vox_ml = float(np.prod(ref.header.get_zooms()[:3])) / 1000.0
    modes = {"t1_t1c_flair": {"t1": in_atlas.get("t1n"), "t1c": in_atlas["t1c"], "fla": in_atlas.get("t2f")}, "t1c_only": {"t1c": in_atlas["t1c"]}}
    for mode, files in modes.items():
        files = {k: str(v) for k, v in files.items() if v is not None}
        if mode == "t1_t1c_flair" and len(files) < 3:
            continue
        seg, met, whole = (WORK / f"{sid}_{mode}_{n}.nii.gz" for n in ("seg", "met", "whole"))
        inferer.infer(**files, segmentation_file=str(seg), whole_tumor_unbinarized_floats_file=str(whole), metastasis_unbinarized_floats_file=str(met), log_file=str(WORK / f"{sid}_{mode}.log"))
        met_img = ants.image_read(str(met))
        prob_atlas, kind = as_prob(met_img.numpy())
        labels = nib.load(str(seg)).get_fdata().round().astype(int)
        core_atlas = prob_atlas >= THRESHOLD
        which = {int(v): dice(core_atlas, labels == v) for v in np.unique(labels) if v}
        prob_img = met_img.new_image_like(prob_atlas.astype("float32"))
        back = ants.apply_transforms(fixed=t1c, moving=prob_img, transformlist=inv, whichtoinvert=[True], interpolator="linear").numpy()
        if back.shape != ref.shape:
            raise RuntimeError(f"grid changed on the way back: {back.shape} vs {ref.shape}")
        mask = back >= THRESHOLD
        hdr = ref.header.copy()
        hdr.set_data_dtype(np.uint8)
        nib.save(nib.Nifti1Image(mask.astype(np.uint8), ref.affine, hdr), str(OUT / f"{sid}_aurora_{mode}_core.nii.gz"))
        nib.save(nib.Nifti1Image(np.clip(back * 255, 0, 255).astype(np.uint8), ref.affine, hdr), str(OUT / f"{sid}_aurora_{mode}_prob255.nii.gz"))
        info[mode] = {"output_kind": kind, "core_ml_atlas": round(float(core_atlas.sum()) / 1000.0, 4), "core_ml_native": round(float(mask.sum()) * vox_ml, 4),
                      "segmentation_labels_vs_metastasis_channel": which, "inputs": sorted(files)}
    return info


if __name__ == "__main__":
    main()
