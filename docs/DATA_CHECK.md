# UCSD-BMETS-Longitudinal: data check (26 Nov 2026)

Source: https://www.cancerimagingarchive.net/collection/ucsd-bmets-longitudinal/ (DOI 10.7937/5ejb-9g94), version 1, updated 2026-10-05. All parts **CC BY 4.0**; citation required (Correia de Verdier et al., 2026).

## What the collection is
- 300 adults with intracranial metastases, 1,065 MRI timepoints (2016 to 2023), NIfTI only (`BMETSXXXX_YY-<seq>.nii.gz`).
- Every timepoint has t1n, t1c, t2, t2f; most also T1c FSE, DWI/ADC, SWAN/GRE, ASL.
- Skull-stripped (HD-BET); **every series registered (affine) to the first timepoint's t1c**, in the patient's native space.
- Masks `BMETSXXXX_YY-seg.nii.gz`, BraTS labels: 1 non-enhancing core, 2 surrounding FLAIR hyperintensity, 3 enhancing, 4 resection cavity; nnU-Net pre-segmentation corrected in ITK-SNAP, approved by a board-certified neuroradiologist. One mask per timepoint (no per-lesion IDs; lesions must be split by connected components).
- Images: one 163 GB IBM Aspera package. Tables: direct links (downloaded here, `data/tcia_meta/`).

## What the tables show (computed from the downloaded TSVs)
- Timepoints per patient: 4 for 214 patients, 3 for 37, 2 for 49.
- Primary: lung 113 (+1 GI + lung), breast 78, other 34, melanoma 27, GI 22, renal 17, prostate 7; not recorded for 1.
- 17 patients include a normal MRI before diagnosis; 59 had resection before the first MRI.
- Radiation between scans: 1st→2nd 127 of 300; 2nd→3rd 94 of 240; 3rd→4th 26 of 208.
- Interval 1st→2nd MRI: median 1.2 months (10th–90th percentile 0 to 3.6).
- Scanner: 3 T 635 timepoints, 1.5 T 430. Of 765 consecutive pairs, **295 change field strength (178 go 1.5 T → 3 T)** and 374 change scanner model. A small "new" focus after a 1.5 T → 3 T change may reflect better detection, not a new lesion; the tool should say so.

## Not in the tables
- Lesion counts, which pairs contain a new lesion, and per-patient folder sizes. These need the masks.
- Average size is about 153 MB per timepoint (163 GB / 1,065), so roughly 0.6 GB for a four-timepoint patient.
- No radiology reports: any draft impression in a demo is written by the team and must be labelled illustrative.

## Five patients downloaded (26 Nov 2026)
Masks, contrast T1 and FLAIR for every timepoint of BMETS0232 (melanoma), BMETS0224 (lung), BMETS0245 (lung), BMETS0105 (breast), BMETS0099 (breast): 60 files, 161 MB, in `data/raw/cases/` (fetched with IBM's `ascli` from the public Faspex link; tools in `.tools/`, transfer SDK in `~/.aspera/sdk`).

T1 before contrast (`t1n`) for the same five patients was added on 28 Nov 2026: 20 files, 75 MB, same folder. `build_cases.py` writes it as `<scan>_t1n.nii.gz` when the file is present, and stops if its grid differs from the contrast T1.

`scripts/ledger.py` splits each mask into lesions (labels 1+3, 26-connected), matches consecutive timepoints (overlap after 3 mm dilation; within 10 mm = uncertain), writes `results/ledger.json`. `scripts/preview.py` renders prior/current contrast-T1 pairs (`results/previews/`, zoomed crops `*_zoom.png`) and checks whether a "new" lesion was present on an earlier scan. All timepoints of each patient share one grid, as documented.

| Patient | Field strength | What the masks show |
|---|---|---|
| BMETS0105 (breast) | 1.5 → 3 → 3 → 3 T | tp1: 16 lesions, 23.6 mL; tp2: 0.07 mL (large lesion gone, resection-cavity label appears, so likely resected though the sheet records resection only before tp1) **plus 2 tiny new foci (3–4 mm) after the 1.5 → 3 T switch**; tp2→3: several new foci, one clearly visible enhancing focus (~5 mm, both 3 T) |
| BMETS0232 (melanoma) | all 1.5 T | tp1→2: **clear new enhancing lesion ~10 mm**, 98 mm from the only prior lesion (radiotherapy in between); tp3→4: a focus "new" against tp3 but present on tp1–2 (reappeared, not new) |
| BMETS0099 (breast) | all 3 T | tp2→3: tiny (~2 mm) new focus, not seen at tp4: ambiguous |
| BMETS0224 (lung) | all 3 T | two stable lesions tp1–3, then growth at tp4 (0.49 → 2.19 mL) |
| BMETS0245 (lung) | 1.5 → 1.5 → 3 → 3 T | burden falls to zero by tp3 (complete response on the masks) |

Caveats: lesions are from the supplied expert masks, not detected by our code; ages are given to 0.1 year, so intervals are approximate; the matcher takes about 4 minutes for five patients (unoptimised; fine for precomputing).

## Yale Brain-Mets-Lung-MRI-Path-Segs (pathology link), checked 26 Nov 2026
TCIA https://www.cancerimagingarchive.net/collection/brain-mets-lung-mri-path-segs/ (DOI 10.7937/k0sm-y874), all parts CC BY 4.0; paper Sci Data 2026;13:40 (article CC BY-NC-ND). 103 patients, 111 resections; pre-op T1CE + FLAIR (NIfTI), core and whole-tumour masks, one H&E slide per resection (SVS, 20x), clinical sheet. MRI+masks 622 MB, slides 18.6 GB (both Aspera), sheet 367 KB (downloaded to `data/yale_meta/`). TCIA labels the MRI part "BraTS 2023 Challenge", so segmentation models trained on BraTS-METS may have seen these scans.

From the sheet: subtypes Adenocarcinoma/LUAD 79, SCLC 12, other NSCLC 20; 48 resections with a single lesion at diagnosis. 17 single-lesion cases have thin (≤1.5 mm) T1CE, FLAIR and a 1.5–5 cm lesion (e.g. YG_0PGQQ6USQ9JB, YG_VNUGR99FHDRB, YG_L0WV7DL4DNW0). The paper's example YG_0CBM148C1MFN is SCLC, 1.2 cm, right parietal, but 2 lesions at diagnosis (slide maps to the right parietal one by the location label).

Eight patients had two resections; **most second resections are at a different site** (e.g. right frontal → right cerebellum), so they are not the same lesion over time. Closest same-site pair: YG_PFJCP49KY2YS (left superior frontal gyrus 3.0 cm, 1.5 T thin T1CE, age 55 → left frontal 3.9 cm, 3 T thin T1CE, age 57). Each MRI is pre-operative and not registered to the other.

### Five Yale resections downloaded (26 Nov 2026)
`data/raw/yale/mri/` (T1CE, FLAIR, core and whole-tumour masks) and `data/raw/yale/wsi/` (H&E SVS), 1.3 GB in all, fetched with `ascli` from the TCIA public Faspex links.

| Accession | Patient | Lesion (sheet) | Core mask | Slide (level 0) |
|---|---|---|---|---|
| YG_VNUGR99FHDRB | YG_5FDHH1V8CXIN | adenocarcinoma, right frontal, 3.4 cm | 1 component, 18.8 mL | 35,419 × 38,845 px |
| YG_L0WV7DL4DNW0 | YG_KXAQ4834P657 | adenocarcinoma, right occipital, 2.4 cm | 1 component, 8.0 mL | 44,224 × 46,205 px |
| YG_0PGQQ6USQ9JB | YG_XNF8USP7AAFH | adenocarcinoma, right parietal, 2.3 cm | 1 component, 2.8 mL | 42,011 × 48,050 px |
| YG_D79WDV6LM56N | YG_PFJCP49KY2YS | adenocarcinoma, left superior frontal gyrus, 3.0 cm (1st resection) | 1 component, 16.4 mL | 39,775 × 62,808 px |
| YG_EBD55KZ1V8NM | YG_PFJCP49KY2YS | adenocarcinoma, left frontal, 3.9 cm (2nd resection, ~2 years later) | 1 component, 18.9 mL | 35,416 × 42,537 px |

All masks share the T1CE grid. Slides are Aperio pyramids at 20x (0.525 µm/pixel) with reduced levels (1/4, 1/16), a thumbnail and small associated images. **When rendering, use only the tissue pyramid levels; never display associated label or macro images**, which can carry slide labels.

## Annotation pattern: how often could looking further back be informative? (26 Nov 2026)
`scripts/annotation_pattern.py` counts, over the built cases, lesions that are annotated on a current scan (third or later), have **no linked annotation on the scan just before**, and **do have one on an older scan**. Lesions are linked across scans by the 3 mm rule in `build_cases.py`.

**Loaded subset only (the five UCSD patients in the app, chosen by hand): 1 of 8 eligible lesion comparisons, across 3 patients with an eligible comparison (5 patients loaded, all with four timepoints).** The one is BMETS0232 L1 on scan 4 (annotated on scans 1 and 2, not on scan 3).

How to read it:
- It is an annotation pattern. It does not show that a radiologist missed a lesion; a lesion can respond to treatment, stop being annotated and recur.
- Five hand-picked patients are not a sample of the collection (BMETS0232 was kept partly because this pattern was noticed in it). The figure names the subset and must not be quoted as a rate for the dataset. The cohort figure needs the annotation files for all 300 patients (about 100 MB, masks only), not yet downloaded.
- The link rule has not been validated against a reader; a cohort figure should be reported with its sensitivity to the link distance.

### Whole collection (26 Nov 2026): all 300 patients, expert annotation files only
Downloaded: the annotation file of every timepoint (1,065 files, 124 MB, `data/raw/seg/`, no images). `scripts/cohort_pattern.py` → `docs/cohort_pattern.json` (24 minutes on this Mac). 251 of 300 patients have three or more timepoints (214 have four, 37 three, 49 two). No patient was skipped.

**Pattern A (why look further back).** A lesion annotated on the current scan (third or later), no linked annotation on the scan just before, a linked annotation on an older scan:

| Link distance | Lesion comparisons | Patients (of those with an eligible comparison) |
|---|---|---|
| 2 mm | 160 of 1,244 (12.9%) | 37 of 128 |
| **3 mm (the app's rule)** | **153 of 1,211 (12.6%)** | **36 of 124** |
| 5 mm | 144 of 1,147 (12.6%) | 34 of 118 |

36 patients is 14% of the 251 with three or more timepoints. 114 of the 153 are under 5 mm (diameter of a sphere of the same volume).

**Pattern B (better overall, yet something new).** Consecutive scans where total annotated lesion volume falls and a lesion appears with no linked annotation on any earlier scan: 110 of 430 pairs (25.6%), in 88 of 249 patients, at 3 mm (116 and 103 of 430 at 2 and 5 mm).

How to read these:
- They are patterns in annotations, not counts of lesions a radiologist missed. A lesion can respond to treatment, stop being annotated and recur; most of pattern A is small lesions, where annotation is least stable.
- Pattern A clusters: 153 comparisons come from 36 patients, some with several lesions on one scan. Quote the patient figure beside the lesion figure.
- Pattern B's falling volume includes pairs with surgery in between.
- Sizes here are sphere-equivalent diameters from volume, not the app's longest axial diameter.
- The link rule has not been checked against a reader; the result moves little between 2 and 5 mm.

### How large, and after what (28 Nov 2026)
`scripts/cohort_sizes.py` reads `docs/registry.json` and writes `docs/cohort_sizes.json` (seconds). It stops if its headline counts differ from `cohort_pattern.json`. Sizes are the app's longest axial diameter.

| | All | 5 mm or more | Further |
|---|---|---|---|
| Pattern A: back after a scan without it | 153 lesions, 36 patients | 58 lesions, 15 patients (12 are 10 mm or more) | 23 came back larger than they had ever been (by 3 mm and 20%), in 7 patients; 90 had radiation recorded since they were first seen |
| Pattern B: volume fell, a first-time lesion appeared | 110 of 430 pairs | 35 pairs (10 with one of 10 mm or more) | 21 of the 35 with no rise in field strength and no new cavity; 27 of the 110 pairs went up in field strength, 10 gained a cavity, 57 had radiation between |

In 75 of the 110 pairs every first-time lesion is under 5 mm (343 of the 403 first-time lesions). RANO-BM treats a new lesion of 5 mm or less as equivocal until a later scan confirms it.

A lesion that comes back is clinically a recurrence at a known site, not a lesion that was overlooked. After radiation it may be treatment effect. The collection records that radiation was given between two scans, not which lesions were treated, so the app names the radiation and does not choose.

Two demo lesions were checked on the images (contrast T1 at the lesion's site against a 2 to 6 mm shell of brain around it). BMETS0232 L1: 1.33 on scan 1, 1.05 on scan 2, 1.03 on scan 3 (not outlined), 1.84 on scan 4. BMETS0105 L17: 1.04 on scan 1 (1.5 T, not outlined), 1.56 on scan 2 (3 T, 3.8 mm), 0.87 at the same voxels on scan 3 (outlined as two parts nearby), 0.98 on scan 4 (not outlined). These are intensity ratios, not a reading.

## Standard files (27 Nov 2026)
`scripts/export_standards.py` writes every scan of the five built patients to `webdata/dicom/<patient>/<scan>/` (262 MB, not in git): the contrast T1 as MR Image Storage (one file per axial image, marked DERIVED\SECONDARY and "converted from NIfTI"; acquisition settings are not in the source and are left empty; no dates, the scan's position is in Clinical Trial Time Point ID), a DICOM Segmentation with one segment per tracked lesion, and a Comprehensive 3D SR following TID 1500. The segment's Tracking UID (0062,0021) and the report's Tracking Unique Identifier (DCM 112040) are the same value, and stay the same for a lesion on every scan. Identifiers are derived from the patient, scan and lesion, so a rebuild gives the same ones. A scan with no annotated lesion gets images only (BMETS0245 scans 3 and 4). All scans of a patient share one Frame of Reference UID, because the dataset's authors registered them to the first scan.

`scripts/read_standards.py` then reads only those files, joins lesions across scans by tracking UID, and compares with `case.json`:

| Check | Result over the five patients |
| --- | --- |
| Measurements (long axis, volume) read from the reports, equal to the ledger | 116 of 116 |
| Lesion entries joined across scans by tracking UID alone | 58 of 58 |
| Segmentation voxels equal to the annotation | 59,964 of 59,964 |
| Image voxels equal to the source volumes | 129,866,808 of 129,866,808 |
| Lesion entries read again by DCMTK 3.7.1 `dsrdump` (label, tracking UID, long axis) | 58 of 58 |

What this does not show: that a PACS or viewer loads the files (none has been tried), or that the outline's algorithm label is complete (it records the dataset's own description: nnU-Net first pass, corrected by hand, approved by a neuroradiologist). The segment's long axis is our longest axial diameter, coded as SCT 103339001 "Long axis".

FHIR: the Export dialog builds an R4 transaction bundle (Patient, ImagingStudy, one Observation and one Provenance per accepted finding, and a DiagnosticReport when the draft accounts for every change). Statuses are "preliminary"; nothing is "final". Sending it, or a scan's DICOM files, to the hackathon server goes through `src/lib/server/siim.ts` and needs `SIIM_API_KEY`; it was first run against the real server on 1 Dec 2026 (below).

## Registry (27 Nov 2026)
`scripts/registry.py` → `docs/registry.json` (20 minutes): every patient of the collection, from the annotation files alone, with each lesion's longest axial diameter and volume on every scan. 300 patients, 1,065 scans, 5,911 lesions, 10,799 lesion measurements. No patient skipped.

Checks: counting pattern A from the registry gives 153 of 1,211 comparisons in 36 of 124 patients, the same as `cohort_pattern.py`; for the five built patients every lesion and diameter is identical to `case.json`.

Read the count with care. A lesion is one connected region of the annotation. 3,485 of the 5,911 never reach 5 mm (1,686 never reach 3 mm), and 27 patients with more than 50 lesions hold 3,523 of them; the median patient has 5. The registry page prints the first of these figures; the others are computed by `src/lib/server/registry.ts`. The "call at the last scan" on the registry page is the imaging part of RANO-BM only (76 progression, 49 stable, 77 partial response, 11 no lesion annotated, 87 with no measurable target at the first scan).

## A research model as a second reader (30 Nov 2026)

One model had really run at this date; a second follows below, and the later runs are listed at the end. Everything here is reproducible from `scripts/aws/` and summarised in `docs/model_run.json`.

- **Model:** AURORA (`brainles-aurora` 0.2.7), weights version 1.0.0 from the authors' Zenodo record (10557069, CC BY 4.0), checked by md5. The package's own downloader fails today, because it asks Zenodo for an archive link that Zenodo no longer returns, so the run fetches the two weight files it needs one by one.
- **Where:** one SageMaker GPU job in us-east-2 (ml.g5.xlarge, NVIDIA A10G), 1,853 billable seconds, 62 to 98 seconds per scan. AWS calls the job type a "training job". Nothing was trained.
- **What was run:** the 20 scans of the five demo patients. Each contrast T1 was registered rigidly to the skull-stripped BraTS SRI-24 atlas with ANTs (the scans are already skull-stripped and co-registered). The model's metastasis channel was carried back to the scan's own grid and cut at the model's default threshold (0.5) there, so a small lesion is thresholded once, in native space.
- **Checks per scan (all 20):** overlap of the registered brain with the atlas 0.87 to 0.95; correlation of the scan with itself after the trip to the atlas and back 0.93 to 0.99.

| | Contrast T1 only (shown in the app) | T1, contrast T1 and FLAIR |
|---|---|---|
| Expert lesions of 10 mm or more outlined by the model too | 15 of 16 | 14 of 16 |
| 5 to under 10 mm | 9 of 19 | 7 of 19 |
| Under 5 mm | 0 of 23 | 0 of 23 |
| Places only the model outlined | 6 | 25 |
| Scans where the model outlined nothing | 5 of 20 | 2 of 20 |

Why contrast T1 only is the one shown: it was the plan written before the run (`docs/RESEARCH.md`, section 7). The three-sequence run was looked at on the images: its largest extra marks sit on bright FLAIR at the lowest slices of the cerebellum and at the superior sagittal sinus, with no enhancing lesion on contrast T1.

What this is not: accuracy. It is agreement with one neuroradiologist's outlines, on five hand-picked patients, by a model trained on pre-operative scans. On the two demo findings: the model outlined nothing on BMETS0105 scan 2 (so not the 3.8 mm focus), and did not outline the 6.1 mm lesion that came back on BMETS0232 scan 4. It did outline the new 11 mm lesion on BMETS0232 scan 2 (overlap 0.87).

## A second model, and where the two disagree (30 Nov 2026)

- **Model:** the DKFZ nnU-Net baseline for BraTS 2024 brain metastases (Hugging Face `MIC-DKFZ/nnUNet_brats2024-met`, CC BY-NC 4.0, published 20 Nov 2026), run with nnU-Net from GitHub. Its card says it was trained on the BraTS 2024 metastases set (652 cases, treatment-naive, half from UCSF) and the BraTS papers say UCSD data first entered in 2025. It needs four sequences, so T2-weighted images were downloaded for the same 20 scans (public TCIA, approved by the project owner).
- **Where:** one SageMaker GPU job (ml.g6.xlarge, NVIDIA L4), 911 billable seconds, about 28 seconds per scan. A duplicate job on a second machine type ran for 581 seconds before it was stopped: the script that should have stopped it did not split a list of job names. Nothing was trained.
- **Method:** the same registration and return trip as AURORA. The tumour core (labels 1 and 3) was carried back as a mask and cut at 0.5 in native space.

| Expert lesions outlined by the model too | AURORA (contrast T1) | nnU-Net BraTS 2024 |
|---|---|---|
| 10 mm or more | 15 of 16 | 16 of 16 |
| 5 to under 10 mm | 9 of 19 | 14 of 19 |
| Under 5 mm | 0 of 23 | 10 of 23 |
| Places only the model outlined | 6 | 4 |

Across the 58 expert lesions on the 20 scans: both models outlined 23, neither outlined 17, and they differ on 18.

On the two demo findings the models differ: the nnU-Net outlined the 3.8 mm focus on BMETS0105 scan 2 (overlap 0.58) and the 6.1 mm lesion that came back on BMETS0232 scan 4 (overlap 0.90); AURORA outlined neither.

Read this with care. The expert outlines began as an nnU-Net's first pass, corrected by a neuroradiologist, so a model of the same family may agree with them more than an unrelated model would. Five hand-picked patients give examples, not rates.

## A smoke test of the training job (30 Nov 2026)

The retraining loop was run end to end once, on stand-in labels, to prove the code executes. Details are in `retrain/README.md`. In short: a 2-epoch fine-tune of the BraTS 2024 nnU-Net on the expert outlines of 16 scans (four patients), scored on the four scans of a held-out patient, with the gate answering "not enough test data". It is entered in the registry as a smoke test, is never shown as a second reader (its card on `/models` says "Smoke test, not for use"), and is not a model for use. No radiologist's correction has been trained on, because none exists.

## One read sent to the SIIM hackathon server and read back (1 Dec 2026)

From the app's own Export screen, after a read of BMETS0105 scan 2 against scan 1 (L17: outline accepted, comparison limited; the sentence added to the draft). Reader label left empty.

- **DICOMweb (STOW-RS):** 221 files of scan 2: 219 MR images, the segmentation (SEG) and the measurement report (SR, TID 1500). De-identified by TCIA; patient name and ID are the collection's own "BMETS0105"; no dates. The server answered "accepted".
- **FHIR R4 transaction:** Patient (TCIA identifier), ImagingStudy, the accepted finding as an Observation with L17's DICOM tracking UID, the preliminary DiagnosticReport with the illustrative impression, and Provenance. Accepted.
- **Read back** (`readBack` in `src/lib/server/siim.ts`, four reads at most, nothing written): the study's series on the server were SEG 1, MR 219, SR 1; the SR the server returned still carried L17's tracking UID; one FHIR Observation was found by searching that tracking UID.
- **Repeated once on 1 Dec 2026, 21:50 CT,** after the server client was rewritten (at most four requests in flight, Retry-After honoured, per-file store answers read): the same scan from the same Export screen. 221 of 221 files stored, none failed; the FHIR transaction accepted; read back, the series were SEG 1, MR 219, SR 1, the SR carried the lesion's tracking UID, and one FHIR Observation was found by it. The first upload was no longer on the server by then.
- A study the server does not hold is answered with an empty list, not "not found"; the read-back says so ("The server does not hold this study").
- The server deletes all uploads every night, so this is a record of the round trip, not something to look up later. The hackathon key expires 2 Dec 2026, 18:00 CT.

## The FHIR findings read back by two toolkits (1 Dec 2026)

`scripts/read_fhir.py docs/examples/BMETS0105_scan2_findings.fhir.json --server --out docs/fhir_readback.json`. The bundle is the one the Export screen offers after the later of the two reads that were sent (the 22:57 read: L17 outline accepted, new, sentence in the draft; the 21:50 read above called it comparison limited); it is kept in `docs/examples/` as an example. Every request to the server was a read.

- **From the bundle alone** (Python standard library, no code shared with the TypeScript that wrote it): Patient, ImagingStudy, Observation, Provenance and DiagnosticReport, 1 of each; every reference resolves inside the bundle; every element FHIR R4 requires of those types is present; 1 of 1 finding rebuilt with its patient, study, lesion label, tracking identifier and sizes.
- **Against the DICOM record of the same scan** (`standards.json`, itself read back from the DICOM files by two toolkits): 1 of 1 finding has the same tracking identifier, long axis and volume, on a study the DICOM record holds.
- **From the hackathon's FHIR server** (HAPI FHIR Server 8.12.0, FHIR 4.0.1, as its capability statement says): the Observation was found by its DICOM tracking identifier (last updated 1 Dec 2026, 21:51 CT, the send above), and its label, tracking identifier, status, long axis, volume, body site, patient and study were equal to the bundle's, value by value; a Provenance naming it is on the server. 1 of 1.
- One accepted finding on one scan: this shows the path works, not a rate. The server deletes uploads every night, so the server check can be repeated only on the day of a send. Tests: `scripts/tests/test_read_fhir.py`.

## Lesion matches a reader is asked to check (1 Dec 2026)

`scripts/match_quality.py` reads the built cases and writes `webdata/ucsd/<patient>/matches.json`: for every pair of scans, the matches that are not plain one-to-one overlap. Nothing is decided by the script. The ledger shows each as a question; the reader answers "one lesion", "separate lesions" or "unsure"; the answer goes into the review record (`match_checks`) and does not renumber the ledger.

| Patient | Split | Merge | Joined without a shared voxel | Close to another lesion's earlier outline |
|---|---|---|---|---|
| BMETS0105 (23 lesions, 6 pairs of scans) | 4 | 1 | 3 | 0 |
| BMETS0099, BMETS0224, BMETS0232, BMETS0245 | 0 | 0 | 0 | 0 |

- On BMETS0105, scan 1 to scan 2: L3 is outlined as one lesion on scan 1 and as two separate parts on scan 2; L2's outlines on the two scans share no voxel and are 6.6 mm apart (the rule joined them through scan 3, where they are 1.5 mm apart).
- These are counts on five hand-picked patients, not a rate. The script has not been run over the 300-patient registry.
- Tests: `scripts/tests/test_match_quality.py`, `tests/unit/matches.test.ts`, and one browser test.

## What the reader study measures (1 Dec 2026)

`/study` adds up the review records by arm (`src/lib/domain/study.ts`): reads, flagged lesions, median active seconds per lesion, how often the reader accepted the outline as drawn, and the reader's classification against the reference. The reference is the collection's expert annotation history: first outlined on this scan (new), outlined on an earlier scan and not on the prior one (recurrent at a known site), or larger. "Comparison limited", "uncertain" and no call are left open and never counted as wrong. That is accuracy against the expert reference, not against pathology or outcome. No reader has taken the study.

## The archive round trip over DICOMweb (1 Dec 2026)

From the PACS panel on BMETS0105 scan 2, against the SIIM hackathon server (22:57 CT), after the read (L17: outline accepted, new, sentence in the draft). The server's own answers:

| Time | Service | Status | Request | Result |
|---|---|---|---|---|
| 22:57:30 | QIDO-RS | 200 | `GET /studies?limit=1` | the archive answered |
| 22:57:30 | QIDO-RS | 200 | `GET /studies?PatientID=BMETS0105…`, then the study's series | 1 study: MR 219, SEG 1, SR 1 |
| 22:57:46 | WADO-RS | 200 | `GET /studies/{study}/series/{MR series}` | 219 files, 9,933,431 bytes; 219 of 219 byte-identical to the source files |
| 22:57:48 | STOW-RS | 200 | `POST /studies` (SEG and SR) | stored 2, refused 0 |
| 22:57:48 | FHIR | 200 | `POST /fhir-r4` (transaction) | accepted |
| 22:57:49 | QIDO-RS, WADO-RS | 200 | instances of the MR series; metadata and files of the SEG and the SR | all four checks held |

- The four checks: identifiers; 219 of 219 source images named by the SEG are on the archive; the SEG came back as 163,480 bytes, byte-identical, 5 segments in 34 frames; 5 of 5 lesions in the SR carry the ledger's tracking identifier, long axis, segment and source series, and the SR names the SEG as its evidence. Two FHIR Observations for L17 were found by its tracking identifier (this send and the one at 21:50).
- The examination was on the archive because the send at 21:50 put it there; the images are converted from the public NIfTI files. This is one scan of one patient: it shows the path works.
- `docs/pacs_roundtrip.json` is a read-only run of `scripts/pacs_roundtrip.mjs` a few minutes later (connection, query, retrieve, verify). The archive deletes uploads every night.
- A local Orthanc was not run: Docker was not running on this computer and no image was pulled. That path is covered by `tests/integration/pacs.test.ts` against an archive inside the test.

## Later downloads and runs, recorded elsewhere (1 Dec 2026)

Short entries only; the tables are in the documents named.

- **Batch download:** the four sequences (T1, contrast T1, T2, FLAIR) of the 74 scans of 20 rule-chosen patients, 296 files, from TCIA's public package into the private S3 bucket on AWS CodeBuild. The contrast T1 of 27 of those scans is also on this computer for the demo pick and its picture sheets (`data/raw/batch/`, 324 MB). See `docs/BATCH.md` and `docs/DEMO_CASES.md`.
- **The model batch:** five research models in six rows (AURORA in two modes) on those 74 scans. Models, method and results: `docs/BATCH.md`, `docs/batch_scores.json`.
- **A reader's curated model, cross-fitted:** four fold jobs fine-tuned from the BraTS 2024 nnU-Net, with the expert annotation standing in for one reader; scored, gated and entered in the registry as a candidate. See `retrain/README.md`, `retrain/registry.json`.
- **Personalisation with synthetic edits:** one job that proves the mechanism only. See `retrain/README.md`, `retrain/reviews/personalize-latest.json`.
- **Mixture of experts:** a router fitted on a CPU from the batch's outlines; no GPU job. See `retrain/README.md`, `retrain/reviews/mixture-batch.json`.
