import type { Case } from "./types";

// Matches a reader should check. The ledger joins a lesion across scans by rule (outlines that
// touch after growing by 3 mm are one lesion). scripts/match_quality.py lists, for each pair of
// scans, the matches that are not plain one-to-one overlap. Each becomes a question in the
// ledger. The reader's answer is recorded and shown beside the lesion; it does not renumber
// the ledger, whose lines stay as the rule drew them.

export type MatchKind = "split" | "merge" | "weak" | "near";
export type MatchItem = {
  lesion: number; kind: MatchKind;
  prior_parts?: number; current_parts?: number; shared_voxels?: number;
  /** Smallest distance between the two outlines, in mm (0 when they share a voxel). */
  gap_mm?: number;
  /** For "near": the other lesion whose earlier outline is close by, and how far. */
  other?: number; distance_mm?: number;
};
export type MatchCall = "same" | "separate" | "unsure";
export const MATCH_CALLS: MatchCall[] = ["same", "separate", "unsure"];

export type MatchCheck = {
  id: number; label: string; kind: MatchKind; item: MatchItem;
  /** Two or three words for the kind of question. */
  title: string;
  /** What the outlines show, in one sentence of measured facts. */
  facts: string;
  /** What the rule did, and the question for the reader. */
  question: string;
  words: Record<MatchCall, string>;
};

const mm = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} mm`;
const parts = (n: number) => (n === 1 ? "one lesion" : `${n} separate parts`);

/** The matches to check for one comparison, in the ledger's own lesion labels. */
export function matchChecks(c: Case, prior: string, current: string): MatchCheck[] {
  const p = Number(prior), n = Number(current);
  return (c.matches?.[`${prior}-${current}`] ?? []).map((item): MatchCheck => {
    const base = { id: item.lesion, label: `L${item.lesion}`, kind: item.kind, item };
    if (item.kind === "split" || item.kind === "merge") {
      return {
        ...base,
        title: item.kind === "split" ? "Split" : "Merge",
        facts: `Outlined as ${parts(item.prior_parts ?? 1)} on scan ${p} and as ${parts(item.current_parts ?? 1)} on scan ${n}.`,
        question: "The matching rule keeps them as one lesion. Is it one lesion?",
        words: { same: "One lesion", separate: "Separate lesions", unsure: "Unsure" },
      };
    }
    if (item.kind === "weak") {
      const gap = item.gap_mm ?? 0;
      return {
        ...base,
        title: "Weak match",
        facts: `The outlines on scan ${p} and scan ${n} do not overlap: they are ${mm(gap)} apart.`,
        question: `The rule joined them ${gap <= c.link_mm ? `because they are within its ${c.link_mm} mm margin` : "through an outline on another scan"}. Is it the same lesion?`,
        words: { same: "Same lesion", separate: "Different lesion", unsure: "Unsure" },
      };
    }
    return {
      ...base,
      title: "Possible match",
      facts: `Nothing is outlined at this place on scan ${p}, but L${item.other} was outlined ${mm(item.distance_mm ?? 0)} away.`,
      question: `The rule did not join them. Is this L${item.other}?`,
      words: { same: `Same lesion as L${item.other}`, separate: "A different lesion", unsure: "Unsure" },
    };
  });
}

/** One line per checked match for the review record. */
export function matchRecord(checks: MatchCheck[], calls: Record<number, MatchCall>) {
  return checks.map((k) => ({
    lesion: k.label, kind: k.kind, facts: k.facts, rule_joined_them: k.kind !== "near",
    prior_parts: k.item.prior_parts ?? null, current_parts: k.item.current_parts ?? null, gap_mm: k.item.gap_mm ?? null,
    other_lesion: k.item.other != null ? `L${k.item.other}` : null, distance_mm: k.item.distance_mm ?? null,
    reader_call: calls[k.id] ?? null,
  }));
}
