"""What the model run showed, in one file the app, the pitch and the docs all read: docs/model_run.json.

  .venv/bin/python scripts/aws/summarize_model.py

It reads the per-scan comparisons the app shows (webdata/ucsd/*/NN_model.json) and counts,
by the lesion's size in the ledger, how many expert-outlined lesions the model outlined too.
If the job's raw output is still in results/aws/, it also counts the other input mode that
was run, so the choice between them is on record. These are counts of agreement with one
neuroradiologist's outlines on five hand-picked patients, not accuracy.
"""
import json
import sys
from pathlib import Path

import nibabel as nib
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from model_slot import compare  # noqa: E402

BINS = [("under 5 mm", 0, 5), ("5 to under 10 mm", 5, 10), ("10 mm or more", 10, 1e9)]


def tally():
    return {"by_size": {b[0]: {"both": 0, "expert": 0} for b in BINS}, "both": 0, "expert_only": 0, "model_only": 0, "scans": 0, "scans_with_no_model_outline": 0}


def add(t, rows, diam):
    t["scans"] += 1
    if not any(r["status"] != "expert_only" for r in rows):
        t["scans_with_no_model_outline"] += 1
    for r in rows:
        t[r["status"]] += 1
        if r["status"] == "model_only":
            continue
        d = diam[r["lesion"]]
        for name, lo, hi in BINS:
            if lo <= d < hi:
                t["by_size"][name]["expert"] += 1
                t["by_size"][name]["both"] += r["status"] == "both"


def main():
    shown, other, meta = tally(), tally(), None
    more, more_meta = {}, {}  # further models, by key
    split = {"lesions": 0, "models_disagree": 0, "none_outlined": 0, "all_outlined": 0}
    for case_file in sorted((ROOT / "webdata/ucsd").glob("*/case.json")):
        c = json.loads(case_file.read_text())
        for sc in c["scans"]:
            tp = sc["tp"]
            f = case_file.parent / f"{tp}_model.json"
            if not f.exists():
                continue
            rec = json.loads(f.read_text())
            meta = meta or rec
            diam = {f"L{t['id']}": t["scans"][tp]["diameter_mm"] for t in c["tracks"] if tp in t["scans"]}
            add(shown, rec["lesions"], diam)
            others = []
            for g in sorted(case_file.parent.glob(f"{tp}_model_*.json")):
                key = g.stem[len(f"{tp}_model_"):]
                r2 = json.loads(g.read_text())
                more_meta.setdefault(key, r2)
                add(more.setdefault(key, tally()), r2["lesions"], diam)
                others.append({l["lesion"]: l["status"] for l in r2["lesions"]})
            if others:
                for l in rec["lesions"]:
                    if l["status"] == "model_only":
                        continue
                    hits = [l["status"] == "both"] + [o.get(l["lesion"]) == "both" for o in others]
                    split["lesions"] += 1
                    split["models_disagree"] += any(hits) and not all(hits)
                    split["none_outlined"] += not any(hits)
                    split["all_outlined"] += all(hits)
            raw = ROOT / "results/aws" / rec.get("job", "-") / f"{c['id']}_{tp}_aurora_t1_t1c_flair_core.nii.gz"
            if raw.exists():
                ref = nib.load(str(case_file.parent / f"{tp}_lesions.nii.gz"))
                m = nib.load(str(raw))
                off = np.round((np.linalg.inv(m.affine) @ ref.affine)[:3, 3]).astype(int)
                cut = np.asarray(m.dataobj)[off[0]:off[0] + ref.shape[0], off[1]:off[1] + ref.shape[1], off[2]:off[2] + ref.shape[2]]
                rows, _ = compare(np.asarray(ref.dataobj).astype(np.int64), cut, np.array(ref.header.get_zooms()[:3], float))
                add(other, rows, diam)
    if not meta:
        sys.exit("No model record found in webdata/. Run scripts/aws/fetch_aurora.py first.")
    out = {
        "model": meta["model"], "version": meta["version"], "ran_at": meta["ran_at"], "inputs": meta.get("inputs"), "device": meta.get("device"), "weights": meta.get("weights"),
        "where": "One SageMaker GPU job (the job type AWS calls a training job; nothing was trained), us-east-2.",
        "patients": len(list((ROOT / "webdata/ucsd").glob("*/case.json"))), "shown": shown,
        "also_run": {"inputs": "T1, contrast T1 and FLAIR", **other} if other["scans"] else None,
        "more_models": [{"key": k, "model": more_meta[k]["model"], "version": more_meta[k]["version"], "ran_at": more_meta[k]["ran_at"], "inputs": more_meta[k].get("inputs"),
                         "trained_on": more_meta[k].get("trained_on"), "licence": more_meta[k].get("licence"), **t} for k, t in more.items()],
        "between_models": split if more else None,
        "why_shown": "Contrast T1 alone was the plan written before the run (docs/RESEARCH.md, section 7). It also left far fewer places outlined by the model only.",
        "note": "Agreement with one neuroradiologist's outlines on five hand-picked patients. Not accuracy, and not a rate for the collection.",
    }
    (ROOT / "docs/model_run.json").write_text(json.dumps(out, indent=1))
    print(json.dumps({k: out[k] for k in ("model", "version", "ran_at", "inputs")}))
    if more:
        print("between models:", split)
    for name, t in (("shown", shown), ("also run", other), *((more_meta[k]["model"], t) for k, t in more.items())):
        if t["scans"]:
            print(name, {k: f"{v['both']} of {v['expert']}" for k, v in t["by_size"].items()}, "| both", t["both"], "expert only", t["expert_only"], "model only", t["model_only"], "| scans with nothing outlined", t["scans_with_no_model_outline"], "of", t["scans"])


if __name__ == "__main__":
    main()
