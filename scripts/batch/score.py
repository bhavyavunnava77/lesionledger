"""How often each research model outlined what the expert outlined, on the batch, by lesion size.

  python -m scripts.batch.score                 reads results/batch/<model>/*_core.nii.gz, writes docs/batch_scores.json

For every scan of every chosen patient, the expert annotation (labels 1 and 3, 26-connected, the
app's own rule) is split into lesions; a model "outlined" a lesion when any part of its outline
lies within 3 mm of it (scripts/model_slot.py, the rule the reading screen uses). Size is the
lesion's longest axial diameter (scripts/registry.py), in four bands; under 2 mm (a few voxels) is
reported apart. Each figure gets two 95% intervals: Wilson's, over lesions, and a bootstrap that
resamples patients, the honest one when one patient holds many lesions. Every figure is counted
from the per-lesion table written beside it.

Two views:
  all lesions      every expert-outlined lesion on every scan of the batch
  the hard calls   every lesion under 10 mm with no expert outline within 3 mm on the scan
                   just before (first outlined, or outlined again after a gap), on the scan
                   where it appears. Found from the annotation files themselves, by the app's
                   3 mm rule (the scans of one patient share one grid). This is the L17
                   question, asked of each model.

It measures agreement with one expert team's outlines. Not accuracy: the outlines began as an
nnU-Net first pass, and the BraTS 2025 winner was very likely trained on these patients.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from scripts.batch.select_patients import LIMIT_MM
from scripts.model_slot import compare
from scripts.registry import longest_axial_mm

ROOT = Path(__file__).resolve().parents[2]
CORE = (1, 3)
S26 = np.ones((3, 3, 3))
# Under 2 mm is a few voxels: at that size an annotated "lesion" may be a fragment of a larger
# outline or annotation noise, and no model outlines it. It is reported, apart, never dropped.
BANDS = (("under 2 mm", 0.0, 2.0), ("2 to under 5 mm", 2.0, 5.0), ("5 to under 10 mm", 5.0, 10.0), ("10 mm or more", 10.0, math.inf))
HARD_BANDS = tuple(b[0] for b in BANDS if b[2] <= LIMIT_MM)  # hard calls are under 10 mm by definition
BOOTSTRAP = 2000
# What each model is, in one line, and whether it can count as independent of these patients.
MODELS = {
    "aurora": ("AURORA 0.2.7 (contrast T1 only)", "independent: trained in Munich and Zurich, no US or BraTS data"),
    "aurora_t1_t1c_flair": ("AURORA 0.2.7 (T1, contrast T1 and FLAIR)", "independent: the same model, given three sequences; the app shows the contrast T1 mode"),
    "nnunet24": ("nnU-Net BraTS 2024 (DKFZ)", "independent of these patients: BraTS 2024 had no UCSD data; the expert outlines began as an nnU-Net first pass"),
    "qtim": ("QTIM Brain-Mets-Seg", "independent as far as stated: UCSD is not among its 8 sources; one BraTS subset is unnamed"),
    "brats23_1": ("BraTS-METS 2023 winner (NVAUTO)", "independent: BraTS 2023 had no UCSD data"),
    "brats25_1": ("BraTS-METS 2025 winner (GLI team)", "NOT independent: BraTS 2025 very likely included these patients"),
}


def wilson(k: int, n: int) -> tuple[float, float] | None:
    if n == 0:
        return None
    z, p = 1.959964, k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return round(max(0.0, c - h), 3), round(min(1.0, c + h), 3)


def patient_bootstrap(rows: list[dict], key: str, seed: int = 20261201) -> tuple[float, float] | None:
    """95% interval for the share outlined, resampling patients rather than lesions: lesions of one
    patient are not independent, and one patient can hold hundreds."""
    by: dict[str, list[int]] = {}
    for r in rows:
        by.setdefault(r["scan"].rsplit("_", 1)[0], []).append(int(r["outlined_by"][key]))
    if len(by) < 2:
        return None
    found = np.array([sum(v) for v in by.values()], float)
    total = np.array([len(v) for v in by.values()], float)
    rng = np.random.default_rng(seed)
    pick = rng.integers(0, len(by), size=(BOOTSTRAP, len(by)))
    share = found[pick].sum(axis=1) / total[pick].sum(axis=1)
    lo, hi = np.percentile(share, [2.5, 97.5])
    return round(float(lo), 3), round(float(hi), 3)


def summary(rows: list[dict], key: str) -> dict:
    k, n = sum(r["outlined_by"][key] for r in rows), len(rows)
    patients = {r["scan"].rsplit("_", 1)[0] for r in rows}
    return {"outlined": k, "of": n, "patients": len(patients), "ci95": wilson(k, n), "ci95_by_patient": patient_bootstrap(rows, key)}


def band(mm: float) -> str:
    return next(name for name, lo, hi in BANDS if lo <= mm < hi)


def expert_lesions(seg_path: Path) -> tuple[np.ndarray, np.ndarray, dict[int, float]]:
    img = nib.load(str(seg_path))
    zooms = np.array(img.header.get_zooms()[:3], float)
    lab, _ = ndimage.label(np.isin(np.asarray(img.dataobj), CORE), structure=S26)
    # Each lesion is measured inside its own bounding box (the same diameter, read from far less of the scan).
    sizes = {i: longest_axial_mm(lab[box] == i, zooms) for i, box in enumerate(ndimage.find_objects(lab), start=1) if box is not None}
    return lab, zooms, sizes


def hard_calls(lab: np.ndarray, zooms: np.ndarray, sizes: dict[int, float], prior_seg: Path | None) -> set[int]:
    """The lesions of this scan under 10 mm with no expert outline within 3 mm on the scan before."""
    if prior_seg is None or not prior_seg.exists():
        return set()
    prior = nib.load(str(prior_seg))
    if prior.shape != lab.shape:
        return set()
    before = np.isin(np.asarray(prior.dataobj), CORE)
    if not before.any():
        return {i for i, mm in sizes.items() if mm < LIMIT_MM}
    near = ndimage.distance_transform_edt(~before, sampling=zooms) <= 3.0
    return {i for i, mm in sizes.items() if mm < LIMIT_MM and not near[lab == i].any()}


def score(selection: dict, results: Path, seg_dir: Path) -> dict:
    """Scans outside, models inside: each scan's expert lesions are measured once, used for every
    model, and let go (a whole batch of label volumes would not fit in memory)."""
    scans = [f"{c['patient']}_{t:02d}" for c in selection["chosen"] for t in range(1, c["scans"] + 1)]
    models = {k: v for k, v in MODELS.items() if (results / k).exists()}
    acc = {}
    for key in models:
        # Why a scan was not scored: the collector's reasons (a failed registration check, a job
        # failure), so a scan the model never saw properly is not counted as lesions it missed.
        record = results / key / "collected.json"
        acc[key] = {"extra": 0, "scored": 0, "missing": {},
                    "left_out": json.loads(record.read_text())["left_out"] if record.exists() else {}}
    lesions = []  # one row per expert lesion: where, how big, a hard call or not, and which models outlined it
    for sid in scans:
        masks = {k: results / k / f"{sid}_{k}_core.nii.gz" for k in models}
        for k, path in masks.items():
            if not path.exists():
                acc[k]["missing"][sid] = acc[k]["left_out"].get(sid, "no outline file")
        present = {k: p for k, p in masks.items() if p.exists()}
        if not present:
            continue
        lab, zooms, sizes = expert_lesions(seg_dir / f"{sid}-seg.nii.gz")
        patient, tp = sid.rsplit("_", 1)
        hard = hard_calls(lab, zooms, sizes, seg_dir / f"{patient}_{int(tp) - 1:02d}-seg.nii.gz" if int(tp) > 1 else None)
        rows_of = {i: {"scan": sid, "lesion": f"L{i}", "diameter_mm": round(mm, 1), "band": band(mm), "hard_call": i in hard, "outlined_by": {}} for i, mm in sizes.items()}
        expert_ids = lab.astype(np.int64)
        for k, path in present.items():
            a = acc[k]
            m = nib.load(str(path))
            if m.shape != lab.shape:
                a["missing"][sid] = f"outline grid {m.shape} is not the annotation grid {lab.shape}"
                continue
            rows, _ = compare(expert_ids, np.asarray(m.dataobj), zooms)
            a["scored"] += 1
            for r in rows:
                if r["status"] == "model_only":
                    a["extra"] += 1
                    continue
                rows_of[int(r["lesion"][1:])]["outlined_by"][k] = r["status"] == "both"
        lesions.extend(rows_of[i] for i in sorted(rows_of))
    out = {"rule": "a model outlined a lesion when its outline lies within 3 mm of it; size = longest axial diameter",
           "reference": "expert annotation (UCSD-BMETS-Longitudinal), approved by one board-certified neuroradiologist; began as an nnU-Net first pass",
           "selection": selection["rule"], "scans": len(scans), "models": {}, "lesions": lesions}

    def seen(key: str, b: str, hard: bool = False) -> list[dict]:
        """The lesions of one band on the scans this model was scored on."""
        return [r for r in lesions if key in r["outlined_by"] and r["band"] == b and (r["hard_call"] or not hard)]

    for key, (name, independence) in models.items():
        a = acc[key]
        out["models"][key] = {
            "name": name, "independence": independence, "scans_scored": a["scored"], "scans_not_scored": a["missing"],
            # Every figure is counted from the per-lesion table below, so the two cannot disagree.
            "all_lesions": {b: summary(seen(key, b), key) for b, _, _ in BANDS},
            "hard_calls": {b: summary(seen(key, b, hard=True), key) for b in HARD_BANDS},
            "marks_the_expert_did_not_make": a["extra"], "per_scan": round(a["extra"] / a["scored"], 2) if a["scored"] else None,
        }
    return out


if __name__ == "__main__":
    sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
    res = score(sel, ROOT / "results/batch", ROOT / "data/raw/seg")
    (ROOT / "docs/batch_scores.json").write_text(json.dumps(res, indent=1))
    for k, m in res["models"].items():
        print(k, m["scans_scored"], {b: f"{v['outlined']}/{v['of']}" for b, v in m["all_lesions"].items()}, "hard:", {b: f"{v['outlined']}/{v['of']}" for b, v in m["hard_calls"].items()}, "extra/scan", m["per_scan"])
