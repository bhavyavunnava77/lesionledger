# LesionLedger

Every brain metastasis gets an identity that follows the patient. LesionLedger follows every lesion across every scan of a patient, shows which one is new and which one came back, checks that the draft impression accounts for each before sign-off, and writes the result as standard DICOM and FHIR. A research prototype for the RSNA 2026 Vibe Coding Hackathon. Not a medical device.

## What it does

1. **Two scans, linked.** Prior and current contrast T1 (or FLAIR) side by side, scrolling together, each lesion outlined and coloured by what it did.
2. **A ledger.** One row per lesion: new, back, larger, stable, smaller, not seen or resected, with its size on every scan and the cautions a reader should weigh (a 1.5 T to 3 T scanner change, radiation between scans, a focus under 5 mm).
3. **The sign-off check.** The draft impression is checked against the ledger. "Review unaddressed changes" jumps both scans to the lesion the draft leaves out. The reader confirms it, marks it uncertain or says it is not new; confirmed findings become sentences that link back to the images.
4. **Look back.** For a lesion flagged new: "when did it first show?" The earlier scans open at the same place with their outlines hidden. The reader marks the earliest convincing evidence, or says there is no correlate, or that the comparison is limited; only then can the expert outlines be revealed. The reading sets the sentence in the draft, and when the reader changes their mind the sentence changes with them. Clicking the sentence reopens the scans and the reader's mark.
5. **3D.** The brain as glass with every lesion at its true size and place.
6. **The whole course.** One page per patient: every lesion as a line across every scan, and the imaging part of RANO-BM for each visit, with the reason. Not a response category.
7. **Standard files.** Each scan is written as DICOM images, a segmentation (one segment per lesion) and a TID 1500 measurement report. A lesion keeps one Tracking Unique Identifier on every scan. A second script and an independent toolkit (DCMTK) rebuild the lesion histories from the files alone and compare them with the ledger.
8. **Export.** Findings the reader accepted leave as a FHIR bundle that carries the tracking identifier and names the outline's source, the software and the reader separately. The reader's decisions on each outline leave as a review record. Sending to the hackathon server needs a key and has not been tried against the real server.
9. **Registry.** The same tracking rule over all 300 patients of the collection, from the annotation files alone.
10. **Tissue.** For resected lesions from a second dataset: the MRI, the lesion in 3D and the real H&E slide, with the recorded diagnosis.

## Reading tools

Hold **B** to blink the prior scan into the current well. **P** three planes. **↑ ↓** step through lesions, **Space** the next change missing from the draft. **M** right-drag measures instead of windowing; the window is shown on each scan, with presets. **R** reading mode (the scans take the full height on neutral grey). **L** look back. **?** lists the keys. The 3D view plays all scans in turn, and each lesion's ledger row charts its size over time.

## Pages

`/` the product site (figures read from `docs/cohort_pattern.json`), `/cases` the worklist, `/case/<id>` the workstation, `/case/<id>/response` the patient's course, `/case/<id>/standards` the standard files and their read-back check, `/registry` every patient's lesions, `/tissue/<id>` a resected lesion with its slide.

## What is real and what is not

| Real | Not real, and labelled so |
| --- | --- |
| Scans, lesion outlines (approved by a neuroradiologist), scanner and treatment data: UCSD-BMETS-Longitudinal | The draft impressions: the dataset has no reports, so they were written for the demonstration |
| MRI, outlines, H&E slides and diagnoses: Brain-Mets-Lung-MRI-Path-Segs (a different set of patients) | An "AI outline" layer: reserved, shown as not run until a published model has run on a GPU |
| Every measurement, flag and sentence: computed by rules from the outlines | |

Lesions are not detected by this software; they come from the outlines supplied with the data. Both collections are from The Cancer Imaging Archive under CC BY 4.0; citations and what was downloaded are in `docs/DATA_CHECK.md`. The data is not in this repository.

## Run

```bash
npm install
npm run dev -- --port 3130
```

Open http://localhost:3130. The app needs `webdata/`, built by `scripts/build_cases.py` from the downloaded files (Python env: nibabel, numpy, scipy, scikit-image; slide tiles: libvips `dzsave`). Tests: `npm test` (rules), `npm run e2e` (browser, desktop and phone).

## Map

- `scripts/build_cases.py`: tracks lesions across scans, measures them, writes display volumes, label maps and 3D meshes.
- `scripts/export_standards.py`: writes each scan as DICOM (images, segmentation, TID 1500 report). `scripts/read_standards.py`: rebuilds the histories from those files, compares with the ledger, and repeats the read with DCMTK if it is installed. Run both after `build_cases.py`.
- `scripts/registry.py`: the 300-patient registry (`docs/registry.json`). `scripts/cohort_pattern.py`: the annotation patterns (`docs/cohort_pattern.json`).
- `scripts/model_slot.py`: compares a model's mask with the expert annotation, lesion by lesion. It runs no model; `--self-test` checks the comparison.
- `src/lib/domain/exports.ts`: the FHIR bundle and the review record. `src/lib/domain/response.ts`: the imaging part of RANO-BM. `src/lib/server/siim.ts`: sending to the hackathon server.
- `docs/RESEARCH.md`: sourced evidence and event facts. `docs/PITCH.md`: project page draft and stage script. `docs/READER_SESSION.md`: a ten-minute session with a radiologist.
- `src/lib/domain/ledger.ts`: the comparison rules. `src/lib/domain/draft.ts`: the sign-off check and sentence templates. `src/lib/domain/lookback.ts`: the look-back readings.
- `src/components/`: `scan-view` (NiiVue), `brain3d` (three.js), `slide-view` (OpenSeadragon), `workstation`, `lookback`, `tissue`.
