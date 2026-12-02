"""The model registry: every model the app may show, where it came from, and its status.

A version is pinned by three things, so it can be rebuilt and so two versions can be told
apart: the base weights it started from, the snapshot of curated labels it was trained on,
and the code. A version is a candidate until the gate passes and a person promotes it; it
then runs in shadow beside the current one before it replaces it. Nothing here promotes
anything by itself.

  python -m retrain.registry            (prints retrain/registry.json)
"""
from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from .contract import ROOT

REGISTRY = ROOT / "retrain" / "registry.json"
STATUSES = ["published", "candidate", "shadow", "released", "rejected", "smoke test"]


def load(path: Path = REGISTRY) -> dict:
    return json.loads(path.read_text()) if path.exists() else {"versions": []}


def code_version() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return "unknown"


def add(version: dict, path: Path = REGISTRY) -> dict:
    """Add a version. A trained version must name its base, its label snapshot and its job."""
    if version.get("status") not in STATUSES:
        raise ValueError(f"status must be one of {STATUSES}")
    if version["status"] != "published":
        for need in ("base", "data_snapshot", "job"):
            if not version.get(need):
                raise ValueError(f"a trained version must name its {need}")
    reg = load(path)
    if any(v["id"] == version["id"] for v in reg["versions"]):
        raise ValueError(f"{version['id']} is already in the registry")
    reg["versions"].append({"code": code_version(), "added": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), **version})
    path.write_text(json.dumps(reg, indent=1))
    return reg


def promote(version_id: str, to: str, gate_report: dict | None, by: str, path: Path = REGISTRY) -> dict:
    """Move a version on. Only a version whose gate passed may go to shadow or be released, and a person signs for it."""
    reg = load(path)
    v = next((v for v in reg["versions"] if v["id"] == version_id), None)
    if v is None:
        raise ValueError(f"unknown version {version_id}")
    if to in ("shadow", "released"):
        if not gate_report or not gate_report.get("passed"):
            raise ValueError("the gate has not passed for this version")
        if to == "released" and v["status"] != "shadow":
            raise ValueError("a version runs in shadow before it is released")
        if not by.strip():
            raise ValueError("a person must sign for a promotion")
    v.update({"status": to, "gate": gate_report, "promoted_by": by, "promoted": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")})
    path.write_text(json.dumps(reg, indent=1))
    return reg


def rescore(version_id: str, gate_report: dict, path: Path = REGISTRY) -> bool:
    """Replace a CANDIDATE's recorded gate answer after it was scored again (the scoring code or its
    labels changed), and say when. A version a person has already promoted keeps the gate answer
    they signed for: it is never rewritten here. Returns whether anything changed."""
    reg = load(path)
    v = next((v for v in reg["versions"] if v["id"] == version_id), None)
    if v is None or v["status"] != "candidate" or v.get("gate") == gate_report:
        return False
    v.update({"gate": gate_report, "gate_rescored": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")})
    path.write_text(json.dumps(reg, indent=1))
    return True


def last_trained(reg: dict, reader: str | None = None) -> dict | None:
    """The last trained version of the shared model (reader None) or of one reader's model."""
    trained = [v for v in reg["versions"] if v["status"] not in ("published", "smoke test") and v.get("reader") == reader]
    return trained[-1] if trained else None


if __name__ == "__main__":
    print(json.dumps(load(), indent=1))
