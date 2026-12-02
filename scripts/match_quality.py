"""How sure is each lesion match? Finds the matches a reader should check.

The ledger joins a lesion across scans by rule: two outlines are the same lesion when they
touch after growing by 3 mm (scripts/build_cases.py). The rule is always applied, but it is
not always safe. This script reads the built cases and, for every pair of scans of a patient,
lists the matches that are not plain one-to-one overlap:

  split    one lesion on the earlier scan, more separate parts on the later one
  merge    more separate parts on the earlier scan, fewer on the later one
  weak     the two outlines share no voxel: they are joined only by the 3 mm margin, or
           through a third scan
  near     a lesion with nothing at its place on the earlier scan, but another lesion's
           outline within 10 mm: possibly the same lesion, not joined by the rule

Nothing is decided here. Each item is a question for the reader, shown in the ledger
(src/lib/domain/matches.ts); the reader's answer goes into the review record.

Usage: python scripts/match_quality.py [webdata/ucsd]     writes <patient>/matches.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

KINDS = ("split", "merge", "weak", "near")


def gap_mm(a: np.ndarray, b: np.ndarray, zooms) -> float:
    """Smallest distance between two masks, in mm (0 when they share a voxel)."""
    if (a & b).any():
        return 0.0
    return float(ndimage.distance_transform_edt(~a, sampling=zooms)[b].min())


def questions(case: dict, ids: dict[str, np.ndarray]) -> dict[str, list[dict]]:
    """The matches to check for every pair of scans (earlier, later) of one patient."""
    tps = [s["tp"] for s in case["scans"]]
    zooms = case["voxel_mm"]
    out: dict[str, list[dict]] = {}
    for i, a in enumerate(tps):
        for b in tps[i + 1:]:
            items = []
            for t in case["tracks"]:
                ea, eb = t["scans"].get(a), t["scans"].get(b)
                if ea and eb:
                    ma, mb = ids[a] == t["id"], ids[b] == t["id"]
                    shared = int((ma & mb).sum())
                    kind = "split" if eb["parts"] > ea["parts"] else "merge" if eb["parts"] < ea["parts"] else None if shared else "weak"
                    if kind:
                        items.append({"lesion": t["id"], "kind": kind, "prior_parts": ea["parts"], "current_parts": eb["parts"],
                                      "shared_voxels": shared, "gap_mm": round(gap_mm(ma, mb, zooms), 1)})
                elif eb and not ea:
                    # Nothing of this lesion on the earlier scan: is another lesion's outline close by?
                    best = None
                    for o in case["tracks"]:
                        if o["id"] == t["id"] or a not in o["scans"]:
                            continue
                        d = float(np.linalg.norm(np.subtract(o["scans"][a]["centroid_mm"], eb["centroid_mm"])))
                        if d <= case["near_mm"] and (best is None or d < best[1]):
                            best = (o["id"], d)
                    if best:
                        items.append({"lesion": t["id"], "kind": "near", "other": best[0], "distance_mm": round(best[1], 1)})
            if items:
                out[f"{a}-{b}"] = sorted(items, key=lambda x: (KINDS.index(x["kind"]), x["lesion"]))
    return out


def main(root: Path) -> None:
    for folder in sorted(p for p in root.iterdir() if (p / "case.json").exists()):
        case = json.loads((folder / "case.json").read_text())
        ids = {s["tp"]: np.asarray(nib.load(str(folder / f"{s['tp']}_lesions.nii.gz")).dataobj) for s in case["scans"]}
        pairs = questions(case, ids)
        record = {
            "what": "Lesion matches a reader should check: splits, merges, matches joined without a shared voxel, and lesions close to another lesion's earlier outline. Written by scripts/match_quality.py from the built case; nothing here changes the ledger.",
            "link_mm": case["link_mm"], "near_mm": case["near_mm"], "pairs": pairs,
        }
        (folder / "matches.json").write_text(json.dumps(record, indent=1) + "\n")
        counts = {k: sum(1 for v in pairs.values() for x in v if x["kind"] == k) for k in KINDS}
        print(folder.name, "pairs with a question:", len(pairs), counts, flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "webdata" / "ucsd")
