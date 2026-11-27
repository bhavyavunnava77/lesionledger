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

A neuroradiologist opens the fourth follow-up MRI of a woman with breast cancer. She has had 23 brain metastases across her scans. Most are smaller or gone. The honest summary is "improved", and it is true. One 3.8 mm focus is also there that was never outlined before.

Follow-up brain MRI is read two scans at a time, and a report can only describe the dominant lesions. Nothing in the workflow gives a lesion an identity that lasts from scan to scan. So three things go wrong, quietly:

- A lesion is new and the report, correctly saying "better overall", does not mention it.
- A lesion looks new against the previous scan but was already there on an older one.
- The measurements live in sentences, so the next reader and the next system start again from zero.

We counted these on a public collection of 300 patients and 1,065 scans, using its expert annotations:

- In 110 of 430 follow-up pairs where total lesion volume fell, a lesion appeared that had never been outlined before.
- 153 of 1,211 lesions that looked new against the previous scan alone had been outlined on an older scan (36 of 251 patients with three or more scans).

These are patterns in annotations, not counts of lesions a radiologist missed. Published work points the same way: two neuroradiologists disagreed on 74 of 353 true metastases (Weiss 2026), and 35% of radiologists compare with the previous study only (ESOI survey).

**How we solved it: what a user sees and does**

1. **Compare.** Prior and current scans scroll together. Every lesion is followed across all scans and marked new, back, larger, stable, smaller or gone, with its size on each scan and the cautions to weigh (a change from 1.5 T to 3 T, radiation in between).
2. **Check the draft before signing.** The draft impression is checked against the ledger. A banner says how many changes the draft does not account for. One key jumps both scans to the lesion. The reader confirms it, marks it uncertain or sets it aside. A confirmed finding becomes a sentence built only from measured values.
3. **Look back, blinded.** Before calling a lesion new, the reader opens every earlier scan at the same place with the outlines hidden, marks the earliest convincing evidence or says there is none, and only then may reveal the annotations. The sentence in the report follows the reader's verdict.
4. **See the whole course.** One page per patient shows every lesion as a line across every scan, with the imaging part of RANO-BM for each visit and the reason for it.
5. **The identity leaves with the patient.** Each scan is written as DICOM: a segmentation and a TID 1500 measurement report in which a lesion keeps one Tracking Unique Identifier on every scan. Accepted findings go out as FHIR, naming the outline's source, the software and the reader separately. A second program and an independent toolkit (DCMTK) rebuild the same lesion histories from those files alone.
6. **A registry.** The same rule, run over all 300 patients, gives each of 5,911 annotated lesions a line through time: 10,799 measurements that belong to a named lesion.

**Data used:** UCSD-BMETS-Longitudinal and Brain-Mets-Lung-MRI-Path-Segs, both from The Cancer Imaging Archive, both CC BY 4.0, public and de-identified. No patient data from any hospital. The draft reports are written for demonstration, because the collection has no reports, and the app labels them.

**Tools used:** Claude Code; Next.js and React; NiiVue (MRI viewer); three.js (3D); OpenSeadragon (slides); highdicom and pydicom (DICOM); DCMTK (independent check); Playwright and Vitest (tests).

**Known limitations: what would have to be true before anyone relied on this?**

- It does not find lesions. Every lesion comes from the dataset's expert annotations. The model layer is built and shows "not run" until a model has really run.
- Lesions are matched across scans by a 3 mm overlap rule. That rule has not been checked against a radiologist.
- The response summary is the imaging part of RANO-BM only. The full criteria need steroid dose, clinical status and a confirming scan.
- The standard files have been read by two toolkits, not by a PACS or a viewer.
- No radiologist has used it on their own cases.

**What was built before the event:** say this plainly. The reading screen, the look back and the cohort count existed before kickoff. List here what was added during the event.

**What next:** run a published segmentation model as a second, blinded reader; check the matching rule against two radiologists; load the files into a PACS.

## 2. The five minutes

No slides first. The app is on screen from the first second.

| Time | Screen | Say |
|---|---|---|
| 0:00 | Site hero | "Every brain metastasis gets an identity that follows the patient. Here is why that matters at 4 PM on a full list." |
| 0:20 | `/case/BMETS0105`, scans 1 to 2 | "23 lesions. Total volume fell from 23.6 mL to under 0.1. The draft says improved, and it is right. The banner says one change is not in the draft." |
| 0:50 | Press Space | "One key. Both scans jump to it: a 3.8 mm focus, never outlined before. The scanner also changed from 1.5 to 3 tesla, and the tool says so." Confirm. The sentence appears. Banner turns teal. |
| 1:30 | `/case/BMETS0232`, scan 4, Look back | "This one reads as new against the last scan. Before I say new, I look back, blinded. Outlines are hidden." Mark scan 1, choose "visible on an earlier scan", use in the draft, then reveal. "It was there on scan 1. The sentence changed with my reading." |
| 2:40 | Response tab | "Because every lesion has an identity, the whole course is one page." |
| 3:00 | `/registry` | "The same rule over 300 patients: 5,911 lesions, each with a line. 153 times a lesion came back after a scan without it. Read against the previous scan alone, each would read as new." |
| 3:30 | Export, then Standards tab | "The identity leaves in standard files. One tracking identifier per lesion, on every scan. Read back by two toolkits: 116 of 116 measurements identical. The finding goes out as FHIR and names who drew the outline and who accepted it, separately." Send to the hackathon server if the key is in place. |
| 4:30 | Limits section of the site | "It does not find lesions yet. The matching rule has not been checked against a reader. That is the next step, and it is why the model slot says not run." |

Rehearse the first 30 seconds aloud. Keep a 60 to 90 second recording as backup and put it in the video field.

## 3. Questions to expect

- **Who exactly is this for?** The radiologist at sign-off, and the oncologist who wants "new lesion: yes or no" and target sizes in the conclusion (92% and 88.5% of oncologists in a published survey).
- **What was built during the event?** Answer with the real list.
- **What breaks first?** The 3 mm matching rule on small neighbouring lesions, and small lesions where annotation itself is least stable.
- **Why no AI detection?** A reader with a wrong AI suggestion does worse (accuracy fell to 20 to 46% in a mammography study). So the look back is blinded and the model comes in as a second reader after the verdict. It is shown as not run until it runs.
- **How is this different from lesion-tracking products?** Tracking exists (mint Lesion, AI Metrics, Visage, research tools). We could not find one with a blinded look back, a draft-report check before sign-off, a flag for a lesion that returns, or a documented lesion identifier carried in the DICOM tracking UID across scans.
- **Is the RANO-BM call validated?** No. It is the imaging part only and is labelled so.

## 4. Morning of Dec 2

The hackathon server is wiped at 2:00 AM Central every night and keys stop at 6:00 PM.

1. Start the app and open `/case/BMETS0105/standards`. All four checks must read "x of x".
2. If the key is in `.env.local`: open Export on the demo scans and press "Send scan", then "Send to the hackathon server". Confirm the server's answer on screen.
3. Open the live link on a phone.
4. Submit the project page before 12:00 PM Central. It can be resubmitted until then.
