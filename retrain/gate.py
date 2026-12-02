"""Stage 5. The gate: may a candidate model replace the current one?

Both are scored against the same reference outlines, lesion by lesion and by lesion size,
with the app's own 3 mm rule. The candidate passes only if it finds more of the small
lesions, loses none of the larger ones beyond a small margin, and does not add extra
marks. On too few lesions the gate does not decide: a difference would be chance.

It runs today on the two published models already run on the demo scans:

  python -m retrain.gate --current "" --candidate nnunet24           (all demo scans)
  python -m retrain.gate --current "" --candidate nnunet24 --test-only

A model's key is the one in its files (webdata/ucsd/<patient>/<scan>_model_<key>.json;
the first model run has none). The comparisons in those files are written by
scripts/model_slot.py; the gate only counts them.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .config import BOOTSTRAP_DRAWS, MAX_EXTRA_MARKS_INCREASE, MIN_LESIONS_PER_BAND, MUST_BEAT_CHANCE, NO_WORSE_BY, SIZE_BANDS, TARGET_BAND
from .contract import ROOT
from .testset import is_test


def band_of(mm: float) -> str:
    return next(name for name, lo, hi in SIZE_BANDS if lo <= mm < hi)


def score(records: list[dict]) -> dict:
    """records: one per scan, {"lesions": [{"mm": 6.1, "found": True}, ...], "extra_marks": 2}."""
    bands = {name: {"found": 0, "lesions": 0} for name, _, _ in SIZE_BANDS}
    for r in records:
        for l in r["lesions"]:
            b = bands[band_of(l["mm"])]
            b["lesions"] += 1
            b["found"] += bool(l["found"])
    extra = sum(r["extra_marks"] for r in records)
    return {"scans": len(records), "bands": bands, "extra_marks": extra, "extra_marks_per_scan": round(extra / len(records), 3) if records else None}


def gain_interval(paired: list[tuple[str, bool, bool]], seed: int = 20261201) -> tuple[int, float, float] | None:
    """paired: (patient, candidate found it, current found it) for each lesion of the target band.
    The candidate's gain in lesions found, and its 95% interval when patients are resampled (lesions
    of one patient are not independent). None with fewer than two patients."""
    by: dict[str, int] = {}
    for patient, cand, cur in paired:
        by[patient] = by.get(patient, 0) + int(cand) - int(cur)
    if len(by) < 2:
        return None
    d = np.array(list(by.values()), float)
    pick = np.random.default_rng(seed).integers(0, len(d), size=(BOOTSTRAP_DRAWS, len(d)))
    lo, hi = np.percentile(d[pick].sum(axis=1), [2.5, 97.5])
    return int(d.sum()), float(lo), float(hi)


def decide(current: dict, candidate: dict, paired: list[tuple[str, bool, bool]] | None = None) -> dict:
    """The release decision, with every reason spelled out. With paired lesions of the target band,
    the gain there must also hold beyond chance (config.MUST_BEAT_CHANCE)."""
    reasons, enough = [], True
    for name, _, _ in SIZE_BANDS:
        n = current["bands"][name]["lesions"]
        if n < MIN_LESIONS_PER_BAND:
            enough = False
            reasons.append(f"{name}: only {n} lesion{'' if n == 1 else 's'} in the test set; the gate needs {MIN_LESIONS_PER_BAND} to tell a difference from chance")
    if not enough or not current["scans"]:
        return {"decision": "not enough test data", "passed": False, "reasons": reasons}
    passed = True
    for name, _, _ in SIZE_BANDS:
        c, k = current["bands"][name], candidate["bands"][name]
        rc, rk = c["found"] / c["lesions"], k["found"] / k["lesions"]
        if name == TARGET_BAND and rk <= rc:
            passed = False
            reasons.append(f"{name}: the candidate found {k['found']} of {k['lesions']}, not more than the current {c['found']}")
        elif rk < rc - NO_WORSE_BY:
            passed = False
            reasons.append(f"{name}: the candidate found {k['found']} of {k['lesions']}, worse than the current {c['found']} by more than {NO_WORSE_BY:.0%}")
        else:
            reasons.append(f"{name}: {k['found']} of {k['lesions']} against {c['found']} of {c['lesions']}: ok")
    gain = None
    if paired is not None and MUST_BEAT_CHANCE:
        gi = gain_interval(paired)
        gain = None if gi is None else {"band": TARGET_BAND, "lesions": gi[0], "ci95_by_patient": [gi[1], gi[2]], "beyond_chance": gi[1] > 0,
                                        "worse_beyond_chance": gi[2] < 0}
        if gi is None:
            passed = False
            reasons.append(f"{TARGET_BAND}: fewer than two patients, so chance cannot be ruled out")
        elif gi[2] < 0:
            passed = False
            reasons.append(f"{TARGET_BAND}: {-gi[0]} fewer lesion{'' if gi[0] == -1 else 's'}, 95% interval over patients {gi[1]:+.0f} to {gi[2]:+.0f}: worse, beyond chance")
        elif gi[1] <= 0:
            passed = False
            what = f"a gain of {gi[0]} lesions" if gi[0] > 0 else f"{-gi[0]} fewer lesion{'' if gi[0] == -1 else 's'}" if gi[0] < 0 else "no difference"
            reasons.append(f"{TARGET_BAND}: {what}, 95% interval over patients {gi[1]:+.0f} to {gi[2]:+.0f}: within chance")
        else:
            reasons.append(f"{TARGET_BAND}: a gain of {gi[0]} lesions, 95% interval over patients {gi[1]:+.0f} to {gi[2]:+.0f}: beyond chance")
    more = candidate["extra_marks_per_scan"] - current["extra_marks_per_scan"]
    if more > MAX_EXTRA_MARKS_INCREASE:
        passed = False
        reasons.append(f"extra marks per scan rose by {more:.2f}, more than {MAX_EXTRA_MARKS_INCREASE}")
    else:
        reasons.append(f"extra marks per scan: {candidate['extra_marks_per_scan']} against {current['extra_marks_per_scan']}: ok")
    out = {"decision": "pass" if passed else "fail", "passed": passed, "reasons": reasons,
           "extra_marks_per_scan": {"candidate": candidate["extra_marks_per_scan"], "current": current["extra_marks_per_scan"], "allowed_rise": MAX_EXTRA_MARKS_INCREASE}}
    if gain is not None:
        out["gain"] = gain
    return out


def records_from_app(key: str, test_only: bool, root: Path = ROOT / "webdata" / "ucsd") -> tuple[list[dict], str | None]:
    """The comparisons the app already holds for one model, as gate records."""
    out, name = [], None
    tag = f"_{key}" if key else ""
    for case_file in sorted(root.glob("*/case.json")):
        c = json.loads(case_file.read_text())
        if test_only and not is_test(c["id"]):
            continue
        for sc in c["scans"]:
            f = case_file.parent / f"{sc['tp']}_model{tag}.json"
            if not f.exists():
                continue
            rec = json.loads(f.read_text())
            name = name or f"{rec['model']} {rec['version']}"
            mm = {f"L{t['id']}": t["scans"][sc["tp"]]["diameter_mm"] for t in c["tracks"] if sc["tp"] in t["scans"]}
            out.append({"scan": f"{c['id']}_{sc['tp']}",
                        "lesions": [{"mm": mm[l["lesion"]], "found": l["status"] == "both"} for l in rec["lesions"] if l["status"] != "model_only"],
                        "extra_marks": sum(l["status"] == "model_only" for l in rec["lesions"])})
    return out, name


def report(current_key: str, candidate_key: str, test_only: bool) -> dict:
    cur, cur_name = records_from_app(current_key, test_only)
    cand, cand_name = records_from_app(candidate_key, test_only)
    if {r["scan"] for r in cur} != {r["scan"] for r in cand}:
        raise SystemExit("The two models were not run on the same scans.")
    a, b = score(cur), score(cand)
    return {"reference": "expert outlines supplied with UCSD-BMETS-Longitudinal (one neuroradiologist's corrections of a model's first pass)",
            "scans": "test patients only" if test_only else "all scans on this computer (NOT a frozen test set)",
            "current": {"model": cur_name, **a}, "candidate": {"model": cand_name, **b}, **decide(a, b)}


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--current", default="")
    p.add_argument("--candidate", required=True)
    p.add_argument("--test-only", action="store_true")
    p.add_argument("--out")
    x = p.parse_args()
    r = report(x.current, x.candidate, x.test_only)
    if x.out:
        Path(x.out).write_text(json.dumps(r, indent=1))
    print(json.dumps(r, indent=1))
