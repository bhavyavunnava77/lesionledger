"""A model personalised to one reader, run small enough to prove on a laptop CPU.

  bash retrain/launch_personalize.sh results/curated/reader-...   (on AWS: one SageMaker GPU job)
  python -m retrain.collect_personalize                          (bring the result back and check it)

It runs inside the same AWS PyTorch container as the fine-tune (train/finetune.py), on a GPU.
It also runs anywhere PyTorch is installed: python -m retrain.personalize --fetch-base, then
python -m retrain.personalize --set <folder> --steps 3 --out <folder>.

What it does, in order, and what each step proves:
  1. Builds the published nnU-Net (BraTS 2024 metastases, 3d_fullres) from its own plans and
     fills it with the published weights. The output layer is new: a reader outlines one
     class (lesion core), the published model has three. Every other weight is the base's.
  2. Reads the reader's training set (curate.py --reader): their own corrected outlines.
  3. Takes a few REAL optimizer steps (SGD with Nesterov momentum, as nnU-Net trains) on
     patches around those outlines, with the four MRI sequences of each scan.
  4. Saves a checkpoint of its own, with its lineage, and checks its weights differ from
     the base's: a renamed copy of the base would fail here.
  5. Reloads the checkpoint into a fresh network (strict: every weight must fit) and runs
     inference; the reloaded network must give the same answer as the one just trained.
  6. Checks the base checkpoint on disk is byte for byte what it was.

What it does not do: the production fine-tune is train/finetune.py on a GPU, with nnU-Net's
own preprocessing (registration to the atlas, its sampling and augmentation). Here patches
are cut from the native scans and resampled to 1 mm, with no registration. That is enough
to prove the mechanism. It says nothing about whether a personalised model is better:
only real reader sessions can show that, and none has happened.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

# Runs as part of the package here and as a plain script inside the AWS container.
ROOT = Path(__file__).resolve().parents[1]

BASE_REPO = "MIC-DKFZ/nnUNet_brats2024-met"
BASE_REV = "9e94a8a2bf592f597f56e5fe450378081db78b18"  # the revision the smoke fine-tune started from
BASE_DIR = "Dataset087_BraTS2024_Task04_BrainMetastases/nnUNetTrainer__nnUNetPlans__3d_fullres"
BASE_MD5 = "0b7381b30af21b16fd801be2dd8ad1ad"            # fold_all/checkpoint_final.safetensors, as recorded by that run
BASE = ROOT / "results" / "models" / "nnunet-brats2024-met" / BASE_REV[:8]
SCANS = ROOT / "data" / "raw" / "cases"
PATCH = 64       # voxels a side, at 1 mm: the network halves it five times, so it must divide by 32
LR = 1e-3        # the fine-tune's own rate (retrain/train/finetune.py)


def md5(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def fetch_base(base: Path = BASE) -> Path:
    """The published model's plans, dataset description and final weights, at a pinned revision."""
    base.mkdir(parents=True, exist_ok=True)
    for name in ("plans.json", "dataset.json", "fold_all/checkpoint_final.safetensors"):
        dest = base / Path(name).name
        if dest.exists():
            continue
        url = f"https://huggingface.co/{BASE_REPO}/resolve/{BASE_REV}/{BASE_DIR}/{name}"
        with urllib.request.urlopen(url, timeout=300) as r:
            dest.write_bytes(r.read())
    if md5(base / "checkpoint_final.safetensors") != BASE_MD5:
        (base / "checkpoint_final.safetensors").unlink()
        sys.exit("The published weights did not match the recorded checksum. Removed.")
    return base


def build(plans: dict, n_in: int, n_out: int):
    """The network exactly as the plans describe it, with a head for n_out classes and one output."""
    arch = plans["configurations"]["3d_fullres"]["architecture"]
    mod, cls = arch["network_class_name"].rsplit(".", 1)
    kwargs = dict(arch["arch_kwargs"])
    for k in arch.get("_kw_requires_import", []):
        if kwargs.get(k):
            m, c = kwargs[k].rsplit(".", 1)
            kwargs[k] = getattr(importlib.import_module(m), c)
    return getattr(importlib.import_module(mod), cls)(input_channels=n_in, num_classes=n_out, deep_supervision=False, **kwargs)


def fill_from_base(net, weights: Path) -> dict:
    """Every weight whose name and shape match the published file; the new head stays as initialised."""
    from safetensors.torch import load_file

    base = load_file(str(weights))
    own = net.state_dict()
    take = {k: v for k, v in base.items() if k in own and own[k].shape == v.shape}
    net.load_state_dict(take, strict=False)
    # Layers the network shares (the decoder holds the encoder) appear twice in its own list and
    # once in the file. A name counts as filled when it is the same tensor as one that was loaded.
    loaded = {own[k].data_ptr() for k in take}
    unfilled = [k for k, v in net.state_dict().items() if v.data_ptr() not in loaded]
    new_head = [k for k in unfilled if ".seg_layers." in k]
    if set(unfilled) != set(new_head):
        raise RuntimeError(f"Weights the base did not fill, outside the new head: {sorted(set(unfilled) - set(new_head))[:5]}")
    return {"loaded": len(take), "new_head": new_head, "skipped_from_file": sorted(k for k in base if k not in take)}


def to_native(mask: nib.Nifti1Image, ref: nib.Nifti1Image) -> np.ndarray:
    """A correction drawn on the app's display grid, put back on the scan's own grid (the display grid is a crop of it)."""
    shift = np.linalg.inv(ref.affine) @ mask.affine
    if not np.allclose(shift[:3, :3], np.eye(3), atol=1e-4):
        raise ValueError("The correction's grid is not a crop of the scan's grid.")
    off = np.round(shift[:3, 3]).astype(int)
    out = np.zeros(ref.shape[:3], np.uint8)
    m = np.asarray(mask.dataobj) > 0
    out[off[0]:off[0] + m.shape[0], off[1]:off[1] + m.shape[1], off[2]:off[2] + m.shape[2]] = m
    return out


def patch(case: dict, folder: Path, channels: list[str], scans: Path = SCANS) -> tuple[np.ndarray, np.ndarray]:
    """Four sequences and the reader's label, around the reader's outline, resampled to 1 mm."""
    sid = f"{case['patient']}_{case['scan']}"
    ref = nib.load(str(scans / f"{sid}-t1c.nii.gz"))
    label = to_native(nib.load(str(folder / case["mask"])), ref)
    if not label.any():
        raise ValueError(f"{sid}: the correction is empty.")
    zooms = np.array(ref.header.get_zooms()[:3], float)
    centre = np.array(ndimage.center_of_mass(label))
    half = np.ceil(PATCH / 2 / zooms).astype(int)  # voxels each side for PATCH mm
    lo = np.round(centre).astype(int) - half

    def cut(a: np.ndarray, order: int) -> np.ndarray:
        pad = [(max(0, -l), max(0, l + 2 * h - n)) for l, h, n in zip(lo, half, a.shape)]
        a = np.pad(a, pad)
        a = a[tuple(slice(l + p[0], l + p[0] + 2 * h) for l, h, p in zip(lo, half, pad))]
        return ndimage.zoom(a, [PATCH / s for s in a.shape], order=order)

    images = []
    for ch in channels:
        img = np.asarray(nib.load(str(scans / f"{sid}-{ch}.nii.gz")).dataobj, np.float32)
        x = cut(img, 1)
        brain = x > 0
        x = (x - x[brain].mean()) / (x[brain].std() + 1e-8) if brain.any() else x  # nnU-Net's z-score, inside the head
        images.append(np.where(brain, x, 0).astype(np.float32))
    return np.stack(images), (cut(label.astype(np.float32), 0) > 0.5).astype(np.int64)


def loss_fn(logits, target):
    """Cross-entropy plus soft Dice on the lesion class, as nnU-Net trains."""
    import torch
    import torch.nn.functional as F

    ce = F.cross_entropy(logits, target)
    p = torch.softmax(logits, 1)[:, 1]
    t = (target == 1).float()
    dice = (2 * (p * t).sum() + 1e-5) / (p.sum() + t.sum() + 1e-5)
    return ce + (1 - dice)


def run(set_folder: Path, steps: int, out: Path, base: Path = BASE, scans: Path = SCANS) -> dict:
    import torch

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(0)
    np.random.seed(0)
    manifest = json.loads((set_folder / "manifest.json").read_text())
    if manifest.get("scope") != "reader" or not manifest.get("cases"):
        sys.exit("Not a reader's training set, or an empty one (curate.py --reader).")
    reader = manifest["reader"]
    base_file = base / "checkpoint_final.safetensors"
    if not base_file.exists():
        sys.exit("No published weights here. Run: python -m retrain.personalize --fetch-base")
    base_hash = sha256(base_file)
    plans = json.loads((base / "plans.json").read_text())
    channels = [v.lower() for _, v in sorted(json.loads((base / "dataset.json").read_text())["channel_names"].items(), key=lambda kv: int(kv[0]))]
    channels = [{"t1": "t1n", "t1ce": "t1c", "t1gd": "t1c", "t2": "t2w", "flair": "t2f"}.get(c, c) for c in channels]

    # 1. The base, with a one-class head
    net = build(plans, len(channels), 2)
    filled = fill_from_base(net, base_file)
    start = {k: v.detach().clone() for k, v in net.state_dict().items()}
    net.to(device)

    # 2. The reader's labels and the scans under them
    xs, ys = zip(*(patch(c, set_folder, channels, scans) for c in manifest["cases"]))
    x, y = torch.from_numpy(np.stack(xs)).to(device), torch.from_numpy(np.stack(ys)).to(device)

    # 3. Real optimizer steps
    opt = torch.optim.SGD(net.parameters(), lr=LR, momentum=0.99, nesterov=True, weight_decay=3e-5)
    net.train()
    losses, t0 = [], time.time()
    for _ in range(steps):
        opt.zero_grad()
        loss = loss_fn(net(x), y)
        loss.backward()
        opt.step()
        losses.append(round(float(loss), 5))
    seconds = round(time.time() - t0, 1)

    # 4. A checkpoint of its own
    state = {k: v.detach().cpu().clone() for k, v in net.state_dict().items()}
    moved = {k: float((state[k].float() - start[k].float()).norm()) for k in state}
    if device.type == "cuda":
        torch.cuda.synchronize()
    shared_moved = sum(1 for k, d in moved.items() if d > 0 and ".seg_layers." not in k)
    out.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^A-Za-z0-9]+", "-", reader).strip("-")[:40]
    tmp = out / "checkpoint.tmp"
    meta = {
        "what": "a model personalised to one reader" + (" (SYNTHETIC edits: plumbing test only, not for use)" if manifest.get("synthetic") else ""),
        "reader": reader, "label_set": manifest["snapshot"], "label_kind": manifest["kind"], "scans": [f"{c['patient']}_{c['scan']}" for c in manifest["cases"]],
        "base": {"repository": BASE_REPO, "revision": BASE_REV, "file": f"{BASE_DIR}/fold_all/checkpoint_final.safetensors", "md5": BASE_MD5, "sha256": base_hash},
        "head": "new one-class output layer (lesion core); all other weights start from the base", "steps": steps, "optimizer": f"SGD lr {LR}, Nesterov momentum 0.99, weight decay 3e-5",
        "patch": f"{PATCH} mm cube at 1 mm around each correction, native scan, no registration", "torch": str(torch.__version__),  # plain text: a strict, weights-only reload refuses torch's own version object
        "device": torch.cuda.get_device_name(0) if device.type == "cuda" else "cpu",
    }
    torch.save({"network_weights": state, "meta": meta}, str(tmp))
    digest = sha256(tmp)
    ckpt = out / f"checkpoint_{slug}_{digest[:10]}.pth"
    tmp.rename(ckpt)

    # 5. Reload into a fresh network, strictly, and run inference
    fresh = build(plans, len(channels), 2)
    saved = torch.load(str(ckpt), map_location="cpu", weights_only=True)
    fresh.load_state_dict(saved["network_weights"], strict=True)
    fresh.to(device).eval()
    net.eval()
    with torch.no_grad():
        out_fresh, out_trained = fresh(x), net(x)
        base_net = build(plans, len(channels), 2)
        base_net.load_state_dict(start, strict=True)
        base_net.to(device).eval()
        out_base = base_net(x)
    pred = out_fresh.argmax(1)
    t = y == 1
    inter = int((pred.eq(1) & t).sum())
    result = {
        "reader": reader, "synthetic": bool(manifest.get("synthetic")), "label_set": manifest["snapshot"], "scans": meta["scans"],
        "base": {"file": f"{BASE_REPO}@{BASE_REV[:8]}/{BASE_DIR}/fold_all/checkpoint_final.safetensors", "md5": md5(base_file), "sha256_before": base_hash, "sha256_after": sha256(base_file), "unchanged": sha256(base_file) == base_hash,
                 "weights_loaded": filled["loaded"], "new_head": filled["new_head"]},
        "training": {"optimizer_steps": steps, "loss_per_step": losses, "seconds": seconds, "device": meta["device"],
                     "tensors_changed": sum(1 for d in moved.values() if d > 0), "shared_tensors_changed": shared_moved, "of_tensors": len(moved)},
        "checkpoint": {"file": ckpt.name, "sha256": digest, "bytes": ckpt.stat().st_size, "differs_from_base_file": digest != base_hash},
        "reload": {"strict": True, "max_difference_from_trained": float((out_fresh - out_trained).abs().max())},
        "inference": {"voxels_called_lesion": int(pred.eq(1).sum()), "label_voxels": int(t.sum()), "dice_with_reader_label": round(2 * inter / max(1, int(pred.eq(1).sum()) + int(t.sum())), 4),
                      "output_differs_from_base": float((out_fresh - out_base).abs().max()) > 0},
        "note": "Synthetic edits prove the plumbing only. Whether a personalised model helps a reader needs real reader sessions; none has happened.",
    }
    (out / "result.json").write_text(json.dumps(result, indent=1))
    return result


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--fetch-base", action="store_true")
    a.add_argument("--set", help="a reader's training set folder (curate.py --reader)")
    a.add_argument("--steps", type=int, default=3)
    a.add_argument("--out", default=str(ROOT / "results" / "personalized"))
    a.add_argument("--base", default=str(BASE), help="folder for the published weights")
    a.add_argument("--scans", default=str(SCANS), help="folder of the native scans, <patient>_<scan>-<sequence>.nii.gz")
    x = a.parse_args()
    if x.fetch_base:
        print(json.dumps({"folder": str(fetch_base(Path(x.base))), "md5": BASE_MD5}))
    if x.set:
        print(json.dumps(run(Path(x.set), x.steps, Path(x.out), Path(x.base), Path(x.scans)), indent=1))
