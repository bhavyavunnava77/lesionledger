# LesionLedger

Every brain metastasis gets an identity that follows the patient. LesionLedger follows every lesion across every scan, shows which one is new and which one came back, checks that the draft report accounts for each before sign-off, and writes the result as standard DICOM and FHIR. A research prototype for the RSNA 2026 Vibe Coding Hackathon. Not a medical device.

![Architecture](docs/architecture.png)

## The idea in one sequence

**The reader commits first, then the tool reveals.** Before calling a lesion new, the reader looks at the earlier scans with every outline hidden and gives a verdict; only then are the expert's outlines shown. Before any AI model is shown, the reader decides on every change; only then do the models appear. A second opinion is only worth having if it cannot steer the first. Two browser tests enforce this (`tests/e2e/flows.spec.ts`: the look back, and "stage rehearsal").

## What it does

1. **Two scans, linked.** Prior and current side by side (T1 before contrast, T1 with contrast, FLAIR), scrolling together, each lesion outlined and coloured by what it did.
2. **A ledger.** One row per lesion, in the outlines' words: first outlined, outlined again, larger, stable, smaller, not seen or resected, with its size on every scan and the cautions a reader should weigh. "New" is never the outline's word: it appears only when the reader concludes it. Each flagged lesion gets **two separate calls**: today's outline (Accept, Edit in the trainer on the expert's outline, or Reject: not a lesion; an edit that starts from the expert's outline is never a training label), and when it first appeared (New, Comparison limited, Uncertain, Not new, or a look back). A reader can accept the outline and still be uncertain when the focus appeared. Once both calls are made on every flagged lesion, the two models' saved outputs appear beside it in the same read.
3. **The sign-off check.** The draft impression is checked against the ledger. One key jumps both scans to the lesion the draft leaves out. A guide under the draft names the one next step.
4. **Report view.** Beside the reading screen, from the same state: the reader's impression first, then lesions tracked, annotated volume and review status ("Ledger review complete · 1 of 1 flagged findings reviewed"), then each finding with the current slice beside the prior slice the reader marked, or labelled "Corresponding location · no reader mark". A click on a sentence goes back to that lesion, image and mark. Nothing from a later scan appears in a read (the report, the trend chart and the time-lapse stop at the current scan); later scans are only in a separately labelled retrospective appendix, on request. Labelled "Illustrative research read": no radiologist has used it. The read is kept in the browser across a refresh. Saves as a PDF from the same page. **Trace this finding** (click a finding's wording): the sentence and its source, the tracked lesion's DICOM tracking UID, scan, image, field strength and outline source, the reader's call, and the evidence recorded at the moment of the call (scans up to the current one, cautions, marks; models locked); then, apart, the AI comparison after review and the training provenance of every candidate (training-set hash, what its examples really are, base version, job, checkpoint hash, verified only after a strict reload and inference). Its address (`?view=trace&lesion=17`) reopens it.
5. **Sign-off check for a reporting system.** The same check as an HL7 CDS Hooks 2.0 service: discovery at `/cds-services`, the service at `/cds-services/lesionledger-signoff` on a `report-sign` hook (there is no published HL7 hook for signing a radiology report; this one is ours, with its context defined in `src/lib/domain/cds.ts`). The reporting system sends the two Study Instance UIDs and the draft; it gets a card for each change the draft leaves out (critical when the draft says "no new lesions"), each with a link that opens LesionLedger on those scans and that lesion (`/case/<id>?scans=01-02&lesion=17`). Rules only; it never calls a lesion new. The Standards page has a stand-in reporting system that calls it.
6. **The reader study, built in.** `/study`: a reader types a label and gets their reading list (nine tasks, 16 flagged lesions in the five demo patients), each read in one arm: models hidden until both calls, or models shown from the start. The label fixes the order and arms (seeded, balanced, recomputable). The arm is kept with the read, shown on screen, written into the trace's record of what was visible at each call and into the review record; `/study` compares the arms from the records (reading time per lesion, calls, small foci called new). A pilot: it proves the procedure, not the answer.
7. **Claude, for one job.** If the reader writes their own sentence, Claude proposes which lesion it describes. Rules drop any proposal whose words are not in the sentence and compute every difference from the ledger. The reader accepts each link.
8. **Look back, blinded.** Earlier scans open with outlines hidden. The reader marks what they see and gives a verdict before anything is revealed.
9. **Second readers.** Two published research models, run ahead of time on AWS, hidden until the reader has decided. The lesions the models disagree on come first.
10. **The trainer.** Opened from the second reader, a model's outline opens in its own window as an editable layer, with the expert's outline hidden: loop, brush, grow from a click, take a whole region out. Timed. The corrected outline and what changed are kept.
11. **The whole course.** One page per patient, with the imaging part of RANO-BM for each visit.
12. **Standard files.** DICOM images, a segmentation and a TID 1500 report per scan, one Tracking UID per lesion across scans, read back by a second script and by DCMTK. Accepted findings leave as FHIR.
13. **Registry, and questions in plain words.** The same tracking rule over all 300 patients of the collection. "Ask the registry" turns a question into a filter with Claude; rules run it over all 5,911 lesions and show the filter back in plain words, naming anything the data does not hold.
14. **Models and the retraining loop.** A card for every model, a monthly review, and a release gate (`/models`, `retrain/`).
15. **Every radiologist their own curated model.** Each reader's corrections fine-tune a model of their own, on a cadence: 50 new corrected scans from 10 patients, at most once a month. Scored only against their own outlines, on patients each version never saw, and gated against the model it started from and the best published model, with a beyond-chance rule. Their own mixture of experts learns which published model to trust from what they keep. `/reader` shows them their model, in plain words. It is never shown as an independent second reader, and neither the shared `/models` page nor `/api/provenance` lists a reader's model.

## What is real and what is not

| Real | Not real, and labelled so |
| --- | --- |
| Scans, expert outlines, scanner and treatment data: UCSD-BMETS-Longitudinal (public, CC BY 4.0) | The draft impressions: the dataset has no reports, so they were written for the demonstration |
| Every measurement, flag and sentence: computed by rules from the outlines | Any claim of accuracy: there is none here |
| Two published models really run on the 20 scans of the five demo patients (AWS SageMaker, run as published) | A model trained from readers' corrections: none exists. No radiologist has used the trainer |
| Claude linking, run live. One read sent to the SIIM hackathon server and read back (1 Dec 2026): 219 MR images, the outline (SEG) and the measurement report (SR) by DICOMweb, the findings by FHIR; read back, the report still carried L17's tracking UID and one FHIR Observation was found by it | A connection to a real PACS or reporting system: none. The hackathon server deletes everything every night |
| Curation, test set, gate, registry, trigger and monthly review: tested code that runs today. The training job first ran end to end as a labelled smoke test (30 Nov 2026) | A model for use from that training job: there is none. The smoke test trained for 8 minutes on expert outlines. It has a card on `/models` marked "Smoke test, not for use" and is never shown as a second reader |
| Five research models in six rows (AURORA in two modes) run on 20 rule-chosen patients (74 scans) on AWS, including the BraTS-METS 2023 and 2025 winners and QTIM (`docs/BATCH.md`) | The BraTS 2025 winner as an independent reader: it was very likely trained on these patients, and is labelled so |
| The whole loop, run once (1 Dec 2026) with the collection's expert outlines standing in for one radiologist's corrections: a curated model trained on AWS in four cross-fitted parts, scored, gated, and registered as that reader's candidate (`retrain/README.md`) | A radiologist's corrections: none yet. The stand-in carries no reading time. Its curated model outlined more small new foci than where it started (55 against 45 of 160) but made more extra marks, so the gate held it back |

Lesions are not detected by this software. The ledger is built from the expert outlines supplied with the data.

### What the two models outlined

Expert-outlined lesions each model outlined too, on the 20 demo scans (`docs/model_run.json`):

| Lesion size | AURORA (contrast T1) | nnU-Net BraTS 2024 (four sequences) |
| --- | --- | --- |
| 10 mm or more | 15 of 16 | 16 of 16 |
| 5 to under 10 mm | 9 of 19 | 14 of 19 |
| Under 5 mm | 0 of 23 | 10 of 23 |
| Marks the expert did not make | 6 | 4 |

The models differ on 18 of the 58 lesions. This is agreement with one neuroradiologist's outlines on five hand-picked patients, not accuracy. Those outlines began as a neural network's first pass, so a network of the same family may agree with them more than an unrelated one. Details and method: `docs/DATA_CHECK.md`.

## Pages

`/` the product site · `/cases` the worklist · `/case/<id>` the reading screen (`?view=report` opens its Report view) · `/case/<id>/response` the patient's course · `/case/<id>/standards` the standard files and their read-back check · `/trainer/<id>?scan=NN` the trainer · `/registry` every patient's lesions · `/study` the reader study · `/models` model versions, the monthly review and the gate · `/agreement` two readers on the same scans · `/reader` a reader's own summary and their own curated model · `/tissue/<id>` a resected lesion with its slide.

## Run

```bash
npm install
npm run dev -- --port 3130
```

Open http://localhost:3130. The app needs `webdata/`, built by `scripts/build_cases.py` from the downloaded files (the data is not in this repository; what was downloaded and how is in `docs/DATA_CHECK.md`).

Keys are optional and stay out of the code: `bash scripts/set_keys.sh` asks for them with the input hidden and writes `.env.local`. `node scripts/check_keys.mjs` says whether each is accepted. A hosted copy must run without the hackathon key and without `LESIONLEDGER_SAVE_CORRECTIONS`, because the app has no sign-in. For the same reason the routes that spend, save or read a private account (Claude, the hackathon server, saved corrections, AWS) answer only on localhost or a host listed in `LESIONLEDGER_ALLOWED_HOSTS`, and request bodies are size-capped. The sign-off service stays open to any caller: it holds no key and stores nothing. Pages still open from another device on the network. This stops other web pages; it does not stop a program on the same network that forges headers, so on shared Wi-Fi keep the keys off or the port unreachable. A hosted copy needs `LESIONLEDGER_BASE_URL` and `LESIONLEDGER_ALLOWED_HOSTS`, which `scripts/aws/deploy_site.sh` sets.

The Python side (pipelines, model batch, retraining loop) needs Python 3.12:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

Checks. All but the last run on every push (`.github/workflows/ci.yml`). The browser tests need the scans, so they run where the data is.

```bash
npm run typecheck && npm run lint && npm test                            # types, lint, rules (vitest)
NEXT_DIST_DIR=.next-build npm run build                                  # a production build beside the running app
.venv/bin/python -m unittest discover -s scripts/batch/tests -t .        # the model batch
.venv/bin/python -m unittest retrain.tests.test_pipeline retrain.tests.test_mixture retrain.tests.test_cycle   # the retraining loop
npm run e2e                                                              # browser, desktop and phone (needs the app on :3130)
```

## Map

**The app**
- `src/lib/domain/`: the rules, with no model and no network. `ledger.ts` (comparison), `draft.ts` (sign-off check and sentence templates), `lookback.ts`, `response.ts` (imaging part of RANO-BM), `link.ts` (vetting Claude's proposals), `exports.ts` (FHIR and the review record), `correction.ts` (what a reader changed in the trainer), `agreement.ts`, `reader-summary.ts`, `timing.ts`.
- `src/components/`: `workstation`, `scan-view` (NiiVue), `lookback`, `second-reader`, `trainer`, `link-dialog`, `export-dialog`, `brain3d` (three.js).
- `src/app/api/`: `link` (Claude; the ledger is rebuilt on the server, rate limited, same origin), `ask` (Claude writes a registry filter; `src/lib/domain/ask.ts` runs it and checks against the cohort scripts' figures), `siim` (sending; create-only, five record types), `corrections` (keeps a corrected outline on this computer; off by default), `status`.

**The data pipeline** (`scripts/`)
- `build_cases.py`: tracks lesions across scans, measures them, writes display volumes, label maps and 3D meshes.
- `export_standards.py`, `read_standards.py`: DICOM out, and the read-back check.
- `registry.py`, `cohort_pattern.py`, `cohort_sizes.py`: the 300-patient figures.
- `model_slot.py`: compares a model's mask with the expert annotation, lesion by lesion.

**Models on AWS** (`scripts/aws/`)
- `launch_aurora.sh`, `launch_model.sh`, `aurora/`, `nnunet_met/`: one SageMaker GPU job per model, run as published.
- `fetch_aurora.py`, `fetch_nnunet.py`, `summarize_model.py`: bring the outlines back, compare, summarise.
- The app's own line to AWS is `src/lib/server/aws.ts`. The Models page reads the SageMaker jobs and the private S3 bucket when it opens (`/api/aws`), and a correction saved in the trainer is copied to the bucket (`corrections/<reader>/`) when `LESIONLEDGER_CORRECTIONS_TO_S3=1`. It uses the AWS sign-in on the computer (`aws login`); no access key is stored. A copy with no sign-in says "Not connected" and shows the recorded results. The app never starts, stops or deletes anything on AWS.

**The model batch** (`scripts/batch/`, `docs/BATCH.md`)
- `select_patients.py` (20 patients by a written rule), `launch_download.sh` (TCIA to S3 on AWS CodeBuild), `collect.py`, `score.py` (by lesion size, with intervals over patients), `pick_demo.py` and `demo_sheet.py` (demo cases by rule, `docs/DEMO_CASES.md`). Container models: `scripts/aws/containers/`, `scripts/aws/batch_models.sh`, `scripts/aws/brats_atlas/`, `scripts/aws/qtim/`.

**The retraining loop** (`retrain/`, with its own README)
- `pull.py` (readers' corrections down from S3), `curate.py`, `testset.py`, `gate.py`, `trigger.py`, `registry.py`, `review.py`, `collect.py`, `train/finetune.py`.
- Every reader's own model: `cycle.py` (one pass on a cadence: label sets, the queue for the four training machines, collect, score, gate, register), `readers.py` (a workspace per reader), `folds.py`, `crossfit/`, `launch_crossfit.sh`, `collect_crossfit.py`, `mixture.py` (the mixture of experts and its router). The app reads it in `src/lib/server/reader-models.ts`, `src/lib/domain/reader-model.ts`, `src/components/curated-model.tsx`.

**Documents** (`docs/`)
- `DATA_CHECK.md` (what was downloaded, every check, and every model run or where it is recorded), `RESEARCH.md` (sourced evidence), `PITCH.md` (project page draft and stage script), `architecture.png` and `architecture-detail.png` (drawn by `scripts/architecture_overview.py` and `scripts/architecture.py`).

## Licence

Copyright (c) 2026 Bhavyasri Vunnava. All rights reserved (`LICENSE`). The data, models and libraries used keep their own licences (`NOTICE.md`); a model fine-tuned from the nnU-Net BraTS 2024 weights is non-commercial, like them. How to cite: `CITATION.cff`. Data and keys: `SECURITY.md`. Research prototype on public, de-identified data: not a medical device, not for diagnosis or treatment.
