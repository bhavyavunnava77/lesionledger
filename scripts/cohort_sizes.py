"""How large are the lesions behind the two cohort patterns, and what happened between the scans?

Reads docs/registry.json (written by registry.py from the expert annotation files of the whole
collection: every lesion's longest axial diameter and volume on every scan, with the radiation,
surgery and field strength recorded per scan) and writes docs/cohort_sizes.json.

Pattern A, "back": a lesion annotated on a scan (third or later), not on the scan before, and on
an older scan. Pattern B, "better overall, yet something new": consecutive scans where total
annotated lesion volume fell and a lesion appeared that had never been annotated before.

Why: under RANO-BM a new lesion of 5 mm or less is equivocal until a later scan confirms it, a
stronger magnet shows smaller lesions, surgery lowers volume by itself, and after radiation a
lesion that grows back may be treatment effect. A reader will ask how much of each pattern is
left once those are set aside. Sizes are the app's longest axial diameter.

Usage: python cohort_sizes.py [registry.json] [cohort_pattern.json] [out.json]
"""
import json
import sys
from pathlib import Path

SMALL_MM = 5.0       # under this: equivocal until confirmed (the app's rule, after RANO-BM)
MEASURABLE_MM = 10.0  # RANO-BM measurable disease
GROW_MM, GROW_PCT = 3.0, 20.0  # the app's "larger" rule


def main(reg_path="docs/registry.json", pattern_path="docs/cohort_pattern.json", out_path="docs/cohort_sizes.json"):
    reg = json.loads(Path(reg_path).read_text())
    back, pairs = [], []
    fell = 0
    for p in reg["patients"]:
        n, tracks = p["scans"], p["tracks"]
        total = [sum(t["v"][i] or 0 for t in tracks) for i in range(n)]
        for i in range(1, n):
            first_time = [t["d"][i] for t in tracks if t["d"][i] is not None and all(x is None for x in t["d"][:i])]
            if total[i] < total[i - 1]:
                fell += 1
                if first_time:
                    pairs.append({
                        "patient": p["id"], "largest": max(first_time), "lesions": first_time,
                        "field_up": bool(p["field"][i - 1] and p["field"][i] and p["field"][i] > p["field"][i - 1]),
                        "new_cavity": bool(p["cavity"][i] and not p["cavity"][i - 1]),
                        "radiation_between": bool(p["radiation"][i]),
                    })
            if i < 2:
                continue
            for t in tracks:
                d = t["d"]
                if d[i] is None or d[i - 1] is not None or all(x is None for x in d[: i - 1]):
                    continue
                first_at = next(j for j, x in enumerate(d) if x is not None)
                before = max(x for x in d[: i - 1] if x is not None)
                back.append({
                    "patient": p["id"], "now": d[i], "before": before,
                    "larger_than_ever": d[i] - before >= GROW_MM and d[i] >= before * (1 + GROW_PCT / 100),
                    "radiation_since_first_seen": any(p["radiation"][first_at + 1 : i + 1]),
                })

    def people(rows):
        return len({r["patient"] for r in rows})

    lesions_b = [d for r in pairs for d in r["lesions"]]
    solid = [r for r in pairs if r["largest"] >= SMALL_MM and not r["field_up"] and not r["new_cavity"]]
    bigger = [r for r in back if r["larger_than_ever"]]
    out = {
        "source": reg_path, "small_mm": SMALL_MM, "measurable_mm": MEASURABLE_MM, "larger_rule": {"mm": GROW_MM, "pct": GROW_PCT},
        "back": {
            "lesions": len(back), "patients": people(back),
            "at_least_small_mm": sum(r["now"] >= SMALL_MM for r in back), "patients_at_least_small_mm": people([r for r in back if r["now"] >= SMALL_MM]),
            "at_least_measurable_mm": sum(r["now"] >= MEASURABLE_MM for r in back),
            "larger_than_ever": len(bigger), "patients_larger_than_ever": people(bigger),
            "radiation_since_first_seen": sum(r["radiation_since_first_seen"] for r in back),
            "larger_than_ever_after_radiation": sum(r["radiation_since_first_seen"] for r in bigger),
        },
        "fell_with_new": {
            "pairs_volume_fell": fell, "pairs": len(pairs), "patients": people(pairs),
            "largest_at_least_small_mm": sum(r["largest"] >= SMALL_MM for r in pairs),
            "largest_at_least_measurable_mm": sum(r["largest"] >= MEASURABLE_MM for r in pairs),
            "all_under_small_mm": sum(r["largest"] < SMALL_MM for r in pairs),
            "field_went_up": sum(r["field_up"] for r in pairs), "new_cavity": sum(r["new_cavity"] for r in pairs), "radiation_between": sum(r["radiation_between"] for r in pairs),
            "at_least_small_mm_same_field_no_surgery": len(solid), "patients_at_least_small_mm_same_field_no_surgery": people(solid),
            "first_time_lesions": len(lesions_b), "first_time_lesions_under_small_mm": sum(d < SMALL_MM for d in lesions_b),
        },
    }
    # The headline counts must be the ones cohort_pattern.py found from the annotation files.
    ref = json.loads(Path(pattern_path).read_text())["by_link_mm"]["3.0"]
    same = (out["back"]["lesions"], out["back"]["patients"], out["fell_with_new"]["pairs"], fell) == (ref["A_hits"], ref["A_patients_hit"], ref["B_pairs_with_new"], ref["B_pairs_volume_fell"])
    out["agrees_with_cohort_pattern"] = same
    if not same:
        sys.exit(f"Counts differ from {pattern_path}: {out['back']['lesions']}, {out['back']['patients']}, {out['fell_with_new']['pairs']}, {fell}")
    Path(out_path).write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:])
