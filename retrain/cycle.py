"""The cycle: one pass of the whole loop. Run it on a cadence; it decides by rules, never by date.

  python -m retrain.cycle                      look, decide, write the record (starts nothing)
  python -m retrain.cycle --stand-in           also count the collection's expert annotation as one reader
  python -m retrain.cycle --launch             start training for a set that is due (one run at a time)
  python -m retrain.cycle --register           enter a finished, scored run in the registry as a candidate

Each pass, in order:
  1. Labels. The shared set: corrections two readers agree on (curate.py). One set per reader:
     that reader's own corrections, for that reader's own curated model. Until a radiologist has
     used the trainer, --stand-in adds the collection's expert annotation as one reader, labelled
     a stand-in wherever it goes.
  2. Due? For each set, the cadence rule (trigger.py): enough new scans from enough patients, and
     not within a month of that set's last run.
  3. Train (--launch). The cross-fitted curated model for one due set (launch_crossfit.sh). The
     account runs four training machines, which one run fills, so other due sets wait a pass.
  4. Collect. When a run has finished: its outlines come home (collect_crossfit.py), the mixture's
     rows are rebuilt with the curated model as one more expert, and the router is refitted. The
     router costs seconds on a CPU, so it is refitted on every pass that has new labels.
  5. Gate. The curated model and the mixture are each held against the best published model on
     patients they never saw, by lesion size, with the beyond-chance rule (gate.py). The frozen
     test patients are reported apart; they are too few to decide alone.
  6. Record. reviews/cycle-<date>-<time>.json (one per pass) and cycle-latest.json. With --register, the run enters the
     registry as a candidate for its reader. Nothing is ever promoted here: a person does that.

Every reader gets their own curated model and their own router; everyone shares the published
experts. A reader's model is judged against the published model on that reader's own labels for
patients it never trained on. It is the reader's tool, not their second opinion: it agrees with
them by construction, so the app never shows it as an independent reader.

Many readers. Every radiologist who corrects outlines gets their own curated model, their own router
and their own cadence; all of them share the published experts. Each reader's run, outlines and
scores live in their own workspace (readers.py), and each is scored only against their own outlines.
One run fills the account's four training machines, so a pass starts at most one run, from a queue
of the readers who are due: a reader with no curated model yet goes first, then the one with the
most new scans waiting, then by name (so the order never depends on file order).

The schedule: a daily check is cheap (it only looks), and training is limited to once a month per
set by the cadence rule. On AWS: EventBridge Scheduler, cron(0 13 * * ? *), running
python -m retrain.cycle --launch --register. Not set up in any account: a rule that can start GPU
jobs is switched on by the account's owner.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from . import collect_crossfit, mixture
from .config import MIN_DAYS_BETWEEN_RUNS, MIN_NEW_PATIENTS, MIN_NEW_SCANS, SIZE_BANDS
from .contract import ROOT, load_corrections
from .curate import SYNTHETIC, TEST_READER, curate, expert_as_reader, reader_set
from .gate import decide
from .readers import Workspace, reading_time, slug
from .registry import add, load as load_registry
from .testset import is_test
from .trigger import due

REVIEWS = ROOT / "retrain" / "reviews"
CURATED = ROOT / "results" / "curated"
BATCH = ROOT / "results" / "batch"


def label_sets(stand_in: bool, corrections: list | None = None) -> list[dict]:
    """The shared set and one set per reader. Each carries where its labels are (label_of) and the
    reader's outlines of test patients (test_labels), which are scored on and never trained on."""
    corrections = load_corrections() if corrections is None else corrections
    sets = []
    shared = curate(corrections, CURATED)
    sets.append({"scope": "shared", "reader": None, **shared, "test_labels": {}, "reading_time": reading_time([])})
    for reader in sorted({c.reader for c in corrections if not SYNTHETIC.match(c.reader) and not TEST_READER.match(c.reader)}):
        mine = [c for c in corrections if c.reader == reader]
        latest_test = {}
        for c in sorted(mine, key=lambda c: c.recorded_at):
            if is_test(c.patient):
                latest_test[f"{c.patient}_{c.scan}"] = c.mask
        sets.append({"scope": "reader", **reader_set(corrections, reader, CURATED), "test_labels": latest_test, "reading_time": reading_time(mine)})
    if stand_in:
        sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
        scans = [f"{c['patient']}_{t:02d}" for c in sel["chosen"] for t in range(1, c["scans"] + 1)]
        seg = ROOT / "data/raw/seg"
        sets.append({"scope": "reader", **expert_as_reader(scans, seg, CURATED),
                     "test_labels": {s: seg / f"{s}-seg.nii.gz" for s in scans if is_test(s.rsplit("_", 1)[0])}, "reading_time": reading_time([])})
    return sets


def label_paths(s: dict) -> dict[str, Path]:
    """Scan -> the reader's outline of it: their training labels and their test-patient outlines."""
    folder = Path(s["folder"])
    out = {f"{c['patient']}_{c['scan']}": folder / c["mask"] for c in s["cases"]}
    out.update({k: Path(v) for k, v in s.get("test_labels", {}).items()})
    return out


def run_state(ws: Workspace, registry: dict, status=None) -> dict:
    """This reader's latest cross-fit run: its jobs, their states, whether its outlines are home, and
    whether it has been scored and registered. A run already collected needs no call to AWS (its jobs
    had all completed when it was collected). When AWS cannot be asked, the run's state is "unknown":
    a pass then neither waits on it as if running nor starts anything new."""
    status = status or collect_crossfit.status
    jobs = collect_crossfit.latest_run(collect_crossfit.LEDGER.read_text() if collect_crossfit.LEDGER.exists() else "", ws.slug)
    if not jobs:
        return {"exists": False}
    names = {j for _, j, _, _ in jobs}
    rec = ws.curated / "collected.json"
    collected = rec.exists() and {f["job"] for f in json.loads(rec.read_text())["folds"].values()} == names
    states = {j: "Completed" for j in names} if collected else {j: status(j) for j in names}
    registered = any(v.get("job") == ",".join(sorted(states)) for v in registry["versions"])
    unknown = [j for j, s in states.items() if not s]
    return {"exists": True, "set": jobs[0][3], "jobs": states, "collected": collected, "registered": registered, "unknown": unknown,
            "finished": not unknown and all(s == "Completed" for s in states.values()), "failed": [j for j, s in states.items() if s in ("Failed", "Stopped")]}


def in_flight(state: dict) -> bool:
    return bool(state.get("exists") and not state.get("finished") and not state.get("failed") and not state.get("unknown"))


def actions(s: dict, state: dict) -> list[str]:
    """What this pass does for one reader's set, launch aside (the queue decides that). Pure."""
    out = []
    if state.get("unknown"):
        return ["cannot reach AWS: the run's state is unknown (sign in again with aws login)"]
    if state.get("exists") and state.get("failed"):
        out.append("report the failed run")
    if state.get("exists") and state.get("finished") and not state.get("collected"):
        out += ["collect", "rebuild the mixture", "gate"]
    elif state.get("exists") and state.get("finished") and not state.get("registered"):
        out.append("gate")
    if in_flight(state):
        out.append("wait for the run")
    return out


def queue(entries: list[dict], versions_by_slug: dict[str, int]) -> list[str]:
    """The sets that may start a run, in order. A set is waiting when it is due and its own latest run
    is not in flight and not just finished (that run is collected and registered first; then its set
    is due no longer). Readers with no curated model yet go first, then the most new scans, then name."""
    waiting = []
    for e in entries:
        st, name = e["state"], Path(e["set"]["folder"]).name
        just_ran = st.get("exists") and st.get("set") == name and not st.get("failed")
        if e["set"]["due"]["due"] and not in_flight(st) and not just_ran:
            waiting.append(e)
    waiting.sort(key=lambda e: (versions_by_slug.get(e["slug"], 0) > 0, -e["set"]["due"].get("new_scans", 0), e["slug"]))
    return [Path(e["set"]["folder"]).name for e in waiting]


def plan_pass(entries: list[dict], versions_by_slug: dict[str, int]) -> dict:
    """Per reader: what to do; and which one set, if any, starts a run. The account's four machines
    hold one run, so nothing starts while any reader's run is in flight."""
    per = {e["slug"]: actions(e["set"], e["state"]) for e in entries}
    q = queue(entries, versions_by_slug)
    busy = any(in_flight(e["state"]) or e["state"].get("unknown") for e in entries)  # never start blind
    return {"per_reader": per, "queue": q, "launch": None if busy or not q else q[0]}


def gate_inputs(table: list[dict], key: str, extra_per_scan: float, scans: int) -> dict:
    """A method's result in the gate's own shape (gate.score), from the mixture's lesion table."""
    bands = {name: {"found": 0, "lesions": 0} for name, _, _ in SIZE_BANDS}
    for r in table:
        b = next(n for n, lo, hi in SIZE_BANDS if lo <= r["diameter_mm"] < hi)
        bands[b]["lesions"] += 1
        bands[b]["found"] += bool(r["outlined_by"][key])
    return {"scans": scans, "bands": bands, "extra_marks_per_scan": extra_per_scan}


BASE = "nnunet24"     # the published model the curated model is fine-tuned from
BEST = "qtim"         # the published model that outlined the most hard calls in the batch


def gate_all(rep: dict) -> dict:
    """The curated model against the model it was fine-tuned from (did the readers' corrections make it
    better?) and against the best published model (is it the best thing to show?); the mixture against
    the best published model. Each on every patient (each outlined by a version that never saw it),
    and on the frozen test patients alone."""
    pairs = [(mixture.CURATED, BASE), (mixture.CURATED, BEST), ("mixture", BEST)]
    return {f"{key} against {against}": _gate(rep, key, against) for key, against in pairs if key in rep["methods"]}


def _gate(rep: dict, key: str, against: str) -> dict:
    table = rep["lesions"]
    m, c = rep["methods"][key], rep["methods"][against]
    target_upper = SIZE_BANDS[0][2]  # the gate's target band: under 5 mm
    paired = [(r["scan"].rsplit("_", 1)[0], r["outlined_by"][key], r["outlined_by"][against]) for r in table if r["diameter_mm"] < target_upper]
    test = [r for r in table if is_test(r["scan"].rsplit("_", 1)[0])]
    test_scans = len({r["scan"] for r in test})
    return {
        "candidate": m["name"], "against": c["name"],
        "every_patient_never_seen": decide(gate_inputs(table, against, c["extra_marks_per_scan"], rep["scans"]),
                                           gate_inputs(table, key, m["extra_marks_per_scan"], rep["scans"]), paired),
        "frozen_test_patients": {"scans": test_scans, **decide(gate_inputs(test, against, c["extra_marks_per_scan"], test_scans),
                                                               gate_inputs(test, key, m["extra_marks_per_scan"], test_scans))},
    }


def rebuild_and_score(ws: Workspace, s: dict) -> dict:
    """The reader's own scans (training and test patients), every expert including their curated model,
    scored against their own outlines. The regions are rebuilt only when the labels or the experts
    changed since they were last built (reading every mask takes minutes; scoring takes seconds)."""
    reg = {p["id"]: p for p in json.loads((ROOT / "docs/registry.json").read_text())["patients"]}
    labels = label_paths(s)
    scans = sorted(labels)
    experts = mixture.experts_available(BATCH, ws.curated)
    curated_stamp = (ws.curated / "collected.json").stat().st_mtime if (ws.curated / "collected.json").exists() else None
    key = {"label_snapshot": s.get("snapshot"), "experts": list(experts), "curated_collected": curated_stamp, "scans": scans}
    cached = json.loads(ws.rows.read_text()) if ws.rows.exists() else {}
    if cached.get("built_for") == key:
        rows = cached
    else:
        rows = mixture.build_rows_for(scans, labels.__getitem__, mixture.published_path(BATCH, ws.curated), experts, reg,
                                      f"{s.get('reader') or 'shared consensus'}'s own outlines")
        rows["built_for"] = key
        ws.root.mkdir(parents=True, exist_ok=True)
        ws.rows.write_text(json.dumps(rows))
    return mixture.evaluate(rows, mixture.lesion_table(sorted(rows["scans"]), labels.__getitem__))


def score_reader(ws: Workspace, s: dict, state: dict, register: bool, registry: dict) -> dict:
    rep = rebuild_and_score(ws, s)
    ws.report.write_text(json.dumps({k: v for k, v in rep.items() if k != "lesions"}, indent=1))
    gates = gate_all(rep)
    (ws.root / "gate.json").write_text(json.dumps({"scored": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "gates": gates}, indent=1))
    ws.router.parent.mkdir(parents=True, exist_ok=True)
    ws.router.write_text(json.dumps({"reader": s.get("reader"), "status": "fitted on this reader's own outlines; for this reader's mixture only",
                                     **rep["router_fitted_on_every_patient"]}, indent=1))
    out = {"scores": {k: {"name": m["name"], "hard_calls": {b: {kk: v[kk] for kk in ("outlined", "of", "ci95_by_patient")} for b, v in m["hard_calls"].items()},
                          "extra_marks_per_scan": m["extra_marks_per_scan"]} for k, m in rep["methods"].items()},
           "minus_qtim_on_hard_calls": rep["minus_qtim_on_hard_calls"], "differences_on_hard_calls": rep["differences_on_hard_calls"], "gate": gates, "router": str(ws.router.relative_to(ROOT)),
           "left_out": json.loads(ws.rows.read_text())["left_out"], "done": ["scored and gated"]}
    if register and state.get("exists") and (ws.curated / "collected.json").exists():
        col = json.loads((ws.curated / "collected.json").read_text())
        vid = f"curated-{ws.slug}-{col['label_snapshot']}"
        if not any(v["id"] == vid for v in registry["versions"]):
            manifest = json.loads((CURATED / state["set"] / "manifest.json").read_text())
            add({"id": vid, "status": "candidate", "reader": s.get("reader"), "kind": "curated model, cross-fitted: one fold per held-out group, the folds vote on test patients",
                 "base": "MIC-DKFZ/nnUNet_brats2024-met", "data_snapshot": col["label_snapshot"], "job": ",".join(sorted(state["jobs"])),
                 "trained_on_scans": [f"{c['patient']}_{c['scan']}" for c in manifest["cases"]], "label_kind": manifest.get("kind"),
                 "gate": {k: v for k, v in out["gate"].items() if k.startswith(mixture.CURATED)}, "folds": col["folds"]})
            out["done"].append(f"registered {vid} as a candidate")
    return out


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--stand-in", action="store_true")
    a.add_argument("--launch", action="store_true")
    a.add_argument("--register", action="store_true")
    a.add_argument("--rescore", action="store_true", help="score and gate each reader's latest finished run again (records rewritten, registry not)")
    x = a.parse_args()
    now = datetime.now(timezone.utc)
    sets = label_sets(x.stand_in)
    registry = load_registry()
    entries = []
    for s in sets:
        s["due"] = due(s, registry, now)
        ws = Workspace(s.get("reader"))
        entries.append({"slug": ws.slug, "ws": ws, "set": s, "state": run_state(ws, registry)})
    versions = {}
    for v in registry["versions"]:
        if v["status"] not in ("published", "smoke test"):
            versions[slug(v.get("reader"))] = versions.get(slug(v.get("reader")), 0) + 1
    plan = plan_pass(entries, versions)
    record = {"when": now.strftime("%Y-%m-%d %H:%M UTC"), "stand_in": x.stand_in, "queue": plan["queue"], "launch": plan["launch"],
              "cadence": {"min_new_scans": MIN_NEW_SCANS, "min_new_patients": MIN_NEW_PATIENTS, "min_days_between_runs": MIN_DAYS_BETWEEN_RUNS}, "readers": []}
    bucket = (ROOT / "scripts/aws/.bucket").read_text().strip() if (ROOT / "scripts/aws/.bucket").exists() else ""
    for e in entries:
        s, ws, state = e["set"], e["ws"], e["state"]
        todo = plan["per_reader"][e["slug"]]
        if x.rescore and state.get("finished") and state.get("collected") and "gate" not in todo:
            todo = todo + ["gate"]
        r = {"reader": s.get("reader"), "workspace": str(ws.root.relative_to(ROOT)), "scope": s["scope"], "set": Path(s["folder"]).name,
             "scans": len(s["cases"]), "patients": len({c["patient"] for c in s["cases"]}), "test_scans": len(s.get("test_labels", {})),
             "reading_time": s["reading_time"], "due": s["due"], "run": state, "actions": todo, "done": []}
        if "collect" in todo:
            jobs = collect_crossfit.latest_run(collect_crossfit.LEDGER.read_text(), ws.slug)
            folders = {f: collect_crossfit.fetch(j, bucket) for f, j, _, _ in jobs}
            runs = {f: {**json.loads((folders[f] / "run.json").read_text()), "job": j} for f, j, _, _ in jobs}
            r["collected"] = {k: v for k, v in collect_crossfit.collect(runs, folders, ws.curated).items() if k != "source"}
            r["done"].append("collected")
            state = {**state, "collected": True}
        if "gate" in todo:
            got = score_reader(ws, s, state, x.register, registry)
            r["done"] += got.pop("done")
            r.update(got)
        record["readers"].append(r)
    if x.launch and plan["launch"]:
        res = subprocess.run(["bash", str(ROOT / "retrain/launch_crossfit.sh"), str(CURATED / plan["launch"])], capture_output=True, text=True, cwd=ROOT)
        record["launched"] = res.stdout.strip() if res.returncode == 0 else f"launch failed: {res.stderr.strip()[:400]}"
    REVIEWS.mkdir(parents=True, exist_ok=True)
    text = json.dumps(record, indent=1, default=str)
    (REVIEWS / f"cycle-{now.strftime('%Y-%m-%d-%H%M')}.json").write_text(text)  # one record per pass, never overwritten
    (REVIEWS / "cycle-latest.json").write_text(text)
    print(json.dumps({"queue": record["queue"], "launch": record["launch"],
                      "readers": [{k: r[k] for k in ("reader", "scans", "due", "actions", "done")} for r in record["readers"]]}, indent=1, default=str))


if __name__ == "__main__":
    main()
