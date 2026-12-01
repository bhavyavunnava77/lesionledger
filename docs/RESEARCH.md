# What the research says (27 Nov 2026)

Two background searches, one on the event and one on the clinical evidence. Every line has its source. "Not verified" means we could not confirm it and must not say it on stage.

## 1. How this event is decided

Source: hackathon.rsna.org (public pages) and https://imaginginformatics.github.io/hackathon-docs/.

- **The written project page is the gate.** On Dec 2 the page is due at 11:00 AM Central (corrected 1 Dec from the site's pinned announcement and Help page; an earlier schedule said 12:00 PM). Judges then read every page and pick 10 finalists. Only finalists present (2:00 to 3:30 PM, Theater 1, Lakeside Learning Center).
- **Stage slot:** 5 minutes, then 2 minutes of judges' questions. The stage screen shows the title, the 140-character tagline, tools, spend, human hours and a "Try it" QR code to the live demo link.
- **Audience vote:** by QR code after the last talk; each phone ranks a 1st, 2nd and 3rd.
- **Criteria, in the site's words:** Relevance ("a real, important problem in radiology or patient care"), Applicability ("realistically be used in a real clinical workflow, and by whom"), Originality ("is the idea new"), Execution & Integration ("does it work, is it built responsibly, and could it plug into real systems").
- **The form says:** "Be candid: judges value honesty about what didn't work." It asks for known limitations: "What would have to be true before anyone relied on this?"
- **Required on the page:** name, category, problem ("for whom"), how it was solved ("what a user sees and does"), repo link, tools, data used, a no-patient-data confirmation. Optional: tagline, live demo link ("judges and attendees open it from their phones"), a 60 to 90 second video, screenshots, limitations, spend, hours.
- **Data rule:** "Approved de-identified or simulated datasets only." The approved list is behind sign-in (not verified). The docs list TCIA among usable datasets. The provided SIIM patients have no brain MRI.
- **Server:** everything uploaded to the SIIM server is deleted every night at 2:00 AM Central. Keys stop at 6:00 PM on Dec 2. The docs' wish-list asks for exactly "DICOM SR TID 1500 and/or FHIR Observation" samples, and say emerging standards such as IHE AI Results could earn bonus points at SIIM events (whether RSNA judges apply this is not verified).
- **Not verified:** judge names, the detailed rubric, audience point weights.

Past SIIM winners (titles only; no published judge reasoning): winners often name a standard plus a workflow ("IHE Scheduled Workflow on FHIR with CDS Hooks", "Tumor Board on FHIR"); audience awards go to ideas grasped in one sentence.

Demo advice from organisers and judges: no opening slides, show the app; one sentence a judge can repeat; one complete path beats several features; name the user; say plainly how the provided servers are used; keep a 60-second recording as backup; expect "who is this for, what was built before the event, what breaks first", and answer honestly.

## 2. Evidence that the problem is real

| Fact | Source |
|---|---|
| At repeat radiosurgery within 6 months, 128 of 345 treated metastases had a lesion at the same spot on the earlier planning MRI; 58% of those 128 met diagnostic criteria then. One institution, planning scans. | Fairchild et al., J Neurooncol 2024, https://pubmed.ncbi.nlm.nih.gov/38340295/ |
| Unaided readers found 68.5 to 80.4% of metastases; with AI 92.7 to 95.0% (6 readers, 3 hospitals, prospective). | Yin et al., Neuro-Oncology 2022, https://pubmed.ncbi.nlm.nih.gov/35100427/ |
| Two neuroradiologists: of 353 true lesions, 74 were found by only one of them; 12 of those later progressed. | Weiss et al., Neuro-Oncol Adv 2026, https://pubmed.ncbi.nlm.nih.gov/41994001/ |
| On follow-up pairs, correct change calls rose from 74.0% to 91.3% and agreement from kappa 0.46 to 0.80 when change was shown automatically. | Zopfs et al., AJNR 2022, https://pubmed.ncbi.nlm.nih.gov/34992128/ |
| 81.7% of patients had lesions responding differently from each other; in 30 reviewed patients, 40% of impressions disagreed with the tool's growth output. | Cassinelli Petersen et al., Neuro-Oncol Adv 2022, https://pubmed.ncbi.nlm.nih.gov/36043121/ |
| Reports cannot practically detail every metastasis; radiologists usually comment on dominant lesions; small neighbours get confused across follow-ups. | Prezelski et al., Neuro-Oncol Adv 2024, https://pmc.ncbi.nlm.nih.gov/articles/PMC10924534 |
| 35% of radiologists compare with the previous study only; 25.2% review all main time points (ESOI survey, 286 radiologists). | https://pmc.ncbi.nlm.nih.gov/articles/PMC10733253/ |
| Oncologists want, in the conclusion: presence or absence of new lesions (92%), target measurements (88.5%), a response category (85%). | https://pmc.ncbi.nlm.nih.gov/articles/PMC8620527/ |
| Follow-up MRI every 2 to 3 months. | EANO-ESMO guideline, Le Rhun et al., Ann Oncol 2021, https://pubmed.ncbi.nlm.nih.gov/34364998/ |
| With a wrong AI suggestion, reader accuracy fell to 19.8 to 45.5% (mammography). Why the look back is blinded. | Dratsch et al., Radiology 2023 |

### Do not say
- "58% of new metastases were missed." The 58% is of the 128 lesions found in retrospect, at one institution.
- Any radiologist sensitivity figure for lesions under 3 mm (not found).
- "Tracking tools save reading time" as a blanket claim (two studies found added time).
- "No commercial product tracks brain metastases" (outdated; see below).
- "Our RANO-BM output is validated." In a radiosurgery cohort the RANO-BM progression threshold had 38% sensitivity against tumour-board decisions (Douri et al., Curr Oncol 2023, https://pubmed.ncbi.nlm.nih.gov/37999099/).
- "Viewers link lesions across studies by tracking UID" (not found for OHIF or any PACS).
- Our own counts are patterns in annotations, never "missed lesions".

## 3. What exists already, and what does not

Products that segment or track: Vysioneer VBrain (contouring for radiotherapy planning), Cortechs.ai NeuroQuant Brain Tumor (volumes over time), Neosoma Brain Mets, mint Lesion and AI Metrics (criteria-based lesion tracking), Visage 7 lesion tracking (unique ID per lesion, stores DICOM SR), plus research tools (METRO at Memorial Sloan Kettering, Segmentation-Through-Time at NYU, and the QTIM lab's Brain-Mets-Seg repository, which besides segmenting gives every lesion a number across a patient's scans and computes a RANO-BM response category; see section 7). Regulatory status is only as each vendor or the FDA database states; we do not repeat it.

As far as the search found, **none of these has**:
1. a blinded look back at earlier scans before the tracked outline is shown;
2. a check of the draft report against the lesion list before sign-off;
3. a flag for a lesion that returns after being absent on the previous scan;
4. a documented persistent lesion identifier carried in the DICOM tracking UID across timepoints.

"Not found" is a search result, not proof of absence. Say "we could not find one that does".

Lesion tracking across scans and an automatic RANO-BM category are therefore **not** ours to claim as new: the QTIM repository does both, on a model's outlines, as label maps and a CSV. Its numbering lives in a NIfTI label map, not in the DICOM tracking UID, and it has none of points 1 to 3.

## 4. Standards facts, checked against the standard

- SR codes: (112039, DCM, Tracking Identifier) and (112040, DCM, Tracking Unique Identifier). Defined for tracking a finding across reports over time. DICOM PS3.16.
- Segmentation: Tracking ID (0062,0020) and Tracking UID (0062,0021); each is required if the other is present. DICOM PS3.3 C.8.20.4. Values must match the report's when a segment is referenced.
- IHE AI Results (Rev 1.3, trial implementation): a display "shall" associate results that share a tracking UID; how identifiers are assigned across time is left unspecified. That gap is what the ledger fills.
- OHIF merges measurement groups by tracking UID inside one report only.

## 5. RANO-BM (Lin et al., Lancet Oncol 2015), checked against two trial protocols

Our rules are right as far as they go: measurable at 10 mm or more, up to 5 targets, sum of longest diameters, partial response at 30% below baseline, progression at 20% above the smallest sum with one lesion up 5 mm or more, or a new lesion. The full criteria also need: a confirming scan at least 4 weeks later, non-target lesions, steroid dose, clinical status; a new lesion of 5 mm or less is equivocal until confirmed; lesions treated by radiosurgery count as targets only if they have progressed; enlargement after radiosurgery may be treatment effect. The app applies the 5 mm equivocal rule and labels its output "the imaging part" only.

## 6. What this changes for us

1. The project page text matters more than the stage: it decides who presents.
2. A phone-friendly live link is part of the stage screen. Hosting needs a decision.
3. Standards output is exactly what the organisers' docs ask for; the SIIM upload must be re-run on the morning of Dec 2.
4. Lead with one radiologist and one moment, then the look back and sign-off check on one patient, then the standards round trip.
5. Ask in `#ask-the-mentors` on day one that TCIA UCSD-BMETS-Longitudinal counts as approved.

## 7. The model question (checked 28 Nov 2026)

Why this was checked: a model's agreement with the expert outlines means nothing if the model was trained on these scans. Each line below was read on the page named; "inference" marks what no source states.

### Where our scans have already been

- **How the outlines were made** (TCIA collection page): a first nnU-Net "pre-trained on pre-treatment metastases and post-treatment glioma datasets" drew them, people corrected them in ITK-SNAP, and "a new nnU-Net model, trained on corrected post-treatment cases" drew later ones. All were "approved by a board certified neuroradiologist". The page does not name the training sets of either model. No descriptor paper was found.
- **BraTS 2025 metastases challenge** (Synapse syn64153130, wiki 631058; arXiv 2504.12527): a "University of California San Diego Brain Metastases Longitudinal MRI Dataset" from the same two contributors (Correia de Verdier, Rudie) entered that year: 646 training, 91 validation, 213 hidden test cases, native space. The paper says it "was annotated by one board-certified neuroradiologist".
- **BraTS 2026** (Synapse syn74274097, wiki 639600) reuses the 2025 data and announces a quality check: cases where two algorithms disagree with the label "will be re-annotated".
- **BraTS-METS 2023 and 2024** had no UCSD data (2023: Table 2 of arXiv 2306.00838; 2024: pre-treatment cases only).
- **Inference, strong but stated nowhere:** the TCIA collection and the BraTS UCSD set are the same patients or largely so (same authors, same design, same label scheme with a resection cavity, native space). Counts differ: 1,065 timepoints on TCIA, 950 cases in BraTS.

What follows:
1. Any model trained on BraTS metastases data from 2025 or 2026 has probably seen these scans. Do not use one as an independent reader.
2. The outlines are one neuroradiologist's corrections of a model's first pass, and the organisers themselves plan to re-annotate some. "Expert annotation" is accurate; "ground truth" is not a word to use.
3. Models in the nnU-Net family may agree with these outlines more than an unrelated model would, because the outlines began as nnU-Net output (inference).

### The candidates

| Model | Trained on | Seen our scans? | Input | Runs on | Licence (code / weights) |
|---|---|---|---|---|---|
| **AURORA** (`brainles-aurora`, Buchner et al., Radiother Oncol 2023) | Munich and Zurich, about 240 to 260 patients, pre-operative | No: no US data, no BraTS data | T1c alone, or up to four sequences; skull-stripped, in SRI-24 atlas space | pip; GPU recommended, CPU supported ("Attempt to use GPU, fallback to CPU") | Apache-2.0 / CC BY 4.0 (Zenodo 10557068, about 23 MB per model) |
| **Raidionics** `MRI_Metastasis` v1.2 (SINTEF) | Two Norwegian hospitals, 396 scans | No (v1.2 only; the newer unified models add BraTS data) | T1c alone, no atlas | CPU by default (ONNX), Apple Silicon installers | BSD-2-Clause |
| **QTIM Brain-Mets-Seg** (the one named in the app) | 6 public and 2 private sources: "BRATS" 220, MOLAB, Stanford, UCSF, UMMC, Yale, Mass General Brigham, Oslo (maintainer's comment, issue 2) | UCSD is not listed. Which BraTS set the 220 are is not stated, so not fully settled | T1c alone; 1 mm, N4, skull-stripped, registered to the patient's first scan | Docker on an NVIDIA GPU, Linux x86; five-model ensemble | Apache-2.0 / Apache-2.0 |
| BraTS 2023 metastases algorithms (BraTS orchestrator) | BraTS-METS 2023, some with UCSF and Stanford | No | Four sequences, SRI-24 | Docker, amd64; most need an NVIDIA GPU | Apache-2.0 orchestrator; containers mostly unstated |
| UCSF-BMSR nnU-Net (T1-post) | UCSF, 461 scans | Not directly, but it is from the group that made the UCSD outlines, and a related model may have drawn their first pass (inference) | T1c alone, native space | Not stated | Non-commercial |
| HD-BM (Heidelberg) | Heidelberg, 246 patients | No | T1c and FLAIR at least | Linux and NVIDIA GPU only | Apache-2.0 / CC BY 4.0 |
| BraTS 2025 winners; Hugging Face "BraTS 2026" checkpoints | BraTS 2025 or 2026 metastases data | **Yes, very likely** | Four sequences | Docker | Mixed |

Read directly today: the QTIM README, Dockerfile and issue 2; the AURORA README, `pyproject.toml`, `constants.py` and Zenodo record; both Synapse pages; the TCIA page. The rest of the table (Raidionics, BraTS 2023 algorithms, UCSF-BMSR, HD-BM figures) is from a research pass with quoted sources and was not re-read line by line.

### What each one cannot do

- **No candidate reports sensitivity for lesions of 3 to 6 mm**, which is where our findings sit. AURORA's test patients had 1.4 metastases on average with a median volume of 7.3 cm3. Raidionics reports object recall of about 73% under 2 mL. BraTS 2023 winners detected about 75 to 80% of lesions, worse under 100 mm3. Expect any of them to miss many of our small lesions, and say so before running.
- **QTIM publishes no performance figures at all** for the released model (paper under review, per its maintainer). An older QTIM model found 27% of lesions under 25 mm3 (PMLR 219, 2023, a different method). Do not attribute that figure to the released model.
- **AURORA needs the scan moved to atlas space at 1 mm** and the result moved back. The BraTS 2025 paper warns that registration can lose small metastases to interpolation.
- **None has a resection cavity label** except BraTS 2025 models.
- **Regulatory status:** none of these pages makes any statement. Keep the label "research model" and say nothing more.

### Recommendation

1. Run **AURORA with T1c alone** first. It is the one model here that is documented as never having seen US or BraTS data, is permissively licensed, and can run without an NVIDIA GPU. Whether it runs in reasonable time on an 8 GB Apple M1 is untested.
2. Keep **QTIM** for the AWS GPU. Its training list does not include UCSD, but quote no accuracy for it and ask its maintainer which BraTS set the 220 cases are before calling it independent.
3. Do not use BraTS 2025 or 2026 models as a reader.
4. Whatever runs, report it as "how often a research model and one neuroradiologist's outlines agree, by lesion size", never as accuracy.
