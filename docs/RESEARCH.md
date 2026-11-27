# What the research says (27 Nov 2026)

Two background searches, one on the event and one on the clinical evidence. Every line has its source. "Not verified" means we could not confirm it and must not say it on stage.

## 1. How this event is decided

Source: hackathon.rsna.org (public pages) and https://imaginginformatics.github.io/hackathon-docs/.

- **The written project page is the gate.** On Dec 2 the page is due at 12:00 PM Central. Judges read every page from 12:00 to 1:00 and pick at most 10 finalists. Only finalists present (2:00 to 3:30 PM, Theater 1, Lakeside Learning Center).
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

Products that segment or track: Vysioneer VBrain (contouring for radiotherapy planning), Cortechs.ai NeuroQuant Brain Tumor (volumes over time), Neosoma Brain Mets, mint Lesion and AI Metrics (criteria-based lesion tracking), Visage 7 lesion tracking (unique ID per lesion, stores DICOM SR), plus research tools (METRO at Memorial Sloan Kettering, Segmentation-Through-Time at NYU). Regulatory status is only as each vendor or the FDA database states; we do not repeat it.

As far as the search found, **none of these has**:
1. a blinded look back at earlier scans before the tracked outline is shown;
2. a check of the draft report against the lesion list before sign-off;
3. a flag for a lesion that returns after being absent on the previous scan;
4. a documented persistent lesion identifier carried in the DICOM tracking UID across timepoints.

"Not found" is a search result, not proof of absence. Say "we could not find one that does".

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
