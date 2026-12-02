"""How much does the lesion-matching rule depend on its distance? A sensitivity analysis.

The ledger says two outlines on different scans are the same lesion when they touch after one
is grown by a link distance (3 mm in the app, scripts/build_cases.py). This script repeats the
matching over the whole UCSD-BMETS-Longitudinal collection at 1, 2, 3, 4 and 5 mm, from the
expert annotation files alone (no images), and counts at each distance:

  lesions            lesion histories (tracks): outlines joined across a patient's scans
  historical matches a lesion outlined on a scan (the third or later), with no joined outline
                     on the scan just before, and a joined outline on an older scan. Read
                     against the previous scan alone it would look new. (Pattern A in
                     scripts/cohort_pattern.py; the two scripts must agree at 2, 3 and 5 mm.)
  ambiguous matches  a lesion on two consecutive scans where the join is not one outline to
                     one outline: it is in more than one separate part on either scan (a split,
                     a merge, or several parts on both). These are the matches the ledger asks
                     the reader to check (scripts/match_quality.py).

This is a count of what a rule does to one team's annotations at different settings. It is not
a measure of which setting is right: that needs a radiologist's judgement of the matches.

Usage: python scripts/match_sensitivity.py <seg_dir> <out.json> [processes]
"""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from multiprocessing import Pool
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

CORE = (1, 3)
LINKS_MM = (1.0, 2.0, 3.0, 4.0, 5.0)
S26 = np.ones((3, 3, 3))


def tracks_for(labs, dists, tps, link):
    """Join lesions linked between any two scans; return [{scan: number of separate parts}]."""
    parent = {(tp, i): (tp, i) for tp in tps for i in range(1, labs[tp][1] + 1)}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for ia, a in enumerate(tps):
        if not labs[a][1]:
            continue
        dist, idx = dists[a]
        grown = labs[a][0][tuple(idx)]
        grown[dist > link] = 0
        for b in tps[ia + 1:]:
            mb = labs[b][0] > 0
            if not mb.any():
                continue
            for ga, lb in np.unique(np.stack([grown[mb], labs[b][0][mb]]), axis=1).T:
                if ga:
                    parent[find((a, int(ga)))] = find((b, int(lb)))
    out = defaultdict(lambda: defaultdict(int))
    for (tp, i) in parent:
        out[find((tp, i))][tp] += 1
    return [dict(t) for t in out.values()]


def count(tracks, tps):
    """The counts for one patient at one link distance."""
    c = {"lesions": len(tracks), "historical_eligible": 0, "historical_matches": 0, "links": 0, "ambiguous_matches": 0, "lesions_with_an_ambiguous_match": 0}
    for t in tracks:
        for i in range(2, len(tps)):
            if tps[i] in t and tps[i - 1] not in t:
                c["historical_eligible"] += 1
                c["historical_matches"] += any(o in t for o in tps[: i - 1])
        amb = 0
        for a, b in zip(tps, tps[1:]):
            if a in t and b in t:
                c["links"] += 1
                amb += t[a] > 1 or t[b] > 1
        c["ambiguous_matches"] += amb
        c["lesions_with_an_ambiguous_match"] += amb > 0
    return c


def patient(args):
    pid, items = args
    items = sorted(items)
    tps = [t for t, _ in items]
    imgs = [nib.load(f) for _, f in items]
    if len({i.shape for i in imgs}) != 1:
        return pid, None
    zooms = np.array(imgs[0].header.get_zooms()[:3], dtype=float)
    segs = {t: np.asarray(i.dataobj).astype(np.uint8) for t, i in zip(tps, imgs)}
    union = np.zeros(imgs[0].shape, bool)
    for s in segs.values():
        union |= np.isin(s, CORE)
    if not union.any():
        return pid, {str(l): count([], tps) | {"patients_with_historical_match": 0} for l in LINKS_MM}
    idx = np.argwhere(union)
    pad = np.ceil(8.0 / zooms).astype(int)
    lo, hi = np.maximum(idx.min(0) - pad, 0), np.minimum(idx.max(0) + pad + 1, union.shape)
    labs, dists = {}, {}
    for t in tps:
        lab = ndimage.label(np.isin(segs[t][lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]], CORE), structure=S26)
        labs[t] = lab
        dists[t] = ndimage.distance_transform_edt(lab[0] == 0, sampling=zooms, return_indices=True) if lab[1] else None
    out = {}
    for link in LINKS_MM:
        c = count(tracks_for(labs, dists, tps, link), tps)
        out[str(link)] = c | {"patients_with_historical_match": int(c["historical_matches"] > 0)}
    return pid, out


def main(seg_dir, out_path, processes=6):
    by = defaultdict(list)
    for f in sorted(Path(seg_dir).glob("BMETS*_*-seg.nii.gz")):
        m = re.match(r"(BMETS\d+)_(\d+)-seg", f.name)
        by[m.group(1)].append((m.group(2), str(f)))
    total = {str(l): defaultdict(int) for l in LINKS_MM}
    skipped = []
    with Pool(processes) as pool:
        for n, (pid, res) in enumerate(pool.imap_unordered(patient, sorted(by.items()), chunksize=4), 1):
            if res is None:
                skipped.append(pid)
            else:
                for l, c in res.items():
                    for k, v in c.items():
                        total[l][k] += int(v)
            if n % 50 == 0:
                print(n, "patients", flush=True)
    out = {
        "what": "Sensitivity of the lesion-matching rule to its link distance, over the expert annotation files of UCSD-BMETS-Longitudinal (scripts/match_sensitivity.py). Counts of what the rule does, not a measure of which distance is right.",
        "collection": "UCSD-BMETS-Longitudinal v1 (TCIA, DOI 10.7937/5ejb-9g94)", "patients": len(by), "scans": sum(len(v) for v in by.values()),
        "skipped_grid_mismatch": sorted(skipped), "app_link_mm": 3.0,
        "by_link_mm": {l: dict(sorted(c.items())) for l, c in total.items()},
    }
    Path(out_path).write_text(json.dumps(out, indent=1) + "\n")
    for l, c in out["by_link_mm"].items():
        print(f"{l} mm | lesions {c['lesions']} | historical matches {c['historical_matches']} of {c['historical_eligible']} in {c['patients_with_historical_match']} patients | ambiguous {c['ambiguous_matches']} of {c['links']} links ({c['lesions_with_an_ambiguous_match']} lesions)")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 6)
