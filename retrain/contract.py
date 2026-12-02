"""The data contract of the retraining loop: what a correction is, and what a training label is.

A correction is what the trainer (/trainer in the app) writes under results/corrections/:
one reader's corrected outline of one scan (a NIfTI mask on the scan's own grid) and the
feedback record beside it. A correction is NOT a label. It becomes one only through
curate.py, and a patient in the test set never becomes one at all.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORRECTIONS = ROOT / "results" / "corrections"


@dataclass(frozen=True)
class Correction:
    patient: str
    scan: str            # two digits, "02"
    reader: str
    mask: Path
    active_seconds: int
    started_from: str    # "AURORA 0.2.7 (...)", or "empty scan"
    expert_outline_shown: bool
    recorded_at: str

    @property
    def key(self) -> tuple[str, str]:
        return (self.patient, self.scan)


@dataclass
class CuratedCase:
    patient: str
    scan: str
    mask: str                       # file name inside the snapshot folder
    source: str                     # "consensus of 2 readers", "expert annotation (smoke test)", ...
    readers: list[str] = field(default_factory=list)
    pair_dice: float | None = None  # lowest overlap between any two of the readers
    from_empty: int = 0             # how many of the corrections started from an empty scan


def load_corrections(root: Path = CORRECTIONS) -> list[Correction]:
    """Every correction on disk. A record without its mask, or of another kind, is skipped."""
    out = []
    for f in sorted(root.glob("*/*.json")):
        try:
            r = json.loads(f.read_text())
        except json.JSONDecodeError:
            continue
        if not isinstance(r, dict) or r.get("record") != "outline correction":
            continue
        try:
            mask = f.with_name(str(r.get("mask_file", "")))
            if not mask.is_file():
                continue
            start = r.get("started_from")
            out.append(Correction(
                patient=str(r["patient"]), scan=f"{int(r['scan']):02d}", reader=str(r["reader"]), mask=mask,
                active_seconds=int(r["reading_time"]["active_seconds"]),
                started_from=f"{start['model']} {start['version']}" if start else "empty scan",
                expert_outline_shown=bool(r.get("expert_outline_shown")), recorded_at=str(r["recorded_at"])))
        except (KeyError, TypeError, ValueError):
            continue  # a record missing a field this loop needs is not a correction it can use
    return out


def file_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot_id(cases: list[CuratedCase], folder: Path) -> str:
    """A name for exactly this set of labels: the same cases and masks always give the same id."""
    h = hashlib.sha256()
    for c in sorted(cases, key=lambda c: (c.patient, c.scan)):
        h.update(f"{c.patient}_{c.scan}:{file_hash(folder / c.mask)}\n".encode())
    return h.hexdigest()[:12]


def write_manifest(folder: Path, cases: list[CuratedCase], **more) -> dict:
    manifest = {"snapshot": snapshot_id(cases, folder), "cases": [asdict(c) for c in sorted(cases, key=lambda c: (c.patient, c.scan))], **more}
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=1))
    return manifest
