"""Pictures of each demo pick, for choosing by eye after the rule has chosen by numbers.

For each case in docs/demo_pick.json: the axial slice through the focus, contrast T1, scan before |
this scan | scan after, cropped around the focus and enlarged. On this scan the expert's outline
of the focus is yellow and the AI's outlines are cyan; the scans before and after show only the
image, so the eye judges whether something is there.

  python -m scripts.batch.demo_sheet      reads data/raw/batch/<scan>-t1c.nii.gz, writes results/batch/demo_sheet/
"""
from __future__ import annotations

import json
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from scripts.batch.pick_demo import AI, label
from scripts.preview import gray, outline, png

ROOT = Path(__file__).resolve().parents[2]
HALF_MM, SCALE = 40, 4
YELLOW, CYAN = (255, 214, 0), (0, 220, 255)


def panel(img: np.ndarray, z: int, cx: int, cy: int, half: int, masks: list[tuple[np.ndarray, tuple]]) -> np.ndarray:
    xs = slice(max(cx - half, 0), cx + half)
    ys = slice(max(cy - half, 0), cy + half)
    sl = img[xs, ys, z]
    rgb = gray(sl)
    for m, colour in masks:
        outline(rgb, m[xs, ys, z].astype(bool), colour)
    rgb = np.rot90(rgb)  # radiological view: anterior up
    return np.kron(rgb, np.ones((SCALE, SCALE, 1), np.uint8))


def sheet(scan: str, lesion: str) -> Path:
    patient, tp = scan.rsplit("_", 1)
    t = int(tp)
    raw = ROOT / "data/raw/batch"
    lab, zooms, _ = label(ROOT / f"data/raw/seg/{scan}-seg.nii.gz")
    focus = lab == int(lesion[1:])
    cx, cy, cz = (int(round(c)) for c in ndimage.center_of_mass(focus))
    z = int(np.argmax(focus.sum(axis=(0, 1))))  # the slice where the focus is widest
    half = int(round(HALF_MM / zooms[0]))
    ai = np.asarray(nib.load(str(ROOT / f"results/batch/{AI}/{scan}_{AI}_core.nii.gz")).dataobj) > 0
    panels = []
    for k in (t - 1, t, t + 1):
        f = raw / f"{patient}_{k:02d}-t1c.nii.gz"
        if not f.exists():
            continue
        img = np.asarray(nib.load(str(f)).dataobj, np.float32)
        panels.append(panel(img, z, cx, cy, half, [(focus, YELLOW), (ai, CYAN)] if k == t else []))
    h = max(p.shape[0] for p in panels)
    gap = np.full((h, 12, 3), 40, np.uint8)
    row = np.concatenate(sum(([np.pad(p, ((0, h - p.shape[0]), (0, 0), (0, 0))), gap] for p in panels), [])[:-1], axis=1)
    out = ROOT / "results/batch/demo_sheet" / f"{scan}_{lesion}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(png(np.ascontiguousarray(row)))
    return out


if __name__ == "__main__":
    pick = json.loads((ROOT / "docs/demo_pick.json").read_text())
    for c in pick["small_focus_cases"]:
        print(sheet(c["scan"], c["focus"]["lesion"]))
    for b in pick["larger_lesion_cases"]:
        print(sheet(b["scan"], b["lesion"]))
