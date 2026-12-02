"""After the cross-fitted curated model has run: bring every fold's outlines home.

  python -m retrain.collect_crossfit <reader-slug>    that reader's latest run in scripts/aws/.crossfit_jobs

For a training patient, the outline comes from the one fold that left that patient out: a model
that never saw the patient. For a test patient every fold outlined it, and the folds vote (a voxel
is lesion when at least half of the folds say so): that vote is the release candidate.

Writes the reader's workspace, results/readers/<slug>/curated/<scan>_curated_core.nii.gz and
collected.json: every reader's curated model is kept apart from every other's.
"""
from __future__ import annotations

import json
import re
import subprocess
import tarfile
from pathlib import Path

import nibabel as nib
import numpy as np

from .contract import ROOT
from .readers import Workspace, slug_of_set
from .testset import is_test

REGION = "us-east-2"
LEDGER = ROOT / "scripts/aws/.crossfit_jobs"


def stamp_of(job: str) -> str:
    """ll-crossfit-20261201-152158-f0 and its retry ll-crossfit-20261201-152158-r1-f0 share one run."""
    m = re.match(r"(ll-crossfit-\d{8}-\d{6})", job)
    return m.group(1) if m else job.rsplit("-f", 1)[0]


def ledger_rows(text: str, reader_slug: str | None = None) -> list[tuple[int, str, str, str]]:
    """The ledger's lines, "<fold> <job> <type> <set>", as (fold, job, type, set). A line that is not
    of that shape is skipped. With reader_slug, that reader's sets only: every reader's runs are in
    the one ledger."""
    rows = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) != 4 or not parts[0].isdigit():
            continue
        if reader_slug is None or slug_of_set(parts[3]) == reader_slug:
            rows.append((int(parts[0]), parts[1], parts[2], parts[3]))
    return rows


def candidates(text: str, reader_slug: str | None = None) -> dict[int, list[tuple[int, str, str, str]]]:
    """The most recent launch's jobs, per fold, oldest first. A fold started again on another machine
    type has more than one."""
    rows = ledger_rows(text, reader_slug)
    if not rows:
        return {}
    stamp = stamp_of(rows[-1][1])
    by_fold: dict[int, list[tuple[int, str, str, str]]] = {}
    for row in rows:
        if stamp_of(row[1]) == stamp:
            by_fold.setdefault(row[0], []).append(row)
    return dict(sorted(by_fold.items()))


def latest_run(text: str, reader_slug: str | None = None, status=None) -> list[tuple[int, str, str, str]]:
    """One job per fold of the most recent launch. Without `status`: the job started last. With
    `status` (job -> its state): a fold's Completed job when it has one, whichever was started last
    (a stuck fold is started again, and then either job may be the one that finishes); else the
    job started last."""
    out = []
    for jobs in candidates(text, reader_slug).values():
        done = [j for j in jobs if status is not None and status(j[1]) == "Completed"]
        out.append((done or jobs)[-1])
    return out


def launches(text: str, reader_slug: str | None = None) -> list[str]:
    """The time stamps (YYYYMMDD-HHMMSS, UTC) of every launch for this reader, oldest first."""
    seen = []
    for _, job, _, _ in ledger_rows(text, reader_slug):
        m = re.match(r"ll-crossfit-(\d{8}-\d{6})", job)
        if m and m.group(1) not in seen:
            seen.append(m.group(1))
    return seen


def status(job: str) -> str:
    return subprocess.run(["aws", "sagemaker", "describe-training-job", "--region", REGION, "--training-job-name", job,
                           "--query", "TrainingJobStatus", "--output", "text"], capture_output=True, text=True).stdout.strip()


def fetch(job: str, bucket: str) -> Path:
    folder = ROOT / "results/batch/_jobs" / job
    if not (folder / "run.json").exists():
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/retrain/crossfit/{job}/output/model.tar.gz", str(folder / "model.tar.gz"),
                        "--region", REGION, "--only-show-errors"], check=True)
        with tarfile.open(folder / "model.tar.gz") as t:
            t.extractall(folder, filter="data")
        (folder / "model.tar.gz").unlink()
    return folder


def vote(masks: list[np.ndarray]) -> np.ndarray:
    """A voxel is lesion when at least half of the folds say so."""
    return (np.sum([m > 0 for m in masks], axis=0) * 2 >= len(masks)).astype(np.uint8)


def collect(runs: dict[int, dict], folders: dict[int, Path], out: Path) -> dict:
    """Into one reader's workspace (Workspace(reader).curated)."""
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*_core.nii.gz"):
        old.unlink()
    kept, left_out, source = {}, {}, {}
    per_scan: dict[str, list[tuple[int, Path]]] = {}
    for f, run in runs.items():
        for sid in run["outlined"]:
            per_scan.setdefault(sid, []).append((f, folders[f] / f"{sid}_curated_core.nii.gz"))
        for sid, why in run.get("failed", {}).items():
            left_out.setdefault(sid, f"fold {f}: {why}")
    for sid, got in sorted(per_scan.items()):
        patient = sid.rsplit("_", 1)[0]
        if is_test(patient):
            imgs = [nib.load(str(p)) for _, p in got]
            mask = vote([np.asarray(i.dataobj) for i in imgs])
            nib.save(nib.Nifti1Image(mask, imgs[0].affine, imgs[0].header), str(out / f"{sid}_curated_core.nii.gz"))
            source[sid] = f"vote of folds {sorted(f for f, _ in got)}"
        else:
            if len(got) != 1:
                left_out[sid] = f"outlined by {len(got)} folds; a training patient must be outlined by exactly the one fold that left it out"
                continue
            f, p = got[0]
            img = nib.load(str(p))
            nib.save(img, str(out / f"{sid}_curated_core.nii.gz"))
            source[sid] = f"fold {f}, which never trained on this patient"
        kept[sid] = True
        left_out.pop(sid, None)
    record = {"model": "curated", "what": "the published nnU-Net fine-tuned on one reader's corrections, cross-fitted: every training patient outlined by a fold that never saw it",
              "folds": {f: {"job": r.get("job"), "weights_md5": r["weights_md5"], "trained_on_scans": len(r["trained_on_scans"]), "training_seconds": r["training_seconds"],
                            "device": r["device"]} for f, r in runs.items()},
              "reader": next(iter(runs.values())).get("reader"), "label_snapshot": next(iter(runs.values()))["label_snapshot"],
              "kept": len(kept), "left_out": left_out, "source": source}
    (out / "collected.json").write_text(json.dumps(record, indent=1))
    return record


def main(reader_slug: str) -> None:
    known: dict[str, str] = {}

    def state(job: str) -> str:
        if job not in known:
            known[job] = status(job)
        return known[job]

    jobs = latest_run(LEDGER.read_text() if LEDGER.exists() else "", reader_slug, state)
    if not jobs:
        raise SystemExit("No cross-fit run recorded.")
    states = {j: state(j) for _, j, _, _ in jobs}
    waiting = {j: s for j, s in states.items() if s != "Completed"}
    if waiting:
        raise SystemExit(f"Not every fold has completed: {waiting}")
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip()
    folders = {f: fetch(j, bucket) for f, j, _, _ in jobs}
    runs = {f: {**json.loads((folders[f] / "run.json").read_text()), "job": j} for f, j, _, _ in jobs}
    reader = next(iter(runs.values())).get("reader")
    rec = collect(runs, folders, Workspace(reader).curated)
    print(json.dumps({k: rec[k] for k in ("kept", "left_out", "folds")}, indent=1))


if __name__ == "__main__":
    import sys
    main(sys.argv[1] if len(sys.argv) > 1 else "shared")
