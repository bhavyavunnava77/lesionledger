// The reader study the project proposes, as software: does seeing the models' outlines from
// the start change a reader's calls on small foci, or the time they take?
//
// Each reading task (two scans of one patient with at least one flagged lesion) is read in
// one of two arms:
//   hidden: the models stay locked until the reader has made both calls on every flagged lesion
//   shown:  the models' saved outlines and results are on screen from the start
// A reader's assignment is fixed by their label: the tasks are shuffled and the arms
// alternate along the shuffled order, so each reader reads about half the tasks in each arm
// and two readers get different assignments. Anyone can recompute it from the label.
//
// With the five demo patients this is a pilot: nine tasks, sixteen flagged lesions. It can
// show the procedure works and how big the effect might be; it cannot settle the question.

export type Arm = "hidden" | "shown";
export const ARM_WORD: Record<Arm, string> = { hidden: "Models hidden until your calls", shown: "Models shown from the start" };
export type Task = { caseId: string; prior: string; current: string; flagged: number };
export type Assigned = Task & { arm: Arm; order: number; href: string };

/** FNV-1a: a short, stable hash of the reader's label. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** mulberry32: a small seeded generator, so the same label always gives the same order. */
function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function assign(reader: string, tasks: Task[]): Assigned[] {
  const label = reader.trim().toLowerCase();
  if (!label) return [];
  const r = rng(hash(`lesionledger-study-v1:${label}`));
  const order = [...tasks].sort((a, b) => `${a.caseId}${a.prior}${a.current}`.localeCompare(`${b.caseId}${b.prior}${b.current}`));
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const first: Arm = r() < 0.5 ? "hidden" : "shown";
  return order.map((t, i) => {
    const arm: Arm = i % 2 === 0 ? first : first === "hidden" ? "shown" : "hidden";
    return { ...t, arm, order: i + 1, href: `/case/${t.caseId}?scans=${t.prior}-${t.current}&arm=${arm}` };
  });
}

type Rec = Record<string, unknown>;
export type ArmSummary = {
  arm: Arm; reads: number; findings: number;
  /** Median active seconds per flagged lesion, from the reading clock. */
  secondsPerFinding: number | null;
  /** The reader's call on when the focus appeared, by word. */
  timing: Record<string, number>;
  /** The reader's call on today's outline. */
  outline: Record<string, number>;
  /** Small foci (under 5 mm) the reader called new. */
  smallCalledNew: number; small: number;
  /** Flagged lesions on which the reader accepted the expert's outline as drawn. */
  outlineAgreed: number;
  /**
   * The reader's classification against the reference. The reference is the collection's expert
   * annotation history: first outlined on this scan (new), outlined on an earlier scan and not on
   * the prior one (recurrent at a known site), or larger. `classified` counts the lesions the
   * reader classified at all; "comparison limited", "uncertain" and no call are `open`, never
   * counted as wrong. `matched` of `classified` is accuracy against that reference, not against
   * pathology or outcome.
   */
  classified: number; matched: number; open: number;
};

/** Calls that leave the classification open. */
const OPEN = new Set(["limited", "uncertain", "no call"]);

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Review records from Export, added up by arm. Records without a study arm are counted apart. */
export function byArm(files: unknown[]): { arms: ArmSummary[]; outside: number } {
  const out: Record<Arm, ArmSummary & { secs: number[] }> = {
    hidden: { arm: "hidden", reads: 0, findings: 0, secondsPerFinding: null, timing: {}, outline: {}, smallCalledNew: 0, small: 0, outlineAgreed: 0, classified: 0, matched: 0, open: 0, secs: [] },
    shown: { arm: "shown", reads: 0, findings: 0, secondsPerFinding: null, timing: {}, outline: {}, smallCalledNew: 0, small: 0, outlineAgreed: 0, classified: 0, matched: 0, open: 0, secs: [] },
  };
  let outside = 0;
  for (const f of files) {
    const r = f as Rec | null;
    const arm = ((r?.study as Rec | undefined)?.arm ?? null) as Arm | null;
    if (!r || r.record !== "outline review" || !Array.isArray(r.items)) continue;
    if (arm !== "hidden" && arm !== "shown") { outside++; continue; }
    const a = out[arm];
    a.reads++;
    for (const i of r.items as Rec[]) {
      if (!i.flagged) continue;
      a.findings++;
      const t = typeof i.decision === "string" ? i.decision : "no call";
      a.timing[t] = (a.timing[t] ?? 0) + 1;
      const o = ((i.outline_call as Rec | null)?.call as string | undefined) ?? "no call";
      a.outline[o] = (a.outline[o] ?? 0) + 1;
      if (o === "accepted") a.outlineAgreed++;
      // "confirmed" is the reader saying what the expert record shows (new, recurrent or larger).
      if (OPEN.has(t)) a.open++;
      else { a.classified++; if (t === "confirmed") a.matched++; }
      if (typeof i.active_seconds === "number") a.secs.push(i.active_seconds);
      if (typeof i.diameter_mm === "number" && i.diameter_mm < 5) { a.small++; if (i.decision === "confirmed") a.smallCalledNew++; }
    }
  }
  const arms = (["hidden", "shown"] as Arm[]).map((k) => { const { secs, ...s } = out[k]; return { ...s, secondsPerFinding: median(secs) }; });
  return { arms, outside };
}
