import { fmtMm, scanNo, type Context, type Row } from "./ledger";
import { earliestMark, type Lookback } from "./lookback";

// The sign-off check: does the draft impression account for every lesion that is new,
// has reappeared or has grown? Rules only, so it works with no model and no network.
//
// A lesion is "linked" when the draft names it (L5). It is "general" when the draft
// speaks of new or growing lesions without naming this one. Otherwise "unaddressed".
// A draft that denies new lesions while the reader has confirmed one "contradicts".

// "seen_before": the reader found the lesion on an earlier scan (see lookback.ts). It is
// not new, but it still needs a line in the report.
// "limited": the lesion is real, but the comparison cannot say whether it is new (a change
// of scanner, a missing sequence). Not the same as "uncertain", which doubts the lesion.
export type Decision = "confirmed" | "limited" | "uncertain" | "seen_before" | "same_as_prior" | "not_a_lesion";

// A flagged lesion gets two calls, never merged: is today's outline right (accept, edit or
// reject it), and when did the focus first appear (the Decision above). A reader can accept
// the outline and still be unsure when the focus appeared. Rejecting the outline means "not
// a lesion", which also answers the second question.
export type OutlineCall = "accepted" | "edited" | "rejected";
export type OutlineRecord = { call: OutlineCall; at: string; via: "ledger" | "guide" };
export type Coverage = "linked" | "general" | "unaddressed" | "contradicts" | "set_aside";

export type Sentence = { text: string; start: number; end: number; lesions: number[] };

const SPACE = /\s/;
const stops = (ch: string) => ch === "." || ch === "!" || ch === "?";

/**
 * The draft as sentences. A sentence starts at the first character that is not white space
 * and ends at . ! or ? (one or several) followed by white space or the end, so "3.8 mm"
 * stays whole; a line break ends it too.
 *
 * One pass over the text: this runs on text sent by anyone (the sign-off service has no
 * sign-in), and the pattern it replaces, /\S[^\n]*?(?:[.!?]+(?=\s|$)|(?=\n|$))/g, took time
 * that grew with the square of a long run of full stops. The result is the same.
 */
export function sentences(draft: string): Sentence[] {
  const out: Sentence[] = [];
  const n = draft.length;
  let i = 0;
  while (i < n) {
    while (i < n && SPACE.test(draft[i])) i++;
    if (i >= n) break;
    const start = i;
    // The first character belongs to the sentence whatever it is; the end is looked for after it.
    let end = start + 1;
    for (;;) {
      if (end >= n || draft[end] === "\n") break;
      if (!stops(draft[end])) { end++; continue; }
      let run = end;
      while (run < n && stops(draft[run])) run++;
      end = run;
      if (run >= n || SPACE.test(draft[run])) break;
    }
    const text = draft.slice(start, end);
    out.push({ text, start, end, lesions: [...text.matchAll(/\bL(\d{1,3})\b/g)].map((x) => Number(x[1])) });
    i = end;
  }
  return out;
}

/** A sentence that denies new lesions ("no new", "without additional"). */
export const NEG = /\b(no|without|absence of|negative for)\b[^.;]{0,40}\b(new|additional)\b/i;
// "Recurrent" and "reappeared" are how a lesion that came back is reported; they count as a mention of it.
const NEW = /\b(new|newly|additional|interval development|recurrent|recurrence|recurred|reappear(ed|ance|s)?)\b/i;
const NEG_GROW = /\b(no|without)\b[^.;]{0,40}\b(increase|enlarg|growth|progress)/i;
const GROW = /\b(increas|enlarg|larger|grow|progress)/i;

/**
 * What a draft says. A general mention ("new lesions are present") is read only from sentences
 * that are about no particular lesion: a sentence that names a lesion (L19), or one the reader
 * accepted as describing a lesion (`about`), speaks for that lesion and for no other. Without
 * this, a sentence about one new lesion would silence the check for a second one left out.
 */
export function claims(draft: string, about: string[] = []) {
  const ss = sentences(draft);
  const general = ss.filter((s) => !s.lesions.length && !about.some((a) => a.includes(s.text) || s.text.includes(a)));
  return {
    deniesNew: ss.some((s) => NEG.test(s.text)),
    mentionsNew: general.some((s) => NEW.test(s.text) && !NEG.test(s.text)),
    mentionsGrowth: general.some((s) => GROW.test(s.text) && !NEG_GROW.test(s.text)),
    named: new Set(ss.flatMap((s) => s.lesions)),
  };
}

/** `linkedBy` is set when the lesion is in the draft through a sentence the reader accepted as describing it. */
export type Check = { row: Row; coverage: Coverage; decision: Decision | null; linkedBy?: "reader_link"; issues?: string[] };
/** A sentence the reader accepted as describing a lesion (see link.ts). */
export type AcceptedLink = { sentence: string; issues: string[] };

export function check(draft: string, rows: Row[], decisions: Record<number, Decision>, links: Record<number, AcceptedLink> = {}): Check[] {
  const c = claims(draft, Object.values(links).map((l) => l.sentence).filter((x) => x && draft.includes(x)));
  return rows.filter((r) => r.needsAccount).map((row) => {
    const decision = decisions[row.id] ?? null;
    if (decision === "same_as_prior" || decision === "not_a_lesion") return { row, decision, coverage: "set_aside" as const };
    if (c.named.has(row.id)) return { row, decision, coverage: "linked" as const };
    const link = links[row.id];
    if (link && draft.includes(link.sentence)) return { row, decision, coverage: "linked" as const, linkedBy: "reader_link" as const, issues: link.issues };
    const isNew = row.change === "new" || row.change === "reappeared";
    if (isNew && c.deniesNew && decision === "confirmed") return { row, decision, coverage: "contradicts" as const };
    if (isNew ? c.mentionsNew : c.mentionsGrowth) return { row, decision, coverage: "general" as const };
    return { row, decision, coverage: "unaddressed" as const };
  });
}

export const open = (checks: Check[]) => checks.filter((k) => k.coverage === "unaddressed" || k.coverage === "contradicts");

/** A plain sentence for one reader-reviewed lesion, built only from ledger values and the reader's own marks. */
export function sentenceFor(row: Row, decision: Decision, ctx: Context, lb?: Lookback | null, earlier = 1): string | null {
  if (decision === "same_as_prior" || decision === "not_a_lesion" || !row.current) return null;
  const e = row.current;
  const where = e.side === "midline" ? "near the midline" : `on the ${e.side}`;
  const ref = `(${row.label}, image ${e.axial_slice + 1})`;
  const kind = e.enhancing_ml > 0 ? "enhancing focus" : "focus";
  const stronger = ctx.fieldChange && ctx.fieldChange.to > ctx.fieldChange.from ? ctx.fieldChange : null;
  const field = stronger && row.small ? ` Field strength changed from ${stronger.from} T to ${stronger.to} T, which may account for its visibility.` : "";
  if (row.change === "larger" && decision === "limited") return `Lesion ${where} measures ${fmtMm(e.diameter_mm)}, previously ${fmtMm(row.prior!.diameter_mm)} ${ref}. Comparison is limited${stronger ? ` by the change from ${stronger.from} T to ${stronger.to} T` : ""}, so whether it has grown cannot be determined.`;
  if (row.change === "larger" && decision === "uncertain") return `Lesion ${where} measures ${fmtMm(e.diameter_mm)}, previously ${fmtMm(row.prior!.diameter_mm)} ${ref}; whether this is true growth is uncertain.`;
  if (row.change === "larger") return `Lesion ${where} increased from ${fmtMm(row.prior!.diameter_mm)} to ${fmtMm(e.diameter_mm)} ${ref}.`;
  // Radiation since the lesion was first seen: a lesion that comes back may be treatment effect.
  const treated = row.radiationSince.length ? " Radiation was given since it was first seen, so recurrence and treatment effect are both possible." : "";
  // After a look back, the reader's verdict on timing sets the wording. Seen on the scan just
  // before: it was already there. Seen on an older scan only: it went away and came back,
  // which is a recurrence at a known site, not a lesion that was overlooked.
  if (lb?.verdict === "prior_correlate") {
    const tp = earliestMark(lb);
    if (tp && lb.marks[ctx.prior.tp]) return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, visible in retrospect on scan ${Number(tp)} (image ${lb.marks[tp][2] + 1}).`;
    if (tp) return `Recurrent ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}: present on scan ${Number(tp)} (image ${lb.marks[tp][2] + 1}), not seen on the prior examination.${treated}`;
  }
  if (lb?.verdict === "no_correlate") return `New ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, with no correlate on ${earlier === 1 ? "the earlier examination" : `the ${earlier} earlier examinations`}.${field}`;
  if (lb?.verdict === "limited" || decision === "limited") return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}. Comparison with the earlier ${earlier === 1 ? "examination" : "examinations"} is limited${stronger ? ` by the change from ${stronger.from} T to ${stronger.to} T` : ""}, so whether it is new cannot be determined.`;
  if (decision === "seen_before") return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, visible in retrospect on an earlier examination.`;
  if (decision === "uncertain") return `Indeterminate ${fmtMm(e.diameter_mm)} ${kind} ${where}, not clearly present on the prior examination ${ref}.${field}`;
  if (row.change === "reappeared") {
    const last = row.seenEarlier[row.seenEarlier.length - 1];
    return `Recurrent ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, at the site of a lesion that measured ${fmtMm(row.track.scans[last].diameter_mm)} on scan ${scanNo(last)} and was not seen on the prior examination.${treated}`;
  }
  return `New ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}.${field}`;
}

export type ReviseOptions = {
  lookbacks?: Record<number, Lookback>;
  /** Sentences this tool put in the draft earlier, by lesion; they are rewritten from the current decisions. */
  inserted?: Record<number, string>;
  /** How many scans came before the current one. */
  earlier?: number;
  /** Sentences of the reader's own that they accepted as describing a lesion: no second sentence is added for those. */
  links?: Record<number, AcceptedLink>;
};

/**
 * The draft brought in line with the reader's decisions: a sentence for each reviewed
 * lesion it does not yet name. Sentences added before are taken out and written again,
 * so when the reader changes their mind the report changes with them.
 */
export function revise(draft: string, rows: Row[], decisions: Record<number, Decision>, ctx: Context, opts: ReviseOptions = {}): { text: string; added: number[]; inserted: Record<number, string> } {
  let text = draft;
  for (const old of Object.values(opts.inserted ?? {})) if (text.includes(old)) text = text.replace(old, " ");
  text = text.replace(/[ \t]{2,}/g, " ").trim();
  const named = claims(text).named;
  const added: number[] = [];
  const inserted: Record<number, string> = {};
  for (const row of rows.filter((r) => r.needsAccount)) {
    const d = decisions[row.id];
    const link = opts.links?.[row.id];
    if (!d || named.has(row.id) || (link && text.includes(link.sentence))) continue;
    const s = sentenceFor(row, d, ctx, opts.lookbacks?.[row.id], opts.earlier ?? 1);
    if (s) { inserted[row.id] = s; added.push(row.id); }
  }
  if (!added.length) return { text, added, inserted };
  // A draft that denied new lesions cannot stand beside one the reader has confirmed as new.
  const confirmedNew = added.some((id) => decisions[id] === "confirmed" && rows.some((r) => r.id === id && r.change !== "larger"));
  const kept = sentences(text).filter((s) => !(confirmedNew && NEG.test(s.text))).map((s) => s.text);
  return { text: [...kept, ...added.map((id) => inserted[id])].join(" "), added, inserted };
}

/** Every number in a text must be one the ledger gave (guards model-written wording). */
export function numbersComeFrom(text: string, allowed: string): { ok: boolean; stray: string[] } {
  const nums = (s: string) => [...s.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
  const have = new Set(nums(allowed));
  const stray = nums(text).filter((n) => !have.has(n));
  return { ok: stray.length === 0, stray };
}
