"""Brings each batch model's outlines back from AWS into results/batch/<model>/, for the scorer.

  python -m scripts.batch.collect               every model whose job has finished
  python -m scripts.batch.collect aurora qtim   only these

Where each model's job is recorded:
  aurora, nnunet24        scripts/aws/.batch_jobs   (launch_aurora.sh / launch_model.sh with TAG=batch)
  brats23_1, brats25_1    scripts/aws/.batch_steps  ("back_<name>": the outlines on each scan's own grid)
  qtim                    scripts/aws/.batch_steps  ("run_qtim")

A scan's outline is kept only when that job's own registration check passed for it (models that
work in an atlas space); a scan that failed the check is left out and the reason is written down,
so a registration failure is never scored as the model missing a lesion. What was kept and what
was left out, and why, goes to results/batch/<model>/collected.json, which the scorer reads.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tarfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REGION = "us-east-2"
# The registration checks the jobs themselves use (scripts/aws/fetch_aurora.py, brats_atlas/atlas.py).
MIN_OVERLAP, MIN_ROUND_TRIP = 0.85, 0.90


@dataclass(frozen=True)
class Source:
    """Where one model's finished job lies, and what its files are called."""
    ledger: str     # the file that records the job name
    step: str       # the job-name prefix (.batch_jobs) or step name (.batch_steps)
    prefix: str     # the S3 folder above <job>/output/model.tar.gz; {rule} is the selection rule
    produced: str   # the outline file the job writes for a scan, {sid} the scan


SOURCES: dict[str, Source] = {
    "aurora": Source(".batch_jobs", "lesionledger-aurora-batch-", "aurora/output", "{sid}_aurora_t1c_only_core.nii.gz"),
    # The same AURORA job, its other mode: T1, contrast T1 and FLAIR. The app shows contrast T1 only.
    "aurora_t1_t1c_flair": Source(".batch_jobs", "lesionledger-aurora-batch-", "aurora/output", "{sid}_aurora_t1_t1c_flair_core.nii.gz"),
    "nnunet24": Source(".batch_jobs", "lesionledger-nnunet-met-batch-", "nnunet_met/output", "{sid}_nnunet24_core.nii.gz"),
    "brats23_1": Source(".batch_steps", "back_brats23_1", "batch/{rule}/out", "{sid}_brats23_1_core.nii.gz"),
    "brats25_1": Source(".batch_steps", "back_brats25_1", "batch/{rule}/out", "{sid}_brats25_1_core.nii.gz"),
    "qtim": Source(".batch_steps", "run_qtim", "batch/{rule}/out", "{sid}_qtim_core.nii.gz"),
}


def latest_job(ledger_text: str, step: str) -> str | None:
    """The last job recorded for this model. .batch_jobs holds bare job names; .batch_steps holds "<step> <job>"."""
    found = None
    for line in ledger_text.splitlines():
        parts = line.split()
        if len(parts) == 1 and parts[0].startswith(step):
            found = parts[0]
        elif len(parts) == 2 and parts[0] == step:
            found = parts[1]
    return found


def registration_problem(info: dict) -> str | None:
    """Why a scan's registration check failed, or None when it passed or the model has no registration."""
    if "registration_ok" in info and not info["registration_ok"]:
        return "registration check failed (brain overlap with the atlas under 0.85)"
    overlap, trip = info.get("brain_overlap_with_atlas"), info.get("round_trip_correlation")
    if overlap is not None and overlap < MIN_OVERLAP:
        return f"registration check failed (brain overlap with the atlas {overlap:.3f}, under {MIN_OVERLAP})"
    if trip is not None and trip < MIN_ROUND_TRIP:
        return f"registration check failed (round trip correlation {trip:.3f}, under {MIN_ROUND_TRIP})"
    return None


def plan(key: str, run: dict, present: set[str], wanted: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    """Which of the wanted scans to keep (scan -> the job's file name) and which to leave out (scan -> why)."""
    keep, skip = {}, {}
    produced = SOURCES[key].produced
    for sid in wanted:
        name = produced.format(sid=sid)
        if sid in run.get("failed", {}):
            skip[sid] = f"the job failed on this scan: {run['failed'][sid]}"[:300]
        elif sid not in run.get("scans", {}):
            skip[sid] = "the job has no record of this scan"
        elif (why := registration_problem(run["scans"][sid])) is not None:
            skip[sid] = why
        elif name not in present:
            skip[sid] = "the job recorded the scan but wrote no outline file"
        else:
            keep[sid] = name
    return keep, skip


def fetch(key: str, job: str, rule: str, bucket: str, into: Path) -> Path:
    """The job's model.tar.gz, downloaded once and unpacked into its own folder; returns that folder."""
    folder = into / "_jobs" / job
    if not (folder / "run.json").exists():
        folder.mkdir(parents=True, exist_ok=True)
        uri = f"s3://{bucket}/{SOURCES[key].prefix.format(rule=rule)}/{job}/output/model.tar.gz"
        subprocess.run(["aws", "s3", "cp", uri, str(folder / "model.tar.gz"), "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(folder / "model.tar.gz") as t:
            t.extractall(folder, filter="data")
        (folder / "model.tar.gz").unlink()
    return folder


def files_in(folder: Path) -> dict[str, Path]:
    """Every outline file in an unpacked job, by name (some jobs nest them one folder down)."""
    return {p.name: p for p in folder.rglob("*_core.nii.gz")}


def collect(key: str, wanted: list[str], rule: str, bucket: str, results: Path) -> dict | None:
    src = SOURCES[key]
    ledger = ROOT / "scripts/aws" / src.ledger
    job = latest_job(ledger.read_text() if ledger.exists() else "", src.step)
    if not job:
        print(f"{key}: no job recorded in {ledger.name}")
        return None
    status = subprocess.run(["aws", "sagemaker", "describe-training-job", "--region", REGION, "--training-job-name", job,
                             "--query", "TrainingJobStatus", "--output", "text"], capture_output=True, text=True).stdout.strip()
    if status not in ("Completed", "Stopped"):
        print(f"{key}: {job} is {status or 'unknown'}; nothing to collect yet")
        return None
    folder = fetch(key, job, rule, bucket, results)
    run = json.loads((folder / "run.json").read_text())
    found = files_in(folder)
    keep, skip = plan(key, run, set(found), wanted)
    out = results / key
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*_core.nii.gz"):
        old.unlink()
    for sid, name in keep.items():
        shutil.copyfile(found[name], out / f"{sid}_{key}_core.nii.gz")
    record = {"model": key, "job": job, "job_status": status, "device": run.get("device"), "started": run.get("started"), "finished": run.get("finished"),
              "kept": len(keep), "left_out": skip}
    (out / "collected.json").write_text(json.dumps(record, indent=1))
    print(f"{key}: {job} ({status}) kept {len(keep)} of {len(wanted)}; left out {len(skip)}")
    for sid, why in sorted(skip.items()):
        print(f"  {sid}: {why}")
    return record


def main(keys: list[str]) -> None:
    sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
    wanted = [f"{c['patient']}_{t:02d}" for c in sel["chosen"] for t in range(1, c["scans"] + 1)]
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    for key in keys or list(SOURCES):
        if key not in SOURCES:
            sys.exit(f"unknown model {key}; one of {', '.join(SOURCES)}")
        collect(key, wanted, sel["rule"], bucket, ROOT / "results/batch")


if __name__ == "__main__":
    main(sys.argv[1:])
