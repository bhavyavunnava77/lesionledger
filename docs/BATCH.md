# The model batch: research models on the clinically hardest small foci

Status: **done** (1 Dec 2026): six model rows on all 74 scans, none left out. Results in `docs/batch_scores.json`. Nothing from the batch is shown on the reading screen yet, by decision: the team first decides what belongs there, and how. The one page that shows batch figures is `/reader`, where the stand-in reader's curated model is set beside the published models on these patients (`retrain/README.md`).

## Why
The five demo patients were chosen by hand. A judge can discount any model figure that rests on them. This batch asks the question LesionLedger is about, a small focus outlined on today's scan, of several research models, on patients chosen by a written rule.

## Which patients (`scripts/batch/select_patients.py`, rule `batch-selection-v2`)
Every consecutive pair of scans of all 300 patients is scored from the expert annotations alone (`docs/registry.json`). A pair qualifies when **one to three** lesions under 10 mm are first outlined, or outlined again after a gap: the call that decides. Dozens at once are plain progression; many "outlined again" is more likely annotation flicker. Points, once each: a first-outlined focus under 5 mm (3), from 5 to under 10 mm (2), outlined again under 10 mm (2), field strength rose (1), radiation in between (1), total volume fell (1). Top 20 by best pair, then number of qualifying pairs, then a fixed hash. The five demo patients are left out. Result: 20 of 131 eligible patients, 74 scans (`docs/batch_selection.json`).

## Where it runs (all on AWS, nothing on a laptop)
The account runs at most four SageMaker training machines at once, and one per GPU machine type, so the steps below queue rather than all start together.
1. **Download** (`scripts/batch/launch_download.sh`, AWS CodeBuild): IBM's Aspera client fetches only the four sequences the models need (T1, contrast T1, T2, FLAIR) of the 74 scans, 296 files, from TCIA's public package straight into the private S3 bucket.
2. **AURORA** and **nnU-Net BraTS 2024**: the existing jobs (`scripts/aws/launch_aurora.sh`, `launch_model.sh nnunet_met`) with `SCANS=batch/batch-selection-v2/scans/`.
3. **Container models** (`scripts/aws/containers/mirror.sh`, `scripts/aws/batch_models.sh`): the BraTS challenge winners are published as Docker images through the BraTS orchestrator; QTIM as a Dockerfile. Each is copied or built into the account's private ECR on CodeBuild, then run on SageMaker as the orchestrator runs it. One shared rigid registration to the SRI-24 atlas (`scripts/aws/brats_atlas/atlas.py`, mode `prep`) feeds every BraTS container, and their outlines come back to each scan's grid the same way (mode `back`), so they differ only by model.
4. **Collection** (`scripts/batch/collect.py`): each finished job's outlines (one small mask per scan) come down to `results/batch/<model>/`. A scan is kept only when that job's own registration check passed for it (brain overlap with the atlas at least 0.85; for AURORA and nnU-Net also a round-trip correlation of at least 0.90). Any scan left out is listed with its reason in `collected.json`, and the reason is carried into the scores, so a failed registration is never counted as lesions a model missed.
5. **Scoring** (`scripts/batch/score.py`, on the laptop, small files only): per lesion, by the app's 3 mm rule (`scripts/model_slot.py`, the function the reading screen uses), by size band; all lesions, and the hard calls (lesions under 10 mm with no expert outline within 3 mm on the scan before). Every figure is counted from a per-lesion table written beside it (`lesions` in `docs/batch_scores.json`: scan, size, hard call or not, and which models outlined it), so any later view comes from the same rows.
   - **Bands.** Under 2 mm, 2 to under 5 mm, 5 to under 10 mm, 10 mm or more. Under 2 mm is a few voxels: there an annotated "lesion" may be a fragment of a larger outline, and no model outlines it. It is reported apart, never dropped.
   - **Two intervals.** Wilson's 95% interval over lesions, and a 95% bootstrap interval that resamples patients (2000 draws, fixed seed). Lesions of one patient are not independent, and one scan in this batch holds 324; the patient interval is the one to quote.

## The models, and what each one's figure can mean
| Model | Source | Independent of these patients? |
|---|---|---|
| AURORA 0.2.7, contrast T1 only | Zenodo 10557069, CC BY 4.0 | Yes: Munich and Zurich, no US or BraTS data |
| nnU-Net BraTS 2024 (DKFZ) | Hugging Face MIC-DKFZ/nnUNet_brats2024-met, CC BY-NC 4.0 | Yes: BraTS 2024 had no UCSD data. The expert outlines began as an nnU-Net first pass, which may favour this family |
| QTIM Brain-Mets-Seg | github.com/QTIM-Lab/Brain-Mets-Seg at 02d100e, Apache-2.0 | As far as stated: UCSD is not among its 8 sources; one BraTS subset is unnamed |
| AURORA 0.2.7, T1 + contrast T1 + FLAIR | the same job, its other mode | Yes. Scored as its own row to see whether AURORA's result depends on the sequences it is given (it does not) |
| BraTS-METS 2023 winner (NVAUTO, Myronenko et al.) | `brainles/brats23_met_nvauto` (BraTS orchestrator) | Yes: BraTS 2023 had no UCSD data |
| BraTS-METS 2025 winner (GLI team, Bancerek et al.) | `brainles/brats25_met_gli-team` (BraTS orchestrator) | **No.** BraTS 2025 included a UCSD longitudinal set from the same authors, very likely these patients. Run as asked, kept apart, never presented as an independent reader |
| TUM-SAM (Han et al., Med Phys 2026) | none found | Not run: no public code or weights. Its paper excluded detections under 5 mm from evaluation, the band this batch is about |

## Results (1 Dec 2026)
Expert lesions on the 74 scans: 1464 (164 under 2 mm, 701 from 2 to under 5 mm, 451 from 5 to under 10 mm, 148 of 10 mm or more). Hard calls: 277. Each cell: outlined / expert lesions, share, and the 95% interval over patients. Under 2 mm no model outlined more than 7 of 164.

**All lesions**

| Model | 2 to under 5 mm | 5 to under 10 mm | 10 mm or more | Marks per scan the expert did not make |
|---|---|---|---|---|
| QTIM Brain-Mets-Seg | 279/701, 40% (29–54) | 353/451, 78% (59–90) | 129/148, 87% (67–99) | 0.35 |
| BraTS-METS 2023 winner | 217/701, 31% (21–45) | 333/451, 74% (56–86) | 125/148, 84% (66–96) | 0.34 |
| BraTS-METS 2025 winner (not independent) | 209/701, 30% (20–45) | 333/451, 74% (56–87) | 128/148, 86% (66–100) | 0.31 |
| nnU-Net BraTS 2024 | 160/701, 23% (15–36) | 301/451, 67% (52–80) | 123/148, 83% (64–97) | 0.18 |
| AURORA, three sequences | 15/701, 2% (0–4) | 105/451, 23% (14–36) | 107/148, 72% (59–84) | 1.36 |
| AURORA, contrast T1 only (the app's mode) | 4/701, 1% (0–2) | 124/451, 27% (16–42) | 103/148, 70% (52–84) | 0.08 |

**The hard calls** (under 10 mm, no expert outline within 3 mm on the scan before; 19 patients for 2 to under 5 mm, 12 for 5 to under 10 mm)

| Model | 2 to under 5 mm | 5 to under 10 mm |
|---|---|---|
| QTIM Brain-Mets-Seg | 79/160, 49% (23–67) | 59/91, 65% (15–96) |
| BraTS-METS 2023 winner | 61/160, 38% (17–58) | 60/91, 66% (19–95) |
| BraTS-METS 2025 winner (not independent) | 55/160, 34% (19–55) | 57/91, 63% (12–95) |
| nnU-Net BraTS 2024 | 45/160, 28% (15–47) | 56/91, 62% (17–92) |
| AURORA, three sequences | 6/160, 4% (0–6) | 34/91, 37% (9–56) |
| AURORA, contrast T1 only | 2/160, 1% (0–3) | 34/91, 37% (0–62) |

**What it says, within its limits.** On the call LesionLedger is built around, a focus under 5 mm outlined on today's scan with nothing there before, the best model outlined about half (49%, 23–67% over patients), the others 38% or less. The intervals of QTIM, nnU-Net BraTS 2024 and the two BraTS winners overlap; no ranking among them is supported. AURORA rarely outlines anything under 10 mm, with either input, so its weakness here is the model, not the sequences it was given. The BraTS 2025 winner, very likely trained on these patients, is no better than the independent models here. The intervals for the 5 to under 10 mm hard calls are very wide (12 patients). One expert team, one batch of 20 patients: agreement, not accuracy.

## What a result can and cannot say
Agreement with one expert team's outlines, approved by one neuroradiologist, on 20 rule-chosen patients. Not accuracy. With 160 and 91 hard calls from 19 and 12 patients, intervals are wide; differences inside them are chance.
