"""The model slot: compare a model's outlines for one scan with the expert annotation,
lesion by lesion, and write the result where the app can pick it up.

Nothing here runs a model. It takes the mask a model produced (a NIfTI on the same grid
as webdata/ucsd/<patient>/<scan>_t1c.nii.gz; any non-zero voxel counts as lesion) and
says, for each lesion:

  both         the expert and the model each outline it (linked by the app's 3 mm rule)
  expert_only  outlined by the expert, not by the model
  model_only   outlined by the model, not by the expert (a candidate for the reader)

It writes <scan>_model.json and <scan>_model_lesions.nii.gz beside the scan, with the
model's name, version and run time as given on the command line. The app shows a model
as having run only when such a record exists.

Usage:
  python model_slot.py <project_dir> <patient> <scan> <model_mask.nii.gz> --model NAME --version V
  python model_slot.py --self-test <project_dir>     (checks the comparison on an altered copy of an expert mask)
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

LINK_MM = 3.0
S26 = np.ones((3, 3, 3))


def compare(expert_tracks, model_mask, zooms):
    """expert_tracks: label map of track ids. Returns (rows, model label map).

    Works inside the box around every expert and model voxel, widened by more than the 3 mm link
    distance: every distance the rule asks about is between voxels inside it, so the answer is the
    one the whole scan gives, at a fraction of the cost. Positions and the label map are returned
    in the whole scan's coordinates."""
    zooms = np.asarray(zooms, float)
    full = np.zeros(expert_tracks.shape, np.int32)
    fg = (expert_tracks > 0) | (model_mask > 0)
    if not fg.any():
        return [], full
    pad = int(np.ceil(LINK_MM / zooms.min())) + 2
    lo = [max(0, int(np.min(ix)) - pad) for ix in np.nonzero(fg)]
    hi = [min(sz, int(np.max(ix)) + pad + 1) for ix, sz in zip(np.nonzero(fg), expert_tracks.shape)]
    box = tuple(slice(a, b) for a, b in zip(lo, hi))
    rows, lab = _compare(expert_tracks[box], model_mask[box], zooms)
    for r in rows:
        if "centre_voxel" in r:
            r["centre_voxel"] = [c + a for c, a in zip(r["centre_voxel"], lo)]
            r["image"] = r["centre_voxel"][2] + 1
    full[box] = lab
    return rows, full


def _compare(expert_tracks, model_mask, zooms):
    model_lab, n = ndimage.label(model_mask > 0, structure=S26)
    vox_ml = float(np.prod(zooms)) / 1000.0
    dist, idx = ndimage.distance_transform_edt(expert_tracks == 0, sampling=zooms, return_indices=True)
    grown = expert_tracks[tuple(idx)]
    grown[dist > LINK_MM] = 0
    link = {}  # model component -> set of expert tracks
    hit = model_lab > 0
    for g, m in np.unique(np.stack([grown[hit], model_lab[hit]]), axis=1).T:
        if g:
            link.setdefault(int(m), set()).add(int(g))
    matched = {t for ts in link.values() for t in ts}
    # Per lesion, only its own bounding box is read: the same numbers as whole-volume masks, without
    # one pass over the whole scan per lesion (a scan can hold dozens).
    e_size = np.bincount(expert_tracks.ravel())
    m_size = np.bincount(model_lab.ravel(), minlength=n + 1)
    e_box = ndimage.find_objects(expert_tracks)
    rows = []
    for t in (int(v) for v in np.unique(expert_tracks) if v):
        sl = e_box[t - 1]
        e = expert_tracks[sl] == t
        parts = sorted(m for m, ts in link.items() if t in ts)
        inside = int((e & np.isin(model_lab[sl], parts)).sum()) if parts else 0
        both_sum = int(m_size[parts].sum()) if parts else 0
        dice = 2 * float(inside) / float(e_size[t] + both_sum) if parts else None
        rows.append({"lesion": f"L{t}", "status": "both" if t in matched else "expert_only", "expert_ml": round(float(e_size[t]) * vox_ml, 4),
                     "model_ml": round(float(both_sum) * vox_ml, 4) if parts else None, "dice": round(dice, 3) if dice is not None else None})
    m_box = ndimage.find_objects(model_lab)
    for m in range(1, n + 1):
        if m not in link:
            sl = m_box[m - 1]
            mask = model_lab[sl] == m
            c = [int(round(v + s.start)) for v, s in zip(ndimage.center_of_mass(mask), sl)]
            rows.append({"lesion": f"M{m}", "status": "model_only", "expert_ml": None, "model_ml": round(float(m_size[m]) * vox_ml, 4), "dice": None, "centre_voxel": c, "image": c[2] + 1})
    return rows, model_lab


def run(project, patient, scan, mask_path, model, version, key=""):
    """`key` names a further model's files (02_model_<key>.json); the first model run has none."""
    tag = f"_{key}" if key else ""
    d = Path(project) / "webdata/ucsd" / patient
    ref = nib.load(str(d / f"{scan}_lesions.nii.gz"))
    pred = nib.load(str(mask_path))
    if pred.shape != ref.shape or not np.allclose(pred.affine, ref.affine, atol=1e-3):
        sys.exit("The model's mask is not on the scan's grid. Resample it to the scan before comparing.")
    rows, lab = compare(np.asarray(ref.dataobj).astype(np.int64), np.asarray(pred.dataobj), np.array(ref.header.get_zooms()[:3], float))
    out = {"model": model, "key": key, "version": version, "ran_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "patient": patient, "scan": scan,
           "counts": {k: sum(r["status"] == k for r in rows) for k in ("both", "expert_only", "model_only")}, "lesions": rows,
           "note": "Outlines from a research model. Agreement with the expert annotation is not accuracy: check whether the model was trained on these scans before quoting it."}
    (d / f"{scan}_model{tag}.json").write_text(json.dumps(out, indent=1))
    nib.save(nib.Nifti1Image(lab.astype(np.uint16), ref.affine), str(d / f"{scan}_model{tag}_lesions.nii.gz"))
    print(json.dumps(out["counts"]))


def self_test(project):
    """Alter an expert mask in known ways and check the comparison reports exactly those."""
    d = Path(project) / "webdata/ucsd/BMETS0105"
    img = nib.load(str(d / "01_lesions.nii.gz"))
    tracks = np.asarray(img.dataobj).astype(np.int64)
    zooms = np.array(img.header.get_zooms()[:3], float)
    ids = [int(v) for v in np.unique(tracks) if v]
    fake = (tracks > 0).astype(np.uint8)
    fake[tracks == ids[-1]] = 0  # the model misses one lesion
    free = np.argwhere(ndimage.distance_transform_edt(tracks == 0, sampling=zooms) > 20)[0]
    fake[free[0]:free[0] + 3, free[1]:free[1] + 3, free[2]:free[2] + 3] = 1  # and outlines something the expert did not
    rows, _ = compare(tracks, fake, zooms)
    by = {r["lesion"]: r for r in rows}
    assert by[f"L{ids[-1]}"]["status"] == "expert_only", by[f"L{ids[-1]}"]
    assert sum(r["status"] == "model_only" for r in rows) == 1
    assert all(by[f"L{t}"]["status"] == "both" and by[f"L{t}"]["dice"] == 1.0 for t in ids[:-1])
    print(f"self-test passed: {len(ids) - 1} both, 1 expert_only, 1 model_only (nothing written)")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test(sys.argv[sys.argv.index("--self-test") + 1] if len(sys.argv) > 2 else ".")
    else:
        a = argparse.ArgumentParser()
        a.add_argument("project"); a.add_argument("patient"); a.add_argument("scan"); a.add_argument("mask")
        a.add_argument("--model", required=True); a.add_argument("--version", required=True); a.add_argument("--key", default="")
        x = a.parse_args()
        run(x.project, x.patient, x.scan, x.mask, x.model, x.version, x.key)
