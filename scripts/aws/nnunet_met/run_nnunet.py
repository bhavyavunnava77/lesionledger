"""The DKFZ nnU-Net baseline for BraTS 2024 brain metastases, on every scan in the job's
"scans" channel, written back on each scan's own grid.

Model: Hugging Face MIC-DKFZ/nnUNet_brats2024-met (CC BY-NC 4.0). Its card says it was
trained on the BraTS 2024 metastases set (652 cases, treatment-naive; no UCSD data).
It needs four sequences in this order: T1, contrast T1, T2, FLAIR, at 1 mm in SRI-24 space.

For each scan: rigid registration of the contrast T1 to the skull-stripped BraTS SRI-24
atlas (ANTs), the same transform for the other three, nnU-Net prediction, then the tumour
core (labels 1 non-enhancing core and 3 enhancing) is carried back to the scan's grid.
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
for k in ("nnUNet_raw", "nnUNet_preprocessed", "nnUNet_results"):
    os.environ.setdefault(k, "/tmp/nnunet")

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
REPO = "MIC-DKFZ/nnUNet_brats2024-met"
ORDER = ["t1n", "t1c", "t2w", "t2f"]  # the model's channels: T1, T1ce, T2, FLAIR
OUT.mkdir(parents=True, exist_ok=True)
WORK.mkdir(parents=True, exist_ok=True)


def fetch_atlas():
    path = WORK / "brats_sri24_skullstripped.nii"
    data = requests.get(ATLAS_URL, timeout=300).content
    if hashlib.md5(data).hexdigest() != ATLAS_MD5:
        sys.exit("The atlas file is not the one expected.")
    path.write_bytes(data)
    return path


def fetch_model():
    """The model folder (dataset.json, plans.json, fold_all/checkpoint) from Hugging Face."""
    from huggingface_hub import HfApi, snapshot_download

    info = HfApi().model_info(REPO)
    files = [s.rfilename for s in info.siblings]
    print("files in the model repository:", flush=True)
    for f in files:
        print("  ", f, flush=True)
    plans = [f for f in files if f.endswith("plans.json") and "3d_fullres" in f] or [f for f in files if f.endswith("plans.json")]
    folder = str(Path(sorted(plans, key=len)[0]).parent)
    ckpts = [f for f in files if f.startswith(folder + "/fold_all/") and "checkpoint_final" in f]
    if not ckpts:
        sys.exit(f"No fold_all checkpoint under {folder}.")
    root = snapshot_download(REPO, revision=info.sha, allow_patterns=[f"{folder}/*.json", f"{folder}/fold_all/checkpoint_final*"])
    return Path(root) / folder, sorted(Path(c).name for c in ckpts), info.sha


def dice(a, b):
    s = a.sum() + b.sum()
    return round(float(2 * (a & b).sum() / s), 4) if s else None


def main():
    from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

    atlas_path = fetch_atlas()
    atlas = ants.image_read(str(atlas_path))
    folder, ckpts, sha = fetch_model()
    ckpt = next((c for c in ckpts if c.endswith(".safetensors")), ckpts[0])
    print("model folder:", folder, "| checkpoint:", ckpt, flush=True)
    print("dataset.json:", (folder / "dataset.json").read_text()[:600], flush=True)
    predictor = nnUNetPredictor(tile_step_size=0.5, use_gaussian=True, use_mirroring=True, device=torch.device("cuda"), verbose=False, allow_tqdm=False)
    try:
        predictor.initialize_from_trained_model_folder(str(folder), use_folds=("all",), checkpoint_name=ckpt)
    except Exception:
        traceback.print_exc()
        other = [c for c in ckpts if c != ckpt]
        if not other:
            raise
        ckpt = other[0]
        print("trying the other checkpoint file:", ckpt, flush=True)
        predictor.initialize_from_trained_model_folder(str(folder), use_folds=("all",), checkpoint_name=ckpt)
    dataset = json.loads((folder / "dataset.json").read_text())
    run = {
        "model": "nnU-Net BraTS 2024-MET (DKFZ)", "repository": REPO, "revision": sha, "checkpoint": ckpt, "nnunetv2": metadata.version("nnunetv2"),
        "channels": dataset.get("channel_names"), "labels": dataset.get("labels"), "licence": "CC BY-NC 4.0 (model card)",
        "torch": torch.__version__, "antspyx": metadata.version("antspyx"), "device": torch.cuda.get_device_name(0),
        "atlas": {"file": atlas_path.name, "md5": ATLAS_MD5}, "registration": "ANTs rigid, contrast T1 to atlas", "test_time_augmentation": True,
        "core": "labels 1 (non-enhancing core) and 3 (enhancing), carried back linearly and cut at 0.5",
        "started": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()), "scans": {}, "failed": {},
    }
    ids = sorted(p.name[: -len("-t1c.nii.gz")] for p in IN.glob("*-t1c.nii.gz"))
    print(f"{len(ids)} scans; device {run['device']}", flush=True)
    for sid in ids:
        t0 = time.time()
        try:
            missing = [m for m in ORDER if not (IN / f"{sid}-{m}.nii.gz").exists()]
            if missing:
                raise RuntimeError(f"missing {missing}")
            native = {m: ants.image_read(str(IN / f"{sid}-{m}.nii.gz")) for m in ORDER}
            t1c = native["t1c"]
            reg = ants.registration(fixed=atlas, moving=t1c, type_of_transform="Rigid", random_seed=1)
            files = []
            for i, m in enumerate(ORDER):
                moved = ants.apply_transforms(fixed=atlas, moving=native[m], transformlist=reg["fwdtransforms"], interpolator="linear")
                f = WORK / f"{sid}_{i:04d}.nii.gz"
                ants.image_write(moved, str(f))
                files.append(str(f))
            seg_file = WORK / f"{sid}_seg.nii.gz"
            predictor.predict_from_files([files], [str(seg_file)], save_probabilities=False, overwrite=True, num_processes_preprocessing=1, num_processes_segmentation_export=1)
            seg_img = ants.image_read(str(seg_file))
            seg = seg_img.numpy().round().astype(int)
            core_atlas = np.isin(seg, [1, 3])
            back = ants.apply_transforms(fixed=t1c, moving=seg_img.new_image_like(core_atlas.astype("float32")), transformlist=reg["invtransforms"], whichtoinvert=[True], interpolator="linear").numpy()
            ref = nib.load(str(IN / f"{sid}-t1c.nii.gz"))
            if back.shape != ref.shape:
                raise RuntimeError(f"grid changed on the way back: {back.shape} vs {ref.shape}")
            mask = back >= 0.5
            hdr = ref.header.copy()
            hdr.set_data_dtype(np.uint8)
            nib.save(nib.Nifti1Image(mask.astype(np.uint8), ref.affine, hdr), str(OUT / f"{sid}_nnunet24_core.nii.gz"))
            moved_t1c = ants.image_read(files[1])
            info = {"brain_overlap_with_atlas": dice(atlas.numpy() > 0, moved_t1c.numpy() > 0),
                    "voxels_by_label_atlas": {int(v): int((seg == v).sum()) for v in np.unique(seg) if v},
                    "core_ml_atlas": round(float(core_atlas.sum()) / 1000.0, 4),
                    "core_ml_native": round(float(mask.sum()) * float(np.prod(ref.header.get_zooms()[:3])) / 1000.0, 4), "seconds": round(time.time() - t0, 1)}
            run["scans"][sid] = info
            print(sid, json.dumps(info), flush=True)
        except Exception as e:
            run["failed"][sid] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
        (OUT / "run.json").write_text(json.dumps(run, indent=1))
    run["finished"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    (OUT / "run.json").write_text(json.dumps(run, indent=1))
    print(f"done: {len(run['scans'])} scans, {len(run['failed'])} failed", flush=True)
    sys.exit(0 if run["scans"] else 1)


if __name__ == "__main__":
    main()
