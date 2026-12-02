import { readFile } from "node:fs/promises";
import path from "node:path";

// Where every trained candidate came from, from the records the retraining loop wrote:
// the label set's hash and what its examples really are, the base model and its version,
// the job, the checkpoint's hash, and whether it was verified. A candidate is "verified" only
// when a strict reload of its checkpoint and an inference with it are on record as passing.

export type Candidate = {
  id: string; what: string;
  /** What the training examples actually are: never "radiologist corrections" unless they were. */
  labelSource: string; labelSet: string;
  base: string; job: string | null; checkpoint: string; device: string | null;
  verified: boolean; verification: string;
};

async function read<T>(...parts: string[]): Promise<T | null> {
  try { return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), ...parts), "utf8")) as T; } catch { return null; }
}

/** A plain name for a label set's kind, from the words the curation step wrote into it. */
export function labelSource(kind: string | null | undefined): string {
  const k = kind ?? "";
  if (/^SMOKE TEST/i.test(k)) return "Expert annotation (smoke test), not radiologist corrections";
  if (/^SYNTHETIC/i.test(k)) return "Synthetic edits made by an integration test, not radiologist corrections";
  if (/^reader-specific/i.test(k)) return "One radiologist's own corrections";
  if (/reader corrections/i.test(k)) return "Radiologist corrections agreed by two readers";
  return "Unknown: the label set does not say";
}

type Version = { id: string; status: string; model: string; data_snapshot?: string; label_kind?: string; job?: string; weights_md5?: string; base?: string; device?: string; reader?: string | null };

/**
 * The candidates anyone may see. A model curated for one reader is that reader's own tool
 * (see models.ts): its record, and the record of a reader's personal run, are not listed here,
 * because this list is served without a sign-in.
 */
export function shared(versions: Version[]): Candidate[] {
  return versions.filter((v) => v.status !== "published" && !v.reader).map((v) => ({
    id: v.id, what: v.model, labelSource: labelSource(v.label_kind), labelSet: v.data_snapshot ?? "not recorded",
    base: v.base ?? "not recorded", job: v.job ?? null, checkpoint: v.weights_md5 ? `md5 ${v.weights_md5}` : "not recorded", device: v.device ?? null,
    verified: false,
    verification: "Not verified. Its held-out outlines were made inside the training job, but no strict reload of the checkpoint was recorded.",
  }));
}

export async function candidates(): Promise<Candidate[]> {
  return shared((await read<{ versions: Version[] }>("retrain", "registry.json"))?.versions ?? []);
}
