"""Split each timepoint's metastasis mask into lesions and match them across scans.

Input: UCSD-BMETS-Longitudinal masks (BraTS labels: 1 non-enhancing core, 2 surrounding
FLAIR hyperintensity, 3 enhancing, 4 resection cavity), all registered to the first
timepoint's T1c. A lesion is a connected component of labels 1 and 3 (the tumour itself;
edema and cavities are not lesions). Matching tolerates small registration error: two
lesions match if they overlap after a 3 mm dilation; a lesion within 10 mm of a prior
one but not overlapping is "uncertain"; otherwise it is new (or, for a prior lesion,
no longer seen). Lesions come from the supplied expert masks, not from this script.

Usage: python ledger.py <cases_dir> <out.json>
"""
import json
import re
import sys
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

DILATE_MM = 3.0
NEAR_MM = 10.0
CORE = (1, 3)


def lesions(path):
    img = nib.load(str(path))
    seg = np.asarray(img.dataobj).astype(np.int16)
    zooms = np.array(img.header.get_zooms()[:3], dtype=float)
    core = np.isin(seg, CORE)
    lab, n = ndimage.label(core, structure=np.ones((3, 3, 3)))
    vox_ml = float(np.prod(zooms)) / 1000.0
    out = []
    for i in range(1, n + 1):
        m = lab == i
        idx = np.argwhere(m)
        centroid_mm = (idx.mean(axis=0) * zooms).tolist()
        extent_mm = ((idx.max(axis=0) - idx.min(axis=0) + 1) * zooms).tolist()
        out.append({
            "id": i,
            "volume_ml": round(m.sum() * vox_ml, 4),
            "enhancing_ml": round(float((seg[m] == 3).sum()) * vox_ml, 4),
            "centroid_vox": [int(round(c)) for c in idx.mean(axis=0)],
            "centroid_mm": [round(c, 1) for c in centroid_mm],
            "max_extent_mm": round(max(extent_mm), 1),
        })
    labels_present = sorted(int(v) for v in np.unique(seg) if v)
    return img, lab, out, labels_present, zooms


def match(prev, cur):
    """Pairs between two timepoints on the same grid."""
    p_img, p_lab, p_les, _, zooms = prev
    c_img, c_lab, c_les, _, _ = cur
    r = np.maximum(1, np.round(DILATE_MM / zooms)).astype(int)
    struct = np.zeros(tuple(2 * r + 1), bool)
    zz, yy, xx = np.ogrid[-r[0]:r[0] + 1, -r[1]:r[1] + 1, -r[2]:r[2] + 1]
    struct[(zz / max(r[0], 1)) ** 2 + (yy / max(r[1], 1)) ** 2 + (xx / max(r[2], 1)) ** 2 <= 1] = True
    links = []
    matched_prev, matched_cur = set(), set()
    for c in c_les:
        cm = ndimage.binary_dilation(c_lab == c["id"], structure=struct)
        hits = sorted({int(v) for v in np.unique(p_lab[cm]) if v})
        if hits:
            links.append({"current": c["id"], "prior": hits, "kind": "matched"})
            matched_cur.add(c["id"])
            matched_prev.update(hits)
    for c in c_les:
        if c["id"] in matched_cur:
            continue
        d = [float(np.linalg.norm(np.subtract(c["centroid_mm"], p["centroid_mm"]))) for p in p_les]
        j = int(np.argmin(d)) if d else -1
        if d and d[j] <= NEAR_MM:
            links.append({"current": c["id"], "prior": [p_les[j]["id"]], "kind": "uncertain", "distance_mm": round(d[j], 1)})
            matched_prev.add(p_les[j]["id"])
        else:
            links.append({"current": c["id"], "prior": [], "kind": "new", "nearest_prior_mm": round(d[j], 1) if d else None})
    for p in p_les:
        if p["id"] not in matched_prev:
            links.append({"current": None, "prior": [p["id"]], "kind": "not_seen"})
    return links


def main(cases_dir, out_path):
    files = sorted(Path(cases_dir).glob("BMETS*_*-seg.nii.gz"))
    by = {}
    for f in files:
        m = re.match(r"(BMETS\d+)_(\d+)-seg", f.name)
        by.setdefault(m.group(1), []).append((m.group(2), f))
    result = {}
    for pid, tps in sorted(by.items()):
        tps.sort()
        loaded = [(tp, lesions(f)) for tp, f in tps]
        shapes = {L[0].shape for _, L in loaded}
        grids_equal = len(shapes) == 1 and all(np.allclose(loaded[0][1][0].affine, L[0].affine, atol=1e-3) for _, L in loaded)
        pr = {"grids_equal": grids_equal, "shape": list(loaded[0][1][0].shape), "voxel_mm": [round(float(z), 3) for z in loaded[0][1][4]], "timepoints": [], "pairs": []}
        for tp, L in loaded:
            pr["timepoints"].append({"tp": tp, "labels": L[3], "lesions": L[2], "total_ml": round(sum(x["volume_ml"] for x in L[2]), 3)})
        if grids_equal:
            for (ta, A), (tb, B) in zip(loaded, loaded[1:]):
                pr["pairs"].append({"from": ta, "to": tb, "links": match(A, B)})
        result[pid] = pr
    Path(out_path).write_text(json.dumps(result, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
