import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the Models page is told about AWS, with the command-line tool replaced by a stand-in:
// nothing here reaches AWS.

const ran: string[][] = [];
vi.mock("node:child_process", () => ({
  execFile: (_cmd: string, args: string[], _opts: unknown, done: (e: Error | null, out?: { stdout: string; stderr: string }) => void) => {
    ran.push(args);
    const out = args[0] === "sagemaker" && args[1] === "list-training-jobs"
      ? { TrainingJobSummaries: [{ TrainingJobName: "lesionledger-aurora-1", TrainingJobStatus: "Completed", CreationTime: "2026-11-30T19:51:00Z", TrainingEndTime: "2026-11-30T20:08:00Z" }] }
      : args[0] === "sagemaker"
        ? { ResourceConfig: { InstanceType: "ml.g6.xlarge" }, BillableTimeInSeconds: 911, ModelArtifacts: { S3ModelArtifacts: "s3://a-private-bucket/aurora/output/model.tar.gz" } }
        : [{ Key: "aurora/in/x.nii.gz", Size: 10 }, { Key: "corrections/dr-a/x.json", Size: 2 }];
    setTimeout(() => done(null, { stdout: JSON.stringify(out), stderr: "" }), 5);
  },
}));

const KEYS = ["LESIONLEDGER_PUBLIC", "LESIONLEDGER_AWS_BUCKET"] as const;
const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
beforeEach(() => { ran.length = 0; delete process.env.LESIONLEDGER_PUBLIC; process.env.LESIONLEDGER_AWS_BUCKET = "a-private-bucket"; });
afterEach(() => { for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; } });

describe("what is on AWS now", () => {
  it("is read once for a burst of requests, and the answer does not carry the bucket's name", async () => {
    const { awsStatus } = await import("@/lib/server/aws");
    const answers = await Promise.all(Array.from({ length: 30 }, () => awsStatus(true)));
    // One listing of jobs, one of the bucket, one description of the one finished job: not thirty of each.
    expect(ran.map((a) => `${a[0]} ${a[1]}`).sort()).toEqual(["s3api list-objects-v2", "sagemaker describe-training-job", "sagemaker list-training-jobs"]);
    expect(new Set(answers).size).toBe(1);
    const a = answers[0];
    expect(a).toMatchObject({ connected: true, region: "us-east-2", jobs: [{ name: "lesionledger-aurora-1", machine: "ml.g6.xlarge", output: "aurora/output/model.tar.gz" }], corrections: { records: 1, readers: 1 } });
    expect(a).not.toHaveProperty("bucket");
    expect(JSON.stringify(a)).not.toContain("a-private-bucket");
    // Kept for 45 seconds: the next request starts nothing.
    await awsStatus();
    expect(ran).toHaveLength(3);
  });
});
