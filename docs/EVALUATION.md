# What was evaluated, and what it showed

Functional checks of the software on public, de-identified research data. None of this is clinical validation: no radiologist has read in LesionLedger, and "the reader" below is either a rule-written stand-in or the collection's expert annotation, as each section says. Every number is produced by a script in this repository. Sections 1 to 5 can be regenerated from the downloaded collection; section 6 needs the hackathon server and its key, which end with the event.

## 1. Three cases in the app

Each is one of the five built patients (UCSD-BMETS-Longitudinal, TCIA, CC BY 4.0), opened at `/case/<patient>`. Sizes are the longest axial diameter of the expert's outline.

| What it shows | Case | What is on the scans | What the tool does |
|---|---|---|---|
| **A lesion that comes back** | BMETS0232 (melanoma), "Scan 3 → 4" | L1 was outlined on scan 1 (4.7 mm) and scan 2 (2.5 mm), is not outlined on scan 3, and is outlined again on scan 4 at 6.1 mm, on the right. Radiation is recorded before scans 2 and 3. Same 1.5 T scanner throughout. | Read against scan 3 alone it would look new. The ledger marks it "outlined again" and names the earlier scans. The look back opens scans 1 to 3 at the same place with outlines hidden; the reader gives a verdict before the annotations are shown. The sentence says recurrence and treatment effect are both possible. |
| **Acquisition difference, and the models disagree** | BMETS0105 (breast), "Scan 1 → 2" | Total outlined volume falls from 23.6 mL to 0.074 mL. L17, 3.8 mm on the right, is outlined for the first time. The scanner changed from 1.5 T (GE Signa HDxt) to 3 T (GE DISCOVERY MR750), and radiation is recorded between the scans. | The ledger shows the change of field strength and of scanner, and says a focus this small may be newly visible, not new. The reader can call it "Comparison limited", which is carried into the sentence, the report view, the FHIR finding and the review record. After the reader's calls: nnU-Net BraTS 2024 outlined L17 (overlap 0.58), AURORA did not. |
| **The report leaves out a change** | BMETS0224 (lung), "Scan 3 → 4" | L1, on the left, grows from 10.6 mm to 17.4 mm (+64%). Both research models outlined it. Same 3 T scanner, no radiation recorded between. | The illustrative draft reads "Two treated left-sided lesions, without new lesions." It says nothing about growth, so the header reads "1 change not in the draft" and one key takes both scans to L1. Once the reader confirms, a sentence built from the measured sizes is offered. |

The drafts are written for the demonstration (the collection has no reports) and the app labels them "Illustrative draft".

## 2. Report reconciliation, evaluated on reports with known content

`npm run evaluate` (`evaluation/reconciliation.eval.ts`) → `docs/reconciliation_eval.json`.

**What was tested.** The sign-off check alone: the rule in `src/lib/domain/draft.ts` that compares a draft with the ledger. For every pair of consecutive scans of the five patients (15 pairs; 9 have at least one flagged lesion, 16 flagged lesions in all), reports were written by fixed templates, so the right answer is known: accurate reports, reports with one lesion left out, reports with an incorrect statement, and reports with an uncertain finding. Two kinds of wording: the tool's own sentences (which name the lesion, "L17"), and a radiologist's own words with no lesion label. The templates were fixed before any result was seen.

**Result.**

| | Cases | Result |
|---|---|---|
| A problem was planted and the check should raise that lesion | 111 | raised 88, missed 23 |
| Nothing was wrong and the check should stay quiet | 112 | quiet 104, false alerts 8 |
| Pairs with no flagged lesion, report "No new enhancing lesions. No interval growth." | 6 | false alerts 0 |

By scenario (the last column is the first run, before the fix described below):

| Scenario | The check should | Correct | First run |
|---|---|---|---|
| Accurate, the tool's sentences | stay quiet | 16 of 16 | 16 of 16 |
| Accurate, the reader's own words | stay quiet | 16 of 16 | 15 of 16 |
| Omission: no flagged lesion is mentioned | raise the lesion | 16 of 16 | 16 of 16 |
| Omission of one lesion, the tool's sentences (no other lesion of its kind is described) | raise the lesion | 8 of 8 | 8 of 8 |
| Omission of one lesion, the reader's own words (no other lesion of its kind is described) | raise the lesion | 8 of 8 | 8 of 8 |
| Incorrect: the report denies it | raise the lesion | 16 of 16 | 14 of 16 |
| Incorrect: the reader's own words name the wrong side | raise the lesion | 0 of 15 | 1 of 15 |
| Uncertain: with the tool's sentence | stay quiet | 16 of 16 | 16 of 16 |
| Uncertain: left out of the report | raise the lesion | 16 of 16 | 8 of 16 |
| Limited: with the tool's sentence | stay quiet | 16 of 16 | 16 of 16 |
| Limited: left out of the report | raise the lesion | 16 of 16 | 8 of 16 |
| Uncertain: in the reader's own words | stay quiet | 8 of 16 | 8 of 16 |
| Set aside by the reader (same as prior) | stay quiet | 16 of 16 | 16 of 16 |
| Set aside by the reader (not a lesion) | stay quiet | 16 of 16 | 16 of 16 |
| Omission of one lesion, the tool's sentences (another lesion of its kind is described) | raise the lesion | 8 of 8 | 0 of 8 |
| Omission of one lesion, the reader's own words (another lesion of its kind is described) | raise the lesion | 0 of 8 | 0 of 8 |

**What failed, and why.**

- **A lesion left out, described in the reader's own words, while another lesion of the same kind is described: 0 of 8 raised.** Without a lesion label the rule cannot tell which lesion a sentence is about, so "New 5.5 mm lesion on the left" reads as a general mention of new lesions and covers a second new lesion that was left out.
- **The wrong side, in the reader's own words: 0 of 15 raised.** The rule does not read side or size from free text.
- **An uncertain finding in the reader's own words: 8 false alerts in 16.** A sentence such as "3.8 mm enhancing focus, indeterminate" does not use the word "new", so the rule does not see that it describes the lesion.
- These three are limits of the rule on free text. The app's answer to them is the sentence link: the reader (or Claude, as a proposal the reader must tick) ties a sentence to a lesion, and rules then compare side and size. That step is not part of this evaluation, so no figure is claimed for it.

**One defect found and fixed by this evaluation.** In the first run (63 of 111 raised, 9 false alerts), a sentence that named one lesion also counted as a general mention, so the tool's own sentence about L19 silenced the check for L20. A sentence that names a lesion, or that the reader accepted as describing one, now speaks for that lesion only; and "recurrent" counts as a mention of a lesion that came back. The first run is kept as `docs/reconciliation_eval_first_run.json`; tests are in `tests/unit/draft-general.test.ts`. The templates were not changed between the runs.

**Limits.** Five hand-picked patients, 16 flagged lesions, reports from templates we wrote. This measures whether the rule does what it is meant to do. It says nothing about real reports or real readers.

## 3. How much the lesion matching depends on its distance

`scripts/match_sensitivity.py data/raw/seg docs/match_sensitivity.json` → `docs/match_sensitivity.json`. All 300 patients and 1,065 scans of the collection, from the expert annotation files alone. Two outlines on different scans are one lesion when they touch after one is grown by the link distance; the app uses 3 mm.

| Link distance | Lesions | Historical matches | Patients with one | Ambiguous matches | Lesions with one |
|---|---|---|---|---|---|
| 1 mm | 6,243 | 162 of 1,284 (12.6%) | 35 | 528 of 4,839 (10.9%) | 286 |
| 2 mm | 6,047 | 160 of 1,244 (12.9%) | 37 | 600 of 4,771 (12.6%) | 328 |
| **3 mm (the app's rule)** | 5,911 | 153 of 1,211 (12.6%) | 36 | 670 of 4,735 (14.1%) | 368 |
| 4 mm | 5,787 | 151 of 1,174 (12.9%) | 36 | 757 of 4,694 (16.1%) | 414 |
| 5 mm | 5,681 | 144 of 1,147 (12.6%) | 34 | 810 of 4,633 (17.5%) | 442 |

- **Historical match:** a lesion outlined on a scan (the third or later) with no joined outline on the scan just before and a joined outline on an older scan. Read against the previous scan alone it would look new. The denominator is every lesion outlined on such a scan with nothing on the scan before.
- **Ambiguous match:** a lesion present on two consecutive scans where the join is not one outline to one outline (it is in more than one separate part on either scan: a split, a merge, or several parts on both). The denominator is every lesion-on-two-consecutive-scans link.
- **What it shows.** The historical-match count hardly moves with the distance: 144 to 162 lesions, 12.6% to 12.9% of those that looked new, in 34 to 37 patients. The pattern the tool is built around does not depend on the choice of 3 mm. Ambiguous matches do depend on it: they rise steadily from 10.9% of links at 1 mm to 17.5% at 5 mm, because a wider rule joins more neighbouring outlines into one lesion.
- **At the app's 3 mm:** 670 of 4,735 links, in 368 of 5,911 lesions, are not one to one. These are the matches the ledger puts to the reader (`docs/DATA_CHECK.md`, "Lesion matches a reader is asked to check"); in the app that question is built for the five demo patients.
- **Checks.** At 2, 3 and 5 mm the historical counts equal those of `scripts/cohort_pattern.py`, written earlier and independently run; at 3 mm the lesion count equals the registry's (5,911). Tests: `scripts/tests/test_match_sensitivity.py`.
- **Limits.** These are counts of what a rule does to one team's annotations. They do not say which distance is right: that needs a radiologist's judgement of the matches, which has not been made. A lesion that stops being outlined and is outlined again may have responded and recurred; "historical match" does not mean it was missed.

## 4. The learning workflow and the release gate: what was really trained

Three different things are easy to confuse. They are kept apart here and on the "My summary" page.

| | What happened | Evidence | What it is not |
|---|---|---|---|
| **Models really trained (optimizer steps on AWS GPUs)** | | | |
| Smoke test, 30 Nov 2026 | The published nnU-Net was fine-tuned for 457 seconds on 16 scans and scored on 4 held-out scans. The gate answered "not enough test data". | `retrain/registry.json`, version `smoke-…`, job `lesionledger-retrain-20261130-221326` | Not a model for use. Its labels were the expert outlines, marked "SMOKE TEST". |
| Curated model, one full cycle, 1 Dec 2026 | A curated model was trained in four cross-fitted parts (four SageMaker jobs) on 70 scans: the 74 scans of the 20 batch patients, less one patient frozen as a test. Every patient is scored by a part that never saw that patient. | `retrain/registry.json`, version `curated-ucsd-neuroradiologist-stand-in-…`, status "candidate"; `results/readers/ucsd-neuroradiologist-stand-in/` | Not trained on a radiologist's corrections. The reader is a **stand-in**: the collection's expert annotation, approved by one neuroradiologist, used as if it were that reader's corrections. No reading time exists for it. |
| Personalisation path, 1 Dec 2026 | A few real optimizer steps from the published weights on one scan, a checkpoint of its own, reloaded and run; the published weights were verified unchanged (same SHA-256 before and after). Six checks, all passed. | `retrain/reviews/personalize-latest.json`, job `lesionledger-personal-20261201-034005-…` | The "reader" was `test-synthetic-reader-A` and the record says `synthetic: true`: the edits were made up to prove the machinery runs. Nothing was learned from a person. |
| **Corrections collected** | | | |
| The trainer | A reader corrects a model's outline (loop, brush, grow, remove); the correction, what changed and the time taken are saved as a training target. | Browser tests of the trainer and of saving | No radiologist has made a correction. Only our own test strokes exist, and none is used as a label. |
| The review record | Each read's calls, reading time, look-back verdicts, match answers and calls on the models' extra marks leave as one file. | Export screen; `src/lib/domain/exports.ts` | It changes no model by itself. |
| **Never happened** | | | |
| A model released for use | No candidate has been promoted. Promotion needs the gate to pass and a person's signature. | Registry: every trained version is "smoke test" or "candidate" | |

**The release gate, re-run for this document.** `python -m retrain.cycle --stand-in --rescore` scores and gates the curated model again from the stored outputs, with no training and no GPU. Its five answers came out identical to the recorded ones (`results/readers/ucsd-neuroradiologist-stand-in/gate.json`):

| Candidate | Against | Gate | Why |
|---|---|---|---|
| Curated model, as trained | nnU-Net BraTS 2024 (the model it started from) | **held back** | It found more small lesions (227 of 865 against 163 of 865, a gain of 64, 95% interval over patients +25 to +112), but made too many extra marks (0.77 per scan against 0.18). |
| Curated model, as trained | QTIM (the best published model on these patients) | **held back** | Fewer small lesions: 227 of 865 against 285. |
| Curated model, vetted (its lone marks held back and put to the reader as questions) | nnU-Net BraTS 2024 | **passes** | 211 of 865 against 163: a gain of 48 lesions under 5 mm, 95% interval +17 to +88, with extra marks at 0.39 per scan. |
| Curated model, vetted | QTIM | **held back** | 74 fewer lesions under 5 mm, interval −158 to −8: worse, beyond chance. |
| Six-expert mixture | QTIM | **held back** | 284 of 865 against 285: within chance, so no reason to replace it. |

So the gate did what a gate is for: it stopped the model as trained, let a vetted version through against its own starting point, and stopped it against the best published model. The vetting rule was chosen after seeing these 20 patients, and one patient is frozen as a test, so this is a first cycle, not evidence that the curated model is better. The loop's own tests: `python -m unittest retrain.tests.test_pipeline retrain.tests.test_mixture retrain.tests.test_cycle` (62 tests).

## 5. Acquisition differences, and how a reader records a limited comparison

What the app shows comes from the collection's own MRI table (`data/tcia_meta/…MRImetadata.tsv`: manufacturer, model, field strength) and clinical table (radiation between scans). Nothing is inferred.

| Shown | Where | From |
|---|---|---|
| Field strength of each scan | On each image ("T1+C · 3 T") | Field Strength column |
| A change of field strength | Ledger caution on every flagged lesion; for a small first-outlined focus on a stronger scanner: "A focus this small may be newly visible, not new" | Field Strength of the two scans |
| The scanners themselves when they differ | Ledger caution: "Different scanners: GE Medical Systems Signa HDxt on the prior scan, GE Medical Systems DISCOVERY MR750 on this one." | Manufacturer and Model columns |
| Radiation between the scans, or since a lesion was first seen | Ledger caution; "RT" on the comparison picker | Radiation columns of the clinical table |
| Time between the scans | On the current image ("7 mo after prior") | Age at imaging |

Not shown, because the source does not hold it: slice thickness, sequence parameters, contrast dose and timing. The registry of 300 patients records field strength for every scan.

**Recording a limited comparison.** On each flagged lesion the reader's second call offers "Comparison limited" beside New, Uncertain and Not new. That call is carried into the sentence ("Comparison with the earlier examination is limited by the change from 1.5 T to 3 T, so whether it is new cannot be determined"), the report view, the FHIR finding's note and the review record. In the reconciliation evaluation (section 2) a "limited" finding with its sentence was left quiet in 16 of 16 cases and raised in 16 of 16 when its sentence was left out. The path is also covered end to end by the browser test "report view".

## 6. The SIIM round trip, verified

Run on 1 Dec 2026 against the SIIM hackathon server (an Orthanc archive and a HAPI FHIR server, behind an API key), on BMETS0105 scan 2. Shown in the app on the Standards page of that patient and in the PACS panel; summarised on the home page.

| Step | Result |
|---|---|
| QIDO-RS | 1 study for the patient: MR 219, SEG 1, SR 1 |
| WADO-RS, source examination | 219 of 219 images retrieved, all byte-identical to the files they came from |
| STOW-RS | SEG and SR: 2 stored, 0 refused |
| Retrieved again and checked | Identifiers match; 219 of 219 images the SEG refers to are on the archive; the SEG is byte-identical (163,480 bytes, 5 segments in 34 frames); 5 of 5 lesions in the SR carry the ledger's tracking identifier, long axis, segment and source series |
| FHIR | Transaction accepted; the finding found again by its DICOM tracking identifier, and equal to the bundle value by value (label, tracking identifier, status, long axis, volume, body site, patient, study) on HAPI FHIR Server 8.12.0 |

Records: the server's answers to the send, line by line, in `docs/DATA_CHECK.md`; the read-back check run four minutes later in `docs/pacs_roundtrip.json` (it stores nothing itself); `docs/fhir_readback.json`. One scan of one patient on one server. The server deletes uploads every night, so the run is repeated from the PACS panel, or with `node scripts/pacs_roundtrip.mjs BMETS0105 02 --send`. No clinical PACS or viewer has loaded these objects.
