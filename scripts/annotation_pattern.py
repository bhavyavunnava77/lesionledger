"""An annotation pattern, counted over the built cases: how often would looking further
back than the previous scan be informative?

A comparison is one lesion on one current scan. It is eligible when the patient has at
least three timepoints, the current scan is the third or later, and the lesion has an
annotation on the current scan but no linked annotation on the scan just before it (so
against the previous scan alone it looks new). It counts when the same lesion has a
linked annotation on an older scan.

Lesions are linked across scans by the rule in build_cases.py (annotations overlap after
growing by LINK_MM). This measures a pattern in the annotations. It does not show that a
radiologist missed a lesion: a lesion can respond to treatment, stop being annotated and
recur.

Usage: python annotation_pattern.py <webdata/ucsd dir> [out.json]
"""
import json
import sys
from pathlib import Path


def main(root, out=None):
    cases = [json.loads(p.read_text()) for p in sorted(Path(root).glob("*/case.json"))]
    eligible_patients = [c for c in cases if len(c["scans"]) >= 3]
    rows = []
    for c in eligible_patients:
        order = [s["tp"] for s in c["scans"]]
        for i in range(2, len(order)):
            cur, prev, older = order[i], order[i - 1], order[: i - 1]
            for t in c["tracks"]:
                if cur in t["scans"] and prev not in t["scans"]:
                    seen = [tp for tp in older if tp in t["scans"]]
                    rows.append({"patient": c["id"], "lesion": f'L{t["id"]}', "current": cur, "on_older_scans": seen, "diameter_mm": t["scans"][cur]["diameter_mm"]})
    hits = [r for r in rows if r["on_older_scans"]]
    result = {
        "definition": "lesion annotated on the current scan (third or later), no linked annotation on the scan just before, linked annotation on an older scan",
        "link_mm": cases[0]["link_mm"] if cases else None,
        "patients_built": len(cases),
        "patients_eligible": len(eligible_patients),
        "patients_with_an_eligible_comparison": len({r["patient"] for r in rows}),
        "eligible_comparisons": len(rows),
        "with_annotation_on_an_older_scan": len(hits),
        "patients_with_the_pattern": sorted({r["patient"] for r in hits}),
        "comparisons": rows,
    }
    if out:
        Path(out).write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items() if k != "comparisons"}, indent=1))
    for r in rows:
        print(" ", r["patient"], r["lesion"], "current scan", int(r["current"]), f'{r["diameter_mm"]} mm', "| on older scans:", [int(x) for x in r["on_older_scans"]] or "none")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
