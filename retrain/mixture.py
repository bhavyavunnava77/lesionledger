"""A mixture of experts whose router learns from the readers.

Several published models (the experts) outline the same scan. They are good at different things:
in the model batch one outlines the most small foci, others the larger and treated lesions, and
one adds many marks nobody else makes (docs/BATCH.md). A mixture keeps the experts as they are and
learns, from what readers kept and corrected, which expert to trust for which kind of region.

What is new here is where the router learns from, and what it costs to update:
  - The router is trained on the readers' curated labels (curate.py), the same labels the
    retraining loop collects. Each region an expert proposes becomes one row: what each expert
    did there, how large it is, the scan's context, and whether the curated label holds a lesion
    within 3 mm (the app's link rule).
  - It is a small logistic model (a few dozen weights), so it refits in seconds on a CPU, each
    time a reader's run is collected (retrain/cycle.py). No GPU job, and the experts' weights never
    change, so nothing they learned can be forgotten. Retraining an expert (train/finetune.py)
    stays a separate, rarer step.
  - Every region it keeps says which experts proposed it, which one's outline is used, and why:
    the weights are readable, so a reader can see "trusted QTIM alone for small foci".
  - It must pass the same kind of gate as any model: at no more extra marks per scan than the
    best single expert, it has to outline more of the hard calls on patients it never saw.

Stages:
  rows      one row per proposed region of every scan (heavy: reads the masks; cached as JSON)
  fit       the router: weighted logistic regression, every patient weighing the same
  evaluate  leave one patient out: fit on the others, choose the threshold on the others, score the
            held-out patient by lesion against the reference, beside each single expert and a vote

  python -m retrain.mixture rows       reads results/batch/<expert>/ and data/raw/seg/, writes results/batch/mixture_rows.json
  python -m retrain.mixture evaluate   writes retrain/reviews/mixture-batch.json and the router fitted on every patient

Today the reference is the collection's expert annotation on the 20 batch patients: a stand-in
for curated reader labels, exactly as the smoke test used it. Agreement with one expert team, not
accuracy, and the expert outlines began as an nnU-Net first pass.
"""
from __future__ import annotations

import argparse
import json
import math
from dataclasses import dataclass
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from .config import LINK_MM
from .contract import ROOT
from .vetting import stands

# The experts: every independent model of the batch. The BraTS-METS 2025 winner is left out
# because it was very likely trained on these patients (docs/BATCH.md).
PUBLISHED = ("qtim", "nnunet24", "brats23_1", "aurora", "aurora_t1_t1c_flair")
# The curated model (the published nnU-Net fine-tuned on the readers' corrections, cross-fitted so
# every patient's outline comes from a version that never saw that patient) joins as one more expert
# once it has run (retrain/collect_crossfit.py).
CURATED = "curated"
# The curated model with its lone marks held back (vetting.py): only the marks a published model
# also makes stand as its outline.
CURATED_VETTED = "curated_vetted"
MIXTURE = "mixture"
EXPERTS = PUBLISHED  # the default set; a run's own set is stored with its rows
NAMES = {"curated": "Curated model (fine-tuned on the reader's corrections)", "curated_vetted": "Curated model, vetted (its lone marks held back)", "qtim": "QTIM Brain-Mets-Seg", "nnunet24": "nnU-Net BraTS 2024", "brats23_1": "BraTS-METS 2023 winner",
         "aurora": "AURORA, contrast T1", "aurora_t1_t1c_flair": "AURORA, three sequences"}
CORE = (1, 3)
S26 = np.ones((3, 3, 3))
SMALL_MM = 5.0
TRUST_BANDS = (("under 5 mm", 0.0, 5.0), ("5 to under 10 mm", 5.0, 10.0), ("10 mm or more", 10.0, math.inf))
L2 = 1.0
ROWS = ROOT / "results/batch/mixture_rows.json"
REPORT = ROOT / "retrain/reviews/mixture-batch.json"
ROUTER = ROOT / "retrain/mixture/router-batch-expert.json"


# ---------------------------------------------------------------- rows (from masks)

def longest_axial_mm(mask: np.ndarray, zooms: np.ndarray) -> float:
    from scripts.registry import longest_axial_mm as f
    return f(mask, zooms)


def scan_rows(masks: dict[str, np.ndarray], reference: np.ndarray, zooms: np.ndarray, scan: str) -> tuple[list[dict], dict[str, dict[str, list[int]]]]:
    """The regions the experts propose on one scan, and how each links to the reference's lesions.

    masks: expert -> boolean mask; reference: label map of the reference lesions (0 = none).
    A region is a connected part of the union of every expert's outline. For each region and each
    expert that marked it: its volume, and which reference lesions its part reaches. "Reaches" is
    the app's own rule (scripts/model_slot.py): every outlined voxel is credited to the nearest
    reference lesion within 3 mm. An expert's extra marks are its own connected components that
    reach no lesion, counted one by one as that script counts them, so a single expert scores
    here exactly as in docs/batch_scores.json, lesions and extra marks both.
    Returns (regions, links), links[lesion][expert] = the regions whose part from that expert
    reaches the lesion."""
    union = np.zeros(reference.shape, bool)
    for m in masks.values():
        union |= m
    lab, _ = ndimage.label(union, structure=S26)
    pad = int(math.ceil(LINK_MM / zooms.min())) + 2
    voxel_ul = float(np.prod(zooms))
    regions, links = [], {}
    if not union.any():
        return regions, links
    # The nearest reference lesion within 3 mm of every voxel, worked out once inside the box that
    # holds every outline and every reference lesion (widened by more than 3 mm).
    pts = np.argwhere(union | (reference > 0))
    outer = tuple(slice(max(int(lo) - pad, 0), min(int(hi) + pad + 1, n)) for lo, hi, n in zip(pts.min(0), pts.max(0), reference.shape))
    dist, idx = ndimage.distance_transform_edt(reference[outer] == 0, sampling=zooms, return_indices=True)
    grown_crop = reference[outer][tuple(idx)]
    grown_crop[dist > LINK_MM] = 0
    grown = np.zeros(reference.shape, grown_crop.dtype)
    grown[outer] = grown_crop
    for i, sl in enumerate(ndimage.find_objects(lab), start=1):
        if sl is None:
            continue
        box = sl
        comp = lab[box] == i
        region = {"scan": scan, "region": i, "diameter_mm": longest_axial_mm(comp, zooms), "marked": {}, "volume_ul": {}, "part_hits": {}, "extra": {}}
        for e, m in masks.items():
            part = comp & m[box]
            n = int(part.sum())
            region["marked"][e] = n > 0
            region["volume_ul"][e] = round(n * voxel_ul, 1)
            if not n:
                continue
            near = grown[box]
            hit = sorted(int(x) for x in np.unique(near[part]) if x)
            region["part_hits"][e] = bool(hit)
            # Every connected component of an expert's mask lies inside one region, so its
            # components here are its components on the whole scan.
            own, k = ndimage.label(part, structure=S26)
            region["extra"][e] = sum(1 for c in range(1, k + 1) if not near[own == c].any())
            for les in hit:
                links.setdefault(f"L{les}", {}).setdefault(e, []).append(i)
        region["positive"] = any(region["part_hits"].values())
        regions.append(region)
    return regions, links


def experts_available(results: Path, curated: Path | None = None) -> tuple[str, ...]:
    """The published models, and a reader's curated model when its outlines are in their workspace."""
    return PUBLISHED + ((CURATED,) if curated is not None and (curated / "collected.json").exists() else ())


def published_path(results: Path, curated: Path | None = None):
    """Where each expert's outline of a scan lies: the published models in the batch's folders, the
    reader's curated model in that reader's own workspace."""
    def where(expert: str, sid: str) -> Path:
        if expert == CURATED:
            return curated / f"{sid}_curated_core.nii.gz"
        return results / expert / f"{sid}_{expert}_core.nii.gz"
    return where


def context_of(registry: dict, sid: str) -> dict:
    """The scan's context from the collection's registry; a patient it does not hold gets none (zeros)."""
    patient, tp = sid.rsplit("_", 1)
    p, t = registry.get(patient), int(tp) - 1
    if p is None or t >= len(p["field"]):
        return {"field_3t": 0.0, "radiation_since_previous": 0.0, "cavity": 0.0}
    # The registry's radiation flag for a scan means: given between the scan before and this one.
    return {"field_3t": float((p["field"][t] or 0) >= 3.0), "radiation_since_previous": float(bool(p["radiation"][t])), "cavity": float(bool(p["cavity"][t]))}


def on_grid(label: nib.Nifti1Image, ref: nib.Nifti1Image) -> np.ndarray:
    """A reader's outline as an array on the experts' grid (the scan's own grid). The trainer saves
    corrections on the app's display grid, a crop of the scan's grid: such a mask is put back at its
    place. Raises ValueError when the two grids are not the same grid or a crop of it.
    (retrain/personalize.py holds the same placement for the training side; it runs as a plain
    script inside a container and cannot import this module.)"""
    data = np.asarray(label.dataobj)
    shift = np.linalg.inv(ref.affine) @ label.affine
    if not np.allclose(shift[:3, :3], np.eye(3), atol=1e-3):
        raise ValueError("the reader's outline is not on the scan's grid or a crop of it (voxel size or orientation differs)")
    off = np.round(shift[:3, 3]).astype(int)
    if not np.allclose(shift[:3, 3], off, atol=0.05):
        raise ValueError("the reader's outline is shifted by a fraction of a voxel from the scan's grid")
    if tuple(data.shape[:3]) == tuple(ref.shape[:3]) and not off.any():
        return data
    end = off + np.array(data.shape[:3])
    if (off < 0).any() or (end > np.array(ref.shape[:3])).any():
        raise ValueError("the reader's outline reaches outside the scan's grid")
    out = np.zeros(ref.shape[:3], data.dtype)
    out[off[0]:end[0], off[1]:end[1], off[2]:end[2]] = data
    return out


def build_rows_for(scans: list[str], label_of, expert_path, experts: tuple[str, ...], registry: dict, reference: str) -> dict:
    """The regions every expert proposed on these scans, scored against one reader's own outlines
    (label_of(scan) -> their mask). A scan is left out, and listed with the reason, when an expert has
    no outline for it, or when the reader's outline cannot be placed on the experts' grid."""
    out = {"experts": list(experts), "reference": reference, "scans": {}, "left_out": {}}
    for sid in scans:
        missing = [e for e in experts if not expert_path(e, sid).exists()]
        if missing:
            out["left_out"][sid] = f"no outline from {', '.join(missing)}"
            continue
        imgs = {e: nib.load(str(expert_path(e, sid))) for e in experts}
        first = imgs[experts[0]]
        if any(i.shape != first.shape for i in imgs.values()):
            out["left_out"][sid] = "the experts' outlines are not on one grid"
            continue
        try:
            label = on_grid(nib.load(str(label_of(sid))), first)
        except ValueError as why:
            out["left_out"][sid] = str(why)
            continue
        zooms = np.array(first.header.get_zooms()[:3], float)
        ref, _ = ndimage.label(np.isin(label, CORE), structure=S26)
        masks = {e: np.asarray(i.dataobj) > 0 for e, i in imgs.items()}
        regions, links = scan_rows(masks, ref, zooms, sid)
        out["scans"][sid] = {"context": context_of(registry, sid), "regions": regions, "links": links}
        print(f"{sid}: {len(regions)} regions", flush=True)
    return out


def build_rows(selection: dict, results: Path, seg_dir: Path, registry: dict, experts: tuple[str, ...] = PUBLISHED, curated: Path | None = None) -> dict:
    """The model batch, scored against the collection's expert annotation."""
    scans = [f"{c['patient']}_{t:02d}" for c in selection["chosen"] for t in range(1, c["scans"] + 1)]
    return build_rows_for(scans, lambda sid: seg_dir / f"{sid}-seg.nii.gz", published_path(results, curated), experts, registry,
                          "expert annotation (stand-in for curated reader labels)")


def lesion_table(scans: list[str], label_of, outlined_by_reader: set[str] | None = None) -> list[dict]:
    """Every lesion in one reader's own outlines (26-connected, as the app), its size, its band, and
    whether it is a hard call for that reader: under 10 mm with nothing of theirs within 3 mm on their
    previous scan of the patient. A scan whose previous scan they did not outline has no hard calls
    (unknown, never guessed), and says so. outlined_by_reader: every scan the reader outlined, which
    can be more than the scans scored here (a scan an expert has no outline for is not scored, but
    it is still the reader's previous scan)."""
    from scripts.batch.score import band, expert_lesions, hard_calls
    have = set(scans) if outlined_by_reader is None else set(outlined_by_reader)
    rows = []
    for sid in scans:
        patient, tp = sid.rsplit("_", 1)
        prev = f"{patient}_{int(tp) - 1:02d}"
        lab, zooms, sizes = expert_lesions(label_of(sid))
        hard = hard_calls(lab, zooms, sizes, label_of(prev) if prev in have else None)
        for i, mm in sorted(sizes.items()):
            rows.append({"scan": sid, "lesion": f"L{i}", "diameter_mm": round(mm, 1), "band": band(mm), "hard_call": i in hard,
                         "previous_scan_read": prev in have})
    return rows


# ---------------------------------------------------------------- the router

def feature_names(experts: tuple[str, ...] = PUBLISHED) -> list[str]:
    names = []
    for e in experts:
        names += [f"{e} marked", f"{e} marked, under 5 mm", f"{e} volume (log)"]
    return names + ["share of experts marking", "size (log mm)", "3 T scan", "radiation since the previous scan", "resection cavity"]


def features(region: dict, context: dict, experts: tuple[str, ...] = PUBLISHED) -> np.ndarray:
    small = region["diameter_mm"] < SMALL_MM
    x = []
    for e in experts:
        m = float(region["marked"][e])
        x += [m, m * small, math.log1p(region["volume_ul"][e])]
    x += [sum(region["marked"][e] for e in experts) / len(experts), math.log1p(region["diameter_mm"]),
          context["field_3t"], context["radiation_since_previous"], context["cavity"]]
    return np.array(x, float)


@dataclass
class Router:
    weights: np.ndarray       # [intercept, *feature weights], on standardised features
    mean: np.ndarray
    sd: np.ndarray
    threshold: float
    trust: dict[str, dict[str, float]]   # expert -> size band -> share of its parts that were lesions
    experts: tuple[str, ...] = PUBLISHED

    def prob(self, X: np.ndarray) -> np.ndarray:
        z = (X - self.mean) / self.sd
        return 1 / (1 + np.exp(-(self.weights[0] + z @ self.weights[1:])))

    def outline_from(self, region: dict) -> str:
        """Whose outline the mixture uses for a region it keeps: the most trusted expert, for a region
        of this size, among those that marked it."""
        b = band(region["diameter_mm"])
        marked = [e for e in self.experts if region["marked"][e]]
        return max(marked, key=lambda e: (self.trust[e][b], -self.experts.index(e)))

    def to_json(self) -> dict:
        names = feature_names(self.experts)
        return {"experts": list(self.experts), "features": names, "intercept": round(float(self.weights[0]), 4),
                "weights": {n: round(float(w), 4) for n, w in zip(names, self.weights[1:])},
                "mean": self.mean.round(6).tolist(), "sd": self.sd.round(6).tolist(), "threshold": round(self.threshold, 4), "trust": self.trust}


def band(mm: float) -> str:
    return next(n for n, lo, hi in TRUST_BANDS if lo <= mm < hi)


def fit_logistic(X: np.ndarray, y: np.ndarray, w: np.ndarray, l2: float = L2, steps: int = 50) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Weighted, L2-penalised logistic regression by Newton steps (no penalty on the intercept)."""
    mean, sd = X.mean(axis=0), X.std(axis=0)
    sd[sd == 0] = 1.0
    Z = np.hstack([np.ones((len(X), 1)), (X - mean) / sd])
    beta = np.zeros(Z.shape[1])
    pen = np.full(Z.shape[1], l2)
    pen[0] = 0.0
    for _ in range(steps):
        p = 1 / (1 + np.exp(-(Z @ beta)))
        g = Z.T @ (w * (p - y)) + pen * beta
        H = (Z * (w * p * (1 - p))[:, None]).T @ Z + np.diag(pen) + 1e-9 * np.eye(len(beta))
        step = np.linalg.solve(H, g)
        beta -= step
        if np.abs(step).max() < 1e-8:
            break
    return beta, mean, sd


def patient_weights(regions: list[dict]) -> np.ndarray:
    """Every patient weighs the same in total: one patient with hundreds of regions must not decide."""
    count: dict[str, int] = {}
    for r in regions:
        p = r["scan"].rsplit("_", 1)[0]
        count[p] = count.get(p, 0) + 1
    w = np.array([1.0 / count[r["scan"].rsplit("_", 1)[0]] for r in regions])
    return w * len(regions) / w.sum()


def trust_table(regions: list[dict], experts: tuple[str, ...] = PUBLISHED) -> dict[str, dict[str, float]]:
    """For each expert and size band: the share of its parts that reached a lesion (smoothed)."""
    t = {}
    for e in experts:
        t[e] = {}
        for b, _, _ in TRUST_BANDS:
            hits = [r["part_hits"][e] for r in regions if r["marked"][e] and band(r["diameter_mm"]) == b]
            t[e][b] = round((sum(hits) + 1) / (len(hits) + 2), 4)
    return t


def extra_marks(region: dict, experts_used: list[str]) -> int:
    """Marks a method makes in one region that reach no reference lesion. With one expert's outline:
    that expert's own components that reach none. With several experts' outlines together (the vote,
    the ceiling): one, when none of them reaches a lesion there."""
    if len(experts_used) == 1:
        e = experts_used[0]
        if "extra" in region:
            return int(region["extra"].get(e, 0))
        return 0 if region["part_hits"].get(e, False) else 1  # rows built before components were counted
    return 0 if any(region["part_hits"].get(e, False) for e in experts_used) else 1


def false_marks(regions: list[dict], keep: list[bool], use: list[list[str]]) -> int:
    """Extra marks over the regions a method keeps (extra_marks)."""
    return sum(extra_marks(r, es) for r, k, es in zip(regions, keep, use) if k)


def choose_threshold(prob: np.ndarray, regions: list[dict], budget: float, trust: dict, experts: tuple[str, ...] = PUBLISHED) -> float:
    """The lowest threshold whose extra marks per scan stay within the budget (the best single
    expert's, on the same scans): as many lesions as possible at no more extra marks."""
    n_scans = len({r["scan"] for r in regions})
    tmp = Router(np.zeros(1), np.zeros(1), np.ones(1), 0.0, trust, experts)
    wrong = np.array([extra_marks(r, [tmp.outline_from(r)]) for r in regions], float)
    order = np.argsort(-prob, kind="stable")
    p, cum = prob[order], np.cumsum(wrong[order])
    best = 1.0
    for k in range(len(p)):
        if k + 1 < len(p) and p[k + 1] == p[k]:
            continue  # regions with the same probability are kept or dropped together
        if cum[k] / n_scans > budget:
            break
        best = float(p[k])
    return best


def fit(regions: list[dict], contexts: dict[str, dict], budget_expert: str = "qtim", experts: tuple[str, ...] = PUBLISHED) -> Router:
    X = np.array([features(r, contexts[r["scan"]], experts) for r in regions])
    y = np.array([float(r["positive"]) for r in regions])
    beta, mean, sd = fit_logistic(X, y, patient_weights(regions))
    trust = trust_table(regions, experts)
    n_scans = len({r["scan"] for r in regions})
    single = [r["marked"][budget_expert] for r in regions]
    budget = false_marks(regions, single, [[budget_expert]] * len(regions)) / n_scans
    router = Router(beta, mean, sd, 1.0, trust, experts)
    router.threshold = choose_threshold(router.prob(X), regions, budget, trust, experts)
    return router


# ---------------------------------------------------------------- evaluation

def outlined(links: dict[str, dict[str, list[int]]], lesion: str, kept: dict[int, list[str]]) -> bool:
    """Is the reference lesion reached by the outline a method used for any region it kept?"""
    for e, regs in links.get(lesion, {}).items():
        if any(e in kept.get(i, []) for i in regs):
            return True
    return False


def methods_for_scan(scan: dict, router: Router | None, experts: tuple[str, ...] = PUBLISHED) -> dict[str, dict[int, list[str]]]:
    """For each method: region -> the experts whose outline it uses there. The ceiling and the vote
    are over the published models only, so they stay comparable whether or not a curated model ran."""
    regs = scan["regions"]
    out = {e: {r["region"]: [e] for r in regs if r["marked"][e]} for e in experts}
    if CURATED in experts:
        out[CURATED_VETTED] = {r["region"]: [CURATED] for r in regs if stands(r, CURATED, PUBLISHED)}
    out["any expert (the ceiling)"] = {r["region"]: [e for e in PUBLISHED if r["marked"][e]] for r in regs if any(r["marked"][e] for e in PUBLISHED)}
    out["vote, 2 or more experts"] = {r["region"]: [e for e in PUBLISHED if r["marked"][e]] for r in regs if sum(r["marked"][e] for e in PUBLISHED) >= 2}
    if router is not None:
        # Always present, also on a scan where no expert marked anything (it then keeps nothing).
        out[MIXTURE] = {}
        if regs:
            p = router.prob(np.array([features(r, scan["context"], experts) for r in regs]))
            out[MIXTURE] = {r["region"]: [router.outline_from(r)] for r, pr in zip(regs, p) if pr >= router.threshold}
    return out


def paired_difference(rows: list[dict], a: str, b: str, seed: int = 20261201, draws: int = 2000) -> dict:
    """a minus b in lesions outlined, on the same lesions, with a 95% interval that resamples patients."""
    by: dict[str, list[int]] = {}
    for r in rows:
        by.setdefault(r["scan"].rsplit("_", 1)[0], []).append(int(r["outlined_by"][a]) - int(r["outlined_by"][b]))
    diff = sum(sum(v) for v in by.values())
    if len(by) < 2:
        return {"difference": diff, "ci95_by_patient": None}
    d = np.array([sum(v) for v in by.values()], float)
    pick = np.random.default_rng(seed).integers(0, len(by), size=(draws, len(by)))
    lo, hi = np.percentile(d[pick].sum(axis=1), [2.5, 97.5])
    return {"difference": diff, "ci95_by_patient": [float(lo), float(hi)]}


class NothingToScore(ValueError):
    """Too little to fit and score a router on: fewer than two patients, or no region at all."""


def patient_of(scan: str) -> str:
    return scan.rsplit("_", 1)[0]


def evaluate(rows: dict, lesions: list[dict]) -> dict:
    from scripts.batch.score import BANDS, HARD_BANDS, summary
    scans = rows["scans"]
    experts = tuple(rows.get("experts", PUBLISHED))
    patients = sorted({patient_of(s) for s in scans})
    if len(patients) < 2:
        raise NothingToScore(f"{len(patients)} patient{'' if len(patients) == 1 else 's'} with scans every expert outlined; leaving one out needs two")
    if not any(v["regions"] for v in scans.values()):
        raise NothingToScore("no expert marked anything on these scans")
    by_scan: dict[str, list[dict]] = {}
    by_key = {(l["scan"], l["lesion"]): l for l in lesions}
    for l in lesions:
        by_scan.setdefault(l["scan"], []).append(l)
    keys = [*experts, *([CURATED_VETTED] if CURATED in experts else []), "any expert (the ceiling)", "vote, 2 or more experts", MIXTURE]  # fixed: never read off a scan
    table, routers = [], {}
    extra_by_scan: dict[str, dict[str, int]] = {k: {} for k in keys}
    for held in patients:
        # Patients are compared by their whole id: "P1" must never also hold out "P1_b".
        train = [r for s, v in scans.items() if patient_of(s) != held for r in v["regions"]]
        if not train:
            raise NothingToScore(f"no expert marked anything on any patient but {held}")
        router = fit(train, {s: v["context"] for s, v in scans.items()}, experts=experts)
        routers[held] = {"threshold": router.threshold}
        for sid, v in scans.items():
            if patient_of(sid) != held:
                continue
            ms = methods_for_scan(v, router, experts)
            for key in keys:
                kept = ms[key]
                regs = [r for r in v["regions"] if r["region"] in kept]
                extra_by_scan[key][sid] = false_marks(regs, [True] * len(regs), [kept[r["region"]] for r in regs])
            for l in by_scan.get(sid, []):
                table.append({**l, "outlined_by": {k: outlined(v["links"], l["lesion"], ms[k]) for k in keys}})
    extra = {k: sum(v.values()) for k, v in extra_by_scan.items()}

    def seen(b: str, hard: bool = False) -> list[dict]:
        return [r for r in table if r["band"] == b and (r["hard_call"] or not hard)]

    # Each single expert, scored this way, must give the batch's own answer for every lesion.
    reproduced = {}
    for e in PUBLISHED:
        known = [(r, by_key[(r["scan"], r["lesion"])].get("outlined_by", {})) for r in table]
        known = [(r, b) for r, b in known if e in b]
        reproduced[e] = f"{sum(r['outlined_by'][e] == b[e] for r, b in known)} of {len(known)} lesions"
    n_scans = len(scans)
    full = fit([r for v in scans.values() for r in v["regions"]], {s: v["context"] for s, v in scans.items()}, experts=experts)
    return {
        "what": "leave one patient out: the router is fitted, and its threshold chosen, on the other patients; the held-out patient is scored by lesion with the app's 3 mm rule",
        "reference": rows["reference"], "patients": len(patients), "scans": n_scans,
        "threshold_rule": "as many regions as possible at no more extra marks per scan than QTIM alone, on the training patients",
        "methods": {k: {"name": NAMES.get(k, k),
                        "all_lesions": {b: summary(seen(b), k) for b, _, _ in BANDS},
                        "hard_calls": {b: summary(seen(b, True), k) for b in HARD_BANDS},
                        "extra_marks_per_scan": round(extra.get(k, 0) / n_scans, 2)} for k in keys},
        "experts": list(experts),
        "minus_qtim_on_hard_calls": {k: {b: paired_difference(seen(b, True), k, "qtim") for b in HARD_BANDS} for k in (MIXTURE, CURATED) if k in keys},
        "differences_on_hard_calls": {f"{a} minus {b}": {band: paired_difference(seen(band, True), a, b) for band in HARD_BANDS}
                                      for a, b in ((CURATED, "nnunet24"), (CURATED, "qtim"), (CURATED_VETTED, "nnunet24"), (CURATED_VETTED, "qtim"), (CURATED_VETTED, CURATED), (MIXTURE, "qtim"), (MIXTURE, CURATED)) if a in keys and b in keys},
        "missed_by_every_published_model": {b: sum(not r["outlined_by"]["any expert (the ceiling)"] for r in seen(b, True)) for b in HARD_BANDS},
        "extra_marks_by_scan": extra_by_scan,
        "thresholds_by_held_out_patient": routers,
        "single_experts_reproduce_the_batch": reproduced,
        "router_fitted_on_every_patient": full.to_json(),
        "lesions": table,
    }


def summary_of(rep: dict) -> dict:
    """An evaluation without its per-lesion and per-scan tables: what is kept as a record."""
    return {k: v for k, v in rep.items() if k not in ("lesions", "extra_marks_by_scan")}


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("stage", choices=["rows", "evaluate"])
    x = a.parse_args()
    if x.stage == "rows":
        sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
        reg = {p["id"]: p for p in json.loads((ROOT / "docs/registry.json").read_text())["patients"]}
        rows = build_rows(sel, ROOT / "results/batch", ROOT / "data/raw/seg", reg)
        ROWS.write_text(json.dumps(rows))
        print("experts:", rows["experts"], "left out:", rows["left_out"])
        return
    rows = json.loads(ROWS.read_text())
    lesions = json.loads((ROOT / "docs/batch_scores.json").read_text())["lesions"]
    rep = evaluate(rows, lesions)
    REPORT.write_text(json.dumps(summary_of(rep), indent=1))
    ROUTER.parent.mkdir(parents=True, exist_ok=True)
    ROUTER.write_text(json.dumps({"status": "evaluation on stand-in labels (expert annotation); not for use",
                                  **rep["router_fitted_on_every_patient"], "expert_names": {e: NAMES[e] for e in rep["experts"]}}, indent=1))
    for k, m in rep["methods"].items():
        h = m["hard_calls"]
        print(f"{m['name']:<28} hard <5: {h['2 to under 5 mm']['outlined']}/{h['2 to under 5 mm']['of']} {h['2 to under 5 mm']['ci95_by_patient']}"
              f"  hard 5-10: {h['5 to under 10 mm']['outlined']}/{h['5 to under 10 mm']['of']}  extra/scan {m['extra_marks_per_scan']}")


if __name__ == "__main__":
    main()
