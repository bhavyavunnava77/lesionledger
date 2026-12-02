import type { Case } from "./types";
import type { Standards } from "./standards";
import { cautions, compare, context, fmtMm, scanNo, type Row } from "./ledger";
import { check, claims, open } from "./draft";
import { OUTLINED } from "./report";

// The sign-off check as a CDS Hooks service (HL7 CDS Hooks 2.0). A reporting system calls it
// when the radiologist is about to sign: it sends the two studies by their DICOM Study
// Instance UIDs and the draft impression, and gets back cards. One card for each change the
// draft leaves out, a link on each that opens LesionLedger on that lesion. The same rules as
// the reading screen (draft.ts), nothing else: no model, no network, no patient data stored.
//
// There is no published HL7 hook for signing a radiology report. This service declares the
// hook "report-sign" and defines its context below; a reporting vendor would agree the
// context with us, as the CDS Hooks process expects for a new hook.

/** Open to any origin: no patient data, no key, and CDS clients call from browsers. */
export const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization" };

export const HOOK = "report-sign";
export const SERVICE_ID = "lesionledger-signoff";

export const SERVICE = {
  hook: HOOK,
  id: SERVICE_ID,
  title: "LesionLedger: is every changed brain metastasis in the draft?",
  description:
    "Before a follow-up brain MRI report is signed, checks the draft impression against the tracked lesions of the two studies. Returns a card for each lesion first outlined, outlined again or larger that the draft does not account for, with a link to that lesion. Rules only; it never calls a lesion new.",
  usageRequirements:
    "Context: studyInstanceUid (the current MRI), optional priorStudyInstanceUid (default: the study before it), and the draft impression as draftImpression (text) or report (a FHIR DiagnosticReport whose conclusion is the impression). Research prototype on the public UCSD-BMETS-Longitudinal collection; not for clinical use.",
};

export type Card = {
  uuid: string; summary: string; indicator: "info" | "warning" | "critical"; detail: string;
  source: { label: string; url: string };
  links: { label: string; url: string; type: "absolute" }[];
};

export type HookRequest = {
  hook?: unknown; hookInstance?: unknown;
  context?: { studyInstanceUid?: unknown; priorStudyInstanceUid?: unknown; draftImpression?: unknown; report?: { resourceType?: unknown; conclusion?: unknown } };
};

/** What was wrong with a request, in words, or null when it is a request this service answers. */
export function refuse(r: HookRequest): string | null {
  if (!r || typeof r !== "object") return "The body is not a CDS Hooks request.";
  if (r.hook !== HOOK) return `This service answers the "${HOOK}" hook.`;
  if (typeof r.hookInstance !== "string" || !r.hookInstance) return "hookInstance is required.";
  const c = r.context;
  if (!c || typeof c !== "object" || typeof c.studyInstanceUid !== "string" || !c.studyInstanceUid) return "context.studyInstanceUid is required.";
  if (c.priorStudyInstanceUid != null && typeof c.priorStudyInstanceUid !== "string") return "context.priorStudyInstanceUid must be a string.";
  const draft = draftOf(r);
  if (draft == null) return "The draft impression is required: context.draftImpression, or context.report (a DiagnosticReport) with a conclusion.";
  if (draft.length > MAX_DRAFT) return `The draft impression is too long: ${MAX_DRAFT.toLocaleString("en-US")} characters at most.`;
  return null;
}

/** An impression is a paragraph or two. A longer text is refused, not cut: a check on half a draft would mislead. */
export const MAX_DRAFT = 4000;

export function draftOf(r: HookRequest): string | null {
  const c = r.context;
  if (!c || typeof c !== "object") return null;
  if (typeof c.draftImpression === "string") return c.draftImpression;
  if (c.report && typeof c.report === "object" && c.report.resourceType === "DiagnosticReport" && typeof c.report.conclusion === "string") return c.report.conclusion;
  return null;
}

/** The scan a Study Instance UID names, in one patient's standard files. */
export function scanFor(s: Standards, uid: string): string | null {
  return s.scans.find((x) => x.study_uid === uid)?.tp ?? null;
}

const where = (r: Row) => { const e = r.current ?? r.prior!; return `${fmtMm(e.diameter_mm)}, ${e.side === "midline" ? "midline" : e.side}, image ${e.axial_slice + 1}`; };
const what = (r: Row) => (r.change === "larger" ? `larger, ${fmtMm(r.prior!.diameter_mm)} to ${fmtMm(r.current!.diameter_mm)}` : OUTLINED[r.change]?.long ?? r.change);

/** The cards for one call. `base` is this server's address, for the links back. */
export function cardsFor(c: Case, prior: string, current: string, draft: string, base: string, uuid: () => string): Card[] {
  const rows = compare(c, prior, current);
  const ctx = context(c, prior, current);
  const flagged = rows.filter((r) => r.needsAccount);
  if (!flagged.length) return [];
  const checks = check(draft, rows, {});
  const missing = open(checks);
  const denies = claims(draft).deniesNew;
  const source = { label: "LesionLedger (research prototype, public data)", url: `${base}/` };
  const link = (r: Row) => ({ label: `Open ${r.label} in LesionLedger`, url: `${base}/case/${c.id}?scans=${prior}-${current}&lesion=${r.id}`, type: "absolute" as const });
  const cards: Card[] = missing.map(({ row: r }) => {
    const firstSeen = r.change === "new" || r.change === "reappeared";
    const critical = firstSeen && denies;
    const summary = critical
      ? `Draft says no new lesions; ${r.label} was ${what(r)} (${fmtMm(r.current!.diameter_mm)})`
      : `${r.label} (${what(r)}, ${where(r)}) is not in the draft`;
    const notes = cautions(r, ctx);
    return {
      uuid: uuid(), indicator: critical ? "critical" : "warning", summary: summary.slice(0, 139), source, links: [link(r)],
      detail: [
        `**${r.label}** on scan ${scanNo(current)} compared with scan ${scanNo(prior)}: ${what(r)}, ${where(r)}. Measured on the expert annotation.`,
        "Whether it is new is the radiologist's call. Open it to look, and to look back at earlier scans with outlines hidden.",
        ...(notes.length ? ["", ...notes.map((n) => `- ${n}`)] : []),
      ].join("\n"),
    };
  });
  // A sentence that speaks of new or growing lesions without naming this one: it may be meant. Say so, quietly.
  for (const k of checks.filter((x) => x.coverage === "general")) {
    cards.push({
      uuid: uuid(), indicator: "info", source, links: [link(k.row)],
      summary: `${k.row.label} may be covered by a general sentence; it is not named`.slice(0, 139),
      detail: `The draft speaks of ${k.row.change === "larger" ? "growth" : "new lesions"} without naming **${k.row.label}** (${what(k.row)}, ${where(k.row)}). Naming it, or linking the sentence in LesionLedger, makes the report traceable.`,
    });
  }
  if (!cards.length) {
    cards.push({
      uuid: uuid(), indicator: "info", source, links: [],
      summary: `The draft accounts for every flagged change (${flagged.length})`,
      detail: `Each lesion first outlined, outlined again or larger between scan ${scanNo(prior)} and scan ${scanNo(current)} is named in the draft.`,
    });
  }
  return cards;
}
