# LesionLedger: system architecture

Research prototype on public, de-identified scans. Not a medical device.

![LesionLedger system architecture](architecture.png)

Solid blue arrow: a live call at run time. Dashed grey arrow: offline work, or files made ahead of time. The outbound calls (hackathon server, Claude, saved corrections) exist on the local copy only; the public copy holds no key. The vector original is `architecture.svg`.

## Each box, where it lives, what it does

| Box | Where it lives in the repo | What it does |
| --- | --- | --- |
| **Data in** | | |
| UCSD-BMETS-Longitudinal | Not in the repository. What was downloaded and how: `docs/DATA_CHECK.md`; raw files under `data/raw/` on the build computer | The public collection (TCIA, CC BY 4.0, de-identified): MRI scans, the expert annotation, scanner and treatment tables. The only source of scans on the reading screen |
| Python pipeline | `scripts/build_cases.py`, `scripts/match_quality.py`, `scripts/export_standards.py`, `scripts/read_standards.py`, `scripts/registry.py`, `scripts/cohort_pattern.py`, `scripts/cohort_sizes.py`, `scripts/match_sensitivity.py` | Offline. Splits the expert annotation into lesions, follows each lesion across a patient's scans (3 mm rule), measures it, lists the matches a reader should check, counts the cohort patterns, and writes the DICOM objects. It does not detect lesions |
| Precomputed files | `webdata/` (not in git): `ucsd/<patient>/case.json`, `matches.json`, `standards.json`, display volumes and label maps, `NN_model*.json`; `dicom/<patient>/<scan>/{mr/, seg.dcm, sr.dcm}`. Cohort records in `docs/*.json` | Everything the app shows, made ahead of time. The server only reads these files |
| **Research models** | | |
| AWS SageMaker GPU jobs | `scripts/aws/launch_aurora.sh`, `scripts/aws/launch_model.sh`, `scripts/aws/batch_models.sh`, `scripts/aws/containers/mirror.sh`, `scripts/aws/aurora/`, `nnunet_met/`, `qtim/`, `brats_atlas/` | Published research models run as published, one GPU job per model, on scans in a private S3 bucket. Nothing is trained here. No model runs at reading time |
| Second readers (stored) | `scripts/aws/fetch_aurora.py`, `scripts/aws/fetch_nnunet.py`, `scripts/model_slot.py`, `scripts/aws/summarize_model.py`; shown by `src/components/second-reader.tsx` | AURORA 0.2.7 and the DKFZ nnU-Net for BraTS 2024, on the 20 scans of the five demo patients. Their outlines are brought back, compared with the expert annotation lesion by lesion, and stored beside each scan. The app shows them only as second readers, after the reader's own calls |
| Model batch (scored) | `scripts/batch/` (`select_patients.py`, `collect.py`, `score.py`), `docs/BATCH.md`, `docs/batch_scores.json` | Five research models in six rows on 74 scans of 20 rule-chosen patients: AURORA (two input modes), nnU-Net BraTS 2024, QTIM Brain-Mets-Seg, the BraTS-METS 2023 winner and the BraTS-METS 2025 winner (very likely trained on these patients, labelled not independent). Agreement figures only; not shown on the reading screen |
| **Application** | | |
| Browser: React, NiiVue (WebGL) | `src/components/` (`workstation.tsx`, `scan-view.tsx`, `lookback.tsx`, `second-reader.tsx`, `pacs-panel.tsx`, `export-dialog.tsx`, `trainer.tsx`); rules in `src/lib/domain/` (`ledger.ts`, `draft.ts`, `matches.ts`, `lookback.ts`, `exports.ts`) | The reading screen: linked prior and current scans, the lesion ledger, the blinded look back, the draft sign-off check, the second-reader panel, the PACS panel. The rules run with no model and no network |
| Next.js server | `src/app/` pages; `src/app/data/[...path]/route.ts`; `src/app/api/{ask,link,siim,pacs,corrections,aws,slice,status,provenance}`; `src/app/cds-services/`; `src/lib/server/` | Serves the pages and the precomputed files, and makes every outbound call. Keys stay here. Routes that spend, send or save answer only to this app's own pages on an allowed host (`src/lib/server/origin.ts`) |
| Claude (text only, no images) | `src/lib/server/ai.ts`, `src/app/api/link/route.ts`, `src/app/api/ask/route.ts`, `src/lib/domain/link.ts`, `src/lib/domain/ask.ts` | Two jobs, both text in and a proposal out. It proposes which draft sentence describes which ledger lesion; rules drop any proposal not backed by the sentence, and the reader accepts each link. It turns a registry question into a filter; rules run the filter and do all the counting. It is sent ledger values and text, never images. Claude API or Amazon Bedrock; off when no key is set |
| **Standards and interoperability** | | |
| DICOM SEG + SR (TID 1500) | Written by `scripts/export_standards.py`, stored in `webdata/dicom/`; sent by `src/lib/server/pacs.ts` and `src/lib/server/siim.ts` (STOW-RS) | One segmentation and one TID 1500 measurement report per scan, with one tracking UID per lesion on every scan it appears on. They carry the expert annotation; the reader's calls travel in the FHIR findings |
| FHIR R4 transaction bundle | Built by `src/lib/domain/exports.ts` (`fhirBundle`) in the browser; checked and sent by `src/app/api/siim/route.ts` and `src/lib/server/siim.ts` | The findings the reader accepted, each an Observation carrying the lesion's DICOM tracking UID, with Provenance. The server sends it only as a create-only transaction of five record types |
| SIIM hackathon server | Remote: `https://hackathon.siim.org` (`src/lib/server/siim.ts`), an Orthanc archive and a HAPI FHIR server behind an API key | The archive the PACS panel talks to: QIDO-RS (query), WADO-RS (retrieve and verify), STOW-RS (store), and one FHIR transaction. At most four requests in flight, Retry-After honoured. One scan of one patient was sent and read back (1 Dec 2026; the send is in `docs/DATA_CHECK.md`, the read-back check that followed it in `docs/pacs_roundtrip.json`). It deletes uploads every night |
| Independent read-back | `scripts/read_standards.py` (highdicom, and DCMTK `dsrdump`), `scripts/read_fhir.py`, `docs/fhir_readback.json`; `scripts/pacs_roundtrip.mjs` | Programs that did not write the files rebuild each lesion's history from the DICOM files alone, and read the FHIR finding back from the bundle and from the HAPI FHIR server by tracking UID |
| Reporting system (stand-in) | `src/components/signoff-hook.tsx` on `/case/<id>/standards`; service in `src/app/cds-services/` and `src/lib/domain/cds.ts` | A page in the app that calls the sign-off check as an HL7 CDS Hooks 2.0 service (`report-sign` hook, our own definition). The service answers with cards and stores nothing. No real reporting system is connected |
| **Learning loop** | | |
| Trainer corrections | `src/components/trainer.tsx`, `src/app/api/corrections/route.ts`, `src/lib/server/aws.ts` (`storeCorrection`), `retrain/pull.py` | A reader corrects a model's outline; the mask and its record are saved under `results/corrections/` and, when switched on, copied to the private S3 bucket. Off by default. Built and tested; no radiologist has corrected a case |
| Training cycle | `retrain/cycle.py`, `curate.py`, `folds.py`, `trigger.py`, `crossfit/`, `launch_crossfit.sh`, `train/finetune.py`, `personalize.py` | Curates labels and fine-tunes the published nnU-Net in four cross-fitted SageMaker jobs. Real runs: a smoke test (30 Nov 2026) and one full cycle (1 Dec 2026), both with the collection's expert annotation standing in for a reader's corrections. The personalisation path was proven once with synthetic edits |
| Release gate | `retrain/gate.py`, `retrain/vetting.py`, `retrain/config.py`, `results/readers/<reader>/gate.json` | Scores a candidate against the published models by lesion size and asks that a gain be beyond chance. Real run on stored outputs: the curated model as trained was held back |
| Model registry | `retrain/registry.py`, `retrain/registry.json`, `retrain/review.py`; shown on `/models` and `/reader` | Every version with its labels, base model, job and gate answer. Holds two published models, one smoke test and one stand-in candidate. Promotion needs a passed gate and a named person; nothing has been promoted |
| **Hosting** | | |
| Local workstation copy | `npm run dev`, keys in `.env.local` (written by `scripts/set_keys.sh`) | The copy used for the demonstration. It holds the keys, so it can send to the hackathon server, call Claude and save corrections |
| Public copy on AWS | `Dockerfile` (`LESIONLEDGER_PUBLIC=1`), `scripts/aws/deploy_site.sh`, `scripts/aws/site/buildspec.yml` | The same app as a container: CodeBuild builds the image and pushes it to ECR; ECS Fargate runs it behind a load balancer that only CloudFront may reach. No key in the image, no sign-in; sending, saving, Claude and the AWS connection are switched off in code |

Two things are not drawn, to keep the picture readable. On the local copy the Models page reads the SageMaker job list and the private S3 bucket through the signed-in AWS command-line tool (`src/app/api/aws/route.ts`, read-only). And `webdata/` also holds five resections from a second public collection (Yale Brain-Mets-Lung-MRI-Path-Segs) for the `/tissue` pages.

## What is not in this system

- No lesion detection. The ledger is built from the expert annotation supplied with the collection.
- No model at reading time. The research models ran ahead of time on AWS; the app shows their stored outlines.
- No database, no message queue, no sign-in and no user accounts. State is files on disk and the read kept in the browser.
- No clinical PACS, viewer, worklist, HL7 v2 feed or reporting system. The only archive used is the SIIM hackathon server; the reporting system is a stand-in page.
- No hospital data. Public, de-identified scans only.
- No model trained on a radiologist's corrections, and no model released for use. No radiologist has read cases in LesionLedger.
- No images sent to Claude, and no measurement or classification by Claude.
- No scheduled job on AWS. The monthly review and the cycle are run by hand; the schedule is written down in `retrain/README.md` and set up in no account.
- No claim of clinical performance. Model figures are agreement with one expert team's annotation.
