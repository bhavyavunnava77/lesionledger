import type { Case, Vec3 } from "./types";
import { fmtMm, scanNo, type Context, type Row } from "./ledger";
import { open, sentences, type Check, type Decision, type OutlineCall } from "./draft";
import { earliestMark, type Lookback } from "./lookback";

// The words a lesion carries, and the report built from them. One rule runs through it:
// the outlines say what was drawn; only the reader says what it means. "New" is a reader's
// conclusion, so a lesion is "first outlined" until a reader confirms it is new.

/** What the outlines alone say about a lesion that needs a line. Never a conclusion. */
export const OUTLINED: Partial<Record<Row["change"], { short: string; long: string }>> = {
  new: { short: "First outlined", long: "first outlined on this scan" },
  reappeared: { short: "Outlined again", long: "outlined again after a gap" },
};

/** The reader's conclusion, in the words the ledger, the report and the guide all use. */
export function concluded(row: Row, d: Decision): string {
  switch (d) {
    case "confirmed": return row.change === "larger" ? "Larger" : row.change === "reappeared" ? "Recurrent" : "New";
    case "limited": return "Comparison limited";
    case "uncertain": return "Uncertain";
    case "same_as_prior": return "Not new";
    case "seen_before": return "Seen on an earlier scan";
    case "not_a_lesion": return "Not a lesion";
  }
}

/** The reader's call on today's outline, in words. */
export const OUTLINE_WORD: Record<OutlineCall, string> = { accepted: "Outline accepted", edited: "Outline edited", rejected: "Not a lesion" };
/** The choices for today's outline, in the order offered. */
export const OUTLINE_CHOICES: { c: OutlineCall; label: string }[] = [
  { c: "accepted", label: "Accept outline" }, { c: "edited", label: "Edit outline" }, { c: "rejected", label: "Reject: not a lesion" },
];

/** A flagged finding is reviewed when both calls are made (a rejected outline answers both). */
export const isReviewed = (row: Row, d: Decision | null | undefined, o: OutlineCall | null | undefined) => Boolean(o) && (o === "rejected" || Boolean(d));

/** The status word on a ledger row: the reader's calls if there are any, otherwise what the outlines show. */
export function statusWord(row: Row, d: Decision | null | undefined, underReview = false, o?: OutlineCall | null): string {
  if (underReview) return "Focus under review";
  if (o === "rejected") return OUTLINE_WORD.rejected;
  if (d && row.needsAccount) return o ? `${OUTLINE_WORD[o]} · ${concluded(row, d).toLowerCase()}` : concluded(row, d);
  if (o && row.needsAccount) return OUTLINE_WORD[o];
  return OUTLINED[row.change]?.short ?? "";
}

/** The choices a reader has for one change, in the order they are offered. */
export function choices(row: Row): { d: Decision; label: string }[] {
  if (row.change === "larger") return [{ d: "confirmed", label: "Larger" }, { d: "limited", label: "Comparison limited" }, { d: "uncertain", label: "Uncertain" }];
  return [
    { d: "confirmed", label: row.change === "reappeared" ? "Recurrent" : "New" },
    { d: "limited", label: "Comparison limited" },
    { d: "uncertain", label: "Uncertain" },
    { d: "same_as_prior", label: "Not new" },
  ];
}

const size = (row: Row) => (row.change === "larger" && row.prior ? `${fmtMm(row.prior.diameter_mm)} to ${fmtMm(row.current!.diameter_mm)}` : fmtMm((row.current ?? row.prior)!.diameter_mm));

/**
 * One line per finding, as the report heads it: "L17 · 3.8 mm · first outlined on this scan"
 * before review, "L17 · 3.8 mm · comparison limited; prior 1.5 T, current 3 T" after.
 */
export function headline(row: Row, d: Decision | null | undefined, ctx: Context, lb?: Lookback | null): string {
  const field = ctx.fieldChange ? `; prior ${ctx.fieldChange.from} T, current ${ctx.fieldChange.to} T` : "";
  let what: string;
  if (!d) what = row.change === "larger" ? `larger by ${row.pct}%, not yet reviewed` : `${OUTLINED[row.change]?.long ?? "changed"}, not yet reviewed`;
  else if (d === "limited") what = `comparison limited${field}`;
  else if (d === "confirmed") what = row.change === "larger" ? `larger (+${row.pct}%)` : row.change === "reappeared" ? "recurrent at a known site" : "new";
  else if (d === "seen_before") { const tp = lb ? earliestMark(lb) : null; what = tp ? `visible in retrospect on scan ${scanNo(tp)}` : "visible in retrospect on an earlier scan"; }
  else if (d === "uncertain") what = "uncertain";
  else if (d === "same_as_prior") what = "not new";
  else what = "not a lesion";
  return `${row.label} · ${size(row)} · ${what}`;
}

/** Where the read stands, in one line: "Ledger review complete · 1 of 1 flagged findings reviewed". Its scope is the ledger's flagged findings; the models' candidates are counted apart. */
export function reviewStatus(rows: Row[], decisions: Record<number, Decision>, checks: Check[], outlines: Record<number, { call: OutlineCall }> = {}): { complete: boolean; text: string } {
  const need = rows.filter((r) => r.needsAccount);
  if (!need.length) return { complete: true, text: "Ledger review complete · no flagged findings: nothing was outlined for the first time or grew" };
  const undecided = need.filter((r) => !isReviewed(r, decisions[r.id], outlines[r.id]?.call)).length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const reviewed = `${need.length - undecided} of ${need.length} flagged findings reviewed`;
  if (undecided) return { complete: false, text: `Ledger review in progress · ${reviewed}` };
  const parts: string[] = [reviewed];
  const uncertain = need.filter((r) => decisions[r.id] === "uncertain").length;
  const limited = need.filter((r) => decisions[r.id] === "limited").length;
  if (uncertain) parts.push(`${plural(uncertain, "finding remains", "findings remain")} uncertain`);
  if (limited) parts.push(`${plural(limited, "finding", "findings")} with comparison limited`);
  const missing = open(checks).length;
  if (missing) parts.push(`${plural(missing, "finding is", "findings are")} not in the impression`);
  return { complete: true, text: ["Ledger review complete", ...parts].join(" · ") };
}

/** Two counts that are never merged: what the outlines show, and what the reader concluded. */
export function counts(rows: Row[], decisions: Record<number, Decision>, word: (c: Row["change"]) => string, calls: Record<number, { call: OutlineCall }> = {}) {
  const outlines = new Map<string, number>();
  for (const r of rows) outlines.set(word(r.change), (outlines.get(word(r.change)) ?? 0) + 1);
  const reader = new Map<string, number>();
  for (const r of rows.filter((x) => x.needsAccount && calls[x.id] && calls[x.id].call !== "rejected")) {
    const w = OUTLINE_WORD[calls[r.id].call].toLowerCase();
    reader.set(w, (reader.get(w) ?? 0) + 1);
  }
  for (const r of rows.filter((x) => x.needsAccount && decisions[x.id])) {
    const w = concluded(r, decisions[r.id]).toLowerCase();
    reader.set(w, (reader.get(w) ?? 0) + 1);
  }
  const line = (m: Map<string, number>) => [...m].map(([w, n]) => `${n} ${w.toLowerCase()}`).join(" · ");
  return { outlines: line(outlines), reader: line(reader) };
}

/** The impression cut into sentences, each tied to the lesion it describes when one is known. */
export function impressionParts(text: string, inserted: Record<number, string>, links: Record<number, { sentence: string }>): { text: string; lesion: number | null }[] {
  // A finding this tool wrote is one unit, even when it runs to two sentences.
  const parts: { text: string; lesion: number | null }[] = [];
  const found = Object.entries(inserted).map(([id, s]) => ({ id: Number(id), s, at: text.indexOf(s) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  const linkedTo = (sentence: string) => { const hit = Object.entries(links).find(([, l]) => l.sentence === sentence); return hit ? Number(hit[0]) : null; };
  const plain = (chunk: string) => { for (const x of sentences(chunk)) parts.push({ text: x.text, lesion: x.lesions[0] ?? linkedTo(x.text) }); };
  let pos = 0;
  for (const f of found) {
    if (f.at < pos) continue;
    plain(text.slice(pos, f.at));
    parts.push({ text: f.s, lesion: f.id });
    pos = f.at + f.s.length;
  }
  plain(text.slice(pos));
  return parts;
}

export type Shot = {
  tp: string;
  /** Display voxel at the centre of the picture; z is the slice index. */
  at: Vec3;
  /** Outline this lesion on the picture (the expert's outline on that scan). */
  outlined: boolean;
  ring: "mark" | "where" | null;
  /** The caption: which scan and image, and what the picture shows. */
  caption: string;
};

/**
 * The two pictures under a finding: the current slice, and the prior slice the reader marked.
 * Without a mark the prior picture is at the same position and says it was not marked.
 */
export function evidence(c: Case, row: Row, ctx: Context, lb?: Lookback | null): { current: Shot; prior: Shot } | null {
  const e = row.current;
  if (!e) return null;
  const here: Vec3 = [e.centroid_vox[0], e.centroid_vox[1], e.axial_slice];
  const current: Shot = { tp: ctx.current.tp, at: here, outlined: true, ring: null, caption: `Current, scan ${scanNo(ctx.current.tp)}, image ${e.axial_slice + 1}. ${row.label} outlined.` };
  const marked = lb?.marks[ctx.prior.tp] ? ctx.prior.tp : lb ? earliestMark(lb) : null;
  if (marked && lb) {
    const m = lb.marks[marked];
    const which = marked === ctx.prior.tp ? `Prior, scan ${scanNo(marked)}` : `Scan ${scanNo(marked)}`;
    return { current, prior: { tp: marked, at: m, outlined: false, ring: "mark", caption: `${which}, image ${m[2] + 1}. Marked by the reader.` } };
  }
  if (row.prior) {
    const p = row.prior;
    return { current, prior: { tp: ctx.prior.tp, at: [p.centroid_vox[0], p.centroid_vox[1], p.axial_slice], outlined: true, ring: null, caption: `Prior, scan ${scanNo(ctx.prior.tp)}, image ${p.axial_slice + 1}. ${row.label} outlined, ${fmtMm(p.diameter_mm)}.` } };
  }
  return { current, prior: { tp: ctx.prior.tp, at: here, outlined: false, ring: "where", caption: `Prior, scan ${scanNo(ctx.prior.tp)}, image ${e.axial_slice + 1}. Corresponding location · no reader mark.` } };
}

/** The sentences of the impression that speak for one lesion. */
export function sentencesFor(id: number, parts: { text: string; lesion: number | null }[]): string[] {
  return parts.filter((p) => p.lesion === id).map((p) => p.text);
}

/** What the outlines show for one lesion, in the report's words, with the scan named where it matters. */
export function outlineWord(change: Row["change"], currentTp: string, word: string): string {
  if (change === "not_seen") return `without a scan-${scanNo(currentTp)} outline`;
  return word.toLowerCase();
}

/** The scans a read at the current scan could use: none after it. */
export const scansUpTo = (c: Case, currentTp: string) => c.scans.slice(0, c.scans.findIndex((s) => s.tp === currentTp) + 1);
