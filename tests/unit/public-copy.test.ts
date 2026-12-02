import { afterEach, describe, expect, it } from "vitest";
import { isPublicCopy, siimKey } from "@/lib/server/siim";
import { awsStatus, sendsCorrections, storeCorrection } from "@/lib/server/aws";
import { aiProvider } from "@/lib/server/ai";

// The hosted copy has no sign-in: anyone with the link can press any button. So on that copy
// (LESIONLEDGER_PUBLIC=1, set in the Dockerfile) nothing may be sent or kept, even if a key
// or a switch were set there by mistake.

const KEYS = ["LESIONLEDGER_PUBLIC", "SIIM_API_KEY", "LESIONLEDGER_CORRECTIONS_TO_S3", "LESIONLEDGER_AWS_BUCKET", "ANTHROPIC_API_KEY", "LESIONLEDGER_AI_PROVIDER", "AWS_REGION"] as const;
const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; } });

describe("the public copy", () => {
  it("has no hackathon-server key, even when one is in its environment", () => {
    process.env.SIIM_API_KEY = "a-key-set-by-mistake";
    delete process.env.LESIONLEDGER_PUBLIC;
    expect(siimKey()).toBe("a-key-set-by-mistake");
    process.env.LESIONLEDGER_PUBLIC = "1";
    expect(isPublicCopy()).toBe(true);
    expect(siimKey()).toBeNull();
  });

  it("calls no model, even when a Claude key or AWS credentials are in its environment", () => {
    process.env.ANTHROPIC_API_KEY = "a-key-set-by-mistake";
    delete process.env.LESIONLEDGER_AI_PROVIDER;
    delete process.env.LESIONLEDGER_PUBLIC;
    expect(aiProvider()).toBe("anthropic");
    process.env.LESIONLEDGER_PUBLIC = "1";
    expect(aiProvider()).toBe("none");
    // Naming a provider outright does not get round it either.
    process.env.LESIONLEDGER_AI_PROVIDER = "bedrock";
    process.env.AWS_REGION = "us-east-2";
    expect(aiProvider()).toBe("none");
  });

  it("does not send corrections to the bucket and does not ask AWS anything", async () => {
    process.env.LESIONLEDGER_PUBLIC = "1";
    process.env.LESIONLEDGER_CORRECTIONS_TO_S3 = "1";
    process.env.LESIONLEDGER_AWS_BUCKET = "a-bucket-set-by-mistake";
    expect(sendsCorrections()).toBe(false);
    expect(await storeCorrection("dr-a", ["/nowhere/x.json"])).toEqual({ ok: false, why: "Sending to AWS is off on this copy." });
    expect(await awsStatus(true)).toEqual({ connected: false, why: "This public copy has no AWS sign-in, by design." });
  });
});
