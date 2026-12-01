"""The scheduled review: on a fixed day each month, look at what readers have corrected and
decide, by the rules, whether a new model should be trained.

The day of the CHECK is fixed (the first Monday of the month). The day of a RELEASE is
not: a model is released only when enough agreed corrections exist, the candidate passes
the gate, and a person signs. A model released every month whether or not it got better
is the thing nobody should trust.

  python -m retrain.review                       (today's review; writes retrain/reviews/<date>.json and latest.json)
  python -m retrain.review --date 2026-12-07     (the review as of another day)
  python -m retrain.review --launch              (also start the training job, only if a run is due)

On AWS this is one scheduled call, cron(0 14 ? * 2#1 *): 14:00 UTC on the first Monday.
The schedule itself is not set up in any account; see README.md.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

from .contract import ROOT, load_corrections
from .curate import curate
from .registry import load as load_registry
from .trigger import due

REVIEWS = ROOT / "retrain" / "reviews"


def is_review_day(d: date) -> bool:
    return d.weekday() == 0 and d.day <= 7


def next_review_day(d: date) -> date:
    """The first Monday on or after `d`."""
    y, m = d.year, d.month
    while True:
        first = date(y, m, 1)
        monday = date(y, m, 1 + (7 - first.weekday()) % 7)
        if monday >= d:
            return monday
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def relative(folder: str) -> str:
    """Paths in a report are written from the project folder, never from a person's home folder."""
    try:
        return str(Path(folder).resolve().relative_to(ROOT.resolve()))
    except ValueError:
        return Path(folder).name


def review(on: date, corrections_root: Path | None = None, curated_root: Path | None = None, registry: dict | None = None) -> dict:
    corrections = load_corrections(corrections_root) if corrections_root else load_corrections()
    manifest = curate(corrections, curated_root or ROOT / "results" / "curated")
    decision = due(manifest, registry if registry is not None else load_registry(), datetime(on.year, on.month, on.day, tzinfo=timezone.utc))
    by_reader = Counter(c.reader for c in corrections)
    return {
        "review": "monthly check of readers' corrections", "date": on.isoformat(), "scheduled_review_day": is_review_day(on), "next_review_day": next_review_day(on).isoformat(),
        "corrections_on_file": len(corrections), "readers": dict(sorted(by_reader.items())),
        "from_an_empty_scan": sum(c.started_from == "empty scan" for c in corrections),
        "labels": len(manifest["cases"]), "label_snapshot": manifest["snapshot"], "label_folder": relative(manifest["folder"]),
        "waiting_for_a_second_reader": len(manifest["waiting_for_a_second_reader"]), "needs_adjudication": manifest["needs_adjudication"], "set_aside": len(manifest["set_aside"]),
        "run_due": decision["due"], "why": decision["why"], "action": "none",
    }


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--date")
    a.add_argument("--launch", action="store_true")
    x = a.parse_args()
    on = date.fromisoformat(x.date) if x.date else datetime.now(timezone.utc).date()
    r = review(on)
    if x.launch and r["run_due"]:
        out = subprocess.run(["bash", str(ROOT / "retrain" / "launch_retrain.sh"), r["label_folder"]], capture_output=True, text=True, cwd=ROOT)
        r["action"] = out.stdout.strip().splitlines()[-1] if out.returncode == 0 and out.stdout.strip() else f"could not start the training job: {out.stderr.strip()[-200:]}"
    REVIEWS.mkdir(exist_ok=True)
    (REVIEWS / f"{on.isoformat()}.json").write_text(json.dumps(r, indent=1))
    (REVIEWS / "latest.json").write_text(json.dumps(r, indent=1))
    print(json.dumps(r, indent=1))


if __name__ == "__main__":
    main()
