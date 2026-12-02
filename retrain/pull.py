"""Stage 1. Collection: readers' corrections come down from the private S3 bucket.

  python -m retrain.pull            (then: python -m retrain.review)

The trainer in the app saves each correction on the computer it runs on and, when that copy
is set to (LESIONLEDGER_CORRECTIONS_TO_S3=1), copies it to s3://<bucket>/corrections/<reader>/.
This step brings every reader's files into results/corrections/, where curation reads them
(retrain/curate.py). It is a one-way `aws s3 sync`, down, without --delete: nothing is ever
removed on either side. A file that changed in the bucket replaces the copy here (the bucket
is the record; the trainer names every save by its time, so a reader's saves do not collide).

Saves made by the automated checks never count as a reader's record: their folders are
skipped here, as the app also declines to upload them.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

from .contract import CORRECTIONS, ROOT

REGION = "us-east-2"
TEST_READER = re.compile(r"^(e2e|test|selftest)(-|$)", re.I)


def command(bucket: str, dest: Path) -> list[str]:
    """The one AWS call this step makes: a one-way copy, down, of the corrections folder."""
    return ["aws", "s3", "sync", f"s3://{bucket}/corrections/", str(dest), "--region", REGION, "--only-show-errors",
            "--exclude", "*", "--include", "*.json", "--include", "*.nii.gz", "--exclude", "e2e-*", "--exclude", "test-*", "--exclude", "selftest-*"]


def pull(bucket: str | None = None, dest: Path = CORRECTIONS, run=subprocess.run) -> dict:
    bucket = bucket or (ROOT / "scripts/aws/.bucket").read_text().strip()
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{2,62}", bucket):
        raise ValueError("That is not a bucket name.")
    dest.mkdir(parents=True, exist_ok=True)
    before = {p.relative_to(dest).as_posix() for p in dest.rglob("*.json")}
    run(command(bucket, dest), check=True)
    after = {p.relative_to(dest).as_posix() for p in dest.rglob("*.json")}
    readers = sorted({p.split("/")[0] for p in after if not TEST_READER.match(p.split("/")[0])})
    return {"bucket_folder": "corrections/", "new_records": len(after - before), "records_here": len(after), "readers": readers}


if __name__ == "__main__":
    try:
        print(json.dumps(pull(), indent=1))
    except subprocess.CalledProcessError:
        sys.exit("Could not read the bucket. Sign in first: aws login")
