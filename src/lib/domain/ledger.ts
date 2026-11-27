import type { Case, ScanEntry, ScanMeta, Track } from "./types";

// The ledger: one row per lesion for a chosen pair of scans (prior, current), with the
// change between them. Rules only, on measurements taken from the supplied masks.
//
// Per-lesion flags use the longest axial diameter, in the spirit of RANO-BM (Lin et al.,
// Lancet Oncol 2015: progression 20% increase, response 30% decrease in the sum of
// longest diameters). These are flags for a reader's attention, not a response category.

export const RULES = {
  largerPct: 20,
  smallerPct: 30,
  minAbsMm: 3, // a change smaller than this is within what the masks can resolve
  smallMm: 5, // under this, a lesion is at the limit of what the scan resolves
};

export type Change = "new" | "reappeared" | "larger" | "stable" | "smaller" | "not_seen" | "resected";

export type Row = {
  id: number;
  label: string;
  track: Track;
  prior: ScanEntry | null;
  current: ScanEntry | null;
  change: Change;
  /** Percent change in longest diameter, when the lesion is on both scans. */
  pct: number | null;
  small: boolean;
  /** Earlier scans (before the prior) on which this lesion was present. */
  seenEarlier: string[];
  /** Lesions that need a line in the report: new, reappeared or larger. */
  needsAccount: boolean;
};

export type Context = {
  prior: ScanMeta;
  current: ScanMeta;
  fieldChange: { from: number; to: number } | null;
  radiationBetween: boolean;
  cavityNow: boolean;
  monthsBetween: number | null;
  totalPrior: number;
  totalCurrent: number;
};

const ORDER: Record<Change, number> = { new: 0, reappeared: 1, larger: 2, stable: 3, smaller: 4, not_seen: 5, resected: 6 };

export function compare(c: Case, priorTp: string, currentTp: string): Row[] {
  const order = c.scans.map((s) => s.tp);
  const pi = order.indexOf(priorTp);
  const rows: Row[] = [];
  for (const t of c.tracks) {
    const prior = t.scans[priorTp] ?? null;
    const current = t.scans[currentTp] ?? null;
    if (!prior && !current) continue;
    const seenEarlier = order.slice(0, pi).filter((tp) => t.scans[tp]);
    let change: Change;
    let pct: number | null = null;
    if (current && !prior) change = seenEarlier.length ? "reappeared" : "new";
    else if (prior && !current) change = t.cavity_at[currentTp] ? "resected" : "not_seen";
    else {
      const a = prior!.diameter_mm, b = current!.diameter_mm;
      pct = Math.round(((b - a) / a) * 100);
      const abs = Math.abs(b - a) >= RULES.minAbsMm;
      change = abs && pct >= RULES.largerPct ? "larger" : abs && pct <= -RULES.smallerPct ? "smaller" : "stable";
    }
    const small = (current ?? prior)!.diameter_mm < RULES.smallMm;
    rows.push({ id: t.id, label: `L${t.id}`, track: t, prior, current, change, pct, small, seenEarlier, needsAccount: change === "new" || change === "reappeared" || change === "larger" });
  }
  return rows.sort((x, y) => ORDER[x.change] - ORDER[y.change] || (y.current ?? y.prior)!.diameter_mm - (x.current ?? x.prior)!.diameter_mm);
}

export function context(c: Case, priorTp: string, currentTp: string): Context {
  const order = c.scans.map((s) => s.tp);
  const prior = c.scans[order.indexOf(priorTp)], current = c.scans[order.indexOf(currentTp)];
  const between = c.scans.slice(order.indexOf(priorTp) + 1, order.indexOf(currentTp) + 1);
  const f0 = prior.field_strength_t, f1 = current.field_strength_t;
  return {
    prior,
    current,
    fieldChange: f0 != null && f1 != null && f0 !== f1 ? { from: f0, to: f1 } : null,
    radiationBetween: between.some((s) => s.radiation_before),
    cavityNow: current.has_cavity,
    monthsBetween: prior.months_from_first != null && current.months_from_first != null ? current.months_from_first - prior.months_from_first : null,
    totalPrior: prior.total_ml,
    totalCurrent: current.total_ml,
  };
}

/** Cautions a reader should weigh for one row; each states where it comes from. */
export function cautions(row: Row, ctx: Context): string[] {
  const out: string[] = [];
  if ((row.change === "new" || row.change === "reappeared") && ctx.fieldChange && ctx.fieldChange.to > ctx.fieldChange.from && row.small) {
    out.push(`Scanner changed from ${ctx.fieldChange.from} T to ${ctx.fieldChange.to} T. A focus this small may be newly visible, not new.`);
  } else if (row.needsAccount && ctx.fieldChange) {
    out.push(`Scanner changed from ${ctx.fieldChange.from} T to ${ctx.fieldChange.to} T between these scans.`);
  }
  if (row.needsAccount && ctx.radiationBetween) out.push("Radiation was given between these scans. Change may be treatment effect.");
  if (row.change === "reappeared") out.push(`Not on the prior scan, but present on scan ${row.seenEarlier.map(Number).join(" and ")}.`);
  if (row.small && row.needsAccount) out.push(`Under ${RULES.smallMm} mm: at the limit of what the scan resolves.`);
  if (row.current && row.current.parts > 1) out.push(`Drawn as ${row.current.parts} separate parts on the current scan.`);
  return out;
}

export const fmtMm = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} mm`;
export const fmtMl = (v: number) => (v >= 1 ? `${v.toFixed(1)} mL` : v >= 0.1 ? `${v.toFixed(2)} mL` : `${v.toFixed(3)} mL`);
export const scanNo = (tp: string) => Number(tp);
