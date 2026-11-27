# LesionLedger

Before sign-off, which lesion still needs attention? LesionLedger lines up two brain MRIs of a patient with metastases, follows every lesion between them, and checks that the draft impression accounts for each one that is new, has come back or has grown. A research prototype for the RSNA 2026 Vibe Coding Hackathon. Not a medical device.

## What it does

1. **Two scans, linked.** Prior and current contrast T1 (or FLAIR) side by side, scrolling together, each lesion outlined and coloured by what it did.
2. **A ledger.** One row per lesion: new, back, larger, stable, smaller, not seen or resected, with its size on every scan and the cautions a reader should weigh (a 1.5 T to 3 T scanner change, radiation between scans, a focus under 5 mm).
3. **The sign-off check.** The draft impression is checked against the ledger. "Review unaddressed changes" jumps both scans to the lesion the draft leaves out. The reader confirms it, marks it uncertain or says it is not new; confirmed findings become sentences that link back to the images.
4. **Look back.** For a lesion flagged new: "when did it first show?" The earlier scans open at the same place with their outlines hidden. The reader marks the earliest convincing evidence, or says there is no correlate, or that the comparison is limited; only then can the expert outlines be revealed. The reading sets the sentence in the draft, and when the reader changes their mind the sentence changes with them. Clicking the sentence reopens the scans and the reader's mark.
5. **3D.** The brain as glass with every lesion at its true size and place.
6. **Tissue.** For resected lesions from a second dataset: the MRI, the lesion in 3D and the real H&E slide, with the recorded diagnosis.

## Reading tools

Hold **B** to blink the prior scan into the current well. **P** three planes. **↑ ↓** step through lesions, **Space** the next change missing from the draft. **M** right-drag measures instead of windowing; the window is shown on each scan, with presets. **R** reading mode (the scans take the full height on neutral grey). **L** look back. **?** lists the keys. The 3D view plays all scans in turn, and each lesion's ledger row charts its size over time.

## Pages

`/` the product site (figures read from `docs/cohort_pattern.json`), `/cases` the worklist, `/case/<id>` the workstation, `/tissue/<id>` a resected lesion with its slide.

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
- `src/lib/domain/ledger.ts`: the comparison rules. `src/lib/domain/draft.ts`: the sign-off check and sentence templates. `src/lib/domain/lookback.ts`: the look-back readings.
- `src/components/`: `scan-view` (NiiVue), `brain3d` (three.js), `slide-view` (OpenSeadragon), `workstation`, `lookback`, `tissue`.
