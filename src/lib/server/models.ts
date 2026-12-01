import { readFile } from "node:fs/promises";
import path from "node:path";

// The model registry and the monthly review, as the retraining loop wrote them
// (retrain/registry.json, retrain/reviews/). Read-only here: the app never promotes a model.

export type Version = {
  id: string; status: "published" | "candidate" | "shadow" | "released" | "rejected" | "smoke test";
  model: string; version?: string; ran_at?: string; app_key?: string; note?: string; added: string; code: string;
  base?: string; data_snapshot?: string; label_kind?: string; job?: string; trained_on_scans?: string[]; held_out_scans?: string[];
  settings?: Record<string, string | number>; weights_md5?: string; training_seconds?: number; device?: string;
  gate?: Gate | null; promoted_by?: string; promoted?: string;
  /** Set on a model curated for one reader (retrain/cycle.py). Such a model is that reader's own tool and is never shown here. */
  reader?: string | null;
};
export type Band = { found: number; lesions: number };
export type Scored = { model: string | null; scans: number; bands: Record<string, Band>; extra_marks: number; extra_marks_per_scan: number | null };
export type Gate = { decision: string; passed: boolean; reasons: string[]; scans?: string; reference?: string; current?: Scored; candidate?: Scored };
export type Review = {
  date: string; scheduled_review_day: boolean; next_review_day: string; corrections_on_file: number; readers: Record<string, number>;
  labels: number; waiting_for_a_second_reader: number; needs_adjudication: unknown[]; set_aside: number; run_due: boolean; why: string; action: string;
};
/** What a model outlined on the demo scans, by lesion size (docs/model_run.json). */
export type Outlined = { bySize: { name: string; both: number; expert: number }[]; modelOnly: number; scans: number };

async function read<T>(...parts: string[]): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), ...parts), "utf8")) as T;
  } catch {
    return null;
  }
}

export async function modelRegistry() {
  const [reg, review, gate, run] = await Promise.all([
    read<{ versions: Version[] }>("retrain", "registry.json"),
    read<Review>("retrain", "reviews", "latest.json"),
    read<Gate>("retrain", "reviews", "gate-published-models.json"),
    read<{ shown: Tally; more_models?: (Tally & { key: string })[] }>("docs", "model_run.json"),
  ]);
  const outlined: Record<string, Outlined> = {};
  if (run) {
    outlined[""] = shape(run.shown);
    for (const m of run.more_models ?? []) outlined[m.key] = shape(m);
  }
  // A model curated for one reader agrees with that reader by construction: it is never listed as a
  // model for everyone. Its record and gate live in retrain/registry.json and retrain/reviews/.
  const versions = (reg?.versions ?? []).filter((v) => !v.reader);
  return { versions, review, gate, outlined };
}

type Tally = { by_size: Record<string, { both: number; expert: number }>; model_only: number; scans: number };
const shape = (t: Tally): Outlined => ({ bySize: Object.entries(t.by_size).map(([name, v]) => ({ name, both: v.both, expert: v.expert })), modelOnly: t.model_only, scans: t.scans });
