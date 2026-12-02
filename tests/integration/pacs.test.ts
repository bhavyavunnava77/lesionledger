import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

// The archive round trip over real HTTP, with no network and no patient data: a small DICOMweb
// archive runs in this process (QIDO-RS, WADO-RS, STOW-RS, multipart both ways), and the app's
// own client (src/lib/server/pacs.ts) queries it, stores to it, retrieves from it and verifies.
// It is a stand-in for the archive, not Orthanc: a "DICOM file" here is its DICOM JSON as bytes,
// which is all the archive needs to index it. What is under test is our side of the wire and
// every failure the panel has to report truthfully.

const STUDY = "1.2.3.100", MR = "1.2.3.200", SEG = "1.2.3.300", SR = "1.2.3.400", SEG_SOP = "1.2.3.301", SR_SOP = "1.2.3.401";
const IMAGES = ["1.2.3.201", "1.2.3.202", "1.2.3.203"];
const v = (x: unknown, vr = "UI") => ({ vr, Value: [x] });
const sq = (...items: object[]) => ({ vr: "SQ", Value: items });
const code = (c: string) => sq({ "00080100": v(c, "SH") });
const base = (series: string, sop: string, modality: string) => ({ "0020000D": v(STUDY), "0020000E": v(series), "00080018": v(sop), "00080060": v(modality, "CS"), "00100020": v("TEST", "LO") });
const image = (sop: string) => ({ ...base(MR, sop, "MR"), pixels: sop.repeat(40) });
const segmentation = (sources = IMAGES) => ({
  ...base(SEG, SEG_SOP, "SEG"), "00280008": v(4, "IS"), "00620002": sq({}, {}),
  "00081115": sq({ "0020000E": v(MR), "0008114A": sq(...sources.map((u) => ({ "00081155": v(u) }))) }),
});
const group = (label: string, uid: string, mm: number, segment: number) => ({
  "0040A043": code("125007"), "0040A730": sq(
    { "0040A043": code("112039"), "0040A160": v(label, "UT") },
    { "0040A043": code("112040"), "0040A124": v(uid) },
    { "0040A043": code("103339001"), "0040A300": sq({ "0040A30A": v(mm, "DS") }) },
    { "0040A043": code("121191"), "00081199": sq({ "00081155": v(SEG_SOP), "0062000B": v(segment, "US") }) },
    { "0040A043": code("121232"), "0040A124": v(MR) },
  ),
});
const report = (first = "1.2.3.9.1") => ({
  ...base(SR, SR_SOP, "SR"),
  "0040A375": sq({ "0020000D": v(STUDY), "00081115": sq({ "0020000E": v(SEG), "00081199": sq({ "00081155": v(SEG_SOP) }) }) }),
  "0040A730": sq({ "0040A043": code("126010"), "0040A730": sq(group("L1", first, 12.5, 1), group("L2", "1.2.3.9.2", 3.8, 2)) }),
});
const bytes = (o: object) => Buffer.from(JSON.stringify(o));

/** A DICOMweb archive in memory. `tamper` changes what it returns for one instance; `fail` makes every answer that status. */
function fakeArchive() {
  const held = new Map<string, Buffer>();
  const state = { tamper: null as string | null, fail: 0, requests: [] as string[] };
  const meta = (b: Buffer) => JSON.parse(b.toString()) as Record<string, { Value: unknown[] }>;
  const uid = (b: Buffer, t: string) => String(meta(b)[t].Value[0]);
  const body = (req: IncomingMessage) => new Promise<Buffer>((done) => { const c: Buffer[] = []; req.on("data", (d: Buffer) => c.push(d)); req.on("end", () => done(Buffer.concat(c))); });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    state.requests.push(`${req.method} ${url.pathname}`);
    const json = (status: number, o: unknown) => { res.writeHead(status, { "content-type": "application/dicom+json" }); res.end(JSON.stringify(o)); };
    if (state.fail) { await body(req); res.writeHead(state.fail, { "content-type": "text/plain" }); res.end("the archive is unwell"); return; }
    const all = [...held.values()];
    const at = url.pathname.split("/").filter(Boolean); // studies, <study>, series, <series>, instances, <sop>, metadata
    if (req.method === "POST" && url.pathname === "/studies") {
      const raw = await body(req), boundary = /boundary=([^;]+)/.exec(req.headers["content-type"] ?? "")![1];
      const stored: object[] = [];
      for (const piece of raw.toString("latin1").split(`--${boundary}`).slice(1, -1)) {
        const file = Buffer.from(piece.slice(piece.indexOf("\r\n\r\n") + 4, -2), "latin1");
        held.set(uid(file, "00080018"), file);
        stored.push({ "00081155": v(uid(file, "00080018")) });
      }
      return json(200, { "00081199": { vr: "SQ", Value: stored } });
    }
    if (req.method !== "GET" || at[0] !== "studies") { res.writeHead(404); res.end(); return; }
    const inStudy = all.filter((f) => !at[1] || uid(f, "0020000D") === at[1]);
    const inSeries = inStudy.filter((f) => !at[3] || uid(f, "0020000E") === at[3]);
    if (at.length === 1) {
      const mine = all.filter((f) => !url.searchParams.get("PatientID") || uid(f, "00100020") === url.searchParams.get("PatientID"));
      const studies = [...new Set(mine.map((f) => uid(f, "0020000D")))];
      return json(200, studies.map((s) => { const fs = mine.filter((f) => uid(f, "0020000D") === s); return { "0020000D": v(s), "00080061": { vr: "CS", Value: [...new Set(fs.map((f) => uid(f, "00080060")))] }, "00201206": v(new Set(fs.map((f) => uid(f, "0020000E"))).size, "IS"), "00201208": v(fs.length, "IS") }; }));
    }
    if (at.length === 3 && at[2] === "series") return json(200, [...new Set(inStudy.map((f) => uid(f, "0020000E")))].map((s) => { const fs = inStudy.filter((f) => uid(f, "0020000E") === s); return { "0020000E": v(s), "00080060": v(uid(fs[0], "00080060"), "CS"), "00201209": v(fs.length, "IS") }; }));
    if (at.length === 5 && at[4] === "instances") return json(200, inSeries.map((f) => ({ "00080018": v(uid(f, "00080018")) })));
    const wanted = at[5] ? inSeries.filter((f) => uid(f, "00080018") === at[5]) : inSeries;
    if (at[6] === "metadata") return wanted.length ? json(200, wanted.map(meta)) : json(404, []);
    if (!wanted.length) { res.writeHead(404); res.end(); return; }
    const boundary = "archive-boundary";
    res.writeHead(200, { "content-type": `multipart/related; type="application/dicom"; boundary=${boundary}` });
    res.end(Buffer.concat([...wanted.flatMap((f) => [Buffer.from(`--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`), state.tamper === uid(f, "00080018") ? Buffer.concat([f, Buffer.from(" ")]) : f, Buffer.from("\r\n")]), Buffer.from(`--${boundary}--`)]));
  });
  return { server, held, state };
}

let dir: string, server: Server, archive: ReturnType<typeof fakeArchive>;
const standards = {
  scans: [{ tp: "02", study_uid: STUDY, mr: { series_uid: MR, images: IMAGES.length, bytes: 1 }, seg: { file: "x", series_uid: SEG, sop_uid: SEG_SOP, segments: 2, bytes: 1 }, sr: { file: "x", series_uid: SR, sop_uid: SR_SOP, groups: 2, bytes: 1 } },
          { tp: "03", study_uid: "1.2.3.999", mr: { series_uid: "1.2.3.998", images: 1, bytes: 1 }, seg: null, sr: null }],
  lesions: [{ label: "L1", tracking_uid: "1.2.3.9.1", scans: { "02": { diameter_mm: 12.5, volume_ml: 1, side: "left", segment: 1 } } }, { label: "L2", tracking_uid: "1.2.3.9.2", scans: { "02": { diameter_mm: 3.8, volume_ml: 0.02, side: "right", segment: 2 } } }],
};
vi.mock("@/lib/server/cases", () => ({ get WEBDATA() { return dir; }, standardsFor: async (id: string) => (id === "TEST" ? standards : null) }));
const pacs = () => import("@/lib/server/pacs");

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "lesionledger-pacs-"));
  mkdirSync(path.join(dir, "dicom", "TEST", "02", "mr"), { recursive: true });
  IMAGES.forEach((u, i) => writeFileSync(path.join(dir, "dicom", "TEST", "02", "mr", `${i}.dcm`), bytes(image(u))));
  writeFileSync(path.join(dir, "dicom", "TEST", "02", "seg.dcm"), bytes(segmentation()));
  writeFileSync(path.join(dir, "dicom", "TEST", "02", "sr.dcm"), bytes(report()));
  archive = fakeArchive();
  server = archive.server;
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  process.env.LESIONLEDGER_DICOMWEB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  delete process.env.LESIONLEDGER_DICOMWEB_URL;
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

describe("the archive round trip, over HTTP", () => {
  it("uses the archive named in LESIONLEDGER_DICOMWEB_URL, with no hackathon key", async () => {
    const { archive: which, status } = await pacs();
    expect(which()).toMatchObject({ ready: true, why: null, name: expect.stringMatching(/^127\.0\.0\.1:\d+$/) });
    const s = await status();
    expect(s).toMatchObject({ ok: true, detail: "The archive answered the query." });
    expect(s.calls).toEqual([expect.objectContaining({ service: "QIDO-RS", request: "GET /studies?limit=1", status: 200 })]);
  });

  it("an archive that does not hold the examination: the query says so, and the outlines are not sent to it", async () => {
    const { look, send, retrieveSource, verify } = await pacs();
    expect(await look("TEST", "02")).toMatchObject({ ok: true, detail: "0 studies for TEST on the archive.", source: false, outlines: false, report: false, expectedImages: 3 });
    const refused = await send("TEST", "02", "derived");
    expect(refused).toMatchObject({ ok: false, needsSource: true });
    expect(refused.detail).toContain("holds 0 of the 3 images");
    expect(archive.held.size).toBe(0); // nothing was stored
    expect(await retrieveSource("TEST", "02")).toMatchObject({ ok: false, detail: "The archive does not hold this examination.", retrieved: 0 });
    expect(await verify("TEST", "02")).toMatchObject({ ok: false, detail: "The archive does not hold the outlines and the report of this scan." });
  });

  it("stores the examination, queries it, and retrieves every image byte-identical", async () => {
    const { send, look, retrieveSource } = await pacs();
    expect(await send("TEST", "02", "source")).toMatchObject({ ok: true, sent: 3, stored: 3, refused: 0, detail: "The archive stored 3 of 3 objects." });
    const q = await look("TEST", "02");
    expect(q).toMatchObject({ ok: true, detail: "1 study for TEST on the archive.", source: true, outlines: false, report: false });
    expect(q).toMatchObject({ studies: [{ uid: STUDY, modalities: ["MR"], series: 1, instances: 3, isThisScan: true }], series: [{ uid: MR, modality: "MR", instances: 3, what: "source images" }] });
    expect(await retrieveSource("TEST", "02")).toMatchObject({ ok: true, retrieved: 3, expected: 3, identical: 3, detail: "3 of 3 images retrieved; 3 byte-identical to the source files." });
  });

  it("sends the outlines and the report once the examination is there, and verifies them from what the archive returns", async () => {
    const { send, look, verify } = await pacs();
    const s = await send("TEST", "02", "derived");
    expect(s).toMatchObject({ ok: true, sent: 2, stored: 2, refused: 0 });
    expect(s.calls.map((c) => c.service)).toEqual(["QIDO-RS", "STOW-RS"]);
    expect(await look("TEST", "02")).toMatchObject({ source: true, outlines: true, report: true });
    const t = await verify("TEST", "02");
    expect(t.checks.map((c) => [c.name, c.ok])).toEqual([["Identifiers", true], ["Source images referenced", true], ["Segmentation data", true], ["Report content", true]]);
    expect(t).toMatchObject({ ok: true, lesions: 2 });
    expect(t.checks[1].detail).toContain("3 of them are on the archive");
    expect(t.checks[3].detail).toContain("2 of 2 lesions carry the same tracking identifier");
    // Verified by retrieving: metadata and the files themselves, each asked for on its own.
    expect(t.calls.filter((c) => c.service === "WADO-RS")).toHaveLength(4);
  });

  it("an archive that returns different bytes for the outlines fails the segmentation check, and only that one", async () => {
    const { verify } = await pacs();
    archive.state.tamper = SEG_SOP;
    const t = await verify("TEST", "02");
    archive.state.tamper = null;
    expect(t.ok).toBe(false);
    expect(t.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["Segmentation data"]);
    expect(t.checks[2].detail).toContain("different from the file that was sent");
  });

  it("a report on the archive whose tracking identifier is not the ledger's fails the report check", async () => {
    const { verify } = await pacs();
    const right = archive.held.get(SR_SOP)!;
    archive.held.set(SR_SOP, bytes(report("1.2.3.9.777")));
    const t = await verify("TEST", "02");
    archive.held.set(SR_SOP, right);
    expect(t.checks.find((c) => c.name === "Report content")).toMatchObject({ ok: false });
    expect(t.checks.find((c) => c.name === "Report content")!.detail).toContain("1 of 2 lesions");
  });

  it("outlines that name an image the archive does not hold fail the reference check", async () => {
    const { verify } = await pacs();
    const right = archive.held.get(SEG_SOP)!;
    archive.held.set(SEG_SOP, bytes(segmentation([...IMAGES, "1.2.3.299"])));
    const t = await verify("TEST", "02");
    archive.held.set(SEG_SOP, right);
    expect(t.checks.find((c) => c.name === "Source images referenced")).toMatchObject({ ok: false });
    expect(t.checks.find((c) => c.name === "Source images referenced")!.detail).toContain("name 4 source images in series ….2.3.200; 3 of them are on the archive");
  });

  it("an archive that answers with an error is reported as that error, never as stored", async () => {
    const { send, status, verify } = await pacs();
    archive.state.fail = 500;
    const before = archive.held.size;
    const s = await status(), sent = await send("TEST", "02", "source"), t = await verify("TEST", "02");
    archive.state.fail = 0;
    expect(s).toMatchObject({ ok: false, detail: "The archive answered 500." });
    expect(sent).toMatchObject({ ok: false, stored: null });
    expect(sent.detail).toBe("The archive answered 500. Nothing is known to be stored.");
    expect(t.ok).toBe(false);
    expect(archive.held.size).toBe(before);
  });

  it("a scan with no outline has nothing to send or verify, and an unknown scan is refused before any request", async () => {
    const { send, verify, look } = await pacs();
    const n = archive.state.requests.length;
    expect(await send("TEST", "03", "derived")).toMatchObject({ ok: false, detail: "No lesion is annotated on this scan, so there is no outline or report to send." });
    expect(await verify("TEST", "03")).toMatchObject({ ok: false });
    expect(await look("NOBODY", "02")).toMatchObject({ ok: false, detail: "No DICOM export on this computer for that scan." });
    expect(await look("../etc", "02")).toMatchObject({ ok: false });
    expect(archive.state.requests.length).toBe(n);
  });

  it("an archive that cannot be reached is said to be unreachable", async () => {
    const { status } = await pacs();
    const real = process.env.LESIONLEDGER_DICOMWEB_URL;
    process.env.LESIONLEDGER_DICOMWEB_URL = "http://127.0.0.1:9"; // nothing listens there
    const s = await status();
    process.env.LESIONLEDGER_DICOMWEB_URL = real;
    expect(s).toMatchObject({ ok: false, detail: "The archive could not be reached." });
  });

  it("the hosted public copy is connected to no archive, whatever is configured", async () => {
    const { archive: which, status } = await pacs();
    process.env.LESIONLEDGER_PUBLIC = "1";
    const a = which(), s = await status();
    delete process.env.LESIONLEDGER_PUBLIC;
    expect(a.ready).toBe(false);
    expect(s).toMatchObject({ ok: false, calls: [] });
  });
});
