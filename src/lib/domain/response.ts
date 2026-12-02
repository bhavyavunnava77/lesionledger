import type { Case } from "./types";

// The imaging part of RANO-BM (Lin et al., Lancet Oncol 2015), worked out from the lesion
// ledger for every scan of a patient. Target lesions are chosen at the first scan: lesions
// with a longest diameter of at least 10 mm, the largest five. The call on each later scan
// compares the sum of their longest diameters with the first scan and with the smallest
// sum so far.
//
// A target that is resected is no longer evaluable: a sum that falls because a lesion was cut
// out is not a response to treatment. From the scan that shows its cavity onward it is left out,
// and that scan is compared with the same remaining targets on the earlier scans.
//
// This is not a RANO-BM response category. The full criteria also need the steroid dose,
// the clinical status, the non-target lesions and a confirming scan at least four weeks
// later, and they treat a new lesion of 5 mm or less as equivocal until it is confirmed.
// After radiosurgery a lesion can also enlarge from treatment effect. In one radiosurgery
// cohort the RANO-BM progression threshold agreed poorly with tumour-board decisions
// (Douri et al., Curr Oncol 2023), so this is a summary for a reader, not a verdict.

export const RANO = { measurableMm: 10, maxTargets: 5, responsePct: 30, progressionPct: 20, progressionAbsMm: 5, equivocalMm: 5 };

export type Call = "baseline" | "complete" | "partial" | "stable" | "progression" | "not_measurable";
export const CALL_WORDS: Record<Call, string> = {
  baseline: "First scan", complete: "No lesion annotated", partial: "Partial response", stable: "Stable", progression: "Progression", not_measurable: "No measurable target",
};

/** One lesion's longest diameter on each scan, in scan order; null where it is not annotated.
 *  resected: true on a scan that shows a resection cavity where the lesion was (when known). */
export type Lifeline = { id: number | string; d: (number | null)[]; resected?: boolean[] };

export type ScanCall = {
  index: number;
  /** Sum of the longest diameters of the targets still evaluable on this scan. */
  sum: number;
  /** The same targets' sum on the first scan: what `sum` is compared with. */
  firstSum: number;
  /** Targets resected at or before this scan, left out of both sums. */
  resected: (number | string)[];
  /** Percent change in the sum against the first scan and against the smallest earlier sum. */
  vsFirstPct: number | null;
  vsNadirPct: number | null;
  call: Call;
  reasons: string[];
  /** Lesions annotated for the first time on this scan, 5 mm or more. */
  fresh: (number | string)[];
  /** First annotated on this scan but under 5 mm: equivocal under RANO-BM until a later scan confirms them. */
  equivocal: (number | string)[];
  /** Lesions absent on the scan before and present on an earlier one. */
  back: (number | string)[];
  present: number;
};

export type Response = { targets: Lifeline[]; others: number; scans: ScanCall[];
  /** The targets still evaluable on the last scan, and their sum on every scan (for one like-for-like line). */
  evaluable: Lifeline[]; series: number[] };

const pct = (now: number, then: number) => (then > 0 ? Math.round(((now - then) / then) * 100) : null);

const round1 = (v: number) => Math.round(v * 10) / 10;
const sumOf = (set: Lifeline[], scan: number) => round1(set.reduce((s, t) => s + (t.d[scan] ?? 0), 0));
/** Resected at or before this scan. */
const cutOut = (t: Lifeline, scan: number) => (t.resected ?? []).slice(0, scan + 1).some(Boolean);

export function respond(lines: Lifeline[], scans: number): Response {
  const targets = lines.filter((l) => (l.d[0] ?? 0) >= RANO.measurableMm).sort((a, b) => b.d[0]! - a.d[0]!).slice(0, RANO.maxTargets);
  const out: ScanCall[] = [];
  for (let i = 0; i < scans; i++) {
    const present = lines.filter((l) => l.d[i] != null).length;
    // The targets that can still be measured on this scan, and their sums on this and earlier scans.
    const set = targets.filter((t) => !cutOut(t, i));
    const resected = targets.filter((t) => cutOut(t, i)).map((t) => t.id);
    const sum = sumOf(set, i), firstSum = sumOf(set, 0);
    if (i === 0) {
      out.push({ index: 0, sum, firstSum, resected, vsFirstPct: null, vsNadirPct: null, call: "baseline", reasons: [], fresh: [], equivocal: [], back: [], present });
      continue;
    }
    const first = lines.filter((l) => l.d[i] != null && l.d.slice(0, i).every((v) => v == null));
    const fresh = first.filter((l) => l.d[i]! >= RANO.equivocalMm).map((l) => l.id);
    const equivocal = first.filter((l) => l.d[i]! < RANO.equivocalMm).map((l) => l.id);
    const back = lines.filter((l) => l.d[i] != null && l.d[i - 1] == null && l.d.slice(0, i - 1).some((v) => v != null)).map((l) => l.id);
    let nadirAt = 0;
    for (let j = 1; j < i; j++) if (sumOf(set, j) < sumOf(set, nadirAt)) nadirAt = j;
    const nadir = sumOf(set, nadirAt);
    const reasons: string[] = [];
    let call: Call;
    if (!set.length) {
      call = fresh.length ? "progression" : "not_measurable";
      if (resected.length) reasons.push("Every target has been resected; no measurable target remains");
    } else {
      const grew = set.some((t) => (t.d[i] ?? 0) - (t.d[nadirAt] ?? 0) >= RANO.progressionAbsMm);
      const up = nadir > 0 ? sum >= nadir * (1 + RANO.progressionPct / 100) : sum > 0;
      if (up && grew) reasons.push(nadir > 0 ? `Sum of target diameters up ${pct(sum, nadir)}% from its smallest (${nadir} mm on scan ${nadirAt + 1}), one target by ${RANO.progressionAbsMm} mm or more` : `Targets annotated again after a sum of 0 on scan ${nadirAt + 1}`);
      if (reasons.length || fresh.length) call = "progression";
      else if (sum === 0 && present === 0) call = "complete";
      else if (sum <= firstSum * (1 - RANO.responsePct / 100)) call = "partial";
      else call = "stable";
      if (call === "partial") reasons.push(`Sum of target diameters down ${Math.abs(pct(sum, firstSum) ?? 0)}% from the first scan`);
      if (call === "partial" && sum === 0) reasons.push("Every target is gone; other lesions remain");
      // Said once, on the scan that first shows the cavity; later scans are compared the same way.
      const newlyCut = targets.filter((t) => cutOut(t, i) && !cutOut(t, i - 1)).map((t) => t.id);
      if (newlyCut.length) reasons.push(`${newlyCut.map((id) => `L${id}`).join(", ")} resected: left out of the sum from here on. The remaining targets summed to ${firstSum} mm on scan 1`);
    }
    if (fresh.length) reasons.push(`${fresh.length} lesion${fresh.length === 1 ? "" : "s"} of ${RANO.equivocalMm} mm or more annotated for the first time`);
    if (equivocal.length) reasons.push(`${equivocal.length} first-time lesion${equivocal.length === 1 ? "" : "s"} under ${RANO.equivocalMm} mm: equivocal until a later scan confirms`);
    out.push({ index: i, sum, firstSum, resected, vsFirstPct: pct(sum, firstSum), vsNadirPct: pct(sum, nadir), call, reasons, fresh, equivocal, back, present });
  }
  const evaluable = targets.filter((t) => !cutOut(t, scans - 1));
  return { targets, others: lines.length - targets.length, scans: out, evaluable, series: Array.from({ length: scans }, (_, j) => sumOf(evaluable, j)) };
}

export const lifelines = (c: Case): Lifeline[] => c.tracks.map((t) => ({
  id: t.id, d: c.scans.map((s) => t.scans[s.tp]?.diameter_mm ?? null),
  resected: c.scans.map((s) => Boolean(t.cavity_at?.[s.tp]) && !t.scans[s.tp]),
}));
export const caseResponse = (c: Case) => respond(lifelines(c), c.scans.length);
