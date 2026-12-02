"""Every radiologist who corrects outlines gets their own curated model. This module is where each
one's work lives, so that no reader's run, outlines, router or scores can mix with another's.

A reader's workspace, results/readers/<slug>/:
  curated/            their curated model's outlines (cross-fitted: each patient by a version that
                      never saw that patient; on test patients, the folds' vote), and collected.json
  mixture_rows.json   the regions every expert proposed on the scans they corrected, scored against
                      their own outlines
  mixture_report.json how each expert, their curated model and their mixture did on their own labels
  gate.json           the gate's latest answers for their curated model and their mixture
and their router, retrain/mixture/router-<slug>.json. Their versions in retrain/registry.json carry
"reader". Their runs in scripts/aws/.crossfit_jobs are found by the set name, reader-<slug>-<snapshot>.

The shared model (labels two readers agree on) has the workspace "shared".
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from statistics import median

from .contract import ROOT

WORKSPACES = ROOT / "results" / "readers"
SHARED = "shared"
SET_NAME = re.compile(r"^reader-(?P<slug>.+)-(?P<snapshot>[0-9a-f]{12})$")


def slug(reader: str | None) -> str:
    if not reader:
        return SHARED
    return re.sub(r"[^A-Za-z0-9]+", "-", reader).strip("-")[:40] or "reader"


def identity(reader: str) -> str:
    """One person, however they typed their label: "Dr Lee", "Dr. Lee" and "dr lee" are one reader.
    Used wherever two readers must be two people (the shared consensus) and to find collisions."""
    return slug(reader).lower()


def collisions(readers) -> dict[str, list[str]]:
    """Reader labels that would share a workspace: the same identity, or the reserved name "shared".
    A pass must refuse these: two readers in one workspace would overwrite each other's model."""
    by: dict[str, list[str]] = {}
    for r in sorted(set(readers)):
        by.setdefault(identity(r), []).append(r)
    return {k: v for k, v in by.items() if len(v) > 1 or k == SHARED}


def slug_of_set(name: str) -> str:
    """reader-<slug>-<snapshot> belongs to that reader; a bare snapshot is the shared set."""
    m = SET_NAME.match(name)
    return m.group("slug") if m else SHARED


@dataclass(frozen=True)
class Workspace:
    reader: str | None
    base: Path = WORKSPACES

    @property
    def slug(self) -> str:
        return slug(self.reader)

    @property
    def root(self) -> Path:
        return self.base / self.slug

    @property
    def curated(self) -> Path:
        return self.root / "curated"

    @property
    def rows(self) -> Path:
        return self.root / "mixture_rows.json"

    @property
    def report(self) -> Path:
        return self.root / "mixture_report.json"

    @property
    def router(self) -> Path:
        return ROOT / "retrain" / "mixture" / f"router-{self.slug}.json"


def reading_time(corrections: list) -> dict:
    """What a reader's corrections cost them: the feedback the loop collects alongside the outlines.
    Only what the trainer recorded; a reader with no timed corrections gets None, never an estimate."""
    secs = [c.active_seconds for c in corrections if c.active_seconds]
    if not secs:
        return {"corrections": len(corrections), "timed": 0, "median_seconds_per_scan": None, "total_minutes": None}
    return {"corrections": len(corrections), "timed": len(secs), "median_seconds_per_scan": round(median(secs)), "total_minutes": round(sum(secs) / 60, 1)}
