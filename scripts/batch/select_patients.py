"""Choose the batch of patients the research models are compared on, by a stated rule.

The question LesionLedger is about is a small focus outlined on today's scan: is it new? The
batch is the patients where that question is hardest and matters most, chosen by rule from the
whole collection so the choice can be checked and repeated, never by eye.

Every consecutive pair of scans of every patient is scored from the registry (built from the
expert annotations of all 300 patients, docs/registry.json; no images are needed):

  A pair qualifies when one to three lesions under 10 mm are first outlined, or outlined again
  after a gap. One to three, because that is the call that decides: a single new small focus can
  change treatment (radiosurgery to one site, or progression), while dozens at once are plain
  progression and a large number "outlined again" is more likely the annotation flickering than
  a clinical question.
  Its score adds, once each:
    3  a lesion first outlined under 5 mm            (at the limit of what the scan resolves)
    2  a lesion first outlined from 5 to under 10 mm
    2  a lesion outlined again after a gap, under 10 mm  (a known site, not a new one)
    1  the field strength rose between the two scans (a focus may be newly visible, not new)
    1  radiation was given between them              (treatment effect or recurrence)
    1  the total annotated volume fell               ("improved overall" with one new focus)
  A patient's score is their best pair's; ties go to the patient with more qualifying pairs,
  then to a fixed hash of the patient id (so the order never depends on file order).

The five demo patients are left out: the models have already been run on them.

  python -m scripts.batch.select_patients [--n 20]   writes docs/batch_selection.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SMALL_MM, LIMIT_MM = 5.0, 10.0
MAX_FOCI = 3                    # one to three small foci in a pair: the hard, consequential call
DEMO = {"BMETS0099", "BMETS0105", "BMETS0224", "BMETS0232", "BMETS0245"}
RULE_VERSION = "batch-selection-v2"


@dataclass
class Pair:
    prior: int                      # scan index, 0-based
    current: int
    first_under_5: int = 0
    first_5_to_10: int = 0
    again_under_10: int = 0
    field_rose: bool = False
    radiation_between: bool = False
    volume_fell: bool = False
    reasons: list[str] = field(default_factory=list)

    @property
    def small_foci(self) -> int:
        return self.first_under_5 + self.first_5_to_10 + self.again_under_10

    @property
    def qualifies(self) -> bool:
        return 1 <= self.small_foci <= MAX_FOCI

    @property
    def score(self) -> int:
        if not self.qualifies:
            return 0
        return (3 * bool(self.first_under_5) + 2 * bool(self.first_5_to_10) + 2 * bool(self.again_under_10)
                + self.field_rose + self.radiation_between + self.volume_fell)


def pairs_of(p: dict) -> list[Pair]:
    """Every consecutive pair of one patient's scans, scored."""
    out = []
    d = [t["d"] for t in p["tracks"]]
    v = [t["v"] for t in p["tracks"]]
    for i in range(1, p["scans"]):
        pr = Pair(i - 1, i)
        for track in d:
            if track[i] is None or track[i - 1] is not None:
                continue
            seen_before = any(x is not None for x in track[: i - 1])
            size = track[i]
            if seen_before and size < LIMIT_MM:
                pr.again_under_10 += 1
            elif not seen_before and size < SMALL_MM:
                pr.first_under_5 += 1
            elif not seen_before and size < LIMIT_MM:
                pr.first_5_to_10 += 1
        f0, f1 = p["field"][i - 1], p["field"][i]
        pr.field_rose = f0 is not None and f1 is not None and f1 > f0
        pr.radiation_between = bool(p["radiation"][i])
        total = lambda k: sum(x[k] or 0.0 for x in v)  # noqa: E731
        pr.volume_fell = total(i) < total(i - 1)
        for flag, word in ((pr.first_under_5, f"{pr.first_under_5} first outlined under 5 mm"), (pr.first_5_to_10, f"{pr.first_5_to_10} first outlined 5 to under 10 mm"),
                           (pr.again_under_10, f"{pr.again_under_10} outlined again under 10 mm"), (pr.field_rose, f"field {f0} T to {f1} T"),
                           (pr.radiation_between, "radiation in between"), (pr.volume_fell, "total volume fell")):
            if flag:
                pr.reasons.append(word)
        out.append(pr)
    return out


def tiebreak(pid: str) -> str:
    return hashlib.sha256(f"{RULE_VERSION}:{pid}".encode()).hexdigest()


def select(registry: dict, n: int) -> dict:
    ranked = []
    for p in registry["patients"]:
        if p["id"] in DEMO:
            continue
        prs = pairs_of(p)
        best = max(prs, key=lambda x: x.score, default=None)
        qualifying = [x for x in prs if x.qualifies]
        if not best or not best.qualifies:
            continue
        ranked.append((-best.score, -len(qualifying), tiebreak(p["id"]), p, best, qualifying))
    ranked.sort(key=lambda r: r[:3])
    chosen = [{
        "patient": p["id"], "primary": p["primary"], "scans": p["scans"], "score": best.score,
        "best_pair": {"prior": f"{best.prior + 1:02d}", "current": f"{best.current + 1:02d}", "why": best.reasons},
        "qualifying_pairs": len(qualifying),
    } for _, _, _, p, best, qualifying in ranked[:n]]
    return {
        "rule": RULE_VERSION, "doc": "scripts/batch/select_patients.py", "from": "docs/registry.json (expert annotations of all 300 patients)",
        "eligible_patients": len(ranked), "chosen": chosen, "scans": sum(c["scans"] for c in chosen),
        "left_out": sorted(DEMO),
    }


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--n", type=int, default=20)
    x = a.parse_args()
    reg = json.loads((ROOT / "docs/registry.json").read_text())
    sel = select(reg, x.n)
    (ROOT / "docs/batch_selection.json").write_text(json.dumps(sel, indent=1))
    print(json.dumps({"eligible": sel["eligible_patients"], "chosen": len(sel["chosen"]), "scans": sel["scans"],
                      "scores": [c["score"] for c in sel["chosen"]]}, indent=1))
