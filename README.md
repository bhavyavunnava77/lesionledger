# LesionLedger

Every brain metastasis gets an identity that follows the patient. LesionLedger follows every lesion across every scan, shows which one is new and which one came back, checks that the draft report accounts for each before sign-off, and writes the result as standard DICOM and FHIR. A research prototype for the RSNA 2026 Vibe Coding Hackathon. Not a medical device.

![The reading screen: prior and current scan, the lesion ledger and the draft impression](public/site/compare.webp)

## How it works

**From scan to signed report, with the radiologist deciding at every step.** (1) A scan arrives; research models have already outlined it, offline, and their outlines are stored. (2) The radiologist reviews: accepts, corrects or rejects each outline, with the earlier scans beside it. (3) Every lesion keeps one identity across scans, so "new" is checked against the whole history; the look back at earlier scans is done with outlines hidden, and the models' outlines are shown once the reader's own calls are in, so a second opinion cannot steer the first (`tests/e2e/flows.spec.ts`: the look back, and "stage rehearsal"). (4) Each call, its source and its timing are recorded, and the draft report is checked against the ledger before sign-off. (5) The result leaves as DICOM SEG, SR (TID 1500) and FHIR, stored on an archive over DICOMweb and read back. The reader's corrections train a model of their own, which has to pass a release gate.

![System architecture](docs/architecture.png)

Every box in the diagram is listed with the code behind it in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Public copy

https://d11khx8d8sfhzd.cloudfront.net is the app running on AWS (a container on ECS Fargate behind CloudFront, `scripts/aws/deploy_site.sh`). It holds no key, has no sign-in, and cannot send or save: the hackathon server, the archive panel, Claude and saved corrections are switched off there in code (`LESIONLEDGER_PUBLIC=1`), and each says so on screen. It shows the same public, de-identified scans and the same recorded results as a local copy. `bash scripts/aws/deploy_site.sh down` stops it.

## Run

```bash
npm install
npm run dev -- --port 3130
```

Open http://localhost:3130. The app listens on this computer only; `npm run dev:lan -- --port 3130` opens it to the local network.

**The data is not in this repository.** The app reads display files from `webdata/`, built from two public collections (what was downloaded, and how, is in `docs/DATA_CHECK.md`):

```bash
.venv/bin/python scripts/build_cases.py .                                # webdata/: display volumes, lesion identity, meshes
.venv/bin/python scripts/match_quality.py webdata/ucsd                   # matches the rule cannot settle (split, merge, weak)
.venv/bin/python scripts/export_standards.py . && .venv/bin/python scripts/read_standards.py .   # DICOM SEG and SR, and the read-back check
.venv/bin/python scripts/registry.py . docs/registry.json                # the 300-patient registry
```

The research models' outlines come from AWS jobs (`scripts/aws/`, `docs/BATCH.md`) and are fetched into `webdata/` by `scripts/aws/fetch_*.py`. The tissue slides (`webdata/yale/*/slide_files`) were cut into Deep Zoom tiles by hand; no script here does that step. Without the data, the public copy above shows the same screens.

Keys are optional and stay out of the code: `bash scripts/set_keys.sh` asks for them with the input hidden and writes `.env.local`. `node scripts/check_keys.mjs` says whether each is accepted. A hosted copy must run without the hackathon key and without `LESIONLEDGER_SAVE_CORRECTIONS`, because the app has no sign-in. For the same reason the routes that spend, save or read a private account (Claude, the hackathon server, saved corrections, AWS) answer only on localhost or a host listed in `LESIONLEDGER_ALLOWED_HOSTS`, and request bodies are size-capped. The sign-off service stays open to any caller: it holds no key and stores nothing. With `npm run dev:lan`, pages also open from another device on the network. This stops other web pages; it does not stop a program on the same network that forges headers, so on shared Wi-Fi keep the keys off or the port unreachable. A hosted copy needs `LESIONLEDGER_BASE_URL` and `LESIONLEDGER_ALLOWED_HOSTS`, which `scripts/aws/deploy_site.sh` sets.

The Python side (pipelines, model batch, retraining loop) needs Python 3.12:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

Checks. All but the last two run on every push (`.github/workflows/ci.yml`). The browser tests and the evaluations need the scans, so they run where the data is.

```bash
npm run typecheck && npm run lint && npm test                            # types, lint, rules (vitest)
NEXT_DIST_DIR=.next-build npm run build                                  # a production build beside the running app
.venv/bin/python -m unittest discover -s scripts/batch/tests -t .        # the model batch
.venv/bin/python -m unittest retrain.tests.test_pipeline retrain.tests.test_mixture retrain.tests.test_cycle   # the retraining loop
.venv/bin/python -m unittest scripts.tests.test_match_quality scripts.tests.test_match_sensitivity scripts.tests.test_read_fhir   # match checks, sensitivity, FHIR read-back
npm run e2e                                                              # browser, desktop and phone (needs the app on :3130)
npm run evaluate                                                         # the evaluations in docs/EVALUATION.md (needs the scans)
```

## What is real and what is not

| Real | Not real, and labelled so |
| --- | --- |
| Scans, expert outlines, scanner and treatment data: UCSD-BMETS-Longitudinal (public, CC BY 4.0) | The draft impressions: the dataset has no reports, so they were written for the demonstration |
| Every measurement, flag and sentence: computed by rules from the outlines | Any claim of accuracy: there is none here |
| Two published models really run on the 20 scans of the five demo patients (AWS SageMaker, run as published) | A model trained from readers' corrections: none exists. No radiologist has used the trainer |
| Claude linking, run live. One read sent to the SIIM hackathon server and read back (1 Dec 2026): 219 MR images, the outline (SEG) and the measurement report (SR) by DICOMweb, the findings by FHIR; read back, the report still carried L17's tracking UID and the finding was found by it as a FHIR Observation (two of them: the scan was sent twice that evening) | A connection to a real PACS or reporting system: none. The hackathon server deletes everything every night |
| Curation, test set, gate, registry, trigger and monthly review: tested code that runs today. The training job first ran end to end as a labelled smoke test (30 Nov 2026) | A model for use from that training job: there is none. The smoke test trained for 8 minutes on expert outlines. It has a card on `/models` marked "Smoke test, not for use" and is never shown as a second reader |
| Five research models in six rows (AURORA in two modes) run on 20 rule-chosen patients (74 scans) on AWS, including the BraTS-METS 2023 and 2025 winners and QTIM (`docs/BATCH.md`) | The BraTS 2025 winner as an independent reader: it was very likely trained on these patients, and is labelled so |
| The whole loop, run once (1 Dec 2026) with the collection's expert outlines standing in for one radiologist's corrections: a curated model trained on AWS in four cross-fitted parts, scored, gated, and registered as that reader's candidate (`retrain/README.md`) | A radiologist's corrections: none yet. The stand-in carries no reading time. Its curated model outlined more small new foci than where it started (55 against 45 of 160) but made more extra marks, so as trained the gate held it back. Vetted, with the marks it makes alone held back as questions for the reader, it passes the gate against the model it started from; it is still below the best published model |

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

## What was evaluated

`docs/EVALUATION.md` holds the functional evaluations, each regenerated by a script:

- **Three cases** in the app: a lesion that comes back (BMETS0232), a change of scanner with the models disagreeing (BMETS0105), and a draft that leaves out a lesion that grew (BMETS0224). Every stated fact is asserted against the data (`evaluation/cases.eval.ts`).
- **Report reconciliation** on reports with known content (`npm run evaluate` → `docs/reconciliation_eval.json`): what the sign-off check raised, what it missed and where it raised a false alert, with the failures explained.
- **Matching sensitivity** at 1 to 5 mm over all 300 patients (`scripts/match_sensitivity.py` → `docs/match_sensitivity.json`).
- **The learning workflow and the release gate**: which models were really trained, what was only collected, what was a stand-in or synthetic, and the gate's answers re-run from stored outputs.
- **Acquisition differences** shown from the collection's own tables, and how a reader records a limited comparison.
- **The SIIM round trip**, DICOMweb and FHIR.

These are checks that the software does what it says. None is a clinical validation.

## Limits

The site says in one line that it is a research prototype and not a medical device. The full list is here:

- **It does not find lesions.** The ledger is built from the collection's expert annotations. The two research models shown as second readers differ on 18 of 58 lesions on the five demo patients: agreement with one expert on hand-picked cases, not accuracy.
- **The draft reports are written for demonstration.** The collection has no reports.
- **It is not a medical device.** Nothing here is for diagnosis or treatment.
- **The response summary is imaging only.** RANO-BM also needs steroid dose, clinical status and a confirming scan.
- **No hospital system has loaded its files.** Two toolkits read them back, and one scan made a verified round trip through the SIIM hackathon server's archive and FHIR server.
- **A small focus is not settled here.** The app shows T1 before and after contrast and FLAIR, not diffusion or susceptibility images.
- **It does not know which lesions were treated.** Regrowth after radiation can be recurrence or treatment effect; the app does not choose.
- **Claude translates words.** It never measures, counts, reads images or writes report text.
- **Lesion matching is a rule,** overlap within a few millimetres, not checked against a radiologist.
- **No radiologist has corrected a case yet.** The loop that trains a reader's own model has run once, on expert outlines standing in.

## More

- [`docs/FEATURES.md`](docs/FEATURES.md): what each part does, screen by screen, and the list of pages.
- [`docs/INTEROPERABILITY.md`](docs/INTEROPERABILITY.md): the DICOMweb and FHIR round trip, the tested workflow, and how to point the app at another archive.
- [`docs/EVALUATION.md`](docs/EVALUATION.md), [`docs/DATA_CHECK.md`](docs/DATA_CHECK.md), [`docs/BATCH.md`](docs/BATCH.md): the evaluations, every check on the data, and the model batch.
- [`retrain/README.md`](retrain/README.md): the retraining loop and its release gate.
- [`SECURITY.md`](SECURITY.md), [`NOTICE.md`](NOTICE.md), [`CITATION.cff`](CITATION.cff).

## Map

**The app**
- `src/lib/domain/`: the rules, with no model and no network. `ledger.ts` (comparison), `draft.ts` (sign-off check and sentence templates), `lookback.ts`, `response.ts` (imaging part of RANO-BM), `link.ts` (vetting Claude's proposals), `exports.ts` (FHIR and the review record), `correction.ts` (what a reader changed in the trainer), `agreement.ts`, `reader-summary.ts`, `timing.ts`.
- `src/components/`: `workstation`, `scan-view` (NiiVue), `lookback`, `second-reader`, `trainer`, `link-dialog`, `export-dialog`, `brain3d` (three.js). `app-nav` is the one navigation bar of every page outside the reading screen. Component styles (`.btn`, `.seg`, `.glass`) live in the CSS components layer (`src/app/globals.css`), so a utility class on the same element always applies; a toggle that is on (`aria-pressed`) looks on.
- `src/app/api/`: `link` (Claude; the ledger is rebuilt on the server, rate limited, same origin), `ask` (Claude writes a registry filter; `src/lib/domain/ask.ts` runs it and checks against the cohort scripts' figures), `siim` (sending; create-only, five record types), `pacs` (the archive panel: query, retrieve, store, verify over DICOMweb), `slice` (one axial slice as a picture, for the report and for the pane while a scan loads), `aws` (reads job and bucket state for the Models page), `provenance`, `corrections` (keeps a corrected outline on this computer; off by default), `status`. `src/lib/client/scans.ts` fetches each display file once for the whole page.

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
- Every reader's own model: `cycle.py` (one pass on a cadence: label sets, the queue for the four training machines, collect, score, gate, register), `readers.py` (a workspace per reader), `folds.py`, `crossfit/`, `launch_crossfit.sh`, `collect_crossfit.py`, `mixture.py` (the mixture of experts and its router), `vetting.py` (which of a reader's model's marks stand, and the second-look list). The app reads it in `src/lib/server/reader-models.ts`, `src/lib/domain/reader-model.ts`, `src/components/curated-model.tsx`.

**Documents** (`docs/`)
- `ARCHITECTURE.md` with `architecture.svg` and `architecture.png`: the system diagram, every box listed with the code that backs it.
- `FEATURES.md`, `INTEROPERABILITY.md`, `EVALUATION.md`, `DATA_CHECK.md` (what was downloaded, every check, and every model run or where it is recorded), `BATCH.md`, `DEMO_CASES.md`, `RESEARCH.md` (sourced evidence), `PITCH.md` (the project page and stage script), `READER_SESSION.md` (how a reading session with a radiologist would be run).
- Records the pages and documents read: `docs/*.json` (cohort counts, registry, model scores, the evaluations, the archive and FHIR read-backs) and `docs/examples/`.
- `deck/`: the stage deck (`LesionLedger_RSNA2026.pptx`), its build script and its list of sources.
- The product site's images (`public/site/`) are retaken from the running app by `node scripts/screens_site.mjs` and `node scripts/hero_poster.mjs`.

**Tests and evaluations**
- `tests/unit/` and `tests/integration/` (vitest; no data needed), `tests/e2e/` (Playwright, desktop and phone; needs the scans), `scripts/tests/`, `scripts/batch/tests/` and `retrain/tests/` (Python).
- `evaluation/`: the evaluations behind `docs/EVALUATION.md` (`npm run evaluate`).

## Licence

Copyright (c) 2026 Bhavyasri Vunnava. All rights reserved (`LICENSE`). The data, models and libraries used keep their own licences (`NOTICE.md`); a model fine-tuned from the nnU-Net BraTS 2024 weights is non-commercial, like them. How to cite: `CITATION.cff`. Data and keys: `SECURITY.md`. Research prototype on public, de-identified data: not a medical device, not for diagnosis or treatment.
