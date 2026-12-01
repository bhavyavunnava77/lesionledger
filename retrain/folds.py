"""Folds for cross-fitting: which training patients each fold leaves out.

A patient's fold is fixed by a hash of the patient's id, like the test set (testset.py), so it
never depends on file order or on who asks; patients are dealt in hash order so the folds differ
in size by at most one. All scans of a patient go to the same fold. Test patients are never in a
fold: no fold trains on them, every fold outlines them.

  python -m retrain.folds        the folds of the model batch's patients
"""
from __future__ import annotations

import hashlib
import json

from .contract import ROOT
from .testset import is_test

FOLDS = 4
FOLD_SALT = "lesionledger-folds-v1"


def assign(patients, k: int = FOLDS) -> dict[str, int]:
    train = sorted({p for p in patients if not is_test(p)}, key=lambda p: hashlib.sha256(f"{FOLD_SALT}:{p}".encode()).hexdigest())
    return {p: i % k for i, p in enumerate(train)}


def plan(scans: list[str], k: int = FOLDS) -> list[dict]:
    """For each fold: the patients it trains on, and the scans it outlines (its own left-out
    patients' scans, and every test patient's)."""
    patients = sorted({s.rsplit("_", 1)[0] for s in scans})
    fold = assign(patients, k)
    test = [s for s in scans if is_test(s.rsplit("_", 1)[0])]
    return [{"fold": f,
             "train": sorted(p for p, g in fold.items() if g != f),
             "left_out": sorted(p for p, g in fold.items() if g == f),
             "predict": sorted([s for s in scans if fold.get(s.rsplit("_", 1)[0]) == f] + test)} for f in range(k)]


if __name__ == "__main__":
    sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
    scans = [f"{c['patient']}_{t:02d}" for c in sel["chosen"] for t in range(1, c["scans"] + 1)]
    print(json.dumps([{**f, "predict": len(f["predict"])} for f in plan(scans)], indent=1))
