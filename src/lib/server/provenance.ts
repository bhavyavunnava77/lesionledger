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

type Version = { id: string; status: string; model: string; data_snapshot?: string; label_kind?: string; job?: string; weights_md5?: string; base?: string; device?: string };
type Personal = {
  job: string; all_passed: boolean; label_set: string; reader: string; synthetic: boolean;
  base: { file: string; md5: string }; checkpoint: { file: string; sha256: string }; training: { device: string; optimizer_steps: number };
  reload: { strict: boolean; max_difference_from_trained: number }; inference: { output_differs_from_base: boolean };
};

export async function candidates(): Promise<Candidate[]> {
  const [reg, personal] = await Promise.all([read<{ versions: Version[] }>("retrain", "registry.json"), read<Personal>("retrain", "reviews", "personalize-latest.json")]);
  const out: Candidate[] = [];
  for (const v of reg?.versions ?? []) {
    if (v.status === "published") continue;
    out.push({
      id: v.id, what: v.model, labelSource: labelSource(v.label_kind), labelSet: v.data_snapshot ?? "not recorded",
      base: v.base ?? "not recorded", job: v.job ?? null, checkpoint: v.weights_md5 ? `md5 ${v.weights_md5}` : "not recorded", device: v.device ?? null,
      verified: false,
      verification: "Not verified. Its held-out outlines were made inside the training job, but no strict reload of the checkpoint was recorded.",
    });
  }
  if (personal) {
    const passed = personal.all_passed && personal.reload?.strict && personal.reload.max_difference_from_trained < 1e-4 && personal.inference?.output_differs_from_base;
    out.push({
      id: `personal-${personal.label_set}`, what: `nnU-Net BraTS 2024, personalised to ${personal.reader}${personal.synthetic ? " (synthetic, plumbing test)" : ""}`,
      labelSource: labelSource(personal.synthetic ? "SYNTHETIC" : "reader-specific"), labelSet: personal.label_set,
      base: `${personal.base.file} (md5 ${personal.base.md5})`, job: personal.job, checkpoint: `sha256 ${personal.checkpoint.sha256}`, device: personal.training.device,
      verified: Boolean(passed),
      verification: passed
        ? `Verified: the checkpoint came back intact, a strict reload gave the trained network's answer (largest difference ${personal.reload.max_difference_from_trained.toExponential(1)}), and inference ran.`
        : "Not verified: a check failed or did not run.",
    });
  }
  return out;
}
