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
     rows are rebuilt with the curated model as one more expert, and the reader's router is
     refitted. The router costs seconds on a CPU; it is refitted whenever a run is collected, and
     on demand with --rescore.
  5. Vet and gate. The curated model is scored twice: as trained, and vetted, with the marks it
     makes alone held back as questions for the reader (vetting.py). Each, and the mixture, is held
     against the published models on patients they never saw, by lesion size, with the
     beyond-chance rule (gate.py). The frozen test patients are reported apart; they are too few
     to decide alone.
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
from .config import MAX_LAUNCHES_PER_WINDOW, MIN_DAYS_BETWEEN_RUNS, MIN_NEW_PATIENTS, MIN_NEW_SCANS, SIZE_BANDS
from .contract import ROOT, load_corrections
from .curate import STAND_IN_READER, SYNTHETIC, TEST_READER, curate, expert_as_reader, reader_set, set_aside_reason
from .gate import decide
from .readers import Workspace, collisions, reading_time, slug
from .registry import add, load as load_registry, rescore
from .testset import is_test
from .trigger import due
from .vetting import second_look

ROWS_VERSION = 2  # raise when what build_rows_for writes changes, so cached rows are rebuilt
REVIEWS = ROOT / "retrain" / "reviews"
CURATED = ROOT / "results" / "curated"
BATCH = ROOT / "results" / "batch"


def label_sets(stand_in: bool, corrections: list | None = None, curated: Path = CURATED) -> tuple[list[dict], dict[str, list[str]]]:
    """The shared set and one set per reader, and the reader labels refused this pass. Each set
    carries the reader's outlines of test patients (test_labels), which are scored on and never
    trained on; they pass the same rule as a training label (curate.set_aside_reason), so a save
    of a model's untouched outline can never become the reference that model is scored against.
    Refused: labels that would share one workspace (readers.collisions). Their owners must pick
    distinct labels before either gets a model."""
    corrections = load_corrections() if corrections is None else corrections
    sets = []
    shared = curate(corrections, curated)
    sets.append({"scope": "shared", "reader": None, **shared, "test_labels": {}, "reading_time": reading_time([])})
    readers = sorted({c.reader for c in corrections if not SYNTHETIC.match(c.reader) and not TEST_READER.match(c.reader)})
    refused = collisions(readers + ([STAND_IN_READER] if stand_in else []))
    blocked = {r for names in refused.values() for r in names}
    for reader in readers:
        if reader in blocked:
            continue
        mine = [c for c in corrections if c.reader == reader]
        latest_test = {}
        for c in sorted(mine, key=lambda c: c.recorded_at):
            if is_test(c.patient) and set_aside_reason(c) is None:
                latest_test[f"{c.patient}_{c.scan}"] = c.mask
        sets.append({"scope": "reader", **reader_set(corrections, reader, curated), "test_labels": latest_test, "reading_time": reading_time(mine)})
    if stand_in:
        sel = json.loads((ROOT / "docs/batch_selection.json").read_text())
        scans = [f"{c['patient']}_{t:02d}" for c in sel["chosen"] for t in range(1, c["scans"] + 1)]
        seg = ROOT / "data/raw/seg"
        sets.append({"scope": "reader", **expert_as_reader(scans, seg, curated),
                     "test_labels": {s: seg / f"{s}-seg.nii.gz" for s in scans if is_test(s.rsplit("_", 1)[0])}, "reading_time": reading_time([])})
    return sets, refused


def label_paths(s: dict) -> dict[str, Path]:
    """Scan -> the reader's outline of it: their training labels and their test-patient outlines."""
    folder = Path(s["folder"])
    out = {f"{c['patient']}_{c['scan']}": folder / c["mask"] for c in s["cases"]}
    out.update({k: Path(v) for k, v in s.get("test_labels", {}).items()})
    return out


BUSY = ("InProgress", "Stopping")


def run_state(ws: Workspace, registry: dict, status=None) -> dict:
    """This reader's latest cross-fit run: its jobs, their states, whether its outlines are home,
    whether it has been scored and registered, and when this reader's runs were launched.
    A run already collected needs no call to AWS (its jobs had completed when it was collected).
    When AWS cannot be asked, the state is "unknown": a pass then neither waits on the run as if
    it were running nor starts anything new."""
    ask = status or collect_crossfit.status
    known: dict[str, str] = {}

    def state(job: str) -> str:
        if job not in known:
            known[job] = ask(job)
        return known[job]

    text = collect_crossfit.LEDGER.read_text() if collect_crossfit.LEDGER.exists() else ""
    cands = collect_crossfit.candidates(text, ws.slug)
    if not cands:
        return {"exists": False}
    rec = ws.curated / "collected.json"
    home = {int(f): v["job"] for f, v in json.loads(rec.read_text())["folds"].items()} if rec.exists() else {}
    collected = set(home) == set(cands) and all(home[f] in {j for _, j, _, _ in cands[f]} for f in cands)
    if collected:
        states, in_use = {j: "Completed" for j in home.values()}, False
    else:
        states = {j: state(j) for _, j, _, _ in collect_crossfit.latest_run(text, ws.slug, state)}
        # A superseded job of the same launch can still hold a machine.
        in_use = any(state(j) in BUSY for jobs in cands.values() for _, j, _, _ in jobs)
    registered = any(v.get("job") == ",".join(sorted(states)) for v in registry["versions"])
    unknown = [j for j, s in states.items() if not s]
    return {"exists": True, "set": next(iter(cands.values()))[-1][3], "jobs": states, "collected": collected, "registered": registered,
            "unknown": unknown, "machines_in_use": in_use, "launched": collect_crossfit.launches(text, ws.slug),
            "finished": not unknown and all(s == "Completed" for s in states.values()),
            "failed": [j for j, s in states.items() if s in ("Failed", "Stopped")]}


def in_flight(state: dict) -> bool:
    """A run that holds, or is about to hold, training machines. One failed fold beside three still
    running is in flight: the machines are in use."""
    if not state.get("exists") or state.get("unknown"):
        return False
    return bool(state.get("machines_in_use") or (not state.get("finished") and not state.get("failed")))


def recent_launches(state: dict, now: datetime) -> int:
    """This reader's launches within the cadence window (the ledger's time stamps are UTC)."""
    n = 0
    for stamp in state.get("launched", []):
        try:
            when = datetime.strptime(stamp, "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        n += (now - when).days < MIN_DAYS_BETWEEN_RUNS
    return n


def may_launch(e: dict, now: datetime) -> tuple[bool, str | None]:
    """May this reader's due set start a run in this pass? (answer, the reason when the answer is no
    and a person should know it)."""
    st = e["state"]
    if not e["set"]["due"]["due"] or in_flight(st) or st.get("unknown"):
        return False, None
    if st.get("exists") and st.get("finished") and not st.get("registered"):
        # A run that has finished is collected, scored and registered first. Its registration starts
        # the reader's month (trigger.py), so one more correction cannot start a second run at once.
        return False, None
    if recent_launches(st, now) >= MAX_LAUNCHES_PER_WINDOW:
        return False, f"started {recent_launches(st, now)} times in {MIN_DAYS_BETWEEN_RUNS} days without a registered result: a person should look before it is started again"
    return True, None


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


def queue(entries: list[dict], versions_by_slug: dict[str, int], now: datetime | None = None) -> list[str]:
    """The sets that may start a run (may_launch), in order: readers with no curated model yet go
    first, then the most new scans, then name, so the order never depends on file order."""
    now = now or datetime.now(timezone.utc)
    waiting = [e for e in entries if may_launch(e, now)[0]]
    waiting.sort(key=lambda e: (versions_by_slug.get(e["slug"], 0) > 0, -e["set"]["due"].get("new_scans", 0), e["slug"]))
    return [Path(e["set"]["folder"]).name for e in waiting]


def plan_pass(entries: list[dict], versions_by_slug: dict[str, int], now: datetime | None = None) -> dict:
    """Per reader: what to do; and which one set, if any, starts a run. The account's four machines
    hold one run, so nothing starts while any reader's run holds machines, and nothing starts blind
    when AWS could not be asked."""
    now = now or datetime.now(timezone.utc)
    per = {e["slug"]: actions(e["set"], e["state"]) for e in entries}
    for e in entries:
        why = may_launch(e, now)[1]
        if why:
            per[e["slug"]].append(why)
    q = queue(entries, versions_by_slug, now)
    busy = any(in_flight(e["state"]) or e["state"].get("unknown") for e in entries)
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
    pairs = [(mixture.CURATED, BASE), (mixture.CURATED, BEST), (mixture.CURATED_VETTED, BASE), (mixture.CURATED_VETTED, BEST), ("mixture", BEST)]
    return {f"{key} against {against}": _gate(rep, key, against) for key, against in pairs if key in rep["methods"]}


def _gate(rep: dict, key: str, against: str) -> dict:
    table = rep["lesions"]
    m, c = rep["methods"][key], rep["methods"][against]
    target_upper = SIZE_BANDS[0][2]  # the gate's target band: under 5 mm
    paired = [(r["scan"].rsplit("_", 1)[0], r["outlined_by"][key], r["outlined_by"][against]) for r in table if r["diameter_mm"] < target_upper]
    test = [r for r in table if is_test(r["scan"].rsplit("_", 1)[0])]
    # The test patients' own scans (also those with no lesion) and their own extra marks.
    by_scan = rep["extra_marks_by_scan"]
    test_scans = sorted(sid for sid in by_scan[key] if is_test(sid.rsplit("_", 1)[0]))

    def test_extra(k: str) -> float:
        return round(sum(by_scan[k][sid] for sid in test_scans) / len(test_scans), 3) if test_scans else 0.0

    return {
        "candidate": m["name"], "against": c["name"],
        "every_patient_never_seen": decide(gate_inputs(table, against, c["extra_marks_per_scan"], rep["scans"]),
                                           gate_inputs(table, key, m["extra_marks_per_scan"], rep["scans"]), paired),
        "frozen_test_patients": {"scans": len(test_scans), **decide(gate_inputs(test, against, test_extra(against), len(test_scans)),
                                                                    gate_inputs(test, key, test_extra(key), len(test_scans)))},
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
    key = {"rows_version": ROWS_VERSION, "label_snapshot": s.get("snapshot"), "experts": list(experts), "curated_collected": curated_stamp, "scans": scans,
           # a test-patient outline can be saved again without the training snapshot changing
           "test_labels": {k: [str(v), Path(v).stat().st_mtime_ns, Path(v).stat().st_size] for k, v in sorted(s.get("test_labels", {}).items())}}
    cached = json.loads(ws.rows.read_text()) if ws.rows.exists() else {}
    if cached.get("built_for") == key:
        rows = cached
    else:
        rows = mixture.build_rows_for(scans, labels.__getitem__, mixture.published_path(BATCH, ws.curated), experts, reg,
                                      f"{s.get('reader') or 'shared consensus'}'s own outlines")
        rows["built_for"] = key
        ws.root.mkdir(parents=True, exist_ok=True)
        ws.rows.write_text(json.dumps(rows))
    # The reader's lesions are measured from their masks once per set of labels, and kept with the rows.
    if "lesion_table" not in rows:
        rows["lesion_table"] = mixture.lesion_table(sorted(rows["scans"]), labels.__getitem__, outlined_by_reader=set(labels))
        ws.rows.write_text(json.dumps(rows))
    return mixture.evaluate(rows, rows["lesion_table"])


def score_reader(ws: Workspace, s: dict, state: dict, register: bool, registry: dict) -> dict:
    rep = rebuild_and_score(ws, s)
    ws.report.write_text(json.dumps(mixture.summary_of(rep), indent=1))
    gates = gate_all(rep)
    look = None
    if mixture.CURATED in rep["experts"]:
        # What the curated model marks alone: held back from its vetted outline, listed for the reader.
        look = second_look(json.loads(ws.rows.read_text())["scans"], mixture.CURATED, mixture.PUBLISHED)
        (ws.root / "second_look.json").write_text(json.dumps(look, indent=1))
    (ws.root / "gate.json").write_text(json.dumps({"scored": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "gates": gates}, indent=1))
    ws.router.parent.mkdir(parents=True, exist_ok=True)
    ws.router.write_text(json.dumps({"reader": s.get("reader"), "status": "fitted on this reader's own outlines; for this reader's mixture only",
                                     **rep["router_fitted_on_every_patient"]}, indent=1))
    out = {"scores": {k: {"name": m["name"], "hard_calls": {b: {kk: v[kk] for kk in ("outlined", "of", "ci95_by_patient")} for b, v in m["hard_calls"].items()},
                          "extra_marks_per_scan": m["extra_marks_per_scan"]} for k, m in rep["methods"].items()},
           "minus_qtim_on_hard_calls": rep["minus_qtim_on_hard_calls"], "differences_on_hard_calls": rep["differences_on_hard_calls"], "gate": gates, "second_look": look["summary"] if look else None, "router": str(ws.router.relative_to(ROOT)),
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
        elif rescore(vid, {k: v for k, v in out["gate"].items() if k.startswith(mixture.CURATED)}):
            out["done"].append(f"scored again: {vid}'s recorded gate answer was replaced (it is still a candidate)")
    return out


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--stand-in", action="store_true")
    a.add_argument("--launch", action="store_true")
    a.add_argument("--register", action="store_true")
    a.add_argument("--rescore", action="store_true", help="score and gate each reader's latest finished run again; with --register, a candidate's recorded gate answer is replaced")
    x = a.parse_args()
    now = datetime.now(timezone.utc)
    sets, refused = label_sets(x.stand_in)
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
    plan = plan_pass(entries, versions, now)
    record = {"when": now.strftime("%Y-%m-%d %H:%M UTC"), "stand_in": x.stand_in, "queue": plan["queue"], "launch": plan["launch"],
              "refused": {k: {"labels": v, "why": "these labels would share one workspace; each reader needs a distinct label"} for k, v in refused.items()},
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
        # One reader's failure is recorded with that reader and never stops the others' pass.
        try:
            if "collect" in todo:
                chosen = set(state["jobs"])  # the jobs run_state settled on, one per fold
                jobs = [(f, j) for f, js in collect_crossfit.candidates(collect_crossfit.LEDGER.read_text(), ws.slug).items() for _, j, _, _ in js if j in chosen]
                folders = {f: collect_crossfit.fetch(j, bucket) for f, j in jobs}
                runs = {f: {**json.loads((folders[f] / "run.json").read_text()), "job": j} for f, j in jobs}
                r["collected"] = {k: v for k, v in collect_crossfit.collect(runs, folders, ws.curated).items() if k != "source"}
                r["done"].append("collected")
                state = {**state, "collected": True}
            if "gate" in todo:
                got = score_reader(ws, s, state, x.register, registry)
                r["done"] += got.pop("done")
                r.update(got)
        except mixture.NothingToScore as why:
            r["not_scored"] = str(why)
        except Exception as e:  # noqa: BLE001 - recorded in full below; the pass goes on
            r["error"] = f"{type(e).__name__}: {e}"[:500]
        record["readers"].append(r)
    if x.launch and plan["launch"]:
        res = subprocess.run(["bash", str(ROOT / "retrain/launch_crossfit.sh"), str(CURATED / plan["launch"])], capture_output=True, text=True, cwd=ROOT)
        record["launched"] = res.stdout.strip() if res.returncode == 0 else f"launch failed: {res.stderr.strip()[:400]}"
    REVIEWS.mkdir(parents=True, exist_ok=True)
    text = json.dumps(record, indent=1, default=str)
    (REVIEWS / f"cycle-{now.strftime('%Y-%m-%d-%H%M')}.json").write_text(text)  # one record per pass, never overwritten
    (REVIEWS / "cycle-latest.json").write_text(text)
    print(json.dumps({"queue": record["queue"], "launch": record["launch"],
                      "readers": [{k: r.get(k) for k in ("reader", "scans", "due", "actions", "done", "not_scored", "error")} for r in record["readers"]]}, indent=1, default=str))
    if any("error" in r for r in record["readers"]):
        raise SystemExit(1)  # the record is written; a scheduler must still see that a reader's pass failed


if __name__ == "__main__":
    main()
