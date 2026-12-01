import { fmtMm, scanList, type Row } from "./ledger";
import { sentences } from "./draft";

// Linking a reader's own sentences to ledger lesions.
//
// A radiologist does not write "L17". They write "new 4 mm enhancing focus on the right".
// Claude reads the draft and proposes which sentence describes which lesion. It proposes
// only: every proposal is checked here by rules, every difference between the draft and
// the ledger is worked out here from ledger values, and nothing counts until the reader
// accepts the link. Claude never measures, classifies or rewrites.

/** What the model is told about a lesion: ledger values and nothing else. */
export type Candidate = {
  id: number;
  label: string;
  /** What the ledger says happened between the two scans. */
  change: string;
  needs_line: boolean;
  side: string | null;
  enhancing: boolean | null;
  prior_mm: number | null;
  current_mm: number | null;
  /** Image number on the current scan (or the prior one, when the lesion is gone). */
  image: number | null;
};

export function candidates(rows: Row[]): Candidate[] {
  return rows.map((r) => {
    const e = r.current ?? r.prior;
    return {
      id: r.id, label: r.label, change: r.change, needs_line: r.needsAccount,
      side: e?.side ?? null, enhancing: e ? e.enhancing_ml > 0 : null,
      prior_mm: r.prior ? Math.round(r.prior.diameter_mm * 10) / 10 : null,
      current_mm: r.current ? Math.round(r.current.diameter_mm * 10) / 10 : null,
      image: e ? e.axial_slice + 1 : null,
    };
  });
}

/** The draft as the model sees it: numbered sentences, so it answers with a number and not with text. */
export const numbered = (draft: string) => sentences(draft).map((s, i) => ({ n: i + 1, text: s.text }));

export type StatedChange = "new" | "recurrent" | "larger" | "stable" | "smaller" | "gone";
/** One proposal, as the model returns it. */
export type Proposed = {
  sentence: number;
  lesion: number;
  quote: string;
  stated_mm: number | null;
  stated_side: "left" | "right" | "midline" | null;
  stated_change: StatedChange | null;
  confidence: "clear" | "possible";
};

/** A proposal that passed the rules, ready for the reader to accept or reject. */
export type Link = {
  lesion: number;
  label: string;
  /** The whole sentence. The link lives only while the draft still holds it unchanged. */
  sentence: string;
  /** The words in it that point at the lesion. */
  quote: string;
  sure: boolean;
  /** Where the sentence and the ledger differ, each worked out from ledger values. */
  issues: string[];
};

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const LEDGER_WORD: Record<string, string> = {
  new: "not outlined on the prior scan",
  larger: "present on the prior scan and larger now",
};

/**
 * Rules over the model's proposals. A proposal is dropped when it names a sentence or a
 * lesion that does not exist, a lesion that needs no line, or words that are not in the
 * sentence. A size the sentence does not contain is ignored. What is left carries the
 * differences between what the sentence says and what the ledger measured.
 */
export function vet(proposed: Proposed[], draft: string, rows: Row[]): { links: Link[]; dropped: number } {
  const ss = sentences(draft);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const links: Link[] = [];
  const seen = new Set<number>();
  let dropped = 0;
  for (const p of proposed) {
    const s = ss[p.sentence - 1];
    const row = byId.get(p.lesion);
    const quote = (p.quote ?? "").trim();
    if (!s || !row || !row.needsAccount || !row.current || !quote || !squash(s.text).includes(squash(quote))) { dropped++; continue; }
    if (s.lesions.includes(row.id) || seen.has(row.id)) continue; // already named in the draft, or linked once
    seen.add(row.id);
    const e = row.current;
    const issues: string[] = [];
    const inSentence = [...s.text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    // The size must be written in the sentence, in millimetres or in centimetres.
    const written = (v: number) => inSentence.some((n) => Math.abs(n - v) < 1e-6 || Math.abs(n * 10 - v) < 1e-6);
    const mm = p.stated_mm != null && written(p.stated_mm) ? p.stated_mm : null;
    if (mm != null && Math.abs(mm - e.diameter_mm) > Math.max(1, 0.2 * e.diameter_mm)) issues.push(`Draft says ${mm} mm. Ledger: ${fmtMm(e.diameter_mm)}.`);
    if (p.stated_side && p.stated_side !== e.side) issues.push(`Draft says ${p.stated_side}. Ledger: ${e.side}.`);
    const said = p.stated_change;
    if (said === "stable" || said === "smaller" || said === "gone") {
      issues.push(`Draft calls it ${said === "gone" ? "resolved" : said}. Ledger: ${row.change === "reappeared" ? "back after a scan without it" : LEDGER_WORD[row.change]}.`);
    } else if (said === "new" && row.change === "reappeared") {
      issues.push(`Draft calls it new. Ledger: outlined on scan${row.seenEarlier.length > 1 ? "s" : ""} ${scanList(row.seenEarlier)}, not on the prior scan. A known site.`);
    } else if (said === "new" && row.change === "larger") {
      issues.push("Draft calls it new. Ledger: present on the prior scan and larger now.");
    } else if ((said === "larger" || said === "recurrent") && row.change === "new") {
      issues.push(`Draft calls it ${said}. Ledger: never outlined before.`);
    }
    // "Clear" is not left to the model alone. Unless the sentence gives the lesion's image
    // number, another lesion that needs a line and fits what the sentence says (side, size)
    // makes the link only possible. Lesions the same sentence is linked to do not count.
    const together = new Set(proposed.filter((q) => q.sentence === p.sentence).map((q) => q.lesion));
    const fits = (o: Row) => Boolean(o.current) && (!p.stated_side || o.current!.side === p.stated_side) && (mm == null || Math.abs(mm - o.current!.diameter_mm) <= Math.max(1, 0.2 * o.current!.diameter_mm));
    const rival = !inSentence.includes(e.axial_slice + 1) && rows.some((o) => o.needsAccount && !together.has(o.id) && fits(o));
    links.push({ lesion: row.id, label: row.label, sentence: s.text, quote, sure: p.confidence === "clear" && !rival, issues });
  }
  return { links, dropped };
}

/** Accepted links that still hold: the draft must contain the sentence exactly as it was linked. */
export function live(links: Record<number, Link> | undefined, draft: string): Record<number, Link> {
  const out: Record<number, Link> = {};
  for (const [id, l] of Object.entries(links ?? {})) if (draft.includes(l.sentence)) out[Number(id)] = l;
  return out;
}
