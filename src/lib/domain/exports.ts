import type { Case } from "./types";
import type { Decision } from "./draft";
import type { Row } from "./ledger";
import type { Lookback } from "./lookback";
import { SOP, scanOf, trackingUid, type Standards } from "./standards";

// What leaves the workstation. Two files, both built only from what is on the screen:
//
//  1. A FHIR bundle of the findings the reader accepted. Each finding is an Observation
//     that carries the lesion's DICOM tracking identifier, and a Provenance that names,
//     separately, who drew the outline, what measured and tracked it, and who accepted it.
//  2. A review record: every decision the reader made on an outline, agree or disagree,
//     for whoever maintains the source of those outlines.
//
// Nothing is marked final. The reader is not signed in and the report is not signed.

export const APP = { name: "LesionLedger", version: "0.3" };

const SCT = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";
const DICOM_UID = "urn:dicom:uid";
const oid = (uid: string) => `urn:oid:${uid}`;

/** Decisions that say "this lesion is real and belongs in the record". */
export const ACCEPTED: Decision[] = ["confirmed", "seen_before", "same_as_prior"];
export const accepted = (rows: Row[], decisions: Record<number, Decision>) => rows.filter((r) => r.current && ACCEPTED.includes(decisions[r.id]));

export type ExportInput = {
  c: Case;
  standards: Standards;
  prior: string;
  current: string;
  rows: Row[];
  decisions: Record<number, Decision>;
  lookbacks: Record<number, Lookback>;
  /** The draft impression, included only when it accounts for every change. */
  draft: string | null;
  /** Who drew the outlines, as shown on the scan's source tag. */
  outlineSource: string;
  at: string;
  uuid?: () => string;
};

type Resource = Record<string, unknown> & { resourceType: string };
export type Bundle = { resourceType: "Bundle"; type: "transaction"; timestamp: string; entry: { fullUrl: string; resource: Resource; request: { method: "POST"; url: string; ifNoneExist?: string } }[] };

const CHANGE_WORDS: Record<Row["change"], string> = {
  new: "new since the prior scan", reappeared: "absent on the prior scan, present on an earlier one", larger: "larger", stable: "stable", smaller: "smaller", not_seen: "not seen", resected: "resected",
};
const VERDICT_WORDS = { prior_correlate: "visible in retrospect on an earlier scan", no_correlate: "no correlate on earlier scans", limited: "comparison with earlier scans limited" } as const;

export function fhirBundle(x: ExportInput): Bundle {
  const uuid = x.uuid ?? (() => crypto.randomUUID());
  const scan = scanOf(x.standards, x.current);
  if (!scan) throw new Error("No DICOM export on record for this scan.");
  const entry: Bundle["entry"] = [];
  const add = (resource: Resource, ifNoneExist?: string) => {
    const fullUrl = `urn:uuid:${uuid()}`;
    entry.push({ fullUrl, resource, request: { method: "POST", url: resource.resourceType, ...(ifNoneExist ? { ifNoneExist } : {}) } });
    return fullUrl;
  };

  const patient = add({
    resourceType: "Patient",
    identifier: [{ system: "https://www.cancerimagingarchive.net/collection/ucsd-bmets-longitudinal", value: x.c.id }],
    ...(x.c.sex ? { gender: x.c.sex.toLowerCase() === "female" ? "female" : x.c.sex.toLowerCase() === "male" ? "male" : "unknown" } : {}),
  }, `identifier=${x.c.id}`);

  const series = [
    { uid: scan.mr.series_uid, modality: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "MR" }, description: "T1 post-contrast (converted from NIfTI)", numberOfInstances: scan.mr.images },
    ...(scan.seg ? [{ uid: scan.seg.series_uid, modality: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "SEG" }, description: "Lesion outlines, one segment per tracked lesion", numberOfInstances: 1,
      instance: [{ uid: scan.seg.sop_uid, sopClass: { system: "urn:ietf:rfc:3986", code: oid(SOP.segmentation) }, number: 1 }] }] : []),
    ...(scan.sr ? [{ uid: scan.sr.series_uid, modality: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "SR" }, description: "Lesion measurements with tracking identifiers", numberOfInstances: 1,
      instance: [{ uid: scan.sr.sop_uid, sopClass: { system: "urn:ietf:rfc:3986", code: oid(SOP.comprehensive3dSr) }, number: 1 }] }] : []),
  ];
  const study = add({
    resourceType: "ImagingStudy", status: "available", subject: { reference: patient },
    identifier: [{ system: DICOM_UID, value: oid(scan.study_uid) }],
    description: `Brain MRI, scan ${Number(x.current)} of ${x.c.scans.length}`,
    numberOfSeries: series.length, numberOfInstances: series.reduce((n, s) => n + s.numberOfInstances, 0), series,
    note: [{ text: "Scan dates are not in the de-identified source. The scan is identified by its study identifier and its position in the patient's sequence of scans." }],
  });

  const findings: string[] = [];
  for (const row of accepted(x.rows, x.decisions)) {
    const e = row.current!;
    const tuid = trackingUid(x.standards, row.label);
    const lb = x.lookbacks[row.id];
    const decision = x.decisions[row.id];
    const notes = [`Reader's decision: ${decision.replaceAll("_", " ")}.`];
    if (lb?.verdict) notes.push(`Blinded look back at earlier scans: ${VERDICT_WORDS[lb.verdict]}.`);
    const obs = add({
      resourceType: "Observation", status: "preliminary",
      identifier: [
        ...(tuid ? [{ type: { text: "DICOM Tracking Unique Identifier (DCM 112040)" }, system: DICOM_UID, value: oid(tuid) }] : []),
        { type: { text: "DICOM Tracking Identifier (DCM 112039)" }, value: row.label },
      ],
      category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "imaging" }] }],
      code: { coding: [{ system: SCT, code: "14799000", display: "Neoplasm, Secondary" }], text: `Brain metastasis ${row.label}` },
      subject: { reference: patient },
      bodySite: { coding: [{ system: SCT, code: "12738006", display: "Brain" }], text: e.side === "midline" ? "Brain, near the midline" : `Brain, ${e.side}` },
      derivedFrom: [{ reference: study }],
      component: [
        { code: { coding: [{ system: SCT, code: "103339001", display: "Long axis" }], text: "Longest axial diameter" }, valueQuantity: { value: e.diameter_mm, unit: "mm", system: UCUM, code: "mm" } },
        { code: { coding: [{ system: SCT, code: "118565006", display: "Volume" }] }, valueQuantity: { value: e.volume_ml, unit: "mL", system: UCUM, code: "mL" } },
        { code: { text: `Change since scan ${Number(x.prior)}` }, valueCodeableConcept: { text: CHANGE_WORDS[row.change] } },
      ],
      note: notes.map((text) => ({ text })),
    });
    findings.push(obs);
    add({
      resourceType: "Provenance", target: [{ reference: obs }], recorded: x.at,
      activity: { text: "Outline measured and tracked by software, then accepted by a reader before sign-off" },
      agent: [
        { type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "author" }] }, who: { display: `Outline: ${x.outlineSource}` } },
        { type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "assembler" }] }, who: { display: `${APP.name} ${APP.version}: lesion tracking and measurement` } },
        { type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "verifier" }] }, who: { display: "Reader at this workstation (not signed in)" } },
      ],
      entity: [
        ...(scan.sr ? [{ role: "source", what: { identifier: { system: DICOM_UID, value: oid(scan.sr.sop_uid) }, display: "DICOM SR, TID 1500 Measurement Report" } }] : []),
        ...(scan.seg ? [{ role: "source", what: { identifier: { system: DICOM_UID, value: oid(scan.seg.sop_uid) }, display: `DICOM Segmentation, segment ${x.standards.lesions.find((l) => l.label === row.label)?.scans[x.current]?.segment ?? "?"}` } }] : []),
      ],
    });
  }

  if (x.draft && findings.length) {
    add({
      resourceType: "DiagnosticReport", status: "preliminary",
      code: { coding: [{ system: "http://loinc.org", code: "24590-2", display: "MR Brain" }] },
      subject: { reference: patient }, imagingStudy: [{ reference: study }], result: findings.map((reference) => ({ reference })),
      conclusion: x.draft,
    });
  }
  return { resourceType: "Bundle", type: "transaction", timestamp: x.at, entry };
}

export type Agreement = "agree" | "disagree" | "unsure";
const AGREEMENT: Record<Decision, Agreement> = { confirmed: "agree", seen_before: "agree", same_as_prior: "agree", uncertain: "unsure", not_a_lesion: "disagree" };

/** Every decision the reader made on an outline, in a form its maintainer can use. */
export function reviewRecord(x: Omit<ExportInput, "draft" | "uuid">) {
  const items = x.rows.filter((r) => x.decisions[r.id]).map((r) => {
    const e = r.current ?? r.prior!;
    const lb = x.lookbacks[r.id];
    return {
      lesion: r.label, tracking_uid: trackingUid(x.standards, r.label), change: r.change,
      decision: x.decisions[r.id], agreement: AGREEMENT[x.decisions[r.id]],
      diameter_mm: e.diameter_mm, volume_ml: e.volume_ml, image: e.axial_slice + 1, centre_voxel: e.centroid_vox,
      look_back: lb?.verdict ? { verdict: lb.verdict, marks: lb.marks, outlines_shown_after_verdict: lb.revealed } : null,
    };
  });
  return {
    record: "outline review", app: APP, recorded_at: x.at,
    patient: x.c.id, prior_scan: Number(x.prior), current_scan: Number(x.current),
    study_uid: scanOf(x.standards, x.current)?.study_uid ?? null,
    outline_source: x.outlineSource,
    reader: "Reader at this workstation (not signed in)",
    counts: { agree: items.filter((i) => i.agreement === "agree").length, disagree: items.filter((i) => i.agreement === "disagree").length, unsure: items.filter((i) => i.agreement === "unsure").length },
    items,
    note: "A record of one reader's decisions. It does not change any model; retraining on it is a separate, supervised step.",
  };
}
