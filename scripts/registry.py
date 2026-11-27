"""The lesion registry: every annotated brain metastasis in UCSD-BMETS-Longitudinal, followed
across its patient's scans, from the expert annotation files alone (no images).

Lesions (labels 1 non-enhancing core + 3 enhancing, 26-connected) are linked across scans by
the same rule as the app (build_cases.py): annotations that overlap after growing by 3 mm
belong to one lesion. For every lesion on every scan the registry keeps its volume and its
longest axial diameter.

Usage: python registry.py <project_dir> <out.json>
"""
import csv
import io
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage
from scipy.spatial.distance import pdist

CORE = (1, 3)
LINK_MM = 3.0
S26 = np.ones((3, 3, 3))
AGE = ["Age at Imaging (first MRI after diagnosis)", "Age at Imaging (second MRI after diagnosis)", "Age at Imaging (third MRI after diagnosis)", "Age at Imaging (fourth MRI after diagnosis)"]
RT = ["Radiation before first MRI", "Radiation treatment between first and second MRI", "Radiation treatment between second and third MRI", "Radiation treatment between third and fourth MRI"]


def tsv(path):
    return list(csv.DictReader(io.StringIO(Path(path).read_text(encoding="latin-1").replace("\r", "")), delimiter="\t"))


def longest_axial_mm(mask, zooms):
    """Longest in-plane diameter on the axial slice where the lesion is largest (as in build_cases.py)."""
    areas = mask.sum(axis=(0, 1))
    z = int(np.argmax(areas))
    pts = np.argwhere(mask[:, :, z]).astype(float) * zooms[:2]
    if len(pts) > 1500:
        edge = mask[:, :, z] & ~ndimage.binary_erosion(mask[:, :, z])
        pts = np.argwhere(edge).astype(float) * zooms[:2]
    d = float(pdist(pts).max()) if len(pts) > 1 else 0.0
    return round(d + float(min(zooms[:2])), 1)


def main(project, out_path):
    project = Path(project)
    meta = project / "data/tcia_meta"
    clinical = {r["Case ID"]: {k.strip(): (v or "").strip() for k, v in r.items() if k} for r in tsv(meta / "UCSD-BMETS-Longitudinal_TCIA_Clinical_Data.tsv") if r.get("Case ID", "").startswith("BMETS")}
    field = {r["Study ID"].strip(): r["Field Strength"].strip() for r in tsv(meta / "UCSD-BMETS-Longitudinal_TCIA_MRImetadata.tsv") if r.get("Study ID")}
    by = defaultdict(list)
    for f in sorted((project / "data/raw/seg").glob("BMETS*_*-seg.nii.gz")):
        m = re.match(r"(BMETS\d+)_(\d+)-seg", f.name)
        by[m.group(1)].append((m.group(2), f))
    patients, skipped = [], []
    for n, (pid, items) in enumerate(sorted(by.items()), 1):
        items.sort()
        tps = [t for t, _ in items]
        imgs = [nib.as_closest_canonical(nib.load(str(f))) for _, f in items]
        if len({i.shape for i in imgs}) != 1:
            skipped.append(pid)
            continue
        zooms = np.array(imgs[0].header.get_zooms()[:3], dtype=float)
        vox_ml = float(np.prod(zooms)) / 1000.0
        segs = [np.asarray(i.dataobj).astype(np.uint8) for i in imgs]
        cavity = [bool((s == 4).any()) for s in segs]
        union = np.zeros(imgs[0].shape, bool)
        for s in segs:
            union |= np.isin(s, CORE)
        tracks = []
        if union.any():
            idx = np.argwhere(union)
            pad = np.ceil(8.0 / zooms).astype(int)
            lo, hi = np.maximum(idx.min(0) - pad, 0), np.minimum(idx.max(0) + pad + 1, union.shape)
            labs = [ndimage.label(np.isin(s[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]], CORE), structure=S26) for s in segs]
            parent = {(a, i): (a, i) for a, (_, k) in enumerate(labs) for i in range(1, k + 1)}

            def find(x):
                while parent[x] != x:
                    parent[x] = parent[parent[x]]
                    x = parent[x]
                return x

            for a, (la, ka) in enumerate(labs):
                if not ka:
                    continue
                dist, ix = ndimage.distance_transform_edt(la == 0, sampling=zooms, return_indices=True)
                grown = la[tuple(ix)]
                grown[dist > LINK_MM] = 0
                for b in range(a + 1, len(labs)):
                    mb = labs[b][0] > 0
                    if not mb.any():
                        continue
                    for ga, lb in np.unique(np.stack([grown[mb], labs[b][0][mb]]), axis=1).T:
                        if ga:
                            parent[find((a, int(ga)))] = find((b, int(lb)))
            groups = defaultdict(lambda: defaultdict(list))
            for (a, i) in parent:
                groups[find((a, i))][a].append(i)
            boxes = [ndimage.find_objects(lab) for lab, _ in labs]  # one bounding box per component, found once per scan
            for g in groups.values():
                d, v = [None] * len(tps), [None] * len(tps)
                for a, ids in g.items():
                    lab = labs[a][0]
                    bs = [boxes[a][i - 1] for i in ids]
                    sl = tuple(slice(min(b[k].start for b in bs), max(b[k].stop for b in bs)) for k in range(3))
                    mask = np.isin(lab[sl], ids)
                    d[a] = longest_axial_mm(mask, zooms)
                    v[a] = round(float(mask.sum()) * vox_ml, 4)
                tracks.append({"d": d, "v": v})
            tracks.sort(key=lambda t: (next(i for i, x in enumerate(t["v"]) if x is not None), -max(x for x in t["d"] if x is not None)))
        c = clinical.get(pid, {})
        ages = [c.get(k, "") for k in AGE][: len(tps)]
        months = []
        for a in ages:
            try:
                months.append(round((float(a) - float(ages[0])) * 12))
            except ValueError:
                months.append(None)

        def fs(tp):
            try:
                return float(field.get(f"{pid}_{tp}", ""))
            except ValueError:
                return None

        patients.append({
            "id": pid, "primary": c.get("Diagnosis (primary malignancy)", ""), "sex": c.get("Sex at Birth", ""),
            "scans": len(tps), "months": months, "field": [fs(t) for t in tps],
            "radiation": [c.get(k, "") == "Yes" for k in RT][: len(tps)], "cavity": cavity, "tracks": tracks,
        })
        if n % 25 == 0:
            print(n, "patients", flush=True)
    out = {"collection": "UCSD-BMETS-Longitudinal v1 (TCIA, DOI 10.7937/5ejb-9g94)", "link_mm": LINK_MM, "skipped_grid_mismatch": skipped,
           "totals": {"patients": len(patients), "scans": sum(p["scans"] for p in patients), "lesions": sum(len(p["tracks"]) for p in patients),
                      "lesion_measurements": sum(sum(x is not None for x in t["v"]) for p in patients for t in p["tracks"])},
           "patients": patients}
    Path(out_path).write_text(json.dumps(out, separators=(",", ":")))
    print(json.dumps(out["totals"]))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
