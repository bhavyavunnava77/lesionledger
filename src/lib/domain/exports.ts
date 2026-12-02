import type { Case, ModelCall, ModelScan } from "./types";
import type { Decision, OutlineRecord } from "./draft";
import type { Row } from "./ledger";
import type { Lookback } from "./lookback";
import { SOP, scanOf, trackingUid, type Standards } from "./standards";
import { TIME_RULE, type Reading } from "./timing";
import { matchChecks, matchRecord, type MatchCall } from "./matches";

// What leaves the workstation. Two files, both built only from what is on the screen:
//
//  1. A FHIR bundle of the findings the reader accepted. Each finding is an Observation
//     that carries the lesion's DICOM tracking identifier, and a Provenance that names,
//     separately, who drew the outline, what measured and tracked it, and who accepted it.
//  2. A review record: every decision the reader made on an outline, agree or disagree,
//     for whoever maintains the source of those outlines.
//
// Nothing is marked final. The reader is not signed in and the report is not signed.

// The version in package.json, as major.minor (tests/unit/exports.test.ts holds the two together).
export const APP = { name: "LesionLedger", version: "0.3" };

const SCT = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";
const DICOM_UID = "urn:dicom:uid";
const oid = (uid: string) => `urn:oid:${uid}`;

/** Decisions that say "this lesion is real and belongs in the record". */
export const ACCEPTED: Decision[] = ["confirmed", "limited", "seen_before", "same_as_prior"];
export const accepted = (rows: Row[], decisions: Record<number, Decision>) => rows.filter((r) => r.current && ACCEPTED.includes(decisions[r.id]));

export type ExportInput = {
  c: Case;
  standards: Standards;
  prior: string;
  current: string;
  rows: Row[];
  decisions: Record<number, Decision>;
  /** The reader's call on today's outline (accepted, edited, rejected), kept apart from the call on when it appeared. */
  outlines?: Record<number, OutlineRecord>;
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
  // What the outlines show. Whether a lesion is new is the reader's call, in the note.
  new: "outlined on this scan, not on the prior scan", reappeared: "outlined on this scan and an earlier one, not on the prior scan", larger: "larger", stable: "stable", smaller: "smaller", not_seen: "not seen", resected: "resected",
};
const DECISION_WORDS: Record<Decision, string> = {
  confirmed: "confirmed as described", limited: "comparison limited, so whether it is new cannot be determined", uncertain: "uncertain",
  seen_before: "visible in retrospect on an earlier scan", same_as_prior: "not new, present on the prior scan", not_a_lesion: "not a lesion",
};
const VERDICT_WORDS = { prior_correlate: "seen by the reader on an earlier scan", no_correlate: "no correlate on earlier scans", limited: "comparison with earlier scans limited" } as const;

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
    const outline = x.outlines?.[row.id]?.call;
    const notes = [...(outline ? [`Reader's call on the outline: ${outline}.`] : []), `Reader's call on when it appeared: ${DECISION_WORDS[decision]}.`];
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
// The outline call, when made, is what agreement with the outline means: an edit is a disagreement with its shape.
const OUTLINE_AGREEMENT: Record<OutlineRecord["call"], Agreement> = { accepted: "agree", edited: "disagree", rejected: "disagree" };
// "Comparison limited" accepts the outline as a lesion; only its timing is open.
const AGREEMENT: Record<Decision, Agreement> = { confirmed: "agree", limited: "agree", seen_before: "agree", same_as_prior: "agree", uncertain: "unsure", not_a_lesion: "disagree" };

/**
 * Every decision the reader made on an outline, in a form its maintainer can use: which
 * outlines the reader agreed with, how long the read took, who the reader was (a label
 * they typed, since there is no sign-in), and which model drew the outlines, if one did.
 * Two readers' records for the same scans can be compared (agreement.ts).
 */
export function reviewRecord(x: Omit<ExportInput, "draft" | "uuid"> & {
  reader?: string; reading?: Reading | null;
  /** A model that ran on this scan as a second reader, and the reader's calls on the places only it outlined. */
  second?: { models: ModelScan[]; calls: Record<string, ModelCall> } | null;
  /** The study arm this read was made in (study.ts), when it was a study read. */
  study?: { arm: "hidden" | "shown" } | null;
  /** The reader's answers on the matches the ledger asked them to check (matches.ts), by lesion. */
  matchCalls?: Record<number, MatchCall>;
}) {
  const readers = (x.second?.models ?? []).map((m) => ({
    model: m.model, version: m.version, ran_at: m.ran_at,
    shown_only_after_the_readers_decisions: true,
    counts: m.counts,
    model_only: m.lesions.filter((l) => l.status === "model_only").map((l) => ({ id: l.lesion, image: l.image ?? null, centre_voxel: l.centre_voxel ?? null, model_ml: l.model_ml, reader_call: x.second!.calls[m.key ? `${m.key}:${l.lesion}` : l.lesion] ?? null })),
  }));
  const label = x.reader?.trim().slice(0, 60) ?? "";
  const byLesion = new Map((x.second?.models[0]?.lesions ?? []).map((l) => [l.lesion, l]));
  const items = x.rows.filter((r) => x.decisions[r.id] || x.outlines?.[r.id]).map((r) => {
    const outline = x.outlines?.[r.id] ?? null;
    const e = r.current ?? r.prior!;
    const lb = x.lookbacks[r.id];
    return {
      lesion: r.label, tracking_uid: trackingUid(x.standards, r.label), change: r.change, flagged: r.needsAccount,
      /** Today's outline: accepted, edited or rejected. Agreement with the outline comes from this call when it is made. */
      outline_call: outline ? { call: outline.call, at: outline.at } : null,
      /** When the focus appeared: the reader's separate call. Null when not made. */
      decision: x.decisions[r.id] ?? null,
      agreement: (outline ? OUTLINE_AGREEMENT[outline.call] : AGREEMENT[x.decisions[r.id]]) as Agreement,
      diameter_mm: e.diameter_mm, volume_ml: e.volume_ml, image: e.axial_slice + 1, centre_voxel: e.centroid_vox,
      look_back: lb?.verdict ? { verdict: lb.verdict, marks: lb.marks, outlines_shown_after_verdict: lb.revealed } : null,
      /** Whether the second reader (a model) outlined this lesion too; null when no model ran. */
      model_status: byLesion.get(r.label)?.status ?? null,
      /** The same, for every model that ran, by model name. */
      model_statuses: x.second ? Object.fromEntries(x.second.models.map((m) => [m.model, m.lesions.find((l) => l.lesion === r.label)?.status ?? null])) : null,
      active_seconds: x.reading ? x.reading.lesions[r.id] ?? 0 : null,
      look_back_seconds: x.reading ? x.reading.lookBack[r.id] ?? 0 : null,
    };
  });
  return {
    record: "outline review", record_version: 2, app: APP, recorded_at: x.at,
    patient: x.c.id, prior_scan: Number(x.prior), current_scan: Number(x.current),
    study_uid: scanOf(x.standards, x.current)?.study_uid ?? null,
    outline_source: x.outlineSource,
    /** The model that drew the outlines the reader judged. Null here: the ledger's outlines are the expert's. */
    outline_model: null as { model: string; version: string; ran_at: string } | null,
    /**
     * A model that ran on this scan as a second reader. It was hidden until the reader had
     * decided on every change, so `items` are not influenced by it. `model_only` is the
     * feedback for the model's maintainer: what the reader said about its extra marks.
     */
    second_reader: readers[0] ?? null,
    /** Every model that ran on this scan, the first one first. */
    second_readers: readers,
    /** The reader study (study.ts): which arm this read was in. Null outside the study. */
    study: x.study ? { arm: x.study.arm, models_on_screen_before_the_calls: x.study.arm === "shown", assignment: "fixed by the reader label (src/lib/domain/study.ts)" } : null,
    reader: label || "Reader at this workstation (not signed in)",
    reader_label_given: Boolean(label),
    reading_time: x.reading ? { active_seconds: x.reading.seconds, rule: TIME_RULE } : null,
    counts: { agree: items.filter((i) => i.agreement === "agree").length, disagree: items.filter((i) => i.agreement === "disagree").length, unsure: items.filter((i) => i.agreement === "unsure").length },
    items,
    /**
     * Lesion matches the ledger asked the reader to check: splits, merges, matches joined without
     * a shared voxel, and lesions close to another lesion's earlier outline. The answer is the
     * reader's; the ledger's lines stay as the matching rule drew them.
     */
    match_checks: matchRecord(matchChecks(x.c, x.prior, x.current), x.matchCalls ?? {}),
    note: "A record of one reader's decisions. It does not change any model; retraining on it is a separate, supervised step.",
  };
}
