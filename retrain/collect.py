"""After a training job: bring its output back, score it on the held-out scans against the
model it started from, and enter it in the registry with the gate's verdict.

  python -m retrain.collect            (job name from scripts/aws/.job_retrain)

It never puts the trained model into the app. A version from a smoke-test label set is
entered as "smoke test"; any other as "candidate". Promotion is a separate, signed step
(registry.promote).
"""
from __future__ import annotations

import json
import subprocess
import sys
import tarfile
from pathlib import Path

import nibabel as nib
import numpy as np

from . import registry
from .contract import ROOT
from .gate import decide, score
from .testset import is_test

sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "scripts" / "aws"))
from fetch_aurora import REGION, to_display_grid  # noqa: E402
from model_slot import compare  # noqa: E402

BASE_KEY = "nnunet24"  # the app's files for the model the fine-tune started from


def main():
    job = (ROOT / "scripts/aws/.job_retrain").read_text().strip()
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    out = ROOT / "results/aws" / job
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "run.json").exists():
        subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/retrain/output/{job}/output/model.tar.gz", str(out / "model.tar.gz"), "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(out / "model.tar.gz") as t:
            t.extractall(out, filter="data")
    run = json.loads((out / "run.json").read_text())
    cand, base = [], []
    for sid in run["held_out_scans"]:
        patient, tp = sid.split("_")
        if not is_test(patient):
            sys.exit(f"{sid} was held out but is not a test patient. Refusing to score.")
        d = ROOT / "webdata/ucsd" / patient
        case = json.loads((d / "case.json").read_text())
        mm = {f"L{t['id']}": t["scans"][tp]["diameter_mm"] for t in case["tracks"] if tp in t["scans"]}
        cut = out / f"{sid}_display.nii.gz"
        to_display_grid(out / f"{sid}_finetuned_core.nii.gz", d / f"{tp}_lesions.nii.gz", cut)
        ref = nib.load(str(d / f"{tp}_lesions.nii.gz"))
        rows, _ = compare(np.asarray(ref.dataobj).astype(np.int64), np.asarray(nib.load(str(cut)).dataobj), np.array(ref.header.get_zooms()[:3], float))
        cand.append({"scan": sid, "lesions": [{"mm": mm[r["lesion"]], "found": r["status"] == "both"} for r in rows if r["status"] != "model_only"], "extra_marks": sum(r["status"] == "model_only" for r in rows)})
        rec = json.loads((d / f"{tp}_model_{BASE_KEY}.json").read_text())
        base.append({"scan": sid, "lesions": [{"mm": mm[l["lesion"]], "found": l["status"] == "both"} for l in rec["lesions"] if l["status"] != "model_only"], "extra_marks": sum(l["status"] == "model_only" for l in rec["lesions"])})
    a, b = score(base), score(cand)
    gate = {"reference": "expert outlines of the held-out test patient", "scans": f"{len(cand)} held-out scans of test patients", "current": {"model": "the published model it started from", **a},
            "candidate": {"model": "this version", **b}, **decide(a, b)}
    smoke = "smoke" in (run.get("label_kind") or "").lower()
    version = {
        "id": f"{'smoke' if smoke else 'ft'}-{run['label_snapshot']}-{run['weights_md5'][:8]}", "status": "smoke test" if smoke else "candidate",
        "model": "nnU-Net BraTS 2024, fine-tuned" + (" (smoke test)" if smoke else ""),
        "base": f"{run['base']['repository']} at {run['base']['revision'][:8]} ({run['base']['licence']})",
        "data_snapshot": run["label_snapshot"], "label_kind": run.get("label_kind"), "job": job,
        "trained_on_scans": run["trained_on_scans"], "held_out_scans": run["held_out_scans"], "settings": run["settings"],
        "weights_md5": run["weights_md5"], "training_seconds": run["training_seconds"], "device": run["device"], "gate": gate,
        "note": run["note"],
    }
    try:
        registry.add(version)
    except ValueError as e:
        print("registry:", e)
    print(json.dumps({"id": version["id"], "status": version["status"], "held_out": {k: v for k, v in b.items() if k != "scans"}, "started_from": {k: v for k, v in a.items() if k != "scans"}, "gate": gate["decision"]}, indent=1))


if __name__ == "__main__":
    main()
