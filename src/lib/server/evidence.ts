import { readFile } from "node:fs/promises";
import path from "node:path";

// The cohort count behind the look back, read from docs/cohort_pattern.json (written by
// scripts/cohort_pattern.py from the expert annotations of the whole collection). The
// figures are never typed into the app; without the file, nothing is shown.

export type Evidence = { hits: number; eligible: number; patientsHit: number; patientsEligible: number; patientsWithThree: number; patients: number; linkMm: number; range: [number, number];
  /** Consecutive scans where total volume fell: how many, and in how many a never-annotated lesion appeared. */
  fellPairs: number; fellWithNew: number; fellPatients: number };

export async function lookbackEvidence(): Promise<Evidence | null> {
  try {
    const d = JSON.parse(await readFile(path.join(process.cwd(), "docs/cohort_pattern.json"), "utf8"));
    const r = d.by_link_mm["3.0"];
    const all = Object.values(d.by_link_mm as Record<string, { A_hits: number; A_eligible: number }>).map((x) => (100 * x.A_hits) / x.A_eligible);
    return { hits: r.A_hits, eligible: r.A_eligible, patientsHit: r.A_patients_hit, patientsEligible: r.A_patients_eligible, patientsWithThree: d.patients_with_3_or_more_timepoints, patients: d.patients, linkMm: 3, range: [Math.min(...all), Math.max(...all)], fellPairs: r.B_pairs_volume_fell, fellWithNew: r.B_pairs_with_new, fellPatients: r.B_patients_hit };
  } catch {
    return null;
  }
}
