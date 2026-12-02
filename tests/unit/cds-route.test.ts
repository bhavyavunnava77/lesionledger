import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";
import { MAX_DRAFT } from "@/lib/domain/cds";

// The sign-off service as a reporting system calls it, over one patient held in memory:
// three studies, L17 first outlined on the second.

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: 0.02, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 12, 40], centroid_mm: [0, 0, 0], axial_slice: 95, side: "right", ...extra });
const scan = (tp: string, f: number, m: number): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: m, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 1.5, 0), scan("02", 3, 7), scan("03", 3, 12)],
  tracks: [{ id: 17, scans: { "02": entry(3.8), "03": entry(3.9) }, cavity_at: {} }, { id: 2, scans: { "01": entry(28), "02": entry(3.2), "03": entry(3.1) }, cavity_at: {} }],
};
const UID = { "01": "1.2.840.1", "02": "1.2.840.2", "03": "1.2.840.3" };
vi.mock("@/lib/server/cases", () => ({
  caseIndex: async () => ({ ucsd: [{ id: "TEST" }], yale: [] }),
  standardsFor: async () => ({ scans: Object.entries(UID).map(([tp, study_uid]) => ({ tp, study_uid })), lesions: [] }),
  followUpCase: async () => CASE,
}));

const ENV = ["LESIONLEDGER_BASE_URL", "LESIONLEDGER_ALLOWED_HOSTS"] as const;
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
beforeEach(() => { for (const k of ENV) delete process.env[k]; });
afterEach(() => { for (const k of ENV) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; } });

// The framework hands the route a URL built from where the server listens, whatever address the caller used.
const LISTENS = "http://localhost:3000";
async function call(body: unknown, headers: Record<string, string> = {}, raw?: BodyInit) {
  const { POST } = await import("@/app/cds-services/[id]/route");
  const req = new Request(`${LISTENS}/cds-services/lesionledger-signoff`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw ?? JSON.stringify(body) });
  return POST(req, { params: Promise.resolve({ id: "lesionledger-signoff" }) });
}
const hook = (context: Record<string, unknown>) => ({ hook: "report-sign", hookInstance: "0b5e4c1e-6f0e-4d0a-9a57-3a8f4f3f9f10", context });
const DRAFT = "Marked decrease in metastatic burden.";

describe("the sign-off service's answers", () => {
  it("gives a card for the change the draft leaves out, by study UID alone", async () => {
    const res = await call(hook({ studyInstanceUid: UID["02"], draftImpression: DRAFT }), { host: "localhost:3000" });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const { cards } = await res.json();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ indicator: "warning", summary: "L17 (first outlined on this scan, 3.8 mm, right, image 96) is not in the draft" });
  });

  it("gives no cards, and no error, for a patient's first study: there is nothing to compare", async () => {
    const res = await call(hook({ studyInstanceUid: UID["01"], draftImpression: DRAFT }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cards: [] });
    // The same with the prior left out as null, as some clients send it.
    expect(await (await call(hook({ studyInstanceUid: UID["01"], priorStudyInstanceUid: null, draftImpression: DRAFT }))).json()).toEqual({ cards: [] });
  });

  it("gives no cards for a study it does not hold", async () => {
    const res = await call(hook({ studyInstanceUid: "1.2.3.4", draftImpression: "Stable." }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cards: [] });
  });

  it("still refuses a prior the caller named that is not an earlier study of the patient", async () => {
    for (const priorStudyInstanceUid of [UID["03"], UID["02"], "9.9.9"]) {
      const res = await call(hook({ studyInstanceUid: UID["02"], priorStudyInstanceUid, draftImpression: DRAFT }));
      expect(res.status, priorStudyInstanceUid).toBe(400);
      expect((await res.json()).error).toMatch(/not an earlier study of the same patient/);
    }
    expect((await call(hook({ studyInstanceUid: UID["03"], priorStudyInstanceUid: UID["01"], draftImpression: DRAFT }))).status).toBe(200);
  });

  it("answers 400 to what is not a hook call, and to a draft longer than an impression", async () => {
    for (const raw of ["null", "[]", "7", "{nope", ""]) expect((await call(null, {}, raw)).status, raw).toBe(400);
    expect((await call({ hook: "order-sign", hookInstance: "x", context: {} })).status).toBe(400);
    expect((await call(hook({ studyInstanceUid: 5, draftImpression: DRAFT }))).status).toBe(400);
    expect((await call({ hook: "report-sign", hookInstance: "x", context: "text" })).status).toBe(400);
    const long = await call(hook({ studyInstanceUid: UID["02"], draftImpression: "x".repeat(MAX_DRAFT + 1) }));
    expect(long.status).toBe(400);
    expect((await long.json()).error).toMatch(/too long/);
  });

  it("answers 413 to a body over its ceiling without reading it to the end, and quickly to a draft built to be slow", async () => {
    expect((await call(null, { "content-length": "900000000" }, "{}")).status).toBe(413);
    expect((await call(hook({ studyInstanceUid: UID["02"], draftImpression: "x", pad: "y".repeat(70_000) }))).status).toBe(413);
    // The longest draft allowed, in the shape that used to take seconds for every call.
    const t = performance.now();
    const res = await call(hook({ studyInstanceUid: UID["02"], draftImpression: ".".repeat(MAX_DRAFT - 1) + "x" }));
    expect(res.status).toBe(200);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("the links in the cards", () => {
  const links = async (headers: Record<string, string>) => {
    const { cards } = await (await call(hook({ studyInstanceUid: UID["02"], draftImpression: DRAFT }), headers)).json();
    return { link: cards[0].links[0].url as string, source: cards[0].source.url as string };
  };
  it("use the configured public address when there is one", async () => {
    process.env.LESIONLEDGER_BASE_URL = "https://ledger.example.org/";
    expect(await links({ host: "internal-alb:80" })).toEqual({ link: "https://ledger.example.org/case/TEST?scans=01-02&lesion=17", source: "https://ledger.example.org/" });
  });
  it("use the address the caller reached the server at, when it is on the list", async () => {
    process.env.LESIONLEDGER_ALLOWED_HOSTS = "d111.cloudfront.net, 192.168.1.20:3130";
    expect((await links({ host: "d111.cloudfront.net", "x-forwarded-proto": "https" })).link).toBe("https://d111.cloudfront.net/case/TEST?scans=01-02&lesion=17");
    expect((await links({ host: "192.168.1.20:3130" })).link).toBe("http://192.168.1.20:3130/case/TEST?scans=01-02&lesion=17");
    expect((await links({ host: "localhost:3130" })).link).toBe("http://localhost:3130/case/TEST?scans=01-02&lesion=17");
  });
  it("never put an unlisted Host header into a link", async () => {
    expect((await links({ host: "evil.example", "x-forwarded-proto": "https" })).link).toBe(`${LISTENS}/case/TEST?scans=01-02&lesion=17`);
  });
});
