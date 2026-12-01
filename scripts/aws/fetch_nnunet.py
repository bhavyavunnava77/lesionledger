"""Brings the BraTS 2024-MET nnU-Net job's outlines back from AWS, as a further second reader.

  .venv/bin/python scripts/aws/fetch_nnunet.py        (job name from scripts/aws/.job_nnunet_met)

Same steps as fetch_aurora.py; the files it writes beside each scan carry the key "nnunet24"
(02_model_nnunet24.json, ..._edges.nii.gz, ..._marks.nii.gz), so the first model's stay as they are.
"""
import json
import subprocess
import sys
import tarfile
from pathlib import Path

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_aurora import MIN_OVERLAP, REGION, ROOT, ring, to_display_grid  # noqa: E402

KEY = "nnunet24"
NAME = "nnU-Net BraTS 2024"  # short name for the app; the version line says where it comes from


def main():
    job = (ROOT / "scripts/aws/.job_nnunet_met").read_text().strip()
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    out = ROOT / "results/aws" / job
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "run.json").exists():
        subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/nnunet_met/output/{job}/output/model.tar.gz", str(out / "model.tar.gz"), "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(out / "model.tar.gz") as t:
            t.extractall(out, filter="data")
    run = json.loads((out / "run.json").read_text())
    print(f"{run['model']} on {run['device']}: {len(run['scans'])} scans, {len(run['failed'])} failed")
    for sid, why in run["failed"].items():
        print("  failed", sid, why)
    inputs = "T1, contrast T1, T2 and FLAIR"
    version = f"DKFZ baseline, Hugging Face {run['repository']} at {run['revision'][:8]}, nnU-Net {run['nnunetv2']} ({inputs}; mirroring; rigid to SRI-24 and back)"
    totals = {"both": 0, "expert_only": 0, "model_only": 0}
    for sid, info in sorted(run["scans"].items()):
        patient, tp = sid.split("_")
        if info["brain_overlap_with_atlas"] < MIN_OVERLAP:
            print(f"  {sid}: SKIPPED, the registration check failed ({info['brain_overlap_with_atlas']})")
            continue
        d = ROOT / "webdata/ucsd" / patient
        cut = out / f"{sid}_display.nii.gz"
        outside = to_display_grid(out / f"{sid}_nnunet24_core.nii.gz", d / f"{tp}_lesions.nii.gz", cut)
        r = subprocess.run([sys.executable, str(ROOT / "scripts/model_slot.py"), str(ROOT), patient, tp, str(cut), "--model", NAME, "--version", version, "--key", KEY], capture_output=True, text=True)
        if r.returncode:
            sys.exit(f"{sid}: {r.stdout}{r.stderr}")
        counts = json.loads(r.stdout.strip().splitlines()[-1])
        for k in totals:
            totals[k] += counts[k]
        lab = nib.load(str(d / f"{tp}_model_{KEY}_lesions.nii.gz"))
        ids = np.asarray(lab.dataobj)
        nib.save(nib.Nifti1Image(ring((ids > 0).astype(np.uint8), lab.header.get_zooms()[:3]), lab.affine), str(d / f"{tp}_model_{KEY}_edges.nii.gz"))
        nib.save(nib.Nifti1Image(np.minimum(ids, 255).astype(np.uint8), lab.affine), str(d / f"{tp}_model_{KEY}_marks.nii.gz"))
        f = d / f"{tp}_model_{KEY}.json"
        rec = json.loads(f.read_text())
        rec.update({"ran_at": run.get("finished", rec["ran_at"]), "job": job, "inputs": inputs, "device": run["device"], "licence": run.get("licence"),
                    "trained_on": "BraTS 2024 metastases set, treatment-naive, no UCSD data (model card)", "checks": {"brain_overlap_with_atlas": info["brain_overlap_with_atlas"]}})
        f.write_text(json.dumps(rec, indent=1))
        print(f"  {sid}: {counts}  model volume {info['core_ml_native']} mL" + (f"  ({outside} model voxels fall outside the display box)" if outside else ""))
    print("all scans:", totals)


if __name__ == "__main__":
    main()
