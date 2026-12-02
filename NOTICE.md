# Third-party data, models and software

LesionLedger's own code is under the terms in `LICENSE`. What it uses keeps its own licence. No image volume, mask or model weight is stored in this repository: scripts fetch them from their source, into folders that git ignores (`data/`, `webdata/`, `results/`). Screenshots, a sample report PDF and derived measurements of the public collections are included (below).

## Data

| Collection | Source | Licence | Cite |
|---|---|---|---|
| UCSD-BMETS-Longitudinal: 300 adults, 1,065 MRI timepoints, expert outlines | The Cancer Imaging Archive, DOI [10.7937/5ejb-9g94](https://doi.org/10.7937/5ejb-9g94) | CC BY 4.0 | Correia de Verdier et al., 2026, as the collection page asks |
| Brain-Mets-Lung-MRI-Path-Segs (Yale): MRI, outlines and H&E slides of resected metastases | The Cancer Imaging Archive, DOI [10.7937/k0sm-y874](https://doi.org/10.7937/k0sm-y874) | CC BY 4.0 (the paper itself is CC BY-NC-ND) | Sci Data 2026;13:40, as the collection page asks |

Screenshots in `docs/` and `public/site/` show images from these collections. `docs/report-sample.pdf` is a sample report made from them, and `docs/registry.json` and the model records hold measurements derived from the first collection's expert annotation.

## Models run on the data

They are run as their authors published them, on AWS. No weights are stored here. Where a model is fine-tuned (`retrain/`), the result inherits the base model's licence.

| Model | Where it comes from | Licence, as published |
|---|---|---|
| AURORA 0.2.7 (`brainles-aurora`) | PyPI; weights Zenodo 10557069 | Apache-2.0 (code), CC BY 4.0 (weights) |
| nnU-Net BraTS 2024 metastases (DKFZ) | Hugging Face `MIC-DKFZ/nnUNet_brats2024-met`; nnU-Net from GitHub | CC BY-NC 4.0 (weights: non-commercial, and so is any fine-tune of them); Apache-2.0 (nnU-Net code) |
| QTIM Brain-Mets-Seg | github.com/QTIM-Lab/Brain-Mets-Seg | Apache-2.0 (code and weights) |
| BraTS-METS 2023 and 2025 winning algorithms | Docker images published through the BraTS orchestrator | Not stated for the containers (see `docs/RESEARCH.md`); the orchestrator is Apache-2.0 |
| BraTS SRI-24 atlas, skull-stripped | Zenodo record 15927391 | No licence stated on its record that we could confirm |

## Software

The npm packages (`package.json`, `package-lock.json`) and Python packages (`requirements.txt`) keep their own licences. Among them are Next.js, React, NiiVue, three.js and OpenSeadragon in the app, and NumPy, SciPy, NiBabel, pydicom and highdicom in the pipelines. The DICOM checks also use DCMTK (`dsrdump`), installed separately.

## Services

- The Claude API (Anthropic) proposes sentence-to-lesion links and registry filters, when a key is set on the computer running the app.
- AWS runs the model and training jobs, in the account of whoever runs the scripts.
- The SIIM hackathon server received test reads of one scan of one public patient (1 Dec 2026); it deletes uploads every night.

None of these services is required to read or build the code.
