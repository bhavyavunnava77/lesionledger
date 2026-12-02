# Interoperability: the PACS round trip

How the app talks to an imaging archive over DICOMweb and to a FHIR server, what was tested, and how to repeat it. Paths are from the repository root.

The reading screen talks to an imaging archive over DICOMweb, from its own server (`src/lib/server/pacs.ts`, `/api/pacs`). The archive's key never reaches the browser or this repository. The panel opens from **PACS** in the header, or from **Send to PACS** when the read is complete.

| Step | DICOMweb | What the panel shows |
| --- | --- | --- |
| Connection | QIDO-RS `GET /studies?limit=1` | Whether the archive answered, with its status code |
| What the archive holds | QIDO-RS `GET /studies?PatientID=…`, `GET /studies/{study}/series` | The patient's studies and, for the scan being read, its series: source images, outlines, report |
| Source examination | WADO-RS `GET /studies/{study}/series/{series}` (multipart) | How many images came back and how many are byte-identical to the files they were written from |
| Send to PACS | STOW-RS `POST /studies` (multipart) with the scan's DICOM SEG and SR; then the accepted findings as a FHIR transaction | Stored and refused counts read from the archive's answer. Disabled until every flagged change has the reader's calls, and refused by the server unless the archive already holds every image the objects refer to |
| Round trip | QIDO-RS instances; WADO-RS metadata and the instances themselves, each fetched on its own | Four checks on what the archive returned: identifiers (study, series, instance, modality); every source image the SEG names is on the archive; the SEG's bytes and segment count; each lesion's tracking identifier, long axis, segment and source series in the SR. Then the FHIR finding, found by its DICOM tracking identifier |

Every request is listed at the bottom of the panel with the status the archive answered. A failure is shown as a failure: "The archive answered 503. Nothing is known to be stored."

**Tested workflow (1 Dec 2026, SIIM hackathon server, an Orthanc behind an API key).** BMETS0105 scan 2, public and de-identified (TCIA). Read: L17 outline accepted, called new, sentence added to the draft. Then from the panel: the archive answered; QIDO-RS found 1 study (MR 219, SEG 1, SR 1); WADO-RS returned 219 of 219 images, all byte-identical to the source files (9.9 MB, 15 s); STOW-RS stored 2 of 2 objects (SEG and SR); the FHIR transaction was accepted; retrieved again, all four checks held (219 of 219 referenced images on the archive; SEG 163,480 bytes, byte-identical, 5 segments in 34 frames; 5 of 5 lesions with the same tracking identifier and long axis in the SR), and the FHIR Observation for L17 was found by its tracking identifier. The record of a later read-only run is `docs/pacs_roundtrip.json`. The source images are converted from the public NIfTI files, so the archive held them only because an earlier send put them there; the panel offers "Put it on the archive" when they are missing. The archive deletes uploads every night.

To repeat it:

```bash
npm run dev -- --port 3130                                                        # the app, with SIIM_API_KEY in .env.local
node scripts/pacs_roundtrip.mjs BMETS0105 02 --out docs/pacs_roundtrip.json       # reads only: connection, query, retrieve, verify
node scripts/pacs_roundtrip.mjs BMETS0105 02 --send                               # also stores (writes to the archive)
npx vitest run tests/integration/pacs.test.ts                                     # the same round trip over HTTP against an archive in the test, no network
```

`tests/integration/pacs.test.ts` runs on every push. It starts a small DICOMweb archive inside the test (QIDO-RS, WADO-RS, STOW-RS, multipart both ways) and drives the app's client against it: an archive without the examination, store, query, retrieve, verify, and the failures (changed bytes, a wrong tracking identifier, a missing source image, an error answer, an unreachable archive). It is a stand-in, not Orthanc. One browser test covers the panel with this app's server answered in the test.

**Another archive (a local Orthanc).** Set `LESIONLEDGER_DICOMWEB_URL` in `.env.local` to any DICOMweb root, and the panel uses it instead of the hackathon server:

```bash
docker run --rm -p 8042:8042 -e DICOM_WEB_PLUGIN_ENABLED=true orthancteam/orthanc
```

then `LESIONLEDGER_DICOMWEB_URL=http://localhost:8042/dicom-web` and `LESIONLEDGER_DICOMWEB_AUTH=orthanc:orthanc`. This path is exercised by the test above; it has not been run against a real Orthanc on this computer. FHIR is sent only when the archive is the hackathon server, which has a FHIR server beside it.

Not done: no clinical PACS or viewer has loaded these objects; the app does not read its scans from the archive (it reads the public NIfTI files and compares the archive's copy with them); no worklist, no HL7 v2; the SEG and SR carry the expert outlines, and the reader's calls travel in the FHIR findings.
