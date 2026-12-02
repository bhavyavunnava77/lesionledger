import { describe, expect, it } from "vitest";
import { limiter } from "@/lib/server/limit";
import { MAX_IN_FLIGHT, retryAfterMs, siimClient, stowCounts, stowResult, type Deps } from "@/lib/server/siim";

// The hackathon server's rules for clients, checked with no network: every request below
// goes to a stand-in for fetch, and no real time is waited.

type Call = { url: string; method: string; apikey: string | null };
type Step = Response | Error | (() => Promise<Response>);
/** A client whose server answers with the given steps, in order; the last one repeats. */
function client(steps: Step[], now = { t: Date.parse("2026-12-01T12:00:00Z") }) {
  const calls: Call[] = [], slept: number[] = [];
  let i = 0;
  const deps: Deps = {
    key: () => "test-key",
    now: () => now.t,
    sleep: async (ms) => { slept.push(ms); now.t += ms; },
    fetch: async (url, init) => {
      calls.push({ url, method: init.method ?? "GET", apikey: new Headers(init.headers).get("apikey") });
      const step = steps[Math.min(i++, steps.length - 1)];
      if (step instanceof Error) throw step;
      return typeof step === "function" ? step() : step.clone();
    },
  };
  return { ...siimClient(deps), calls, slept, now };
}
const answer = (status: number, body = "", headers: Record<string, string> = {}) => new Response(status === 204 ? null : body, { status, headers });
const BUNDLE = { resourceType: "Bundle", type: "transaction", entry: [] };
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
const refusedConnection = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
const reset = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });

describe("at most four requests in flight", () => {
  it("holds for any number of tasks, and every task still runs", async () => {
    const run = limiter(4);
    let now = 0, most = 0, done = 0;
    await Promise.all(Array.from({ length: 50 }, (_, k) => run(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, k % 3));
      now--; done++;
    })));
    expect(most).toBe(4);
    expect(done).toBe(50);
  });

  it("gives the turn back when a task fails", async () => {
    const run = limiter(1);
    await expect(run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await run(async () => "next")).toBe("next");
  });

  it("holds across everything this server sends to the hackathon server at once", async () => {
    let inFlight = 0, most = 0;
    const c = client([async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return answer(200, "{}");
    }]);
    // Twenty sends and twenty read-backs, as from many tabs or many callers at the same moment.
    await Promise.all([
      ...Array.from({ length: 20 }, () => c.postBundle(BUNDLE)),
      ...Array.from({ length: 20 }, () => c.readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null })),
    ]);
    expect(c.calls).toHaveLength(40);
    expect(most).toBe(MAX_IN_FLIGHT);
  });
});

describe("the key check", () => {
  it("asks the server once in half a minute, however often it is asked", async () => {
    const c = client([answer(200, '{"total":3}')]);
    const many = await Promise.all(Array.from({ length: 25 }, () => c.checkServer()));
    expect(c.calls).toHaveLength(1);
    expect(many.every((m) => m.ok && m.detail === "The server accepted the key.")).toBe(true);
    c.now.t += 29_000;
    await c.checkServer();
    expect(c.calls).toHaveLength(1);
    c.now.t += 2000;
    await c.checkServer();
    expect(c.calls).toHaveLength(2);
    expect(c.calls[0]).toMatchObject({ method: "GET", apikey: "test-key" });
    expect(c.calls[0].url).not.toContain("test-key");
  });

  it("does not retry a refused key or a busy server, and does not fail when the server is away", async () => {
    const refused = client([answer(403)]);
    expect(await refused.checkServer()).toEqual({ ok: false, status: 403, detail: "The server refused the key." });
    const busy = client([answer(429, "", { "retry-after": "1" })]);
    expect(await busy.checkServer()).toMatchObject({ ok: false, status: 429 });
    expect(busy.calls).toHaveLength(1);
    expect(await client([refusedConnection()]).checkServer()).toEqual({ ok: false, status: 0, detail: "The server could not be reached." });
  });
});

describe("waiting when told to", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  it("reads Retry-After as seconds or as a date, and waits all of it", () => {
    expect(retryAfterMs("7", now)).toBe(7000);
    expect(retryAfterMs("45", now)).toBe(45_000);
    expect(retryAfterMs("0", now)).toBe(0);
    expect(retryAfterMs("Tue, 01 Dec 2026 12:00:20 GMT", now)).toBe(20_000);
    expect(retryAfterMs("Tue, 01 Dec 2026 11:00:00 GMT", now)).toBe(0); // already past
    expect(retryAfterMs(null, now)).toBe(2000);
    expect(retryAfterMs("soon", now)).toBe(2000);
  });
  it("gives up rather than wait more than a minute", () => {
    expect(retryAfterMs("60", now)).toBe(60_000);
    expect(retryAfterMs("61", now)).toBeNull();
    expect(retryAfterMs("Tue, 01 Dec 2026 12:05:00 GMT", now)).toBeNull();
  });

  it("waits the full time after a 429, then sends once more", async () => {
    const c = client([answer(429, "", { "retry-after": "45" }), answer(200, "{}")]);
    expect(await c.postBundle(BUNDLE)).toEqual({ ok: true, status: 200, detail: "Accepted by the server." });
    expect(c.slept).toEqual([45_000]);
    expect(c.calls).toHaveLength(2);
  });
  it("stops after a second 429, and at once when asked to wait more than a minute", async () => {
    const twice = client([answer(429, "", { "retry-after": "1" })]);
    expect(await twice.postBundle(BUNDLE)).toMatchObject({ ok: false, status: 429, detail: expect.stringMatching(/slow down twice/) });
    expect(twice.calls).toHaveLength(2);
    const long = client([answer(429, "", { "retry-after": "600" })]);
    expect(await long.postBundle(BUNDLE)).toMatchObject({ ok: false, status: 429, detail: expect.stringMatching(/more than a minute/) });
    expect(long.calls).toHaveLength(1);
    expect(long.slept).toEqual([]);
  });
});

describe("a server error (502, 503, 504)", () => {
  it("never repeats a FHIR create: it could store the findings twice", async () => {
    for (const status of [502, 503, 504]) {
      const c = client([answer(status, "upstream error"), answer(200, "{}")]);
      expect(await c.postBundle(BUNDLE)).toEqual({ ok: false, status, detail: "upstream error" });
      expect(c.calls).toHaveLength(1);
      expect(c.slept).toEqual([]);
    }
  });
  it("says the study is not on the server when the list of series comes back empty, and stops there", async () => {
    // The hackathon server answers an unknown (or already deleted) study with 200 and [].
    const c = client([answer(200, "[]")]);
    expect(await c.readBack({ studyUid: "1.2.3", srSeriesUid: "1.2.4", srSopUid: "1.2.5", trackingUid: "1.2.6" })).toMatchObject({ ok: false, dicom: [], detail: "The server does not hold this study (it is deleted every night)." });
    expect(c.calls).toHaveLength(1);
  });
  it("is tried three times in all for a read, backing off in between", async () => {
    const ok = client([answer(503), answer(502), answer(200, JSON.stringify([{ "00080060": { Value: ["MR"] }, "00201209": { Value: [152] } }]))]);
    expect(await ok.readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null })).toMatchObject({ ok: true, dicom: [{ modality: "MR", instances: 152 }] });
    expect(ok.calls).toHaveLength(3);
    expect(ok.slept).toEqual([1000, 3000]);
    const down = client([answer(503)]);
    expect(await down.readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null })).toMatchObject({ ok: false, detail: "The server answered 503." });
    expect(down.calls).toHaveLength(3);
  });
  it("is not retried after 403, 404 or 413", async () => {
    for (const status of [403, 404, 413]) {
      const c = client([answer(status)]);
      await c.readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null });
      expect(c.calls, String(status)).toHaveLength(1);
    }
  });
});

describe("a send with no answer", () => {
  it("is reported, not thrown, and says truthfully what is known", async () => {
    const unreachable = await client([refusedConnection()]).postBundle(BUNDLE);
    expect(unreachable).toEqual({ ok: false, status: 0, detail: "The server could not be reached. Nothing was sent." });
    const late = await client([timeout()]).postBundle(BUNDLE);
    expect(late).toMatchObject({ ok: false, status: 0, unknown: true });
    expect(late.detail).toMatch(/did not answer in time\. Whether it was stored is not known: read back before sending again\./);
    const broken = await client([reset()]).postBundle(BUNDLE);
    expect(broken).toMatchObject({ ok: false, unknown: true, detail: expect.stringMatching(/not known: read back/) });
  });
  it("is not sent again by itself after a timeout", async () => {
    const c = client([timeout(), answer(200, "{}")]);
    await c.postBundle(BUNDLE);
    expect(c.calls).toHaveLength(1);
  });
  it("leaves a read-back saying the server could not be reached", async () => {
    expect(await client([timeout()]).readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null })).toMatchObject({ ok: false, detail: "The server could not be reached." });
  });
  it("sends nothing without a key", async () => {
    const calls: string[] = [];
    const c = siimClient({ key: () => null, now: () => 0, sleep: async () => {}, fetch: async (url) => { calls.push(url); return answer(200); } });
    expect(await c.postBundle(BUNDLE)).toEqual({ ok: false, status: 0, detail: "No key on this computer." });
    expect(await c.checkServer()).toMatchObject({ ok: false, status: 0 });
    expect((await c.readBack({ studyUid: "1.2.3", srSeriesUid: null, srSopUid: null, trackingUid: null })).ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("what the client refuses to do with the key", () => {
  it("asks the server not to redirect: a redirect would carry the key header to another host", async () => {
    let seen: RequestInit | null = null;
    const c = siimClient({ key: () => "test-key", now: () => 0, sleep: async () => {}, fetch: async (_url, init) => { seen = init; return answer(200, "{}"); } });
    await c.ask("https://hackathon.siim.org/fhir-r4/metadata", { method: "GET", headers: {} }, { timeoutMs: 1000, again: false });
    expect(seen!.redirect).toBe("error");
  });
  it("does not read an answer larger than any study it handles", async () => {
    const c = client([answer(200, "x", { "content-length": String(300 * 1024 * 1024) })]);
    const a = await c.ask("https://hackathon.siim.org/dicomweb/studies", { method: "GET", headers: {} }, { timeoutMs: 1000, again: false });
    expect(a.ok).toBe(false);
    expect(a.failed).toBeTruthy();
  });
  it("makes no request at all on the public copy, even for another archive with its own login", async () => {
    process.env.LESIONLEDGER_PUBLIC = "1";
    try {
      const c = client([answer(200, "[]")]);
      const a = await c.ask("http://localhost:8042/dicom-web/studies", { method: "GET", headers: {} }, { timeoutMs: 1000, again: false, auth: { authorization: "Basic eA==" } });
      expect(a).toMatchObject({ ok: false, failed: "unreachable" });
      expect(c.calls).toHaveLength(0);
    } finally { delete process.env.LESIONLEDGER_PUBLIC; }
  });
});

describe("what a DICOM upload's answer says was stored", () => {
  const stored = (n: number) => ({ "00081199": { vr: "SQ", Value: Array.from({ length: n }, () => ({})) } });
  const failed = (n: number) => ({ "00081198": { vr: "SQ", Value: Array.from({ length: n }, () => ({ "00081197": { vr: "US", Value: [272] } })) } });
  it("is counted from the two lists in the answer", () => {
    expect(stowCounts(JSON.stringify(stored(152)))).toEqual({ stored: 152, failed: 0 });
    expect(stowCounts(JSON.stringify({ ...stored(150), ...failed(2) }))).toEqual({ stored: 150, failed: 2 });
    expect(stowCounts(JSON.stringify({ "00081199": { vr: "SQ" }, ...failed(3) }))).toEqual({ stored: 0, failed: 3 });
    expect(stowCounts(JSON.stringify([{ ...stored(1), ...failed(1) }]))).toEqual({ stored: 1, failed: 1 });
  });
  it("is unknown when the answer does not say", () => {
    for (const text of ["", "<html>", "null", "{}", "7"]) expect(stowCounts(text), text).toEqual({ stored: null, failed: null });
  });
  it("is not called sent when the server refused part of it, whatever the status", () => {
    const partly = stowResult({ status: 200, ok: true, text: JSON.stringify({ ...stored(150), ...failed(2) }) }, 152);
    expect(partly).toEqual({ ok: false, partial: true, status: 200, stored: 150, failed: 2, detail: "The server stored 150 of 152 files and refused 2. Read back to see what it holds." });
    expect(stowResult({ status: 202, ok: true, text: "" }, 152)).toMatchObject({ ok: false, partial: true, status: 202, detail: expect.stringMatching(/only part of this scan \(202\)/) });
    expect(stowResult({ status: 200, ok: true, text: JSON.stringify({ "00081199": { vr: "SQ" }, ...failed(152) }) }, 152)).toMatchObject({ ok: false, detail: "The server refused all 152 files." });
    expect(stowResult({ status: 200, ok: true, text: JSON.stringify(stored(152)) }, 152)).toEqual({ ok: true, status: 200, stored: 152, failed: 0, detail: "Accepted by the server." });
    expect(stowResult({ status: 200, ok: true, text: "" }, 152)).toMatchObject({ ok: true, detail: "Accepted by the server." });
    expect(stowResult({ status: 200, ok: true, text: JSON.stringify(stored(150)) }, 152)).toMatchObject({ ok: true, detail: expect.stringMatching(/150 of 152 files as stored: read back/) });
    expect(stowResult({ status: 409, ok: false, text: "conflict" }, 152)).toEqual({ ok: false, status: 409, detail: "conflict" });
    expect(stowResult({ status: 0, ok: false, text: "", failed: "timeout" }, 152)).toMatchObject({ ok: false, unknown: true });
  });
  it("rejects a scan that is not named plainly, before anything is read or sent", async () => {
    const c = client([answer(200, "{}")]);
    for (const [patient, tp] of [["../../etc", "01"], ["BMETS0105", "1"], [123, "01"], [["BMETS0105"], "01"], ["BMETS0105", 1]] as [string, string][]) {
      expect(await c.stowScan(patient, tp)).toEqual({ ok: false, status: 400, detail: "Unknown scan.", files: 0 });
    }
    expect(c.calls).toEqual([]);
  });
});
