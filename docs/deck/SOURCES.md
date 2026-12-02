# LesionLedger stage deck: where every statement comes from

Deck: `docs/deck/LesionLedger_RSNA2026.pptx` (20 slides: 11 main, 1 divider, 8 backup). Built by `docs/deck/build.js`; pictures cropped by `docs/deck/prepare_assets.py`. Paths below are from the `lesionledger` folder; `file:N` is the line number on 2 Dec 2026.

Short names: README = `README.md`; PITCH = `docs/PITCH.md`; EVAL = `docs/EVALUATION.md`; DATA = `docs/DATA_CHECK.md`; ARCH = `docs/ARCHITECTURE.md`; BATCH = `docs/BATCH.md`; FILM = `video/out/narration-transcript.md`; SITE = `src/app/page.tsx` (the product site's wording); FHIR = `docs/examples/BMETS0105_scan2_findings.fhir.json`; EXPORT = `scripts/export_standards.py`; CDS = `src/lib/domain/cds.ts`.

## Main slides

| Slide | Statement on the slide | Source |
|---|---|---|
| 1 | "Every lesion gets an identity." | SITE; README |
| 1 | "From scan to signed report. The radiologist decides at every step." | SITE |
| 1 | RSNA 2026 Vibe Coding Hackathon; research prototype on public, de-identified scans; not a medical device | README; SITE |
| 1 | Picture: the registry, one line per lesion, one column per scan | capture `video/public/shots/21-registry-wall.png`; README |
| 2 | Scan 4; a 6.1 mm enhancing lesion; nothing outlined on scan 3 | EVAL; FILM |
| 2 | Patient BMETS0232, melanoma; UCSD-BMETS-Longitudinal, TCIA, CC BY 4.0; outline is the expert annotation | EVAL; DATA |
| 2 (notes) | Same 1.5 T scanner on all scans; longest axial diameter | EVAL |
| 3 | Two research models, run ahead of time on AWS | README; ARCH |
| 3 | nnU-Net BraTS 2024 outlined it; AURORA did not | DATA; FILM |
| 3 | The app shows stored outlines; no model runs at reading time | ARCH |
| 3 | Agreement with the expert annotation, not accuracy | README |
| 3 (notes) | Overlap 0.90; the models differ on 18 of 58 lesions | DATA; README |
| 3 (notes) | In the plain app the models appear after the reader's two calls; a study setting shows them from the start | README |
| 4 | Accept, correct (Edit) or reject each outline; a separate call on when it first appeared | README; capture `02-lesion.png` |
| 4 | Scan 1: 4.7 mm; scan 2: 2.5 mm; scan 3: not outlined; scan 4: 6.1 mm | EVAL; FILM; picture `video/out/thumbnail.png` |
| 4 | "Not a new site. A known one." | FILM; app caution text in capture `02-lesion.png` ("A known site, not a new one") |
| 4 | Radiation recorded before scans 2 and 3; recurrence and treatment effect both possible; the app does not choose | EVAL; DATA; README |
| 4 | Not outlined is not the same as absent | FILM; app text in capture `08-lookback-revealed.png` |
| 4 (notes) | Expert annotations stand in for the radiologist's read; earlier scans open with outlines hidden | EVAL; README |
| 5 | 153 of 1,211 lesions with no outline on the previous scan had been outlined on an older one | PITCH; EVAL; DATA; FILM |
| 5 | 36 of 251 patients with three or more scans | PITCH; DATA |
| 5 | 58 measured 5 mm or more; 23 came back larger than ever | PITCH; DATA |
| 5 | 300 public patients, 1,065 scans, 5,911 lesions | DATA; README |
| 5 | A pattern in expert annotations, not a count of missed lesions | PITCH; DATA; SITE |
| 5 (notes) | 144 to 162 across 1 to 5 mm; 90 of the 153 followed radiation; 114 under 5 mm by equivalent-sphere diameter | EVAL; PITCH; DATA |
| 6 | Each call with its time; the outline call and the timing call kept apart | README; capture `assets/raw/49-trace-card-0.png` |
| 6 | Who or what made each mark: expert annotation, reader, or research model | SITE; README |
| 6 | How long a correction took: active time in the trainer | README; PITCH |
| 6 | DICOM tracking UID, DICOM SEG segment, reader's mark (in the picture) | capture `assets/raw/49-trace-card-1.png`; README |
| 6 | A demonstration read made for this capture; no radiologist has read cases in LesionLedger | EVAL; the read was made by `docs/deck/capture_extra2.mjs` |
| 7 | The draft is checked against the ledger before sign-off | README |
| 7 | "1 change not in the draft" / "Draft accounts for every change" | app header text, captures `01-open.png`, `10-read-complete.png`; EVAL |
| 7 | Draft: "Continued decrease of the treated left lesion. No new lesions."; L1 not in the draft | FILM; capture `02-lesion.png` |
| 7 | The added sentence is built by rules from measured values | PITCH; README; capture `assets/raw/47-trace.png` ("Written by a fixed template ... No AI wrote it.") |
| 7 | Illustrative draft; the collection has no reports | EVAL; README |
| 7 (notes) | 88 of 111 raised; 8 false alerts in 112; wrong side 0 of 15 | EVAL |
| 8 | 219 of 219 source images retrieved, byte-identical (WADO-RS) | EVAL; README; DATA |
| 8 | 2 of 2 objects stored: DICOM SEG and SR, TID 1500 (STOW-RS) | EVAL; README; DATA |
| 8 | 5 of 5 lesions keep their tracking UID in the SR | EVAL; DATA |
| 8 | 1 of 1 FHIR R4 finding found again by that tracking UID | EVAL; DATA |
| 8 | One tracking UID per lesion; FHIR R4 bundle; DICOMweb QIDO-RS, WADO-RS, STOW-RS; CDS Hooks 2.0 service | README; ARCH |
| 8 | SIIM hackathon server, 1 Dec 2026; one scan of one patient; no clinical PACS has loaded these objects | EVAL; README |
| 8 (notes) | BMETS0105 scan 2; two Observations because of two sends; archive deletes uploads every night | DATA; README |
| 9 | Corrections train the reader's own model, which must pass a release gate | README; SITE |
| 9 | As trained: held back, too many extra marks | EVAL |
| 9 | Vetted: passes against the model it started from | EVAL |
| 9 | Vetted: held back against the best published model | EVAL |
| 9 | Nothing has been promoted | EVAL; ARCH |
| 9 | Run once, on stand-in labels (the collection's expert annotations); no radiologist has corrected a case | EVAL; README; ARCH |
| 9 | Picture: trainer on BMETS0232 scan 4, started from nnU-Net BraTS 2024, with a clock | capture `assets/raw/51-trainer-zoom.png`; README |
| 9 (notes) | 227 of 865 against 163; 0.77 against 0.18 extra marks per scan; 211 against 163, +48, interval +17 to +88; 0.39 | EVAL |
| 10 | Real: public scans and expert annotations (UCSD-BMETS-Longitudinal, TCIA, CC BY 4.0) | README |
| 10 | Real: every measurement, flag and added sentence computed by rules | README |
| 10 | Real: research models run on AWS, outlines stored | README; ARCH |
| 10 | Real: one scan stored on the SIIM hackathon server and read back | README |
| 10 | Stand-in: expert annotations for the radiologist's read; no radiologist has read cases | EVAL; ARCH |
| 10 | Stand-in: draft reports written for the demonstration | README |
| 10 | Stand-in: learning loop run once on stand-in labels, nothing promoted | README; EVAL |
| 10 | No PACS or reporting system connected | README; ARCH |
| 10 | Generative AI: Claude handles text only (sentence links, registry filters); rules check, the reader accepts; never images | README; ARCH |
| 10 | The app was built with an AI coding assistant (Claude Code) | PITCH |
| 11 | "Before you call it new, know its history." | FILM |
| 11 | "AI in the loop. The radiologist in charge." | SITE |
| 11 | https://d11khx8d8sfhzd.cloudfront.net; the public copy holds no key and cannot send or save | README |
| 11 | Data credit: UCSD-BMETS-Longitudinal, The Cancer Imaging Archive, CC BY 4.0, Correia de Verdier et al., doi 10.7937/5ejb-9g94 | DATA; SITE |

## Backup slides

| Slide | Statement | Source |
|---|---|---|
| 13 (B1) | The architecture diagram and its legend | `docs/architecture.png`; ARCH |
| 14 (B2) | MR Image Storage, one file per axial image, DERIVED\SECONDARY, "converted from NIfTI", no dates | DATA; EXPORT:86-102 |
| 14 (B2) | Segmentation Storage 1.2.840.10008.5.1.4.1.1.66.4; BINARY; one segment per tracked lesion; SCT Morphologically Abnormal Structure / Neoplasm, Secondary; SEMIAUTOMATIC | FHIR (ImagingStudy.series, SEG sopClass); EXPORT:130-154; DATA |
| 14 (B2) | Comprehensive 3D SR 1.2.840.10008.5.1.4.1.1.88.34, TID 1500; one volumetric ROI measurement group per lesion; not final, not verified | FHIR (SR sopClass); EXPORT:166-197; DATA |
| 14 (B2) | SEG names every source image (219 of 219 on the archive); SR names the SEG as its evidence; group points to its segment and the source series | EVAL; DATA; EXPORT:173-174, 193 |
| 14 (B2) | One Frame of Reference UID per patient; UIDs derived from patient, scan and lesion | DATA; EXPORT:16-17, 104 |
| 14 (B2) | Tracking UID (0062,0021) = Tracking Unique Identifier (DCM 112040), same on every scan; Tracking Identifier DCM 112039 = the label | DATA; EXPORT:10-12, 146-147, 172; FHIR (Observation.identifier) |
| 14 (B2) | Long axis SCT 103339001 (mm), Volume (cm3), UCUM; finding site Brain with laterality; codes from pydicom / highdicom dictionaries | DATA; EXPORT:36-44, 178-181 |
| 14 (B2) | 116 of 116 measurements; 58 of 58 entries by tracking UID alone; 58 of 58 by DCMTK 3.7.1 dsrdump; 59,964 of 59,964 voxels | DATA |
| 14 (notes) | TID 1411 for the measurement group | highdicom class name at EXPORT:171; the template number is general DICOM knowledge, not stated in the repo: check before saying it |
| 15 (B3) | Five FHIR R4 resource types in a transaction; Patient conditional create; ImagingStudy with three series; Observation identifiers, codes, components, status; Provenance agents and entities; DiagnosticReport LOINC 24590-2 | FHIR (whole file); DATA; ARCH |
| 15 (B3) | DICOMweb calls and the server's answers | DATA |
| 15 (B3) | Orthanc and HAPI FHIR Server 8.12.0; at most four requests in flight, Retry-After honoured; two Observations after two sends; nightly deletion | ARCH; DATA; EVAL |
| 16 (B4) | HL7 CDS Hooks 2.0; discovery `/cds-services`; service `/cds-services/lesionledger-signoff`; `report-sign` is our own hook; context: two Study Instance UIDs and the draft; a card per change, critical for "no new lesions"; rules only; stores nothing; never calls a lesion new | README; ARCH; CDS:7-15 |
| 16 (B4) | The card text in the picture | capture `assets/raw/60-cds-cards.png` (the app's own service, called locally) |
| 16 (B4) | FHIRcast is not implemented | no occurrence of "FHIRcast" anywhere in the repository (searched README, docs, src, scripts, retrain) |
| 17 (B5) | 111: raised 88, missed 23; 112: quiet 104, false alerts 8; 6: false alerts 0 | EVAL |
| 17 (B5) | Wrong side 0 of 15; own-words omission 0 of 8; uncertain own words 8 false alerts in 16; first run 63 of 111 with 9 false alerts | EVAL |
| 17 (B5) | Matching table at 1 to 5 mm; definitions | EVAL |
| 17 (B5) | Limits | EVAL |
| 18 (B6) | AURORA against nnU-Net BraTS 2024 on the 20 demo scans | README; DATA |
| 18 (B6) | Batch hard calls, 2 to under 5 mm, six rows with intervals over patients | BATCH; selection BATCH; "not independent" BATCH |
| 18 (B6) | The gate's five answers | EVAL; caveats EVAL |
| 19 (B7) | 300 adults, 1,065 scans, 2016 to 2023; primaries; field strength; annotation method | DATA |
| 19 (B7) | 27 patients hold 3,523 of 5,911; median 5; 3,485 never reach 5 mm; registry built in 20 minutes | DATA |
| 19 (B7) | Models trained on untreated patients; matching rule unchecked; no reader has taken the study | PITCH; DATA; EVAL |
| 19 (B7) | "No subgroup analysis" and "no other collection" | statements of absence: none is reported in README, EVAL, DATA or BATCH; ARCH |
| 20 (B8) | The ten limits | README, reworded to "expert annotations" |
