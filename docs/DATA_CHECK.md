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
- Primary: lung 113 (+1 GI + lung), breast 78, other 34, melanoma 27, GI 22, renal 17, prostate 7.
- 17 patients include a normal MRI before diagnosis; 59 had resection before the first MRI.
- Radiation between scans: 1st→2nd 127 of 300; 2nd→3rd 94 of 240; 3rd→4th 26 of 208.
- Interval 1st→2nd MRI: median 1.2 months (10th–90th percentile 0 to 3.6).
- Scanner: 3 T 635 timepoints, 1.5 T 430. Of 765 consecutive pairs, **295 change field strength (178 go 1.5 T → 3 T)** and 374 change scanner model. A small "new" focus after a 1.5 T → 3 T change may reflect better detection, not a new lesion; the tool should say so.

## Not in the tables
- Lesion counts, which pairs contain a new lesion, and per-patient folder sizes. These need the masks.
- Average size is about 153 MB per timepoint (163 GB / 1,066), so roughly 0.6 GB for a four-timepoint patient.
- No radiology reports: any draft impression in a demo is written by the team and must be labelled illustrative.

## Five patients downloaded (26 Nov 2026, with the team lead's OK)
Masks, contrast T1 and FLAIR for every timepoint of BMETS0232 (melanoma), BMETS0224 (lung), BMETS0245 (lung), BMETS0105 (breast), BMETS0099 (breast): 60 files, 161 MB, in `data/raw/cases/` (fetched with IBM's `ascli` from the public Faspex link; tools in `.tools/`, transfer SDK in `~/.aspera/sdk`).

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

### Five Yale resections downloaded (26 Nov 2026, with the team lead's OK)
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
Downloaded with the team lead's OK: the annotation file of every timepoint (1,065 files, 124 MB, `data/raw/seg/`, no images). `scripts/cohort_pattern.py` → `docs/cohort_pattern.json` (24 minutes on this Mac). 251 of 300 patients have three or more timepoints (214 have four, 37 three, 49 two). No patient was skipped.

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

FHIR: the Export dialog builds an R4 transaction bundle (Patient, ImagingStudy, one Observation and one Provenance per accepted finding, and a DiagnosticReport when the draft accounts for every change). Statuses are "preliminary"; nothing is "final". Sending it, or a scan's DICOM files, to the hackathon server goes through `src/lib/server/siim.ts` and needs `SIIM_API_KEY`; it has not been run against the real server.

## Registry (27 Nov 2026)
`scripts/registry.py` → `docs/registry.json` (20 minutes): every patient of the collection, from the annotation files alone, with each lesion's longest axial diameter and volume on every scan. 300 patients, 1,065 scans, 5,911 lesions, 10,799 lesion measurements. No patient skipped.

Checks: counting pattern A from the registry gives 153 of 1,211 comparisons in 36 of 124 patients, the same as `cohort_pattern.py`; for the five built patients every lesion and diameter is identical to `case.json`.

Read the count with care. A lesion is one connected region of the annotation. 3,485 of the 5,911 never reach 5 mm (1,686 never reach 3 mm), and 27 patients with more than 50 lesions hold 3,523 of them; the median patient has 5. The page prints these figures. The "call at the last scan" on the registry page is the imaging part of RANO-BM only (76 progression, 49 stable, 77 partial response, 11 no lesion annotated, 87 with no measurable target at the first scan).
