"""After the personalisation job: bring its output back, check it, and keep the record.

  python -m retrain.collect_personalize <job>

Checks here, on this computer, without PyTorch: the checkpoint that came back is the one the
job describes (same SHA-256), it is not the published file, and the job's own checks passed
(the base unchanged, a strict reload giving the same answer, inference run). The record is
written to retrain/reviews/personalize-latest.json, which the integration test reads.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tarfile

from .contract import ROOT

REGION = "us-east-2"


def main(job: str) -> dict:
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    out = ROOT / "results/aws" / job
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "result.json").exists():
        subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/personal/output/{job}/output/model.tar.gz", str(out / "model.tar.gz"), "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(out / "model.tar.gz") as t:
            t.extractall(out, filter="data")
    r = json.loads((out / "result.json").read_text())
    ckpt = out / r["checkpoint"]["file"]
    got = hashlib.sha256(ckpt.read_bytes()).hexdigest()
    checks = {
        "checkpoint_came_back_intact": got == r["checkpoint"]["sha256"],
        "checkpoint_is_not_the_published_file": r["checkpoint"]["differs_from_base_file"],
        "optimizer_moved_the_published_weights": r["training"]["shared_tensors_changed"] > 0,
        "base_unchanged": r["base"]["unchanged"] and r["base"]["sha256_before"] == r["base"]["sha256_after"],
        "strict_reload_gives_the_same_answer": r["reload"]["strict"] and r["reload"]["max_difference_from_trained"] < 1e-4,
        "inference_differs_from_the_base": r["inference"]["output_differs_from_base"],
    }
    record = {"job": job, "checked_here": checks, "all_passed": all(checks.values()), **r}
    (ROOT / "retrain/reviews/personalize-latest.json").write_text(json.dumps(record, indent=1))
    return record


if __name__ == "__main__":
    job = sys.argv[1] if len(sys.argv) > 1 else (ROOT / "scripts/aws/.job_personal_all").read_text().split()[-1]
    rec = main(job)
    print(json.dumps({"job": rec["job"], "all_passed": rec["all_passed"], **rec["checked_here"], "device": rec["training"]["device"], "loss_per_step": rec["training"]["loss_per_step"]}, indent=1))
    sys.exit(0 if rec["all_passed"] else 1)
