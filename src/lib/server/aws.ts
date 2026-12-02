import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isPublicCopy } from "./siim";

// The app's own line to AWS. Two things cross it:
//   1. Read: which SageMaker jobs ran and what they left in the private S3 bucket (the Models page).
//   2. Write: a reader's saved correction, into s3://<bucket>/corrections/<reader>/, where the
//      retraining loop collects them (retrain/pull.py). Off unless LESIONLEDGER_CORRECTIONS_TO_S3=1.
//
// It uses the signed-in AWS command-line session on this computer (`aws login`): no access key
// is stored in the project or sent to the browser. A hosted copy has no session, so every call
// here answers "not connected" and the pages fall back to the records written when the jobs ran.
// Nothing here starts, stops or deletes anything on AWS.

const sh = promisify(execFile);
const REGION = process.env.LESIONLEDGER_AWS_REGION || "us-east-2";
const PREFIX = "lesionledger-";

export type AwsJob = {
  name: string; what: string; status: string; started: string; ended: string | null;
  machine: string | null; billableSeconds: number | null; output: string | null;
};
export type AwsStatus =
  | {
      connected: true; checked: string; region: string;
      /** Jobs that completed, newest first. */
      jobs: AwsJob[];
      /** How many other jobs ended in each state (stopped, failed). */
      others: Record<string, number>; running: number;
      store: { prefix: string; objects: number; bytes: number }[];
      corrections: { records: number; readers: number };
    }
  | { connected: false; why: string };

async function bucketName(): Promise<string | null> {
  const env = process.env.LESIONLEDGER_AWS_BUCKET?.trim();
  if (env) return env;
  try {
    return (await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "aws", ".bucket"), "utf8")).trim() || null;
  } catch {
    return null;
  }
}

async function aws<T>(args: string[], ms = 20_000): Promise<T> {
  const { stdout } = await sh("aws", [...args, "--region", REGION, "--output", "json", "--no-cli-pager"], { timeout: ms, maxBuffer: 8 * 1024 * 1024 });
  return (stdout.trim() ? JSON.parse(stdout) : null) as T;
}

/** A failure in plain words, without the account's details. */
function reason(e: unknown): string {
  const x = e as { code?: string; stderr?: string; killed?: boolean };
  if (x?.code === "ENOENT") return "The AWS command-line tool is not on this computer.";
  if (x?.killed) return "AWS did not answer in time.";
  if (/expired|credentials|aws login|not authorized to perform: sts|token/i.test(x?.stderr ?? "")) return "Not signed in to AWS on this computer.";
  if (/AccessDenied|not authorized/i.test(x?.stderr ?? "")) return "This AWS sign-in may not read the jobs or the bucket.";
  return "AWS could not be reached.";
}

type Summary = { TrainingJobName: string; TrainingJobStatus: string; CreationTime: string; TrainingEndTime?: string };
type Described = { HyperParameters?: Record<string, string>; ResourceConfig?: { InstanceType?: string }; BillableTimeInSeconds?: number; ModelArtifacts?: { S3ModelArtifacts?: string } };

function what(name: string, d: Described): string {
  if (name.includes("-aurora-")) return "AURORA on the demo scans";
  if (name.includes("-nnunet-met-")) return "nnU-Net BraTS 2024 on the demo scans";
  if (name.includes("-retrain-")) {
    const epochs = Number(d.HyperParameters?.epochs);
    return epochs && epochs <= 5 ? `Fine-tune, smoke test (${epochs} epochs): proves the training job runs` : "Fine-tune from curated labels";
  }
  return "Other job";
}

let cache: { at: number; value: AwsStatus } | null = null;
let pending: Promise<AwsStatus> | null = null;

/**
 * What is on AWS now: read from SageMaker and S3, kept for 45 seconds. Requests that arrive
 * while a read is under way share it, so a burst of them starts the command-line tool once.
 * The bucket's name stays on this computer: the answer does not carry it.
 */
export async function awsStatus(fresh = false): Promise<AwsStatus> {
  if (isPublicCopy()) return { connected: false, why: "This public copy has no AWS sign-in, by design." };
  if (!fresh && cache && Date.now() - cache.at < 45_000) return cache.value;
  pending ??= read().finally(() => { pending = null; });
  return pending;
}

async function read(): Promise<AwsStatus> {
  const bucket = await bucketName();
  if (!bucket) return { connected: false, why: "No AWS bucket is set up for this copy." };
  let value: AwsStatus;
  try {
    const [list, objects] = await Promise.all([
      aws<{ TrainingJobSummaries: Summary[] }>(["sagemaker", "list-training-jobs", "--name-contains", PREFIX, "--max-results", "100"]),
      aws<{ Key: string; Size: number }[] | null>(["s3api", "list-objects-v2", "--bucket", bucket, "--query", "Contents[].{Key:Key,Size:Size}"]),
    ]);
    const all = list.TrainingJobSummaries ?? [];
    const done = all.filter((j) => j.TrainingJobStatus === "Completed").slice(0, 8);
    const jobs = await Promise.all(done.map(async (j): Promise<AwsJob> => {
      const d = await aws<Described>(["sagemaker", "describe-training-job", "--training-job-name", j.TrainingJobName]);
      const out = d.ModelArtifacts?.S3ModelArtifacts ?? null;
      return {
        name: j.TrainingJobName, what: what(j.TrainingJobName, d), status: j.TrainingJobStatus, started: j.CreationTime, ended: j.TrainingEndTime ?? null,
        machine: d.ResourceConfig?.InstanceType ?? null, billableSeconds: d.BillableTimeInSeconds ?? null,
        output: out ? out.replace(`s3://${bucket}/`, "") : null,
      };
    }));
    const others: Record<string, number> = {};
    for (const j of all) if (j.TrainingJobStatus !== "Completed" && j.TrainingJobStatus !== "InProgress") others[j.TrainingJobStatus] = (others[j.TrainingJobStatus] ?? 0) + 1;
    const by = new Map<string, { objects: number; bytes: number }>();
    const readers = new Set<string>();
    let records = 0;
    for (const o of objects ?? []) {
      const top = o.Key.split("/")[0];
      const g = by.get(top) ?? { objects: 0, bytes: 0 };
      g.objects++; g.bytes += o.Size;
      by.set(top, g);
      if (top === "corrections" && o.Key.endsWith(".json")) { records++; readers.add(o.Key.split("/")[1] ?? ""); }
    }
    value = {
      connected: true, checked: new Date().toISOString(), region: REGION, jobs, others,
      running: all.filter((j) => j.TrainingJobStatus === "InProgress").length,
      store: [...by].map(([prefix, g]) => ({ prefix, ...g })).sort((a, b) => a.prefix.localeCompare(b.prefix)),
      corrections: { records, readers: readers.size },
    };
  } catch (e) {
    value = { connected: false, why: reason(e) };
  }
  cache = { at: Date.now(), value };
  return value;
}

export const sendsCorrections = () => process.env.LESIONLEDGER_CORRECTIONS_TO_S3 === "1" && !isPublicCopy();
/** Reader labels used by the automated checks. Their saves stay on this computer: a test is never filed as a reader's record. */
export const isTestReader = (reader: string) => /^(e2e|test|selftest)(-|$)/i.test(reader);

/** Copies a saved correction (its mask and its record) into the bucket. Returns where it went, or why it did not go. */
export async function storeCorrection(reader: string, files: string[]): Promise<{ ok: true; where: string } | { ok: false; why: string }> {
  if (!sendsCorrections()) return { ok: false, why: "Sending to AWS is off on this copy." };
  if (isTestReader(reader)) return { ok: false, why: "A test save is not sent to AWS." };
  const bucket = await bucketName();
  if (!bucket) return { ok: false, why: "No AWS bucket is set up for this copy." };
  try {
    for (const f of files) await aws(["s3", "cp", f, `s3://${bucket}/corrections/${reader}/${path.basename(f)}`, "--only-show-errors"], 60_000);
    cache = null;
    return { ok: true, where: `corrections/${reader}/` };
  } catch (e) {
    return { ok: false, why: reason(e) };
  }
}
