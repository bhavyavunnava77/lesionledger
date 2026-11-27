import type { Case, Vec3 } from "./types";
import type { Row } from "./ledger";

// Looking back: a lesion is on today's scan; when did it first become visible? The
// reader reviews the earlier scans without outlines, marks the earliest convincing
// evidence (or says there is none, or that the comparison is limited), and only then
// may reveal the expert outlines. The verdict sets the wording in the draft.

export type Verdict = "prior_correlate" | "no_correlate" | "limited";

export type Lookback = {
  verdict: Verdict | null;
  /** Reader's marks on earlier scans, as voxels of the display volume, keyed by scan. */
  marks: Record<string, Vec3>;
  /** Outlines are shown only after a verdict, and the record keeps that order. */
  revealed: boolean;
};

export const emptyLookback = (): Lookback => ({ verdict: null, marks: {}, revealed: false });

/** Scans before the current one, oldest first. */
export function earlierScans(c: Case, currentTp: string): string[] {
  const order = c.scans.map((s) => s.tp);
  return order.slice(0, order.indexOf(currentTp));
}

export const earliestMark = (lb: Lookback): string | null => Object.keys(lb.marks).sort()[0] ?? null;

/** Distance in millimetres from a reader's mark to where the lesion sits on the current scan. */
export function markDistanceMm(c: Case, row: Row, mark: Vec3): number | null {
  const e = row.current;
  if (!e) return null;
  const at: Vec3 = [e.centroid_vox[0], e.centroid_vox[1], e.axial_slice];
  return Math.round(Math.hypot(...at.map((v, i) => (v - mark[i]) * c.voxel_mm[i])) * 10) / 10;
}

export type OutlineFact = { tp: string; outlined: boolean; diameter_mm: number | null; nearest: { label: string; distance_mm: number } | null };

/** What the expert outlines hold at this lesion's position on one earlier scan. */
export function outlineFact(c: Case, row: Row, tp: string): OutlineFact {
  const own = row.track.scans[tp];
  if (own) return { tp, outlined: true, diameter_mm: own.diameter_mm, nearest: null };
  const here = (row.current ?? row.prior)!.centroid_mm;
  let nearest: OutlineFact["nearest"] = null;
  for (const t of c.tracks) {
    const e = t.scans[tp];
    if (!e || t.id === row.id) continue;
    const d = Math.round(Math.hypot(...e.centroid_mm.map((v, i) => v - here[i])) * 10) / 10;
    if (d <= c.near_mm && (!nearest || d < nearest.distance_mm)) nearest = { label: `L${t.id}`, distance_mm: d };
  }
  return { tp, outlined: false, diameter_mm: null, nearest };
}
