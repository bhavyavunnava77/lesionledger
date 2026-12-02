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
  /**
   * Scans preceded by radiation, after the scan on which this lesion was first present and up
   * to the current one. Treatment effect shows months after radiation, so the pair being
   * compared is too narrow a window. The collection does not say which lesions were treated.
   */
  radiationSince: string[];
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
  const pi = order.indexOf(priorTp), ci = order.indexOf(currentTp);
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
    const firstAt = order.findIndex((tp) => t.scans[tp]);
    const radiationSince = c.scans.slice(firstAt + 1, ci + 1).filter((sc) => sc.radiation_before).map((sc) => sc.tp);
    rows.push({ id: t.id, label: `L${t.id}`, track: t, prior, current, change, pct, small, seenEarlier, radiationSince, needsAccount: change === "new" || change === "reappeared" || change === "larger" });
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
  // A lesion that grows, or comes back, after radiation: recurrence and treatment effect look alike.
  if ((row.change === "reappeared" || row.change === "larger") && row.radiationSince.length) {
    out.push(`Radiation was given before scan${row.radiationSince.length > 1 ? "s" : ""} ${scanList(row.radiationSince)}, after this lesion was first seen. Growth at a treated site can be recurrence or treatment effect. The collection does not record which lesions were treated.`);
  } else if (row.needsAccount && ctx.radiationBetween) out.push("Radiation was given between these scans. New enhancement inside a treated field can be treatment effect. The collection does not record which sites were treated.");
  if (row.change === "reappeared") {
    const before = Math.max(...row.seenEarlier.map((tp) => row.track.scans[tp].diameter_mm));
    out.push(`Outlined on scan${row.seenEarlier.length > 1 ? "s" : ""} ${scanList(row.seenEarlier)} (up to ${fmtMm(before)}), not on the prior scan. A known site, not a new one.`);
  }
  // The scanner itself, as the collection's MRI table records it (manufacturer and model), when the two scans differ.
  if (row.needsAccount && ctx.prior.scanner && ctx.current.scanner && ctx.prior.scanner !== ctx.current.scanner) out.push(`Different scanners: ${ctx.prior.scanner} on the prior scan, ${ctx.current.scanner} on this one.`);
  if (row.small && row.needsAccount) out.push(`Small focus (${fmtMm((row.current ?? row.prior)!.diameter_mm)}); ${ctx.fieldChange ? "comparison is limited by the difference in technique." : "near the limit of what the scan resolves."}`);
  if (row.current && row.current.parts > 1) out.push(`Drawn as ${row.current.parts} separate parts on the current scan. The diameter is measured across them, so it overstates the size of each part.`);
  return out;
}

/** "2", "2 and 3", "1, 2 and 3" from scan keys. */
export const scanList = (tps: string[]) => {
  const n = tps.map(Number);
  return n.length < 2 ? String(n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

export const fmtMm = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} mm`;
export const fmtMl = (v: number) => (v >= 1 ? `${v.toFixed(1)} mL` : v >= 0.1 ? `${v.toFixed(2)} mL` : `${v.toFixed(3)} mL`);
export const scanNo = (tp: string) => Number(tp);
