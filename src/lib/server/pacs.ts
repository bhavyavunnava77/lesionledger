import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { WEBDATA, standardsFor } from "./cases";
import { ask, isPublicCopy, siimKey, SIIM_BASE, stowCounts } from "./siim";

// The imaging archive, over DICOMweb: query (QIDO-RS), retrieve (WADO-RS) and store (STOW-RS).
// By default the archive is the SIIM hackathon server (an Orthanc behind an API key). Another
// DICOMweb archive, such as a local Orthanc, is used instead when LESIONLEDGER_DICOMWEB_URL is
// set (docs/INTEROPERABILITY.md). Every request goes through the one client in siim.ts, so
// the server's rules hold here too: at most four in flight, Retry-After honoured, no retry of
// a refusal. Nothing here reports success it did not read from the server: each step returns
// the requests it made, with the status the server answered.

export type Call = { service: "QIDO-RS" | "WADO-RS" | "STOW-RS"; request: string; status: number; ms: number; note: string };
type Json = Record<string, { Value?: unknown[]; vr?: string } | undefined>;

export type Archive = { name: string; base: string; ready: boolean; why: string | null; auth?: Record<string, string> };
export function archive(): Archive {
  if (isPublicCopy()) return { name: "none", base: "", ready: false, why: "This hosted copy has no sign-in, so it is not connected to an archive." };
  const custom = process.env.LESIONLEDGER_DICOMWEB_URL?.trim().replace(/\/+$/, "");
  if (custom) {
    let host: string;
    try { const u = new URL(custom); if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme"); host = u.host; } catch { return { name: "misconfigured", base: "", ready: false, why: "LESIONLEDGER_DICOMWEB_URL is not an http(s) address." }; }
    const login = process.env.LESIONLEDGER_DICOMWEB_AUTH?.trim();
    return { name: host, base: custom, ready: true, why: null, auth: login ? { authorization: `Basic ${Buffer.from(login).toString("base64")}` } : {} };
  }
  return { name: new URL(SIIM_BASE).host, base: `${SIIM_BASE}/dicomweb`, ready: Boolean(siimKey()), why: siimKey() ? null : "There is no hackathon server key on this computer." };
}

/* ---------- DICOM JSON and multipart, as plain functions ---------- */

const first = (o: Json | undefined, t: string) => o?.[t]?.Value?.[0];
const seq = (o: Json | undefined, t: string) => (o?.[t]?.Value ?? []) as Json[];
const str = (o: Json | undefined, t: string) => { const v = first(o, t); return v == null ? null : String(v); };
const short = (uid: string) => `…${uid.slice(-8)}`;
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The bodies of a multipart/related answer (WADO-RS), in order. */
export function parts(body: Buffer, contentType: string | null | undefined): Buffer[] {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType ?? "")?.[1];
  if (!boundary) return [];
  const mark = Buffer.from(`--${boundary}`), out: Buffer[] = [];
  let at = body.indexOf(mark);
  while (at !== -1) {
    const next = body.indexOf(mark, at + mark.length);
    if (next === -1) break;
    const head = body.indexOf("\r\n\r\n", at);
    if (head !== -1 && head < next) {
      // The part ends with the line break that precedes the next boundary.
      const end = body[next - 2] === 0x0d && body[next - 1] === 0x0a ? next - 2 : next;
      out.push(body.subarray(head + 4, end));
    }
    at = next;
  }
  return out;
}

/** DICOM files as one multipart/related body (STOW-RS). */
export function multipart(files: Buffer[], boundary: string): Buffer {
  return Buffer.concat([...files.flatMap((f) => [Buffer.from(`--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`), f, Buffer.from("\r\n")]), Buffer.from(`--${boundary}--\r\n`)]);
}

/** What a segmentation's metadata says it is and which images it was drawn on. */
export function segFacts(meta: Json) {
  const refs = seq(meta, "00081115");
  return {
    study: str(meta, "0020000D"), series: str(meta, "0020000E"), sop: str(meta, "00080018"), modality: str(meta, "00080060"),
    frames: Number(first(meta, "00280008") ?? 0), segments: seq(meta, "00620002").length,
    sourceSeries: refs.map((r) => str(r, "0020000E")).filter((x): x is string => Boolean(x)),
    sourceImages: refs.flatMap((r) => seq(r, "0008114A").map((i) => str(i, "00081155"))).filter((x): x is string => Boolean(x)),
  };
}

const concept = (item: Json | undefined) => str(seq(item, "0040A043")[0], "00080100");
/** The measurement groups of a TID 1500 report: one per lesion, with what identifies and measures it. */
export function reportFacts(meta: Json) {
  const groups: { label: string | null; trackingUid: string | null; longAxisMm: number | null; segmentOf: string | null; segment: number | null; sourceSeries: string | null }[] = [];
  const walk = (items: Json[]) => {
    for (const it of items) {
      const kids = seq(it, "0040A730");
      if (concept(it) === "125007") {
        const g = { label: null as string | null, trackingUid: null as string | null, longAxisMm: null as number | null, segmentOf: null as string | null, segment: null as number | null, sourceSeries: null as string | null };
        for (const k of kids) {
          const c = concept(k);
          if (c === "112039") g.label = str(k, "0040A160");
          else if (c === "112040") g.trackingUid = str(k, "0040A124");
          else if (c === "103339001") { const n = first(seq(k, "0040A300")[0], "0040A30A"); g.longAxisMm = n == null ? null : Number(n); }
          else if (c === "121191") { const r = seq(k, "00081199")[0]; g.segmentOf = str(r, "00081155"); const n = first(r, "0062000B"); g.segment = n == null ? null : Number(n); }
          else if (c === "121232") g.sourceSeries = str(k, "0040A124");
        }
        groups.push(g);
      } else walk(kids);
    }
  };
  walk(seq(meta, "0040A730"));
  const evidence = seq(meta, "0040A375").flatMap((s) => seq(s, "00081115").flatMap((r) => seq(r, "00081199").map((i) => str(i, "00081155"))));
  return { study: str(meta, "0020000D"), series: str(meta, "0020000E"), sop: str(meta, "00080018"), modality: str(meta, "00080060"), groups, evidence: evidence.filter((x): x is string => Boolean(x)) };
}

export type Check = { name: string; ok: boolean; detail: string };

/* ---------- The archive ---------- */

type Scan = NonNullable<Awaited<ReturnType<typeof standardsFor>>>["scans"][number];
type Local = { patient: string; tp: string; scan: Scan; lesions: { label: string; trackingUid: string; diameterMm: number; segment: number }[]; dir: string };

const ID = /^[A-Za-z0-9_]{1,40}$/, TP = /^\d\d$/;
/** The scan's own record on this computer: its identifiers and the files written for it. */
async function local(patient: string, tp: string): Promise<Local | null> {
  if (!ID.test(patient) || !TP.test(tp)) return null;
  const s = await standardsFor(patient);
  const scan = s?.scans.find((x) => x.tp === tp);
  if (!s || !scan) return null;
  const lesions = s.lesions.flatMap((l) => (l.scans[tp] ? [{ label: l.label, trackingUid: l.tracking_uid, diameterMm: l.scans[tp].diameter_mm, segment: l.scans[tp].segment }] : []));
  return { patient, tp, scan, lesions, dir: path.join(/*turbopackIgnore: true*/ WEBDATA, "dicom", patient, tp) };
}

function recorder(a: Archive) {
  const calls: Call[] = [];
  const say = (x: Awaited<ReturnType<typeof ask>>) => (x.failed ? `no answer (${x.failed})` : x.gaveUp ? "the server asked us to slow down" : "");
  async function get(service: Call["service"], where: string, accept: string, binary = false, timeoutMs = 60_000) {
    const t = Date.now();
    const x = await ask(`${a.base}${where}`, { headers: { accept } }, { timeoutMs, again: true, binary, auth: a.auth });
    calls.push({ service, request: `GET ${where.replace(/[0-9.]{30,}/g, (u) => short(u))}`, status: x.status, ms: Date.now() - t, note: say(x) });
    return x;
  }
  async function json(service: Call["service"], where: string): Promise<{ status: number; body: Json[] }> {
    const x = await get(service, where, "application/dicom+json");
    // An archive answers a query that matches nothing with 204, or with 200 and an empty list.
    try { const b: unknown = x.text ? JSON.parse(x.text) : []; return { status: x.status, body: Array.isArray(b) ? (b as Json[]) : [] }; } catch { return { status: x.status, body: [] }; }
  }
  async function file(where: string, timeoutMs = 60_000): Promise<{ status: number; files: Buffer[] }> {
    const x = await get("WADO-RS", where, 'multipart/related; type="application/dicom"', true, timeoutMs);
    const files = x.bytes ? parts(x.bytes, x.contentType) : [];
    if (calls.length) calls[calls.length - 1].note ||= x.bytes ? `${files.length} file${files.length === 1 ? "" : "s"}, ${x.bytes.length.toLocaleString("en-US")} bytes` : "";
    return { status: x.status, files };
  }
  async function store(files: Buffer[], what: string) {
    const boundary = `lesionledger-${Date.now().toString(36)}`;
    const t = Date.now();
    // Storing the same instances again changes nothing, so this may be repeated after a server error.
    const x = await ask(`${a.base}/studies`, { method: "POST", headers: { "content-type": `multipart/related; type="application/dicom"; boundary=${boundary}`, accept: "application/dicom+json" }, body: new Uint8Array(multipart(files, boundary)) }, { timeoutMs: 180_000, again: true, auth: a.auth });
    const { stored, failed } = x.ok ? stowCounts(x.text) : { stored: null, failed: null };
    calls.push({ service: "STOW-RS", request: `POST /studies (${what})`, status: x.status, ms: Date.now() - t, note: say(x) || (x.ok ? `stored ${stored ?? "?"}, refused ${failed ?? "?"}` : x.text.slice(0, 160)) });
    return { status: x.status, ok: x.ok, stored, failed };
  }
  return { calls, json, file, store };
}

const NOT_READY = (a: Archive) => ({ ok: false as const, detail: a.why ?? "No archive is connected.", calls: [] as Call[] });
const NO_SCAN = { ok: false as const, detail: "No DICOM export on this computer for that scan.", calls: [] as Call[] };

/** One query that changes nothing: does the archive answer? */
export async function status() {
  const a = archive();
  if (!a.ready) return { archive: a.name, ...NOT_READY(a) };
  const r = recorder(a);
  const q = await r.json("QIDO-RS", "/studies?limit=1");
  const ok = q.status === 200 || q.status === 204;
  return { archive: a.name, ok, detail: ok ? "The archive answered the query." : q.status === 401 || q.status === 403 ? "The archive refused the key." : q.status ? `The archive answered ${q.status}.` : "The archive could not be reached.", calls: r.calls };
}

/** QIDO-RS: the patient's studies on the archive, and the series of the study being read. */
export async function look(patient: string, tp: string) {
  const a = archive(), me = await local(patient, tp);
  if (!a.ready) return NOT_READY(a);
  if (!me) return NO_SCAN;
  const r = recorder(a);
  const found = await r.json("QIDO-RS", `/studies?PatientID=${encodeURIComponent(patient)}&includefield=00080061&includefield=00081030`);
  const studies = found.body.map((s) => ({ uid: str(s, "0020000D") ?? "", modalities: (s["00080061"]?.Value ?? []).map(String), series: Number(first(s, "00201206") ?? 0), instances: Number(first(s, "00201208") ?? 0), isThisScan: str(s, "0020000D") === me.scan.study_uid }));
  let series: { uid: string; modality: string; instances: number; what: "source images" | "outlines" | "measurement report" | "other" }[] = [];
  if (studies.some((s) => s.isThisScan)) {
    const list = await r.json("QIDO-RS", `/studies/${me.scan.study_uid}/series`);
    series = list.body.map((s) => { const uid = str(s, "0020000E") ?? ""; return { uid, modality: str(s, "00080060") ?? "?", instances: Number(first(s, "00201209") ?? 0), what: uid === me.scan.mr.series_uid ? "source images" as const : uid === me.scan.seg?.series_uid ? "outlines" as const : uid === me.scan.sr?.series_uid ? "measurement report" as const : "other" as const }; });
  }
  const has = (what: string) => series.some((s) => s.what === what);
  return {
    ok: found.status === 200 || found.status === 204, detail: found.status === 200 || found.status === 204 ? `${studies.length} stud${studies.length === 1 ? "y" : "ies"} for ${patient} on the archive.` : found.status ? `The archive answered ${found.status}.` : "The archive could not be reached.",
    studyUid: me.scan.study_uid, studies, series, source: has("source images"), outlines: has("outlines"), report: has("measurement report"), expectedImages: me.scan.mr.images, calls: r.calls,
  };
}

/** WADO-RS: retrieve the source examination and compare every image with the file it came from. */
export async function retrieveSource(patient: string, tp: string) {
  const a = archive(), me = await local(patient, tp);
  if (!a.ready) return NOT_READY(a);
  if (!me) return NO_SCAN;
  const r = recorder(a);
  const got = await r.file(`/studies/${me.scan.study_uid}/series/${me.scan.mr.series_uid}`, 240_000);
  if (got.status === 404 || (got.status === 200 && !got.files.length) || got.status === 204) return { ok: false, detail: "The archive does not hold this examination.", retrieved: 0, expected: me.scan.mr.images, identical: 0, calls: r.calls };
  if (got.status !== 200) return { ok: false, detail: got.status ? `The archive answered ${got.status}.` : "The archive could not be reached.", retrieved: 0, expected: me.scan.mr.images, identical: 0, calls: r.calls };
  const mine = new Set<string>();
  for (const name of (await readdir(path.join(/*turbopackIgnore: true*/ me.dir, "mr"))).filter((f) => f.endsWith(".dcm"))) mine.add(sha256(await readFile(path.join(/*turbopackIgnore: true*/ me.dir, "mr", name))));
  const identical = got.files.filter((f) => mine.has(sha256(f))).length;
  const ok = got.files.length === me.scan.mr.images && identical === got.files.length;
  return { ok, detail: `${got.files.length} of ${me.scan.mr.images} images retrieved; ${identical} byte-identical to the source files.`, retrieved: got.files.length, expected: me.scan.mr.images, identical, calls: r.calls };
}

/**
 * STOW-RS. "derived": the outlines (SEG) and the measurement report (SR) of one scan, sent only
 * when the archive already holds the examination they refer to. "source": the examination
 * itself, for an archive that does not hold it yet (here the images are converted from the
 * public NIfTI files, so no archive has them until they are put there).
 */
export async function send(patient: string, tp: string, what: "derived" | "source") {
  const a = archive(), me = await local(patient, tp);
  if (!a.ready) return NOT_READY(a);
  if (!me) return NO_SCAN;
  const r = recorder(a);
  let names: string[];
  if (what === "source") names = (await readdir(path.join(/*turbopackIgnore: true*/ me.dir, "mr"))).filter((f) => f.endsWith(".dcm")).sort().map((f) => path.join("mr", f));
  else {
    if (!me.scan.seg || !me.scan.sr) return { ok: false, detail: "No lesion is annotated on this scan, so there is no outline or report to send.", calls: r.calls };
    const there = await r.json("QIDO-RS", `/studies/${me.scan.study_uid}/series/${me.scan.mr.series_uid}/instances?includefield=00080018`);
    if (there.body.length < me.scan.mr.images) return { ok: false, needsSource: true, detail: `The archive holds ${there.body.length} of the ${me.scan.mr.images} images these objects refer to. Nothing was sent: the examination has to be on the archive first.`, calls: r.calls };
    names = ["seg.dcm", "sr.dcm"];
  }
  const files: Buffer[] = [];
  for (const n of names) files.push(await readFile(path.join(/*turbopackIgnore: true*/ me.dir, n)));
  const s = await r.store(files, what === "source" ? `${files.length} source images` : "SEG and SR");
  const all = s.ok && s.stored === files.length && s.failed === 0;
  return {
    ok: all, sent: files.length, stored: s.stored, refused: s.failed,
    detail: !s.status ? "No answer came back. Whether it was stored is not known: verify before sending again." : !s.ok ? `The archive answered ${s.status}. Nothing is known to be stored.` : all ? `The archive stored ${s.stored} of ${files.length} object${files.length === 1 ? "" : "s"}.` : `The archive answered ${s.status} and lists ${s.stored ?? "an unknown number"} of ${files.length} as stored, ${s.failed ?? "an unknown number"} refused.`,
    calls: r.calls,
  };
}

/**
 * The round trip, proved by retrieving: the outlines and the report are fetched back from the
 * archive on their own, and what comes back is checked against this computer's record of the
 * scan: identifiers, the images they refer to, the segmentation's bytes, and each lesion's
 * tracking identifier and size in the report.
 */
export async function verify(patient: string, tp: string) {
  const a = archive(), me = await local(patient, tp);
  if (!a.ready) return { ...NOT_READY(a), checks: [] as Check[] };
  if (!me) return { ...NO_SCAN, checks: [] as Check[] };
  const seg = me.scan.seg, sr = me.scan.sr;
  if (!seg || !sr) return { ok: false, detail: "No lesion is annotated on this scan, so there is nothing to verify.", checks: [] as Check[], calls: [] as Call[] };
  const r = recorder(a), checks: Check[] = [], study = me.scan.study_uid;
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const images = await r.json("QIDO-RS", `/studies/${study}/series/${me.scan.mr.series_uid}/instances?includefield=00080018`);
  const inArchive = new Set(images.body.map((i) => str(i, "00080018")));
  const [segMeta, srMeta] = [await r.json("WADO-RS", `/studies/${study}/series/${seg.series_uid}/instances/${seg.sop_uid}/metadata`), await r.json("WADO-RS", `/studies/${study}/series/${sr.series_uid}/instances/${sr.sop_uid}/metadata`)];
  if (segMeta.status !== 200 || srMeta.status !== 200 || !segMeta.body.length || !srMeta.body.length) {
    add("Objects on the archive", false, `Outlines: ${segMeta.body.length ? "found" : `not found (answer ${segMeta.status})`}. Report: ${srMeta.body.length ? "found" : `not found (answer ${srMeta.status})`}.`);
    return { ok: false, detail: "The archive does not hold the outlines and the report of this scan.", checks, calls: r.calls };
  }
  const s = segFacts(segMeta.body[0]), rep = reportFacts(srMeta.body[0]);

  add("Identifiers", s.study === study && s.series === seg.series_uid && s.sop === seg.sop_uid && s.modality === "SEG" && rep.study === study && rep.series === sr.series_uid && rep.sop === sr.sop_uid && rep.modality === "SR",
    `Study ${short(study)}; outlines series ${short(s.series ?? "?")} instance ${short(s.sop ?? "?")} (${s.modality}); report series ${short(rep.series ?? "?")} instance ${short(rep.sop ?? "?")} (${rep.modality}).`);

  const missing = s.sourceImages.filter((u) => !inArchive.has(u));
  add("Source images referenced", s.sourceImages.length > 0 && !missing.length && s.sourceSeries.every((u) => u === me.scan.mr.series_uid),
    `The outlines name ${s.sourceImages.length} source image${s.sourceImages.length === 1 ? "" : "s"} in series ${short(s.sourceSeries[0] ?? "?")}; ${s.sourceImages.length - missing.length} of them are on the archive (${inArchive.size} images in that series).`);

  const [segFile, srFile] = [await r.file(`/studies/${study}/series/${seg.series_uid}/instances/${seg.sop_uid}`), await r.file(`/studies/${study}/series/${sr.series_uid}/instances/${sr.sop_uid}`)];
  const mine = { seg: await readFile(path.join(/*turbopackIgnore: true*/ me.dir, "seg.dcm")), sr: await readFile(path.join(/*turbopackIgnore: true*/ me.dir, "sr.dcm")) };
  const same = (got: Buffer | undefined, want: Buffer) => Boolean(got) && sha256(got!) === sha256(want);
  add("Segmentation data", same(segFile.files[0], mine.seg) && s.segments === seg.segments,
    segFile.files[0] ? `Retrieved ${segFile.files[0].length.toLocaleString("en-US")} bytes, ${same(segFile.files[0], mine.seg) ? "byte-identical to" : "different from"} the file that was sent; ${s.segments} segments in ${s.frames} frames (${seg.segments} expected).` : `The outlines could not be retrieved (answer ${segFile.status}).`);

  const byLabel = new Map(rep.groups.map((g) => [g.label, g]));
  const right = me.lesions.filter((l) => { const g = byLabel.get(l.label); return g && g.trackingUid === l.trackingUid && g.longAxisMm === l.diameterMm && g.segmentOf === seg.sop_uid && g.segment === l.segment && g.sourceSeries === me.scan.mr.series_uid; });
  add("Report content", same(srFile.files[0], mine.sr) && rep.groups.length === me.lesions.length && right.length === me.lesions.length && rep.evidence.includes(seg.sop_uid),
    `${right.length} of ${me.lesions.length} lesions carry the same tracking identifier, long axis, segment and source series as the ledger; the report ${rep.evidence.includes(seg.sop_uid) ? "names" : "does not name"} the outlines as its evidence; its bytes are ${same(srFile.files[0], mine.sr) ? "identical to" : "different from"} the file that was sent.`);

  const ok = checks.every((c) => c.ok);
  return { ok, detail: ok ? "Round trip verified: what the archive returns is what was sent, and it points at images the archive holds." : "The round trip did not verify. See the checks.", lesions: me.lesions.length, checks, calls: r.calls };
}
