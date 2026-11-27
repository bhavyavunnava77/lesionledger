"""Annotation patterns across the whole UCSD-BMETS-Longitudinal collection, from the
expert annotation files alone (no images).

For every patient, lesions (labels 1 non-enhancing core + 3 enhancing, 26-connected) are
linked across timepoints when their annotations overlap after growing by a link distance,
exactly as in build_cases.py. The count is repeated at several link distances to show how
much it depends on that choice.

Pattern A, "on an older scan": a lesion annotated on the current scan (third or later),
with no linked annotation on the scan just before, and a linked annotation on an older
scan. Looking only at the previous scan, it would look new.

Pattern B, "better overall, yet something new": two consecutive scans where the total
annotated lesion volume falls, and at least one lesion on the later scan has no linked
annotation on any earlier scan.

These are patterns in annotations. They do not show that a radiologist missed anything:
a lesion can respond to treatment, stop being annotated and recur.

Usage: python cohort_pattern.py <seg_dir> <out.json>
"""
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

CORE = (1, 3)
LINKS_MM = (2.0, 3.0, 5.0)
S26 = np.ones((3, 3, 3))


def tracks_for(labs, dists, tps, link):
    """Union lesions linked between any two timepoints; return {track: {tp: voxel count}}."""
    parent = {}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for tp in tps:
        for i in range(1, labs[tp][1] + 1):
            parent[(tp, i)] = (tp, i)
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
    out = defaultdict(dict)
    for (tp, i) in parent:
        out[find((tp, i))][tp] = out[find((tp, i))].get(tp, 0) + int((labs[tp][0] == i).sum())
    return list(out.values())


def main(seg_dir, out_path):
    by = defaultdict(list)
    for f in sorted(Path(seg_dir).glob("BMETS*_*-seg.nii.gz")):
        m = re.match(r"(BMETS\d+)_(\d+)-seg", f.name)
        by[m.group(1)].append((m.group(2), f))
    res = {str(l): {"A_eligible": 0, "A_hits": 0, "A_patients_eligible": set(), "A_patients_hit": set(), "A_hits_under_5mm": 0,
                    "B_pairs_volume_fell": 0, "B_pairs_with_new": 0, "B_patients_pairs": set(), "B_patients_hit": set(), "examples": []} for l in LINKS_MM}
    skipped, n_tp = [], defaultdict(int)
    for n, (pid, items) in enumerate(sorted(by.items()), 1):
        items.sort()
        tps = [t for t, _ in items]
        imgs = [nib.load(str(f)) for _, f in items]
        if len({i.shape for i in imgs}) != 1:
            skipped.append(pid)
            continue
        n_tp[len(tps)] += 1
        zooms = np.array(imgs[0].header.get_zooms()[:3], dtype=float)
        segs = {t: np.asarray(i.dataobj).astype(np.uint8) for t, i in zip(tps, imgs)}
        union = np.zeros(imgs[0].shape, bool)
        for s in segs.values():
            union |= np.isin(s, CORE)
        if not union.any():
            continue
        idx = np.argwhere(union)
        pad = np.ceil(8.0 / zooms).astype(int)
        lo, hi = np.maximum(idx.min(0) - pad, 0), np.minimum(idx.max(0) + pad + 1, union.shape)
        labs, dists = {}, {}
        for t in tps:
            crop = segs[t][lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
            lab = ndimage.label(np.isin(crop, CORE), structure=S26)
            labs[t] = lab
            dists[t] = ndimage.distance_transform_edt(lab[0] == 0, sampling=zooms, return_indices=True) if lab[1] else None
        vox_ml = float(np.prod(zooms)) / 1000.0
        for link in LINKS_MM:
            r = res[str(link)]
            tracks = tracks_for(labs, dists, tps, link)
            if len(tps) >= 3:
                for i in range(2, len(tps)):
                    cur, prev, older = tps[i], tps[i - 1], tps[: i - 1]
                    for t in tracks:
                        if cur in t and prev not in t:
                            r["A_eligible"] += 1
                            r["A_patients_eligible"].add(pid)
                            if any(o in t for o in older):
                                r["A_hits"] += 1
                                r["A_patients_hit"].add(pid)
                                d_eq = (6 * t[cur] * vox_ml * 1000 / np.pi) ** (1 / 3)
                                if d_eq < 5:
                                    r["A_hits_under_5mm"] += 1
                                if len(r["examples"]) < 12:
                                    r["examples"].append({"patient": pid, "current": cur, "older": [o for o in older if o in t], "equiv_diameter_mm": round(float(d_eq), 1)})
            for i in range(1, len(tps)):
                cur, prev = tps[i], tps[i - 1]
                v_prev = sum(t.get(prev, 0) for t in tracks)
                v_cur = sum(t.get(cur, 0) for t in tracks)
                if v_prev > 0 and v_cur < v_prev:
                    r["B_pairs_volume_fell"] += 1
                    r["B_patients_pairs"].add(pid)
                    if any(cur in t and not any(o in t for o in tps[:i]) for t in tracks):
                        r["B_pairs_with_new"] += 1
                        r["B_patients_hit"].add(pid)
        if n % 50 == 0:
            print(n, "patients", flush=True)
    out = {"collection": "UCSD-BMETS-Longitudinal v1 (TCIA, DOI 10.7937/5ejb-9g94)", "patients": len(by), "patients_by_timepoints": dict(sorted(n_tp.items())),
           "patients_with_3_or_more_timepoints": sum(v for k, v in n_tp.items() if k >= 3), "skipped_grid_mismatch": skipped, "by_link_mm": {}}
    for l, r in res.items():
        out["by_link_mm"][l] = {k: (len(v) if isinstance(v, set) else v) for k, v in r.items()}
    Path(out_path).write_text(json.dumps(out, indent=1))
    print(json.dumps({k: v for k, v in out.items() if k != "by_link_mm"}, indent=1))
    for l, r in out["by_link_mm"].items():
        print(f"link {l} mm | A: {r['A_hits']} of {r['A_eligible']} comparisons, {r['A_patients_hit']} of {r['A_patients_eligible']} patients (hits under 5 mm: {r['A_hits_under_5mm']}) | B: {r['B_pairs_with_new']} of {r['B_pairs_volume_fell']} pairs, {r['B_patients_hit']} of {r['B_patients_pairs']} patients")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
