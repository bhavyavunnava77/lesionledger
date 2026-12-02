"""The frozen test set: patients set aside for good.

A patient is in the test set or not by a fixed rule on the patient's id, so the answer
never depends on when the question is asked, on which scans exist, or on who is asking.
All scans of a patient go together: a model that trained on scan 1 has seen the anatomy
of scan 2. Curation leaves test patients out of every label set and checks the finished set
once more (refuse_leak); the cross-fit job refuses to outline a patient it trained on.

  python -m retrain.testset                (which of the demo patients are test patients)
"""
from __future__ import annotations

import hashlib
import json
import sys

from .config import TEST_SALT, TEST_SHARE
from .contract import ROOT


def is_test(patient: str) -> bool:
    return int(hashlib.sha256(f"{TEST_SALT}:{patient}".encode()).hexdigest(), 16) % TEST_SHARE == 0


def split(patients) -> tuple[list[str], list[str]]:
    patients = sorted(set(patients))
    return [p for p in patients if not is_test(p)], [p for p in patients if is_test(p)]


def refuse_leak(train_patients, where: str) -> None:
    leaked = sorted(p for p in set(train_patients) if is_test(p))
    if leaked:
        sys.exit(f"{where}: test patients may never be trained on: {', '.join(leaked)}")


if __name__ == "__main__":
    ids = sorted(p.name for p in (ROOT / "webdata" / "ucsd").iterdir() if p.is_dir())
    train, test = split(ids)
    print(json.dumps({"rule": f"sha256('{TEST_SALT}:<patient>') mod {TEST_SHARE} == 0", "train": train, "test": test}, indent=1))
