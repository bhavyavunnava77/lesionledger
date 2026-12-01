import { readFile } from "node:fs/promises";
import path from "node:path";

// The cohort count behind the look back, read from docs/cohort_pattern.json (written by
// scripts/cohort_pattern.py from the expert annotations of the whole collection). The
// figures are never typed into the app; without the file, nothing is shown.

export type Evidence = { hits: number; eligible: number; patientsHit: number; patientsEligible: number; patientsWithThree: number; patients: number; linkMm: number; range: [number, number];
  /** Consecutive scans where total volume fell: how many, and in how many a never-annotated lesion appeared. */
  fellPairs: number; fellWithNew: number; fellPatients: number;
  /** How large the lesions behind those counts are (docs/cohort_sizes.json, from scripts/cohort_sizes.py); null until it is built. */
  sizes: Sizes | null };

export type Sizes = {
  smallMm: number;
  /** Lesions that came back: at least 5 mm, larger than they had ever been, and with radiation since they were first seen. */
  backAtLeastSmall: number; backPatientsAtLeastSmall: number; backLarger: number; backLargerPatients: number; backAfterRadiation: number;
  /** Pairs with falling volume and a first-time lesion: the largest at least 5 mm, and those also with no stronger magnet and no surgery between. */
  fellAtLeastSmall: number; fellAllSmall: number; fellSolid: number };

/** One real model run on the demo patients (docs/model_run.json, from scripts/aws/summarize_model.py); null until one has run. */
export type ModelRun = {
  model: string; version: string; ranAt: string; inputs: string; patients: number; scans: number;
  /** Expert-outlined lesions the model outlined too, by the lesion's size in the ledger. */
  bySize: { name: string; both: number; expert: number }[];
  modelOnly: number;
  /** Further models run on the same scans, and how often the models differ on a lesion the expert outlined. */
  more: { model: string; trainedOn: string | null; modelOnly: number; bySize: { name: string; both: number; expert: number }[] }[];
  between: { lesions: number; disagree: number; none: number } | null;
};

export async function modelRun(): Promise<ModelRun | null> {
  try {
    const d = JSON.parse(await readFile(path.join(process.cwd(), "docs/model_run.json"), "utf8"));
    const sizes = (t: Record<string, { both: number; expert: number }>) => Object.entries(t).map(([name, v]) => ({ name, both: v.both, expert: v.expert }));
    type More = { model: string; trained_on?: string; model_only: number; by_size: Record<string, { both: number; expert: number }> };
    return { model: d.model, version: d.version, ranAt: d.ran_at, inputs: d.inputs, patients: d.patients, scans: d.shown.scans, modelOnly: d.shown.model_only, bySize: sizes(d.shown.by_size),
      more: ((d.more_models ?? []) as More[]).map((m) => ({ model: m.model, trainedOn: m.trained_on ?? null, modelOnly: m.model_only, bySize: sizes(m.by_size) })),
      between: d.between_models ? { lesions: d.between_models.lesions, disagree: d.between_models.models_disagree, none: d.between_models.none_outlined } : null };
  } catch {
    return null;
  }
}

async function sizes(): Promise<Sizes | null> {
  try {
    const d = JSON.parse(await readFile(path.join(process.cwd(), "docs/cohort_sizes.json"), "utf8"));
    if (!d.agrees_with_cohort_pattern) return null;
    const b = d.back, f = d.fell_with_new;
    return { smallMm: d.small_mm, backAtLeastSmall: b.at_least_small_mm, backPatientsAtLeastSmall: b.patients_at_least_small_mm, backLarger: b.larger_than_ever, backLargerPatients: b.patients_larger_than_ever, backAfterRadiation: b.radiation_since_first_seen,
      fellAtLeastSmall: f.largest_at_least_small_mm, fellAllSmall: f.all_under_small_mm, fellSolid: f.at_least_small_mm_same_field_no_surgery };
  } catch {
    return null;
  }
}

export async function lookbackEvidence(): Promise<Evidence | null> {
  try {
    const d = JSON.parse(await readFile(path.join(process.cwd(), "docs/cohort_pattern.json"), "utf8"));
    const r = d.by_link_mm["3.0"];
    const all = Object.values(d.by_link_mm as Record<string, { A_hits: number; A_eligible: number }>).map((x) => (100 * x.A_hits) / x.A_eligible);
    return { hits: r.A_hits, eligible: r.A_eligible, patientsHit: r.A_patients_hit, patientsEligible: r.A_patients_eligible, patientsWithThree: d.patients_with_3_or_more_timepoints, patients: d.patients, linkMm: 3, range: [Math.min(...all), Math.max(...all)], fellPairs: r.B_pairs_volume_fell, fellWithNew: r.B_pairs_with_new, fellPatients: r.B_patients_hit, sizes: await sizes() };
  } catch {
    return null;
  }
}
