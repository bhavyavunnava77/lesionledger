"""Precompute everything the workstation shows, from the downloaded public data.

UCSD-BMETS-Longitudinal (follow-up): for each patient, track every lesion across all
timepoints, measure it, and write display volumes, a lesion-ID label map per timepoint
and 3D meshes. Yale Brain-Mets-Lung-MRI-Path-Segs (tissue): one resection each.

Lesions come from the supplied expert masks (labels 1 non-enhancing core + 3 enhancing,
26-connected). Nothing here detects lesions. Display volumes are the original
intensities, reoriented to RAS and cropped to the brain; no resampling.

Usage: python build_cases.py <lesionledger_dir>
"""
import csv
import io
import json
import struct
import sys
import zipfile
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage
from scipy.spatial.distance import pdist
from skimage import measure

LINK_MM = 3.0     # lesions in two scans are the same if they overlap after growing by this much
NEAR_MM = 10.0    # closer than this but not overlapping: possibly the same, reader decides
CORE = (1, 3)
CAVITY = 4
S26 = np.ones((3, 3, 3))


def ras(path):
    return nib.as_closest_canonical(nib.load(str(path)))


def components(seg):
    lab, n = ndimage.label(np.isin(seg, CORE), structure=S26)
    return lab, n


def grown(lab, zooms):
    """Label map with every lesion grown by LINK_MM (nearest lesion wins)."""
    dist, idx = ndimage.distance_transform_edt(lab == 0, sampling=zooms, return_indices=True)
    g = lab[tuple(idx)]
    g[dist > LINK_MM] = 0
    return g


def longest_axial_mm(mask, zooms):
    """Longest in-plane diameter on the axial slice where the lesion is largest."""
    areas = mask.sum(axis=(0, 1))
    z = int(np.argmax(areas))
    pts = np.argwhere(mask[:, :, z]).astype(float) * zooms[:2]
    if len(pts) > 1500:
        edge = mask[:, :, z] & ~ndimage.binary_erosion(mask[:, :, z])
        pts = np.argwhere(edge).astype(float) * zooms[:2]
    d = float(pdist(pts).max()) if len(pts) > 1 else 0.0
    return round(d + float(min(zooms[:2])), 1), z


def mesh_of(mask, affine, smooth):
    """Surface of a binary mask in world millimetres (RAS)."""
    idx = np.argwhere(mask)
    lo = np.maximum(idx.min(0) - 3, 0)
    hi = np.minimum(idx.max(0) + 4, mask.shape)
    sub = np.pad(mask[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]].astype(np.float32), 1)
    vol = ndimage.gaussian_filter(sub, smooth) if smooth and mask.sum() > 30 else sub
    if vol.max() <= 0.5:
        vol = sub
    v, f, _, _ = measure.marching_cubes(vol, level=0.5)
    v = v - 1 + lo
    world = nib.affines.apply_affine(affine, v)
    return world.astype(np.float32), f.astype(np.uint32)


def brain_mesh(img_data, affine, step_mm=1.6):
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    mask = img_data > 0
    mask = ndimage.binary_fill_holes(mask)
    factor = zooms / step_mm
    small = ndimage.zoom(mask.astype(np.float32), factor, order=1)
    small = ndimage.gaussian_filter(np.pad(small, 2), 0.85)
    v, f, _, _ = measure.marching_cubes(small, level=0.5)
    v = (v - 2) / factor
    world = nib.affines.apply_affine(affine, v)
    return world.astype(np.float32), f.astype(np.uint32)


class MeshFile:
    def __init__(self):
        self.buf = io.BytesIO()
        self.index = {}

    def add(self, name, verts, faces):
        vo = self.buf.tell()
        self.buf.write(verts.astype("<f4").tobytes())
        io_ = self.buf.tell()
        self.buf.write(faces.astype("<u4").tobytes())
        self.index[name] = {"v": vo, "vn": int(len(verts)), "i": io_, "in": int(faces.size)}

    def save(self, path):
        Path(path).write_bytes(self.buf.getvalue())
        return self.index


def crop_box(masks, margin=4):
    union = np.zeros(masks[0].shape, bool)
    for m in masks:
        union |= m
    idx = np.argwhere(union)
    lo = np.maximum(idx.min(0) - margin, 0)
    hi = np.minimum(idx.max(0) + margin + 1, union.shape)
    return lo, hi


def save_crop(data, affine, lo, hi, path, dtype):
    sub = np.ascontiguousarray(data[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]).astype(dtype)
    aff = affine.copy()
    aff[:3, 3] = nib.affines.apply_affine(affine, lo)
    img = nib.Nifti1Image(sub, aff)
    img.header.set_data_dtype(dtype)
    img.set_qform(aff, code=1)
    img.set_sform(aff, code=1)
    nib.save(img, str(path))
    return aff


def contour(ids, zooms, width_mm=0.8):
    """A ring just outside each lesion on every axial slice, so the outline never covers it."""
    n = int(max(1, round(width_mm / float(min(zooms[:2])))))
    grown = ndimage.grey_dilation(ids, footprint=np.ones((2 * n + 1, 2 * n + 1, 1), bool))
    grown[ids > 0] = 0
    return grown.astype(np.uint8)


def window(data):
    v = data[data > 0]
    lo, hi = np.percentile(v, [1, 99.7])
    return [round(float(lo)), round(float(hi))]


def tsv(path):
    return list(csv.DictReader(io.StringIO(Path(path).read_text(encoding="latin-1").replace("\r", "")), delimiter="\t"))


def build_ucsd(root, out_root):
    raw = root / "data/raw/cases"
    clinical = {r["Case ID"]: {k.strip(): (v or "").strip() for k, v in r.items() if k} for r in tsv(root / "data/tcia_meta/UCSD-BMETS-Longitudinal_TCIA_Clinical_Data.tsv") if r.get("Case ID", "").startswith("BMETS")}
    scans = {r["Study ID"]: r for r in tsv(root / "data/tcia_meta/UCSD-BMETS-Longitudinal_TCIA_MRImetadata.tsv") if r.get("Study ID", "").startswith("BMETS")}
    age_cols = ["Age at Imaging (first MRI after diagnosis)", "Age at Imaging (second MRI after diagnosis)", "Age at Imaging (third MRI after diagnosis)", "Age at Imaging (fourth MRI after diagnosis)"]
    rt_cols = ["Radiation treatment between first and second MRI", "Radiation treatment between second and third MRI", "Radiation treatment between third and fourth MRI"]
    patients = sorted({p.name[:9] for p in raw.glob("BMETS*-seg.nii.gz")})
    listing = []
    for pid in patients:
        tps = sorted(p.name[10:12] for p in raw.glob(f"{pid}_*-seg.nii.gz"))
        out = out_root / "ucsd" / pid
        out.mkdir(parents=True, exist_ok=True)
        t1 = {tp: ras(raw / f"{pid}_{tp}-t1c.nii.gz") for tp in tps}
        affine = t1[tps[0]].affine
        zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
        t1d = {tp: np.asarray(t1[tp].dataobj) for tp in tps}
        segd = {tp: np.asarray(ras(raw / f"{pid}_{tp}-seg.nii.gz").dataobj).astype(np.uint8) for tp in tps}
        lo, hi = crop_box([d > 0 for d in t1d.values()])
        labs = {tp: components(segd[tp]) for tp in tps}
        grow = {tp: grown(labs[tp][0], zooms) for tp in tps}

        # Link lesions between every pair of scans, then group linked lesions into tracks.
        nodes = [(tp, i) for tp in tps for i in range(1, labs[tp][1] + 1)]
        parent = {n: n for n in nodes}

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for ia, a in enumerate(tps):
            for b in tps[ia + 1:]:
                mb = labs[b][0] > 0
                pairs = np.unique(np.stack([grow[a][mb], labs[b][0][mb]]), axis=1).T
                for ga, lb in pairs:
                    if ga:
                        parent[find((a, int(ga)))] = find((b, int(lb)))
        groups = {}
        for n in nodes:
            groups.setdefault(find(n), []).append(n)

        def vol(n):
            return float((labs[n[0]][0] == n[1]).sum())

        ordered = sorted(groups.values(), key=lambda g: (min(tps.index(n[0]) for n in g), -max(vol(n) for n in g)))
        vox_ml = float(np.prod(zooms)) / 1000.0
        mid_x = float(nib.affines.apply_affine(affine, np.argwhere(t1d[tps[0]] > 0).mean(0))[0])
        meshes = MeshFile()
        bv, bf = brain_mesh(t1d[tps[0]], affine)
        meshes.add("brain", bv, bf)
        centre = [round(float(c), 1) for c in bv.mean(0)]
        tracks = []
        track_of = {}
        for tid, g in enumerate(ordered, start=1):
            entries = {}
            for tp in tps:
                comps = [n[1] for n in g if n[0] == tp]
                if not comps:
                    continue
                m = np.isin(labs[tp][0], comps)
                for c in comps:
                    track_of[(tp, c)] = tid
                idx = np.argwhere(m)
                cv = idx.mean(0)
                world = nib.affines.apply_affine(affine, cv)
                diam, zmax = longest_axial_mm(m, zooms)
                side = "midline" if abs(world[0] - mid_x) < 5 else ("right" if world[0] > mid_x else "left")
                mv, mf = mesh_of(m, affine, 0.7)
                meshes.add(f"t{tid}_{tp}", mv, mf)
                entries[tp] = {
                    "volume_ml": round(float(m.sum()) * vox_ml, 4),
                    "enhancing_ml": round(float((segd[tp][m] == 3).sum()) * vox_ml, 4),
                    "diameter_mm": diam,
                    "voxels": int(m.sum()),
                    "parts": len(comps),
                    "centroid_vox": [int(round(c - l)) for c, l in zip(cv, lo)],
                    "centroid_mm": [round(float(w), 1) for w in world],
                    "axial_slice": int(zmax - lo[2]),
                    "side": side,
                }
            # Where the lesion is absent, does a resection cavity sit at its last known place?
            cavity = {}
            last = None
            for tp in tps:
                if tp in entries:
                    last = np.isin(labs[tp][0], [n[1] for n in g if n[0] == tp])
                elif last is not None:
                    near = ndimage.binary_dilation(last, iterations=int(max(1, round(LINK_MM / zooms.min()))))
                    cavity[tp] = bool((segd[tp][near] == CAVITY).any())
            tracks.append({"id": tid, "scans": entries, "cavity_at": cavity})

        # Lesions that sit close to another track without touching it: possible same lesion.
        near = []
        for ia, a in enumerate(tps[:-1]):
            b = tps[ia + 1]
            for ta in tracks:
                if a not in ta["scans"]:
                    continue
                for tb in tracks:
                    if tb["id"] == ta["id"] or b not in tb["scans"] or a in tb["scans"]:
                        continue
                    d = float(np.linalg.norm(np.subtract(ta["scans"][a]["centroid_mm"], tb["scans"][b]["centroid_mm"])))
                    if d <= NEAR_MM:
                        near.append({"from": a, "to": b, "prior_track": ta["id"], "current_track": tb["id"], "distance_mm": round(d, 1)})

        c = clinical.get(pid, {})
        ages = [c.get(k, "") for k in age_cols]
        scan_meta = []
        for i, tp in enumerate(tps):
            s = scans.get(f"{pid}_{tp}", {})
            lab = labs[tp][0]
            ids = np.zeros(lab.shape, np.uint8)
            for (ttp, comp), tid in track_of.items():
                if ttp == tp:
                    ids[lab == comp] = tid
            save_crop(ids, affine, lo, hi, out / f"{tp}_lesions.nii.gz", np.uint8)
            save_crop(contour(ids, zooms), affine, lo, hi, out / f"{tp}_edges.nii.gz", np.uint8)
            save_crop(segd[tp], affine, lo, hi, out / f"{tp}_seg.nii.gz", np.uint8)
            save_crop(t1d[tp], affine, lo, hi, out / f"{tp}_t1c.nii.gz", np.int16)
            fl = np.asarray(ras(raw / f"{pid}_{tp}-t2f.nii.gz").dataobj)
            save_crop(fl, affine, lo, hi, out / f"{tp}_t2f.nii.gz", np.int16)
            # T1 before contrast, where it has been downloaded: a reader needs it to tell enhancement
            # from tissue that is bright before contrast (blood, melanin, fat).
            pre_path = raw / f"{pid}_{tp}-t1n.nii.gz"
            pre = np.asarray(ras(pre_path).dataobj) if pre_path.exists() else None
            if pre is not None:
                if pre.shape != t1d[tp].shape:
                    raise SystemExit(f"{pre_path.name}: grid {pre.shape} differs from the contrast T1 {t1d[tp].shape}")
                save_crop(pre, affine, lo, hi, out / f"{tp}_t1n.nii.gz", np.int16)
            months = None
            try:
                months = round((float(ages[i]) - float(ages[0])) * 12)
            except ValueError:
                pass
            scan_meta.append({
                "tp": tp,
                "field_strength_t": float(s["Field Strength"]) if s.get("Field Strength") else None,
                "scanner": f'{s.get("Manufacturer", "").strip()} {s.get("Model", "").strip()}'.strip(),
                "months_from_first": months,
                "radiation_before": (c.get(rt_cols[i - 1]) == "Yes") if i > 0 else (c.get("Radiation before first MRI") == "Yes"),
                "window_t1c": window(t1d[tp]),
                "window_t2f": window(fl),
                "window_t1n": window(pre) if pre is not None else None,
                "has_cavity": bool((segd[tp] == CAVITY).any()),
                "total_ml": round(sum(t["scans"][tp]["volume_ml"] for t in tracks if tp in t["scans"]), 3),
                "lesions": sum(1 for t in tracks if tp in t["scans"]),
            })
        index = meshes.save(out / "meshes.bin")
        case = {
            "id": pid,
            "source": "UCSD-BMETS-Longitudinal",
            "primary": c.get("Diagnosis (primary malignancy)", ""),
            "sex": c.get("Sex at Birth", ""),
            "age_first_scan": float(ages[0]) if ages[0] else None,
            "resection_before_first": c.get("Resection") == "Yes",
            "voxel_mm": [round(float(z), 3) for z in zooms],
            "shape": [int(h - l) for l, h in zip(lo, hi)],
            "centre_mm": centre,
            "scans": scan_meta,
            "tracks": tracks,
            "near": near,
            "meshes": index,
            "link_mm": LINK_MM,
            "near_mm": NEAR_MM,
        }
        (out / "case.json").write_text(json.dumps(case))
        listing.append({"id": pid, "primary": case["primary"], "scans": len(tps), "tracks": len(tracks), "fields": [s["field_strength_t"] for s in scan_meta], "total_ml": [s["total_ml"] for s in scan_meta]})
        print(pid, "tracks", len(tracks), "near", len(near), "crop", case["shape"], flush=True)
    return listing


# --- Yale sheet (xlsx read with the standard library) ---
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main", "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}


def xlsx(path):
    z = zipfile.ZipFile(path)
    ss = ["".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])) for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS)]
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    out = {}
    for s in wb.find("m:sheets", NS):
        tgt = rels[s.get("{%s}id" % NS["r"])]
        tgt = tgt if tgt.startswith("xl/") else "xl/" + tgt.lstrip("/")
        rows = []
        for row in ET.fromstring(z.read(tgt)).iter("{%s}row" % NS["m"]):
            vals = {}
            for c in row.findall("m:c", NS):
                v = c.find("m:v", NS)
                ref = re.match(r"[A-Z]+", c.get("r")).group()
                n = 0
                for ch in ref:
                    n = n * 26 + ord(ch) - 64
                vals[n - 1] = "" if v is None else (ss[int(v.text)] if c.get("t") == "s" else v.text)
            if vals:
                rows.append([vals.get(i, "") for i in range(max(vals) + 1)])
        out[s.get("name")] = rows
    return out


def build_yale(root, out_root):
    raw = root / "data/raw/yale/mri"
    book = xlsx(root / "data/yale_meta/clinical_2025_11_13.xlsx")
    head = [h.strip() for h in book["Clinical_Data"][0]]
    clin = {r[0]: dict(zip(head, r)) for r in book["Clinical_Data"][1:] if r and r[0].startswith("YG_")}
    ih = [h.strip() for h in book["Image_Data"][0]]
    imgs = {r[0]: dict(zip(ih, r)) for r in book["Image_Data"][1:] if r and r[0].startswith("YG_")}
    listing = []
    for f in sorted(raw.glob("YG_*_t1ce_img.nii.gz")):
        acc = f.name[:15]
        out = out_root / "yale" / acc
        out.mkdir(parents=True, exist_ok=True)
        t1 = ras(f)
        affine = t1.affine
        zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
        d = np.asarray(t1.dataobj)
        core = np.asarray(ras(raw / f"{acc}_core_seg.nii.gz").dataobj) > 0
        lo, hi = crop_box([d > 0])
        save_crop(d, affine, lo, hi, out / "t1c.nii.gz", np.int16)
        save_crop(core.astype(np.uint8), affine, lo, hi, out / "lesions.nii.gz", np.uint8)
        save_crop(contour(core.astype(np.uint8), zooms), affine, lo, hi, out / "edges.nii.gz", np.uint8)
        meshes = MeshFile()
        bv, bf = brain_mesh(d, affine)
        meshes.add("brain", bv, bf)
        mv, mf = mesh_of(core, affine, 0.7)
        meshes.add("t1_01", mv, mf)
        idx = np.argwhere(core)
        diam, zmax = longest_axial_mm(core, zooms)
        c, im = clin.get(acc, {}), imgs.get(acc, {})

        def flag(k):
            v = c.get(k, "")
            return None if v == "" else v == "1"

        case = {
            "id": acc,
            "source": "Brain-Mets-Lung-MRI-Path-Segs",
            "patient": c.get("Patient ID", ""),
            "sex": c.get("Sex", ""),
            "age_at_resection": c.get("Age at Resection", ""),
            "location": c.get("Location of Lesion", ""),
            "size_cm_sheet": c.get("Size of Dominant Lesion", ""),
            "lesions_at_diagnosis": c.get("Number of BM Lesions at Dx", ""),
            "histology": c.get("Histologic Subtype", ""),
            "histology_class": c.get("GPA Histology Class", ""),
            "egfr": flag("EGFR Status (1 = Mutation; 0 = WT)"),
            "alk": flag("ALK Status (1 = Mutation; 0 = WT)"),
            "pdl1": flag("PD-L1 Status (1 = Mutation; 0 = WT)"),
            "field_strength_t": float(im["field_strength"]) if im.get("field_strength") else None,
            "scanner": f'{im.get("Scanner vendor", "")} {im.get("Scanner model", "")}'.strip(),
            "voxel_mm": [round(float(z), 3) for z in zooms],
            "shape": [int(h - l) for l, h in zip(lo, hi)],
            "centre_mm": [round(float(x), 1) for x in bv.mean(0)],
            "window_t1c": window(d),
            "lesion": {
                "volume_ml": round(float(core.sum()) * float(np.prod(zooms)) / 1000.0, 2),
                "diameter_mm": diam,
                "centroid_vox": [int(round(a - l)) for a, l in zip(idx.mean(0), lo)],
                "centroid_mm": [round(float(w), 1) for w in nib.affines.apply_affine(affine, idx.mean(0))],
                "axial_slice": int(zmax - lo[2]),
            },
            "meshes": meshes.save(out / "meshes.bin"),
        }
        (out / "case.json").write_text(json.dumps(case))
        listing.append({k: case[k] for k in ("id", "patient", "location", "histology", "size_cm_sheet", "age_at_resection")})
        print(acc, case["histology"], case["location"], case["lesion"], flush=True)
    return listing


if __name__ == "__main__":
    root = Path(sys.argv[1])
    out_root = root / "webdata"
    out_root.mkdir(exist_ok=True)
    index = {"ucsd": build_ucsd(root, out_root), "yale": build_yale(root, out_root)}
    (out_root / "index.json").write_text(json.dumps(index, indent=1))
