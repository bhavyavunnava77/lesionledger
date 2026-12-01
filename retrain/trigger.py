"""The cadence. Retraining starts on data, not on the calendar.

A run is due only when enough new curated scans, from enough different patients, have
arrived since the labels the last trained version used, and the last run is not too
recent. Retraining every week on three corrections is training on noise.

  python -m retrain.trigger results/curated/<snapshot>      (is a run due for this set of labels?)
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from .config import MIN_DAYS_BETWEEN_RUNS, MIN_NEW_PATIENTS, MIN_NEW_SCANS
from .registry import last_trained, load


def due(manifest: dict, registry: dict, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    if "smoke" in manifest.get("kind", "").lower():
        return {"due": False, "why": "this is a smoke-test label set, not reader corrections"}
    last = last_trained(registry, manifest.get("reader") if manifest.get("scope") == "reader" else None)
    seen = set(last.get("trained_on_scans", [])) if last else set()
    new = [c for c in manifest["cases"] if f"{c['patient']}_{c['scan']}" not in seen]
    patients = {c["patient"] for c in new}
    if len(new) < MIN_NEW_SCANS:
        return {"due": False, "why": f"{len(new)} new curated scans; a run needs {MIN_NEW_SCANS}", "new_scans": len(new), "new_patients": len(patients)}
    if len(patients) < MIN_NEW_PATIENTS:
        return {"due": False, "why": f"the new scans come from {len(patients)} patients; a run needs {MIN_NEW_PATIENTS}", "new_scans": len(new), "new_patients": len(patients)}
    if last:
        days = (now - datetime.strptime(last["added"], "%Y-%m-%d %H:%M UTC").replace(tzinfo=timezone.utc)).days
        if days < MIN_DAYS_BETWEEN_RUNS:
            return {"due": False, "why": f"the last run was {days} days ago; at most one every {MIN_DAYS_BETWEEN_RUNS}", "new_scans": len(new), "new_patients": len(patients)}
    return {"due": True, "why": f"{len(new)} new curated scans from {len(patients)} patients", "new_scans": len(new), "new_patients": len(patients)}


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    print(json.dumps(due(json.loads((folder / "manifest.json").read_text()), load()), indent=1))
