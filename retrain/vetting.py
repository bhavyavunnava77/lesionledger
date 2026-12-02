"""Vetting: what a reader's own model may outline on its own authority.

A curated model is trained on one reader's corrections. It learns that reader's lesions, and it
also makes marks nobody else makes. On the first full cycle (README.md) most of its extra marks
were of that kind: small, and made by it alone.

The rule here is the loop's own rule for people, applied to models. A correction becomes a label
only when two readers agree (curate.py). So:

  stands       a mark of the curated model that an independent published model also makes at the
               same place. It is part of the curated model's outline.
  second look  a mark the curated model makes alone. It is held back from the outline and put to
               the reader as a question: "your model marked this; is it a lesion?"

Nothing is tuned: there is no threshold to fit, so there is nothing to overfit. The vetted model is
scored and gated like any other (mixture.py, cycle.py), on patients each version never saw.

The second-look list is also the next cycle's most useful reading. Each answer is a label no
published model could have supplied: "yes" is a lesion every published model missed, "no" is a
false mark of this reader's own model. The list is written beside the reader's scores
(results/readers/<slug>/second_look.json), largest first. A screen that asks the questions one by
one is not built.
"""
from __future__ import annotations


def stands(region: dict, model: str, witnesses: tuple[str, ...]) -> bool:
    """Does the model's mark in this region stand: is it also marked by an independent witness?"""
    return bool(region["marked"].get(model)) and any(region["marked"].get(w) for w in witnesses)


def alone(region: dict, model: str, witnesses: tuple[str, ...]) -> bool:
    """A mark the model makes that no witness makes: a question for the reader."""
    return bool(region["marked"].get(model)) and not any(region["marked"].get(w) for w in witnesses)


def second_look(scans: dict, model: str, witnesses: tuple[str, ...]) -> dict:
    """Every mark the model makes alone, largest first, and how the list did against the reader's
    own outlines: how many of these spots the reader had outlined (a lesion no witness marked) and
    how many they had not (a false mark of their own model)."""
    questions = []
    for sid, v in scans.items():
        for r in v["regions"]:
            if alone(r, model, witnesses):
                questions.append({"scan": sid, "region": r["region"], "diameter_mm": r["diameter_mm"], "volume_ul": r["volume_ul"][model],
                                  "reader_outlined_it": bool(r["part_hits"].get(model))})
    questions.sort(key=lambda q: (-q["volume_ul"], q["scan"], q["region"]))
    yes = sum(q["reader_outlined_it"] for q in questions)
    n = len(scans)
    return {
        "what": "marks the curated model makes that no published model makes: held back from its outline and put to the reader as questions",
        "summary": {"questions": len(questions), "reader_had_outlined": yes, "reader_had_not": len(questions) - yes,
                    "scans": n, "questions_per_scan": round(len(questions) / n, 2) if n else None},
        "questions": questions,
    }
