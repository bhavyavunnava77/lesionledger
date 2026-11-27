import { fmtMm, type Context, type Row } from "./ledger";
import { earliestMark, type Lookback } from "./lookback";

// The sign-off check: does the draft impression account for every lesion that is new,
// has reappeared or has grown? Rules only, so it works with no model and no network.
//
// A lesion is "linked" when the draft names it (L5). It is "general" when the draft
// speaks of new or growing lesions without naming this one. Otherwise "unaddressed".
// A draft that denies new lesions while the reader has confirmed one "contradicts".

// "seen_before": the reader found the lesion on an earlier scan (see lookback.ts). It is
// not new, but it still needs a line in the report.
export type Decision = "confirmed" | "uncertain" | "seen_before" | "same_as_prior" | "not_a_lesion";
export type Coverage = "linked" | "general" | "unaddressed" | "contradicts" | "set_aside";

export type Sentence = { text: string; start: number; end: number; lesions: number[] };

export function sentences(draft: string): Sentence[] {
  const out: Sentence[] = [];
  // A sentence ends at . ! or ? followed by a space or the end, so "3.8 mm" stays whole.
  const re = /\S[^\n]*?(?:[.!?]+(?=\s|$)|(?=\n|$))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(draft))) {
    const text = m[0];
    out.push({ text, start: m.index, end: m.index + text.length, lesions: [...text.matchAll(/\bL(\d{1,3})\b/g)].map((x) => Number(x[1])) });
  }
  return out;
}

const NEG = /\b(no|without|absence of|negative for)\b[^.;]{0,40}\b(new|additional)\b/i;
const NEW = /\b(new|newly|additional|interval development)\b/i;
const NEG_GROW = /\b(no|without)\b[^.;]{0,40}\b(increase|enlarg|growth|progress)/i;
const GROW = /\b(increas|enlarg|larger|grow|progress)/i;

export function claims(draft: string) {
  const ss = sentences(draft);
  return {
    deniesNew: ss.some((s) => NEG.test(s.text)),
    mentionsNew: ss.some((s) => NEW.test(s.text) && !NEG.test(s.text)),
    mentionsGrowth: ss.some((s) => GROW.test(s.text) && !NEG_GROW.test(s.text)),
    named: new Set(ss.flatMap((s) => s.lesions)),
  };
}

export type Check = { row: Row; coverage: Coverage; decision: Decision | null };

export function check(draft: string, rows: Row[], decisions: Record<number, Decision>): Check[] {
  const c = claims(draft);
  return rows.filter((r) => r.needsAccount).map((row) => {
    const decision = decisions[row.id] ?? null;
    if (decision === "same_as_prior" || decision === "not_a_lesion") return { row, decision, coverage: "set_aside" as const };
    if (c.named.has(row.id)) return { row, decision, coverage: "linked" as const };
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
  if (row.change === "larger") return `Lesion ${where} increased from ${fmtMm(row.prior!.diameter_mm)} to ${fmtMm(e.diameter_mm)} ${ref}.`;
  // After a look back, the reader's verdict on timing sets the wording.
  if (lb?.verdict === "prior_correlate") {
    const tp = earliestMark(lb);
    if (tp) return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, visible in retrospect on scan ${Number(tp)} (image ${lb.marks[tp][2] + 1}).`;
  }
  if (lb?.verdict === "no_correlate") return `New ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, with no correlate on ${earlier === 1 ? "the earlier examination" : `the ${earlier} earlier examinations`}.${field}`;
  if (lb?.verdict === "limited") return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}. Comparison with the earlier ${earlier === 1 ? "examination" : "examinations"} is limited${stronger ? ` by the change from ${stronger.from} T to ${stronger.to} T` : ""}, so whether it is new cannot be determined.`;
  if (decision === "seen_before") return `${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}, visible in retrospect on an earlier examination.`;
  if (decision === "uncertain") return `Indeterminate ${fmtMm(e.diameter_mm)} ${kind} ${where}, not clearly present on the prior examination ${ref}.${field}`;
  if (row.change === "reappeared") return `${fmtMm(e.diameter_mm)} ${kind} ${where}, not seen on the prior examination but present earlier ${ref}.`;
  return `New ${fmtMm(e.diameter_mm)} ${kind} ${where} ${ref}.${field}`;
}

export type ReviseOptions = {
  lookbacks?: Record<number, Lookback>;
  /** Sentences this tool put in the draft earlier, by lesion; they are rewritten from the current decisions. */
  inserted?: Record<number, string>;
  /** How many scans came before the current one. */
  earlier?: number;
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
    if (!d || named.has(row.id)) continue;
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
