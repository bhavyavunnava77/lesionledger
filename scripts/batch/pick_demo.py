"""Choose the demo cases from the model batch, by a stated rule, so the choice can be checked.

The demo shows the AI working, then the reader finishing the job. So the cases are the scans
where one model outlined most of what the expert outlined and left out a little, and what it left
out is the call that matters: a small focus with nothing there on the scan before. One more case
shows the other kind of gap: a lesion of 10 mm or more that the AI left out, or outlined less than
half of.

The AI is QTIM Brain-Mets-Seg: in the batch it outlined the most hard calls (docs/BATCH.md), and as
far as is stated it was not trained on these patients. "The expert" is the expert annotation of the
collection (approved by one neuroradiologist), standing in for the radiologist's own read.

Small-focus cases (up to five, one per patient). A scan qualifies when, on it:
  - there is a scan before it (the reading is always a pair);
  - no expert lesion is under 2 mm (a few voxels; they would crowd the screen as "missed");
  - the expert outlined at most 12 lesions (the reader can see each one);
  - the AI outlined every expert lesion but one or two, and at least two thirds of them;
  - at least one lesion the AI left out is a hard call: under 10 mm, no expert outline within
    3 mm on the scan before;
  - the AI made at most one mark the expert did not make;
  - the focus can be seen on that scan: on contrast T1 its mean is at least 1.5 standard deviations
    above the brain 1.5 to 5 mm around it (outside every expert outline). The expert saw every scan
    of the patient, so some foci were outlined at a stage only the later scans make clear; such a
    focus is real, but a viewer could not see what the reader is adding.
Points, once each:
  3  the hard call the AI left out is outlined again by the expert on the next scan (it persisted)
  1  ... and it is larger there
  2  the hard call is 3 mm or more (it can be seen on the screen without hunting)
  2  it is clearly brighter than the brain around it (2 standard deviations or more)
  1  the AI made no mark the expert did not make
  1  everything the AI left out is a hard call (the gap is exactly the reader's question)
Ties: the AI's share outlined, then a fixed hash of the scan id. A patient's best scan only.

Larger-lesion cases (up to two, of different patients): a lesion of 10 mm or more, the AI's
outline covering under half of its voxels, on a scan that passes the same screen rules (a scan
before it, at most 12 expert lesions, none under 2 mm) and is not already a small-focus case.
Ranked by how little the AI covered, then the lesion's size. Written beside it: what the scan shows around it (a resection cavity,
radiation before it), what the expert's outline is made of (enhancing, or the non-enhancing core
inside it), and how much of the same lesion the AI covered on the scan before. Why the model did
what it did is not known and is never stated as fact.

  python -m scripts.batch.pick_demo        writes docs/demo_pick.json
Contrast T1 images are read from data/raw/batch/<scan>-t1c.nii.gz (copied from the batch's bucket);
a candidate whose image is not there cannot be picked and is listed under "images_needed".
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from scripts.batch.score import CORE, S26
from scripts.model_slot import LINK_MM, compare
from scripts.registry import longest_axial_mm

ROOT = Path(__file__).resolve().parents[2]
RULE_VERSION = "demo-pick-v2"
AI = "qtim"
MAX_LESIONS, MIN_SHARE, MAX_EXTRA = 12, 2 / 3, 1
VISIBLE_MM, BIG_MM, BIG_COVER = 3.0, 10.0, 0.5
N_SMALL, N_LARGER = 5, 2
VISIBLE_SD, CLEAR_SD = 1.5, 2.0
SHELL_MM = (1.5, 5.0)
LABEL_NAMES = {1: "non-enhancing core", 3: "enhancing"}


@dataclass
class FollowUp:
    outlined_again: bool
    diameter_mm: float | None


def label(seg: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Expert lesions (labels 1 and 3, 26-connected, the app's rule), the voxel size, and the raw labels."""
    img = nib.load(str(seg))
    raw = np.asarray(img.dataobj)
    lab, _ = ndimage.label(np.isin(raw, CORE), structure=S26)
    return lab, np.array(img.header.get_zooms()[:3], float), raw


def follow_up(lesion: np.ndarray, next_lab: np.ndarray | None, zooms: np.ndarray) -> FollowUp | None:
    """Is the lesion outlined again on the next scan (within the 3 mm link), and how large is it there?
    None when there is no next scan. The scans of one patient share one grid."""
    if next_lab is None:
        return None
    near = ndimage.distance_transform_edt(~lesion, sampling=zooms) <= LINK_MM
    ids = [int(i) for i in np.unique(next_lab[near]) if i]
    if not ids:
        return FollowUp(False, None)
    return FollowUp(True, round(max(longest_axial_mm(next_lab == i, zooms) for i in ids), 1))


def enhancement(img: np.ndarray, focus: np.ndarray, lab: np.ndarray, zooms: np.ndarray) -> float:
    """How much brighter the focus is than the brain around it, in standard deviations of that brain:
    (mean inside - mean of the shell) / sd of the shell. The shell is 1.5 to 5 mm out, inside the
    head, outside every expert outline. Measured in a box around the focus, for speed."""
    pad = int(np.ceil(SHELL_MM[1] / zooms.min())) + 1
    box = tuple(slice(max(a.min() - pad, 0), a.max() + pad + 1) for a in np.nonzero(focus))
    f, im, lb = focus[box], img[box], lab[box]
    dist = ndimage.distance_transform_edt(~f, sampling=zooms)
    shell = (dist > SHELL_MM[0]) & (dist <= SHELL_MM[1]) & (lb == 0) & (im > 0)
    ring = im[shell]
    return round(float((im[f].mean() - ring.mean()) / (ring.std() + 1e-6)), 2)


def tiebreak(key: str) -> str:
    return hashlib.sha256(f"{RULE_VERSION}:{key}".encode()).hexdigest()


def small_focus_candidate(rows: list[dict], extra: int, follow: dict[str, FollowUp | None],
                          bright: dict[str, float | None] | None = None) -> dict | None:
    """Rows: this scan's lesion table rows; follow and bright are by lesion (bright: enhancement in
    standard deviations, None when the image is not here). Returns the scored candidate, or None
    when the scan does not qualify on the annotation alone. A candidate whose focus cannot be seen,
    or whose image is missing, is returned with "pickable" false and the reason."""
    if any(r["diameter_mm"] < 2.0 for r in rows) or not rows or len(rows) > MAX_LESIONS:
        return None
    missed = [r for r in rows if not r["outlined_by"].get(AI)]
    share = 1 - len(missed) / len(rows)
    hard = [r for r in missed if r["hard_call"] and r["diameter_mm"] < BIG_MM]
    if not (1 <= len(missed) <= 2) or share < MIN_SHARE or not hard or extra > MAX_EXTRA:
        return None
    focus = max(hard, key=lambda r: r["diameter_mm"])
    fu = follow.get(focus["lesion"])
    sd = (bright or {}).get(focus["lesion"])
    points = {
        "persisted on the next scan": 3 if fu and fu.outlined_again else 0,
        "larger on the next scan": 1 if fu and fu.outlined_again and fu.diameter_mm and fu.diameter_mm > focus["diameter_mm"] else 0,
        "3 mm or more": 2 if focus["diameter_mm"] >= VISIBLE_MM else 0,
        "clearly brighter than the brain around it": 2 if sd is not None and sd >= CLEAR_SD else 0,
        "no AI mark the expert did not make": 1 if extra == 0 else 0,
        "only hard calls left out": 1 if len(hard) == len(missed) else 0,
    }
    blocked = "image not here" if sd is None else (f"hard to see at the time ({sd} sd above the brain around it)" if sd < VISIBLE_SD else None)
    return {
        "scan": rows[0]["scan"], "pickable": blocked is None, "not_pickable_because": blocked, "points": sum(points.values()), "why": [k for k, v in points.items() if v],
        "expert_lesions": len(rows), "ai_outlined": len(rows) - len(missed), "ai_marks_expert_did_not_make": extra,
        "focus": {"lesion": focus["lesion"], "diameter_mm": focus["diameter_mm"], "enhancement_sd": sd,
                  "next_scan": None if fu is None else {"outlined_again": fu.outlined_again, "diameter_mm": fu.diameter_mm},
                  "other_models": {k: v for k, v in focus["outlined_by"].items() if k != AI}},
        "also_left_out": [{"lesion": r["lesion"], "diameter_mm": r["diameter_mm"], "hard_call": r["hard_call"]} for r in missed if r is not focus],
        "share": share,
    }


def pick_small(cands: list[dict]) -> list[dict]:
    best: dict[str, dict] = {}
    for c in sorted((c for c in cands if c["pickable"]), key=lambda c: (-c["points"], -c["share"], tiebreak(c["scan"]))):
        best.setdefault(c["scan"].rsplit("_", 1)[0], c)
    return sorted(best.values(), key=lambda c: (-c["points"], -c["share"], tiebreak(c["scan"])))[:N_SMALL]


def pick_larger(big: list[dict], taken_scans: set[str]) -> list[dict]:
    """The larger-lesion cases: readable scans not already picked, least covered first, one per patient."""
    ok = [b for b in big if b["has_prior"] and b["expert_lesions"] <= MAX_LESIONS and not b["under_2mm_on_scan"]
          and b["scan"] not in taken_scans]
    ok.sort(key=lambda b: (b["ai_cover"], -b["diameter_mm"], tiebreak(b["scan"] + b["lesion"])))
    out: dict[str, dict] = {}
    for b in ok:
        out.setdefault(b["scan"].rsplit("_", 1)[0], b)
    return list(out.values())[:N_LARGER]


def context(reg: dict, sid: str) -> dict:
    p, t = sid.rsplit("_", 1)
    P, i = reg[p], int(t) - 1
    return {"primary": P["primary"], "months_since_first_scan": P["months"][i], "months_since_prior": P["months"][i] - P["months"][i - 1] if i else None,
            "field_t": {"prior": P["field"][i - 1] if i else None, "current": P["field"][i]},
            # The registry's flag: radiation given between the scan before and this one.
            "radiation_since_previous_scan": bool(P["radiation"][i]), "resection_cavity": bool(P["cavity"][i])}


def main() -> dict:
    scores = json.loads((ROOT / "docs/batch_scores.json").read_text())
    reg = {p["id"]: p for p in json.loads((ROOT / "docs/registry.json").read_text())["patients"]}
    seg, res = ROOT / "data/raw/seg", ROOT / "results/batch"
    by: dict[str, list[dict]] = {}
    for r in scores["lesions"]:
        by.setdefault(r["scan"], []).append(r)

    small, big = [], []
    for sid, rows in sorted(by.items()):
        patient, tp = sid.rsplit("_", 1)
        t = int(tp)
        missed = [r for r in rows if not r["outlined_by"].get(AI)]
        big_rows = [r for r in rows if r["diameter_mm"] >= BIG_MM]
        pre = t > 1 and not any(r["diameter_mm"] < 2.0 for r in rows) and len(rows) <= MAX_LESIONS and 1 <= len(missed) <= 2
        if not pre and not big_rows:
            continue  # nothing on this scan can qualify: skip reading the volumes
        lab, zooms, raw = label(seg / f"{sid}-seg.nii.gz")
        ai = np.asarray(nib.load(str(res / AI / f"{sid}_{AI}_core.nii.gz")).dataobj) > 0
        t1c = ROOT / "data/raw/batch" / f"{sid}-t1c.nii.gz"
        if pre:
            table, _ = compare(lab.astype(np.int64), ai, zooms)
            extra = sum(r["status"] == "model_only" for r in table)
            nxt = seg / f"{patient}_{t + 1:02d}-seg.nii.gz"
            next_lab = label(nxt)[0] if nxt.exists() else None
            follow = {r["lesion"]: follow_up(lab == int(r["lesion"][1:]), next_lab, zooms) for r in missed if r["hard_call"]}
            img = np.asarray(nib.load(str(t1c)).dataobj, np.float32) if t1c.exists() else None
            bright = {r["lesion"]: None if img is None else enhancement(img, lab == int(r["lesion"][1:]), lab, zooms) for r in missed if r["hard_call"]}
            c = small_focus_candidate(rows, extra, follow, bright)
            if c:
                small.append(c | {"context": context(reg, sid)})
        for r in big_rows:
            m = lab == int(r["lesion"][1:])
            cover = float((m & ai).sum() / m.sum())
            if cover < BIG_COVER:
                labels, counts = np.unique(raw[m], return_counts=True)
                made_of = {LABEL_NAMES.get(int(v), f"label {int(v)}"): round(float(c) / float(m.sum()), 2) for v, c in zip(labels, counts)}
                before = None
                prior_seg = seg / f"{patient}_{t - 1:02d}-seg.nii.gz"
                if t > 1 and prior_seg.exists():
                    plab = label(prior_seg)[0]
                    ids = [int(i) for i in np.unique(plab[m]) if i]
                    if ids:
                        pm = np.isin(plab, ids)
                        pai = np.asarray(nib.load(str(res / AI / f"{patient}_{t - 1:02d}_{AI}_core.nii.gz")).dataobj) > 0
                        before = round(float((pm & pai).sum() / pm.sum()), 2)
                big.append({"scan": sid, "lesion": r["lesion"], "diameter_mm": r["diameter_mm"], "ai_cover": round(cover, 2),
                            "made_of": made_of, "ai_cover_on_scan_before": before, "has_prior": t > 1, "expert_lesions": len(rows), "under_2mm_on_scan": any(x["diameter_mm"] < 2.0 for x in rows),
                            "volume_ml": round(float(m.sum() * np.prod(zooms) / 1000), 2), "other_models": {k: v for k, v in r["outlined_by"].items() if k != AI},
                            "context": context(reg, sid)})

    chosen = pick_small(small)
    larger = pick_larger(big, {c["scan"] for c in chosen})
    big.sort(key=lambda b: (b["ai_cover"], -b["diameter_mm"], tiebreak(b["scan"] + b["lesion"])))
    out = {"rule": RULE_VERSION, "doc": "scripts/batch/pick_demo.py", "ai": scores["models"][AI]["name"],
           "reference": scores["reference"], "from": "docs/batch_scores.json (" + scores["selection"] + ")",
           "small_focus_cases": [{k: v for k, v in c.items() if k != "share"} for c in chosen],
           "small_focus_candidates": [{k: v for k, v in c.items() if k != "share"} for c in small],
           "images_needed": sorted(c["scan"] for c in small if c["not_pickable_because"] == "image not here"),
           "larger_lesion_cases": larger, "larger_lesion_candidates": big}
    (ROOT / "docs/demo_pick.json").write_text(json.dumps(out, indent=1))
    return out


if __name__ == "__main__":
    o = main()
    for c in o["small_focus_cases"]:
        print(c["scan"], c["points"], c["why"], c["focus"])
    for b in o["larger_lesion_cases"]:
        print("larger:", b)
    for b in o["larger_lesion_candidates"]:
        print("  ", b["scan"], b["lesion"], b["diameter_mm"], b["ai_cover"], b["expert_lesions"], b["context"])
