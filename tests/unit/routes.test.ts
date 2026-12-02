import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOST_MESSAGE } from "@/lib/server/origin";

// The routes that spend, save or read a private account, called as a client would call them.
// Every request here is one the route must turn away before it does anything: no model, no
// hackathon server, no AWS and no file is touched. The stand-ins below make that certain:
// a test that got through would fail on them, not reach a real service.

const outside = vi.hoisted(() => ({ model: 0, aws: 0, siim: 0 }));
vi.mock("@/lib/server/ai", async (real) => ({ ...(await real<typeof import("@/lib/server/ai")>()), structuredCall: async () => { outside.model++; throw new Error("a test reached the model"); } }));
vi.mock("node:child_process", () => ({ execFile: () => { outside.aws++; throw new Error("a test reached the AWS command-line tool"); } }));

const ENV = ["LESIONLEDGER_PUBLIC", "SIIM_API_KEY", "LESIONLEDGER_SAVE_CORRECTIONS", "LESIONLEDGER_CORRECTIONS_TO_S3", "ANTHROPIC_API_KEY", "LESIONLEDGER_AI_PROVIDER", "LESIONLEDGER_ALLOWED_HOSTS"] as const;
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  outside.model = outside.aws = outside.siim = 0;
  globalThis.fetch = (async () => { outside.siim++; throw new Error("a test reached the network"); }) as typeof fetch;
});
afterEach(() => {
  for (const k of ENV) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  globalThis.fetch = realFetch;
  expect(outside).toEqual({ model: 0, aws: 0, siim: 0 });
});

const HERE = "localhost:3130";
/** A request as this app's own page at `host` would send it. */
function ask(path: string, o: { host?: string; method?: string; body?: BodyInit; type?: string | null; site?: string | null; origin?: string | null; headers?: Record<string, string> } = {}) {
  const host = o.host ?? HERE, method = o.method ?? "POST";
  const headers: Record<string, string> = { host, ...o.headers };
  const site = o.site === undefined ? "same-origin" : o.site;
  if (site) headers["sec-fetch-site"] = site;
  const origin = o.origin === undefined ? (method === "GET" ? null : `http://${host}`) : o.origin;
  if (origin) headers.origin = origin;
  const type = o.type === undefined ? (method === "GET" ? null : "application/json") : o.type;
  if (type) headers["content-type"] = type;
  return new Request(`http://${HERE}${path}`, { method, headers, body: method === "GET" ? undefined : o.body ?? "{}" });
}
const json = (v: unknown) => JSON.stringify(v);
const WRONG_SHAPES = ["null", "[]", "7", '"text"', "{nope"];
const LAN = "192.168.1.20:3130", REBOUND = "evil.example:3130";

describe("POST /api/ask", () => {
  const load = async () => (await import("@/app/api/ask/route")).POST;
  it("answers 400 to a body that is not a JSON object, 413 to one that is too large", async () => {
    const POST = await load();
    for (const body of WRONG_SHAPES) expect((await POST(ask("/api/ask", { body }))).status, body).toBe(400);
    expect((await POST(ask("/api/ask", { body: json({ question: "x".repeat(9000) }) }))).status).toBe(413);
    expect((await POST(ask("/api/ask", { headers: { "content-length": "999999999" } }))).status).toBe(413);
  });
  it("refuses another site and a plain form post", async () => {
    const POST = await load();
    expect((await POST(ask("/api/ask", { site: "cross-site", origin: "https://example.org" }))).status).toBe(403);
    expect((await POST(ask("/api/ask", { type: "text/plain" }))).status).toBe(403);
  });
  it("answers the ready-made examples anywhere the page is open, but a question of one's own only on a listed address", async () => {
    process.env.LESIONLEDGER_AI_PROVIDER = "anthropic";
    process.env.ANTHROPIC_API_KEY = "not-a-key";
    const POST = await load();
    const example = await POST(ask("/api/ask", { host: LAN, body: json({ example: 0 }) }));
    expect(example.status).toBe(200);
    expect(await example.json()).toMatchObject({ status: "ok", via: "example" });
    for (const host of [LAN, REBOUND]) {
      const own = await POST(ask("/api/ask", { host, body: json({ question: "How many lesions came back?" }) }));
      expect(own.status).toBe(403);
      expect(await own.json()).toEqual({ status: "error", message: HOST_MESSAGE });
    }
    // A question field of the wrong type is no question.
    expect((await POST(ask("/api/ask", { body: json({ question: { a: 1 } }) }))).status).toBe(400);
    expect((await POST(ask("/api/ask", { body: json({ example: "0" }) }))).status).toBe(400);
  });
  it("says so when no model is connected", async () => {
    process.env.LESIONLEDGER_AI_PROVIDER = "none";
    expect((await (await load())(ask("/api/ask", { body: json({ question: "How many lesions came back?" }) }))).status).toBe(503);
  });
});

describe("POST /api/link", () => {
  const load = async () => (await import("@/app/api/link/route")).POST;
  beforeEach(() => { process.env.LESIONLEDGER_AI_PROVIDER = "anthropic"; process.env.ANTHROPIC_API_KEY = "not-a-key"; });
  it("answers 400 to a body of the wrong shape or with fields of the wrong type", async () => {
    const POST = await load();
    for (const body of WRONG_SHAPES) expect((await POST(ask("/api/link", { body }))).status, body).toBe(400);
    for (const body of [{}, { case: 105, prior: "01", current: "02", draft: "x" }, { case: "BMETS0105", prior: 1, current: 2, draft: "x" }, { case: "BMETS0105", prior: "01", current: "02", draft: ["x"] }, { case: "../x", prior: "01", current: "02", draft: "x" }, { case: "BMETS0105", prior: "01", current: "02", draft: "  " }]) {
      expect((await POST(ask("/api/link", { body: json(body) }))).status, json(body)).toBe(400);
    }
  });
  it("answers 413 to a draft that is too long, declared or not", async () => {
    const POST = await load();
    expect((await POST(ask("/api/link", { body: json({ case: "BMETS0105", prior: "01", current: "02", draft: "x".repeat(70_000) }) }))).status).toBe(413);
    expect((await POST(ask("/api/link", { body: json({ case: "BMETS0105", prior: "01", current: "02", draft: "x".repeat(20_001) }) }))).status).toBe(413);
  });
  it("refuses another site, a network address that is not listed, and a rebound name", async () => {
    const POST = await load();
    expect((await POST(ask("/api/link", { site: "cross-site", origin: "https://example.org" }))).status).toBe(403);
    expect((await POST(ask("/api/link", { site: null, origin: null }))).status).toBe(403);
    for (const host of [LAN, REBOUND]) {
      const res = await POST(ask("/api/link", { host, body: json({ case: "BMETS0105", prior: "01", current: "02", draft: "A 4 mm focus." }) }));
      expect(res.status).toBe(403);
      expect((await res.json()).message).toBe(HOST_MESSAGE);
    }
  });
  it("is unavailable on the public copy, whatever key is in its environment", async () => {
    process.env.LESIONLEDGER_PUBLIC = "1";
    expect((await (await load())(ask("/api/link", { body: json({ case: "BMETS0105", prior: "01", current: "02", draft: "A 4 mm focus." }) }))).status).toBe(503);
  });
});

describe("/api/siim", () => {
  const load = async () => import("@/app/api/siim/route");
  beforeEach(() => { process.env.SIIM_API_KEY = "not-a-key"; });
  it("answers 400 to a body of the wrong shape, and to a scan that is not named in plain text", async () => {
    const { POST } = await load();
    for (const body of WRONG_SHAPES) expect((await POST(ask("/api/siim", { body }))).status, body).toBe(400);
    for (const body of [{ kind: "dicom", patient: 123, tp: 12 }, { kind: "dicom", patient: ["BMETS0105"], tp: "01" }, { kind: "readback", patient: ["a"], tp: "01" }, { kind: "readback", patient: "BMETS0105", tp: 1 }, { kind: "dicom", patient: "../../x", tp: "01" }, { kind: "fhir", bundle: null }, { kind: "fhir", bundle: "text" }, { kind: 5 }, {}]) {
      const res = await POST(ask("/api/siim", { body: json(body) }));
      expect(res.status, json(body)).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false });
    }
  });
  it("answers 413 to a body over its ceiling", async () => {
    const { POST } = await load();
    expect((await POST(ask("/api/siim", { body: json({ kind: "fhir", bundle: { pad: "x".repeat(2_000_100) } }) }))).status).toBe(413);
  });
  it("refuses to send for another site, an unlisted network address or a rebound name, and says how to list one", async () => {
    const { POST } = await load();
    expect((await POST(ask("/api/siim", { site: "cross-site", origin: "https://example.org" }))).status).toBe(403);
    expect((await POST(ask("/api/siim", { type: "text/plain" }))).status).toBe(403);
    for (const host of [LAN, REBOUND]) {
      const res = await POST(ask("/api/siim", { host, body: json({ kind: "dicom", patient: "BMETS0105", tp: "02" }) }));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ ok: false, status: 403, detail: HOST_MESSAGE });
    }
    process.env.LESIONLEDGER_ALLOWED_HOSTS = LAN;
    // Listed: the request is now read (and this one is turned away for its content, not its address).
    expect((await POST(ask("/api/siim", { host: LAN, body: json({ kind: "nothing" }) }))).status).toBe(400);
  });
  it("makes the key check only for this app's own page on a listed address", async () => {
    const { GET } = await load();
    expect(await (await GET(ask("/api/siim", { method: "GET" }))).json()).toEqual({ connected: true });
    const cross = await GET(ask("/api/siim?check=1", { method: "GET", site: "cross-site" }));
    expect(cross.status).toBe(403);
    for (const host of [LAN, REBOUND]) {
      const res = await GET(ask("/api/siim?check=1", { method: "GET", host }));
      expect(res.status).toBe(403);
      expect((await res.json()).check).toEqual({ ok: false, status: 403, detail: HOST_MESSAGE });
    }
  });
  it("has nothing to send with on a copy without the key", async () => {
    delete process.env.SIIM_API_KEY;
    const { GET, POST } = await load();
    expect((await POST(ask("/api/siim", { body: json({ kind: "dicom", patient: "BMETS0105", tp: "02" }) }))).status).toBe(503);
    expect(await (await GET(ask("/api/siim?check=1", { method: "GET" }))).json()).toEqual({ connected: false, check: null });
  });
});

describe("POST /api/corrections", () => {
  const load = async () => (await import("@/app/api/corrections/route")).POST;
  const form = (record: string, mask: Uint8Array = new Uint8Array([31, 139, 8, 0])) => { const f = new FormData(); f.set("record", record); f.set("mask", new Blob([mask.slice()]), "mask.gz"); return f; };
  const save = (o: Parameters<typeof ask>[1]) => ask("/api/corrections", { type: null, ...o });
  beforeEach(() => { process.env.LESIONLEDGER_SAVE_CORRECTIONS = "1"; });
  it("is off unless switched on, and always off on the public copy", async () => {
    const POST = await load();
    delete process.env.LESIONLEDGER_SAVE_CORRECTIONS;
    expect((await POST(save({ body: form("{}") }))).status).toBe(503);
    process.env.LESIONLEDGER_SAVE_CORRECTIONS = "1";
    process.env.LESIONLEDGER_PUBLIC = "1";
    expect((await POST(save({ body: form("{}") }))).status).toBe(503);
  });
  it("refuses another site, an unlisted network address and a rebound name", async () => {
    const POST = await load();
    expect((await POST(save({ site: "cross-site", origin: "https://example.org", body: form("{}") }))).status).toBe(403);
    for (const host of [LAN, REBOUND]) {
      const res = await POST(save({ host, body: form("{}") }));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ ok: false, detail: HOST_MESSAGE });
    }
  });
  it("answers 413 to a body over the size of a mask and its record, read or declared", async () => {
    const POST = await load();
    expect((await POST(save({ body: form("{}"), headers: { "content-length": "50000000" } }))).status).toBe(413);
    // The same form as bytes, with no length declared: it is cut off while being read.
    const sent = new Response(form("{}", new Uint8Array(3_200_000)));
    const bytes = new Uint8Array(await sent.arrayBuffer());
    const pieces = new ReadableStream<Uint8Array>({ start(c) { for (let at = 0; at < bytes.length; at += 65_536) c.enqueue(bytes.subarray(at, at + 65_536)); c.close(); } });
    const streamed = new Request(`http://${HERE}/api/corrections`, { method: "POST", body: pieces, duplex: "half", headers: { host: HERE, origin: `http://${HERE}`, "sec-fetch-site": "same-origin", "content-type": sent.headers.get("content-type")! } } as RequestInit);
    expect((await POST(streamed)).status).toBe(413);
    // And a real save's size still gets through the ceiling: a 3 MB mask is read, then judged on its content.
    const full = await POST(save({ body: form(json({ record: "outline correction", patient: "NOSUCHPATIENT", scan: 2 }), new Uint8Array(3_000_000)) }));
    expect(full.status).toBe(404);
  });
  it("answers 400 to what is not a form, and to a record of the wrong shape or naming no scan", async () => {
    const POST = await load();
    expect((await POST(save({ type: "application/json", body: "{}" }))).status).toBe(400);
    for (const record of ["null", "[1]", "7", "{nope", "{}", json({ record: "outline correction", patient: 105, scan: "02" }), json({ record: "outline correction", patient: "BMETS0105", scan: { tp: 2 } }), json({ record: "outline correction", patient: "../x", scan: 2 }), json({ record: "something else", patient: "BMETS0105", scan: 2 })]) {
      const res = await POST(save({ body: form(record) }));
      expect(res.status, record).toBe(400);
      expect((await res.json()).ok).toBe(false);
    }
  });
});

describe("GET /api/aws", () => {
  const load = async () => (await import("@/app/api/aws/route")).GET;
  it("tells the public copy's visitors it has no AWS sign-in, and asks AWS nothing", async () => {
    process.env.LESIONLEDGER_PUBLIC = "1";
    const res = await (await load())(ask("/api/aws", { method: "GET", host: "d111.cloudfront.net" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connected: false, why: "This public copy has no AWS sign-in, by design.", sendsCorrections: false });
  });
  it("refuses another site, an unlisted network address and a rebound name, in a shape the Models page can show", async () => {
    const GET = await load();
    const cross = await GET(ask("/api/aws", { method: "GET", site: "cross-site" }));
    expect(cross.status).toBe(403);
    expect(await cross.json()).toMatchObject({ connected: false, why: expect.stringMatching(/Models page/) });
    for (const host of [LAN, REBOUND]) {
      const res = await GET(ask("/api/aws", { method: "GET", host }));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ connected: false, why: HOST_MESSAGE, sendsCorrections: false });
    }
  });
});
