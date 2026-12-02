# Demo cases from the model batch

Chosen by rule `demo-pick-v2` (`scripts/batch/pick_demo.py`, output `docs/demo_pick.json`, tests `scripts/batch/tests/test_pick_demo.py`), from the 20 rule-chosen batch patients (`docs/BATCH.md`). Pictures for checking by eye: `python -m scripts.batch.demo_sheet` writes `results/batch/demo_sheet/` (contrast T1; scan before | this scan | scan after; yellow = the expert's outline of the focus, cyan = the AI's outlines).

**The AI** is QTIM Brain-Mets-Seg: it outlined the most hard calls in the batch and, as far as is stated, was not trained on these patients. **The expert** is the collection's expert annotation, approved by one neuroradiologist, standing in for the radiologist's read. Nothing here is shown in the app yet.

## The demo story
The AI outlines most of the scan. The reader sees what it left out and finishes the outline with the trainer's tools. Two kinds of gap:
- **A small focus with nothing there on the scan before** (3 cases). This is the call that changes treatment: radiosurgery to a new site, or progression.
- **A larger lesion the AI left out or only half outlined** (2 cases). Here the reader decides what counts as tumour.

## Small new focus left out by the AI

| Case | Pair | Primary | AI outlined | What it left out | Seen on the image | Next scan |
|---|---|---|---|---|---|---|
| BMETS0063 | scan 1 → 2 (1 month) | Lung | 8 of 10 expert lesions, including the growing ring-enhancing posterior fossa lesion; no false marks | a 2.7 mm focus (and a 2.2 mm one), both with nothing within 3 mm on scan 1 | 1.9 sd above the brain around it | outlined again, 3.8 mm |
| BMETS0031 | scan 2 → 3 (1 month) | Gastrointestinal | 5 of 7; one mark the expert did not make | a 3.0 mm cerebellar focus (and a known 6.2 mm lesion) | 1.7 sd | outlined again, 6.6 mm |
| BMETS0265 | scan 2 → 3 (3 months) | Other | 3 of 4; one mark the expert did not make | a 4.6 mm cortical focus | 2.4 sd, clearly bright | not outlined |

**What to say, and what not to say.**
- **BMETS0063:** the field strength rose from 1.5 T to 3 T between the two scans. A tiny focus may be newly visible rather than new. The tool's comparison caution says exactly this.
- **BMETS0031:** radiation is recorded before scans 2 and 3, and the field strength rose from 1.5 T to 3 T between them. As in BMETS0063, a tiny focus may be newly visible rather than new. The focus doubled in size by the next scan.
- **BMETS0265:**
  - The patient had a resection cavity and radiation recorded before this scan.
  - Three other models outlined this focus (nnU-Net BraTS 2024, and the BraTS-METS 2023 and 2025 winners), so this is the "the models disagree" case.
  - It is not outlined on the next scan, and radiation is recorded before that scan.
  - Never say it was treated, or that it was a metastasis. A focus at the brain surface can be a vessel; that is the reader's call.

## Larger lesion the AI left out or half outlined

| Case | Pair | Lesion | AI outline | What the scan shows |
|---|---|---|---|---|
| BMETS0031 | scan 3 → 4 (3 months) | 29.8 mm, 8.5 mL, 93% non-enhancing core inside a thin rim | covered 98% of it on scan 3, **0%** on scan 4 | Radiation is recorded before scans 2 and 3. The lesion has lost most of its enhancing rim. nnU-Net and both BraTS winners still outlined it. |
| BMETS0073 | scan 2 → 3 (1 month) | 29.9 mm, all enhancing | covered 50% (76% on scan 2) | Resection cavity, radiation before this scan, and a 1.5 T scan after a 3 T one. The AI took the nodular centre and left out the thin linear enhancement along the cavity margin. |

**What to say.**
- **BMETS0031 scan 4:** an automated count would drop this lesion and could read it as gone. The reader decides whether a mostly non-enhancing treated lesion still counts.
- **BMETS0073:** thin linear enhancement along a resection margin is often post-operative change. Here the expert included it and the AI did not, and the reader decides. Don't call the AI wrong on this one.
- **Either case:** why the model did what it did is not known. Describe what the image shows, not the model's reasons.

## Why three small-focus cases, not five
Eight scans met every other condition. In five of them the focus is barely brighter than the brain around it on that scan, 0.8 to 1.47 sd, below the 1.5 sd bar: BMETS0063 scan 3, BMETS0136 scan 2, BMETS0193 scans 2 and 3, BMETS0031 scan 2. All five were outlined again, larger, on the next scan. The expert saw every scan of the patient, so these foci were outlined at a stage that only the later scans make clear. They are real, but on stage a viewer could not see what the reader adds, so the rule keeps them out. The nearest miss is BMETS0193 scan 3 (3.1 mm, 1.47 sd, 6.9 mm on the next scan), which is visible by eye if a sixth case is wanted.

## Limits
- This is agreement with one expert team's outlines, not accuracy.
- QTIM was run as its README asks, on contrast T1 only.
- The anatomical descriptions (cerebellar, cortical, ring-enhancing, posterior fossa, linear enhancement along the cavity margin) come from looking at the image sheets, not from a record.
- "Radiation before a scan" means radiation recorded between the scan before it and that scan (`radiation_since_previous_scan` in `docs/demo_pick.json`).
- The brightness measure is the focus mean minus the mean of the brain 1.5 to 5 mm around it, divided by that brain's standard deviation. It is a screen for "can a viewer see it", not a clinical measure.
