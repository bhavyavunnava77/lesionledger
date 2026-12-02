# LesionLedger: project page draft and stage script

Why this file is shaped the way it is: on Dec 2 the judges pick at most 10 finalists from the written project pages between 12:00 and 1:00 PM Central. Only finalists get the stage (5 minutes, then 2 minutes of questions). Sources are in `docs/RESEARCH.md`.

Every number below is produced by a script in this repository. Do not round them up or reword them into "missed lesions".

## 1. Project page draft

**Name:** LesionLedger

**Tagline (140 characters max):**
Every brain metastasis gets an identity that follows the patient: see what is new, what came back, and what the report leaves out.

**Category:** Workflow & Productivity (second choice: Data, AI & Interoperability).

**Who it is for:** the radiologist reading a follow-up brain MRI of a patient with many metastases, and the oncologist who acts on that report.

**Problem: what does it solve, and for whom?**

A neuroradiologist opens the first follow-up MRI of a woman with breast cancer, seven months after her first scan, after resection of a large left-sided lesion and radiation. She has had 23 brain metastases across her scans. Most are smaller or gone. The honest summary is "marked decrease", and it is true. One 3.8 mm enhancing focus is also there that was never outlined before. It may be new, or newly visible because the scanner changed from 1.5 T to 3 T. Either way the report has to say it.

Follow-up brain MRI is read two scans at a time, and a report can only describe the dominant lesions. Nothing in the workflow gives a lesion an identity that lasts from scan to scan. So three things go wrong, quietly:

- A lesion is new and the report, correctly saying "better overall", does not mention it.
- A lesion looks new against the previous scan, but it sits where an older scan already showed one. It shrank, went unseen, and came back. That is a recurrence at a known site, often a treated one, where the question is recurrence or treatment effect. It is not a new site of disease, and the two lead to different decisions.
- The measurements live in sentences, so the next reader and the next system start again from zero.

We counted these on a public collection of 300 patients and 1,065 scans, using its expert annotations:

- In 110 of 430 follow-up pairs where total lesion volume fell, a lesion appeared that had never been outlined before. In 35 of them the new lesion was 5 mm or more, and in 21 of those there was no stronger scanner and no surgery in between. In the other 75 every new lesion was under 5 mm, which RANO-BM treats as equivocal until a later scan confirms it.
- 153 of 1,211 lesions that looked new against the previous scan alone had been outlined on an older scan (36 of 251 patients with three or more scans). 58 of them measured 5 mm or more, and 23 came back larger than they had ever been (7 patients). 90 of the 153 followed radiation.

These are patterns in annotations, not counts of lesions a radiologist missed. Published work points the same way: two neuroradiologists disagreed on 74 of 353 true metastases (Weiss 2026), and 35% of radiologists compare with the previous study only (ESOI survey).

**How we solved it: what a user sees and does**

The core of it is one sequence: **the reader commits first, then the tool reveals.** Before calling a lesion new, the reader looks at the earlier scans with every outline hidden and gives a verdict; only then are the expert's outlines shown. Before any AI model is shown, the reader decides on every change; only then do the models appear, with the lesions they disagree on first. A second opinion is only worth having if it cannot steer the first.

1. **Compare.** Prior and current scans scroll together, on T1 before contrast, T1 with contrast or FLAIR. Every lesion is followed across all scans and marked new, back, larger, stable, smaller or gone, with its size on each scan and the cautions to weigh (a change from 1.5 T to 3 T, radiation in between).
2. **Check the draft before signing.** The draft impression is checked against the ledger. A banner says how many changes the draft does not account for. One key jumps both scans to the lesion. The reader confirms it, marks it uncertain or sets it aside. A confirmed finding becomes a sentence built only from measured values. A reader who writes their own sentence can ask Claude which lesion it describes: Claude proposes the link, rules check it against the ledger and show where the sentence and the measurements differ (size, side, or "new" for a lesion an older scan already showed), and the link counts only when the reader accepts it.
3. **Look back, blinded.** Before calling a lesion new, the reader opens every earlier scan at the same place with the outlines hidden, marks every scan where they see it or says there is none, and only then may reveal the annotations. The sentence in the report follows the reader's verdict: new, visible in retrospect on the last scan, or recurrent at a known site. When radiation was given since the lesion was first seen, the sentence says that recurrence and treatment effect are both possible.
4. **See the whole course.** One page per patient shows every lesion as a line across every scan, with the imaging part of RANO-BM for each visit and the reason for it.
5. **The identity leaves with the patient.** Each scan is written as DICOM: a segmentation and a TID 1500 measurement report in which a lesion keeps one Tracking Unique Identifier on every scan. Accepted findings go out as FHIR, naming the outline's source, the software and the reader separately. A second program and an independent toolkit (DCMTK) rebuild the same lesion histories from those files alone.
6. **Second readers.** Two published research models (AURORA, and an nnU-Net trained for BraTS 2024) were run on the five demo patients on AWS. They stay hidden until the reader has decided on every change. Then the app shows, lesion by lesion, what each model outlined, with the lesions the two models disagree on first, and each model's outline as a ring of its own colour. The reader's call on each extra mark of the model goes into the feedback record.
7. **A trainer.** From the second reader, a model's outline opens in its own window as a layer the reader can change, with the tools a radiologist expects: a loop that fills, a brush in three widths, a fill that grows from one click on the lesion and is limited to a few millimetres, the reverse of each, and one click to take a whole region out. Zoom, three planes, three image types and a live list of the regions in the outline. The expert's outline is not shown. On save the app measures what the reader added and removed, the overlap with the model's outline and the active time, and keeps the corrected outline on the scan's own grid. That file is the training target a model maintainer needs.
8. **A feedback record.** Each reader's answer on every outline (real, not a lesion, unsure), their reading time on the case and on each lesion, a reader label and the model version leave as one file. Two readers' files for the same scans load side by side on the "Two readers" page, with the differences first. It is the data a model maintainer needs; it changes no model by itself.
9. **A registry.** The same rule, run over all 300 patients, gives each of 5,911 annotated lesions a line through time: 10,799 measurements that belong to a named lesion.

**Data used:** UCSD-BMETS-Longitudinal and Brain-Mets-Lung-MRI-Path-Segs, both from The Cancer Imaging Archive, both CC BY 4.0, public and de-identified. No patient data from any hospital. The draft reports are written for demonstration, because the collection has no reports, and the app labels them.

**Tools used:** the Claude API (Claude Opus 5.5, structured outputs) for two translation steps; AWS (SageMaker GPU jobs and S3); AURORA (`brainles-aurora`) and the DKFZ nnU-Net baseline for BraTS 2024 metastases, both research models, with ANTs for registration; Claude Code (built with it); Next.js and React; NiiVue (MRI viewer); three.js (3D); OpenSeadragon (slides); highdicom and pydicom (DICOM); DCMTK (independent check); Playwright and Vitest (tests).

**Known limitations: what would have to be true before anyone relied on this?**

- It does not find lesions. The ledger is the dataset's expert annotations. Two research models were run on the 20 scans of the five demo patients as second readers, and they do not agree with each other:

  | Expert lesions outlined by the model too | AURORA (contrast T1) | nnU-Net BraTS 2024 (four sequences) |
  |---|---|---|
  | 10 mm or more | 15 of 16 | 16 of 16 |
  | 5 to under 10 mm | 9 of 19 | 14 of 19 |
  | Under 5 mm | 0 of 23 | 10 of 23 |
  | Marks the expert did not make | 6 | 4 |

  The models differ on 18 of the 58 lesions, and neither outlined 17. This is agreement with one neuroradiologist's outlines on five hand-picked patients, not accuracy and not a rate for the collection (`docs/model_run.json`).
- Why the nnU-Net's figures need care: the expert outlines began as an nnU-Net's first pass that a neuroradiologist corrected, so a model of the same family may agree with them more than an unrelated model would. Its card says it was trained on the BraTS 2024 set, which has no UCSD data, and it was published ten days before our run.
- Both models were trained on untreated patients. Treated and post-operative brains, which is most of this collection, are outside what they were built for.
- The annotations are one neuroradiologist's corrections of a model's first pass. They are a careful reference, not ground truth.
- Lesions are matched across scans by a 3 mm overlap rule. That rule has not been checked against a radiologist.
- The response summary is the imaging part of RANO-BM only. The full criteria need steroid dose, clinical status and a confirming scan.
- The standard files have been read by two toolkits, not by a PACS or a viewer.
- A small focus cannot be settled in the app. It shows T1 before and after contrast, and FLAIR. Diffusion and susceptibility images are in the collection and not loaded yet, and slice thickness is not in the source files.
- The collection records that radiation was given between two scans, not which lesions were treated. The app names the radiation and does not choose between recurrence and treatment effect.
- A lesion drawn in separate parts is measured across them, which overstates its size. The app flags these.
- The sentence-linking step has been tried live on eight drafts we wrote ourselves (29 Nov 2026), not on real reports and not by a radiologist. A wrong link could hide a lesion, which is why every link needs the reader's tick, is marked "possible" when another lesion fits the same words, and is dropped when the sentence is edited.
- The trainer has been used by nobody but us, on test strokes. No radiologist's correction exists yet, so there is nothing real to retrain on.
- The retraining loop is code, not a result. `retrain/` holds every stage: curation (two readers must agree), a test set frozen by patient, the training job, a release gate, a trigger and a registry. The loop has run end to end twice, both times on expert outlines: a smoke test (8 minutes of training, scored on a held-out patient, and the gate answered "not enough test data"), and one full cycle on 1 Dec with the expert outlines standing in for one reader, which the gate held back for its extra marks. That proves the code works. It is not a model for use, and no radiologist's correction has ever been trained on.
- The feedback record is built; the loop is not closed. Curating real feedback and releasing a new model version is a supervised step that has not happened: no model for use has been trained. Reading time is time active on the page, not a measure of effort. Agreement between two readers is not accuracy, and kappa is not shown under 20 shared lesions.
- No radiologist has used it on their own cases.

**What was built before the event:** say this plainly. The reading screen, the look back and the cohort count existed before kickoff. List here what was added during the event.

**What next:** bring the run on 20 more patients (`docs/BATCH.md`) into the app, so the disagreement between the models is a rate and not an example; get the first real corrections from radiologists in the trainer; check the matching rule against two radiologists; load the files into a PACS.

## 2. The five minutes

No slides first, and no architecture first. The app is on screen from the first second, already on the case. The judge should experience the sequence (commit, then reveal) before hearing how it is built.

| Time | Screen | Say |
|---|---|---|
| 0:00 | `/case/BMETS0232`, scan 4 already open | "A melanoma patient, fourth scan. This lesion reads as new against the last scan. Before I say new, the tool makes me look back, blinded." |
| 0:20 | Look back: outlines hidden | Mark it on scan 1, choose "visible on an earlier scan", use in the draft. "I have committed. Now it shows me." Reveal. "It was there on scan 1, shrank after radiation, was gone on scan 3, and is back, bigger. Not a new site: a recurrence at a known site, after radiation. The sentence says both." |
| 1:10 | Second reader (was locked until now) | "Two published AI models, hidden until I had decided. One did not outline this lesion. The other did. Which answer you get depends on which model you ask. Across the demo cases they differ on 18 of 58 lesions." |
| 1:50 | Trainer, opened from there | "So I correct the model. One click grows the outline on the lesion. It is timed, and my correction is kept as a training target." Save. Read the line it shows. |
| 2:30 | `/case/BMETS0105`, scans 1 to 2, press Space | "A different failure. 23 lesions, volume fell from 23.6 mL to under 0.1. The draft says marked decrease, and it is right. One key: a 3.8 mm focus the draft leaves out. I confirm it, and the sentence is built from measured values." |
| 3:10 | `/registry` | "The same rule over 300 public patients: 5,911 lesions, each with a line. 153 times a lesion came back after a scan without it. Read against the previous scan alone, each would read as new." |
| 3:40 | Export, then Standards tab | "The identity leaves in standard files. One tracking identifier per lesion, on every scan, read back by two toolkits: 116 of 116 measurements identical." Send to the hackathon server if the key is in place. |
| 4:10 | Architecture diagram | "Rules measure. Models and Claude only propose. The reader decides. Two models ran on AWS; the retraining loop is code with a gate that today answers: not enough data to tell." |
| 4:35 | Limits section of the site | "No radiologist has used it yet. Every model figure is agreement with one expert on five patients, or 20 in the batch, not accuracy. That is the next step." |

Rehearse the first 30 seconds aloud. Keep a 60 to 90 second recording as backup and put it in the video field.

## 3. Questions to expect

- **Who exactly is this for?** The radiologist at sign-off, and the oncologist who wants "new lesion: yes or no" and target sizes in the conclusion (92% and 88.5% of oncologists in a published survey).
- **What was built during the event?** Answer with the real list.
- **Is a 3.8 mm focus really a metastasis?** We do not say it is. Under RANO-BM a new lesion of 5 mm or less is equivocal until a later scan confirms it, and the app labels it so. On the next scan the experts outlined it as two smaller parts, and on the last scan it was not outlined at all. The point is that the report names it and the next reader can follow it, not that the tool diagnoses it.
- **Most of your "new" lesions are tiny. What is left?** 35 of the 110 pairs have a new lesion of 5 mm or more; 21 with no stronger scanner and no surgery in between. 58 of the 153 returning lesions are 5 mm or more, and 23 came back larger than ever (`scripts/cohort_sizes.py`).
- **Recurrence or radiation necrosis?** The tool cannot tell, and says so. It knows radiation was given since the lesion was first seen, not which lesion was treated. What it adds is the fact a reader needs first: this site had a lesion before.
- **What breaks first?** The 3 mm matching rule on small neighbouring lesions, and small lesions where annotation itself is least stable.
- **Have your models seen this data?** AURORA's authors trained it on pre-operative scans from Munich and Zurich, with no US data and no BraTS data. The nnU-Net's card says it was trained on the BraTS 2024 metastases set, and the BraTS papers say UCSD data first entered in 2025. These UCSD scans very likely sit inside the BraTS 2025 and 2026 metastases data, so a model trained on those would prove nothing; that is why we chose one trained elsewhere (see `docs/RESEARCH.md`, section 7). Agreement with the outlines is agreement, not accuracy.
- **Why do the two models differ so much on small lesions?** AURORA outlined 0 of 23 lesions under 5 mm; the nnU-Net outlined 10 of 23. They were trained on different data with different inputs (one sequence against four), and neither publishes a sensitivity for 3 to 6 mm lesions. We also cannot rule out that the nnU-Net agrees more because the expert outlines themselves began as an nnU-Net's output. That is why the app shows disagreement and asks the reader, and does not report either model's result as accuracy.
- **Why contrast T1 only?** That was the plan written before the run. We also ran T1, contrast T1 and FLAIR together: it found slightly fewer expert lesions and made 25 extra marks against 6, several on bright FLAIR at the lower edge of the brain. Both results are in `docs/model_run.json`.
- **Why no AI detection?** A reader with a wrong AI suggestion does worse (accuracy fell to 20 to 46% in a mammography study). So the look back is blinded and the model comes in as a second reader after the verdict. It is shown as not run until it runs.
- **How is this different from lesion-tracking products?** Tracking exists (mint Lesion, AI Metrics, Visage), and so does an automatic RANO-BM category (the QTIM lab's open research code does both on a model's outlines). Neither is ours to claim. We could not find one with a blinded look back, a draft-report check before sign-off, a flag for a lesion that returns, or a documented lesion identifier carried in the DICOM tracking UID across scans.
- **What does Claude do here, and what can it not do?** Two things, both translation. It reads the reader's own sentences and proposes which lesion each describes. And on the registry page it turns a plain-language question ("lesions over 1 cm that came back in breast cancer patients") into a filter, which rules run over all 5,911 lesions; the filter is shown back in plain words, and anything the data does not hold (a brain region, survival) is named and left out. It never measures, counts, classifies or writes report text. Rules drop any proposal whose words are not in the sentence, every difference shown is computed from the ledger, and nothing counts until the reader accepts it. Without Claude the check still works by lesion label.
- **Where is the retraining?** In `retrain/`, with a README that says what has run. We ran the training job as a labelled smoke test on expert outlines, only to prove the code runs, and then one full cycle with expert outlines standing in for a reader, which the gate held back; we report no number from the smoke test as a result, because five held-out lesions mean nothing. What runs today is the part that protects patients from a bad model: curation rules, the frozen test set, and a gate that refuses to choose between two models on too few lesions.
- **How does a model get better from this?** Today the app collects what a maintainer needs: per-outline answers from readers who looked blind first, time spent, and the model version. Two readers on the same scans show where people disagree, which is where a model's errors are hardest to judge. Turning that into a new model version needs curation and a held-out test set, and that part is code that no radiologist's correction has run through yet.
- **Is the RANO-BM call validated?** No. It is the imaging part only and is labelled so.

## 4. Morning of Dec 2

The hackathon server is wiped at 2:00 AM Central every night and keys stop at 6:00 PM.

1. Start the app and open `/case/BMETS0105/standards`. All four checks must read "x of x".
2. Run `node scripts/check_keys.mjs`: it says whether the Claude key and the hackathon key are accepted (one small Claude call, one read on the server, nothing sent).
3. If the hackathon key is accepted: open Export on the demo scans and press "Send scan", then "Send to the hackathon server". Confirm the server's answer on screen.
4. Open the live link on a phone.
5. Submit the project page before 11:00 AM Central on Wednesday Dec 2 (the site's pinned announcement, checked 1 Dec). It can be resubmitted until then.
