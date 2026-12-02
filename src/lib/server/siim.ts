import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { WEBDATA } from "./cases";
import { limiter } from "./limit";

// Sending results to the hackathon's shared server (FHIR R4 and DICOMweb STOW-RS).
// The key is read from SIIM_API_KEY in .env.local; inside the app it is used only here, as a
// request header, and is never sent to the browser. (scripts/read_fhir.py, run by hand, reads the
// same file for its own read-only check.)
// Server rules followed here, for every request the app makes, whoever asked for it:
//   - at most four requests in flight (one limiter for this whole server);
//   - 429: wait as long as the server says (Retry-After, seconds or a date), once, and give
//     up when it asks for more than a minute;
//   - 502, 503, 504: back off and try again, three tries in all, for reads and for the DICOM
//     upload only. A FHIR create is never repeated: it could store the findings twice;
//   - no retry after 403, 404 or 413.
// The app sends only when its Send button is pressed (the routes refuse other sites); a script
// run by hand on this computer (scripts/pacs_roundtrip.mjs --send) is that person's own act.

const BASE = "https://hackathon.siim.org";
const MAX_ANSWER_BYTES = 256 * 1024 * 1024; // one series of one study comes back as a single multipart answer
/** True on the hosted, public copy (set in its Dockerfile). The app has no sign-in, so that copy sends nothing and keeps nothing, even if a key were set by mistake. */
export const isPublicCopy = () => process.env.LESIONLEDGER_PUBLIC === "1";
export const siimKey = () => (isPublicCopy() ? null : process.env.SIIM_API_KEY?.trim() || null);

export type Sent = {
  ok: boolean; status: number; detail: string;
  /** The server stored part of what was sent and refused the rest. */
  partial?: boolean;
  /** The request left and no answer came back: it may have been stored. */
  unknown?: boolean;
};

export const MAX_IN_FLIGHT = 4;
export const RETRY_AFTER_CEILING_MS = 60_000;
const BACKOFF_MS = [1000, 3000];
const CHECK_KEPT_MS = 30_000;

/**
 * How long the server asked us to wait, in milliseconds: Retry-After as seconds or as an
 * HTTP date. Two seconds when it does not say. Null when it asks for more than the ceiling:
 * the caller then stops and tells the reader instead of holding the request open.
 */
export function retryAfterMs(value: string | null, now: number): number | null {
  const v = value?.trim();
  let ms = 2000;
  if (v && /^\d+(\.\d+)?$/.test(v)) ms = Number(v) * 1000;
  else if (v) {
    const at = Date.parse(v);
    if (Number.isFinite(at)) ms = Math.max(0, at - now);
  }
  return ms > RETRY_AFTER_CEILING_MS ? null : Math.ceil(ms);
}

/**
 * What a STOW-RS answer says was stored and refused: the lengths of the Referenced SOP
 * Sequence (0008,1199) and the Failed SOP Sequence (0008,1198). Null where the answer does
 * not say.
 */
export function stowCounts(text: string): { stored: number | null; failed: number | null } {
  try {
    const parsed: unknown = JSON.parse(text);
    const body = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, { Value?: unknown }> | null;
    if (!body || typeof body !== "object") return { stored: null, failed: null };
    const count = (tag: string) => {
      const value = body[tag]?.Value;
      return body[tag] ? (Array.isArray(value) ? value.length : 0) : null;
    };
    const stored = count("00081199"), failed = count("00081198");
    // An answer that lists what it stored and names no failure had none.
    return { stored, failed: failed ?? (stored != null ? 0 : null) };
  } catch {
    return { stored: null, failed: null };
  }
}

// What may leave with our key: a transaction that only creates the five kinds of record the
// export writes. Anything else (a delete, an update, another record type) is refused here,
// so the route can only create the five kinds of record the Export screen writes. The content
// of those records is the browser's: it is checked for kind and method here, not for meaning.
const SENDABLE = new Set(["Patient", "ImagingStudy", "Observation", "DiagnosticReport", "Provenance"]);
export function refusal(bundle: unknown): string | null {
  const b = bundle as { resourceType?: unknown; type?: unknown; entry?: unknown };
  if (!b || b.resourceType !== "Bundle" || b.type !== "transaction" || !Array.isArray(b.entry)) return "Not a transaction bundle.";
  if (!b.entry.length || b.entry.length > 500) return "The bundle is empty or too long.";
  for (const e of b.entry as { resource?: { resourceType?: unknown }; request?: { method?: unknown; url?: unknown } }[]) {
    const kind = e?.resource?.resourceType;
    if (typeof kind !== "string" || !SENDABLE.has(kind)) return "The bundle holds a record type this app does not send.";
    if (e.request?.method !== "POST" || e.request.url !== kind) return "The bundle may only create records.";
  }
  return null;
}

export type ReadBack = {
  ok: boolean;
  /** What the DICOMweb server holds for the study: series by modality, with instance counts. */
  dicom: { modality: string; instances: number }[];
  /** Whether the measurement report the server returns still carries the lesion's tracking UID. */
  trackingUidInReport: boolean | null;
  /** FHIR Observations found on the server by the lesion's tracking UID. */
  observations: number | null;
  detail: string;
};

type Init = { method?: string; headers: Record<string, string>; body?: BodyInit };
/** What the client needs from outside, so the rules above can be tested with no network. */
export type Deps = { fetch: (url: string, init: RequestInit) => Promise<Response>; key: () => string | null; sleep: (ms: number) => Promise<void>; now: () => number };
export type Answer = {
  status: number; ok: boolean; text: string;
  /** The answer's body as bytes and its content type, when the caller asked for bytes (a retrieved DICOM file). */
  bytes?: Buffer; contentType?: string | null;
  /** No answer: it ran out of time, the server could not be reached at all, or the connection broke on the way. */
  failed?: "timeout" | "unreachable" | "dropped";
  /** The server said to slow down and we stopped: it said so twice, or asked for more than the ceiling. */
  gaveUp?: "twice" | "long";
};

const NO_KEY: Sent = { ok: false, status: 0, detail: "No key on this computer." };
const NEVER_LEFT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"]);
function failure(e: unknown): NonNullable<Answer["failed"]> {
  const x = e as { name?: string; code?: string; cause?: { code?: string } } | null;
  if (x?.name === "TimeoutError" || x?.name === "AbortError") return "timeout";
  return NEVER_LEFT.has(x?.cause?.code ?? x?.code ?? "") ? "unreachable" : "dropped";
}

/** An answer in words. For something that was being sent, a lost answer is not "not sent": say that it is not known. */
function words(a: Answer, sending: boolean): Sent {
  if (a.failed === "unreachable") return { ok: false, status: 0, detail: `The server could not be reached.${sending ? " Nothing was sent." : ""}` };
  if (a.failed) {
    const what = a.failed === "timeout" ? "The server did not answer in time." : "The connection broke before the server answered.";
    return sending ? { ok: false, status: 0, unknown: true, detail: `${what} Whether it was stored is not known: read back before sending again.` } : { ok: false, status: 0, detail: what };
  }
  if (a.gaveUp) return { ok: false, status: 429, detail: a.gaveUp === "twice" ? "The server asked us to slow down twice. Try again in a minute." : "The server asked us to wait more than a minute. Try again later." };
  return { ok: a.ok, status: a.status, detail: a.ok ? "Accepted by the server." : a.text.slice(0, 400) || `The server answered ${a.status}.` };
}

export function siimClient(deps: Deps) {
  const turn = limiter(MAX_IN_FLIGHT);

  /** One request in its turn. The turn is kept until the answer has been read to its end. */
  const once = (url: string, init: Init, timeoutMs: number, binary = false) =>
    turn(async () => {
      // A redirect is refused: fetch would carry the key header on to whatever host it named.
      const res = await deps.fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      // An answer far larger than any study this app handles is not read into memory.
      if (Number(res.headers.get("content-length")) > MAX_ANSWER_BYTES) throw new Error("The answer is larger than this app reads.");
      // A retrieved file is kept as bytes when the server answered with it; an error answer is text either way.
      const bytes = binary && res.ok ? Buffer.from(await res.arrayBuffer()) : undefined;
      return { status: res.status, ok: res.ok, text: bytes ? "" : await res.text(), bytes, contentType: res.headers.get("content-type"), retryAfter: res.headers.get("retry-after") };
    });

  /** A request with the key, under the rules at the top of this file. `again`: try once more after 502, 503 or 504. */
  async function ask(url: string, init: Init, rules: { timeoutMs: number; again: boolean; wait?: boolean; binary?: boolean; auth?: Record<string, string> }): Promise<Answer> {
    // The public copy makes no outbound request at all, whatever the caller holds.
    if (isPublicCopy()) return { status: 0, ok: false, text: "", failed: "unreachable" };
    // `auth`: another archive's own headers (a local Orthanc), in place of the hackathon key.
    const key = rules.auth ? "" : deps.key();
    if (key === null) return { status: 0, ok: false, text: "", failed: "unreachable" };
    let waited = false, busy = 0;
    for (;;) {
      let res: Awaited<ReturnType<typeof once>>;
      try {
        res = await once(url, { ...init, headers: { ...init.headers, ...(rules.auth ?? { apikey: key }) } }, rules.timeoutMs, rules.binary);
      } catch (e) {
        return { status: 0, ok: false, text: "", failed: failure(e) };
      }
      const answer: Answer = { status: res.status, ok: res.ok, text: res.text, ...(res.bytes ? { bytes: res.bytes, contentType: res.contentType } : {}) };
      if (res.status === 429 && rules.wait !== false) {
        const wait = waited ? null : retryAfterMs(res.retryAfter, deps.now());
        if (wait === null) return { ...answer, gaveUp: waited ? "twice" : "long" };
        waited = true;
        await deps.sleep(wait);
        continue;
      }
      if (rules.again && (res.status === 502 || res.status === 503 || res.status === 504) && busy < BACKOFF_MS.length) {
        const wait = res.retryAfter ? retryAfterMs(res.retryAfter, deps.now()) : BACKOFF_MS[busy];
        if (wait === null) return answer;
        busy++;
        await deps.sleep(wait);
        continue;
      }
      return answer;
    }
  }

  let checked: { at: number; value: Sent } | null = null;
  let checking: Promise<Sent> | null = null;
  /**
   * One read that changes nothing on the server (a count of the demo patients), to learn
   * whether the key is accepted. No retry: a refused key stays refused. The answer is kept
   * for half a minute, and requests that arrive meanwhile share the one read.
   */
  async function checkServer(): Promise<Sent> {
    if (!deps.key()) return NO_KEY;
    if (checked && deps.now() - checked.at < CHECK_KEPT_MS) return checked.value;
    checking ??= (async () => {
      const a = await ask(`${BASE}/fhir-r4/Patient?name=SIIM&_summary=count`, { headers: { accept: "application/fhir+json" } }, { timeoutMs: 20_000, again: false, wait: false });
      const detail = a.failed ? "The server could not be reached." : a.ok ? "The server accepted the key." : a.status === 401 || a.status === 403 ? "The server refused the key." : a.status === 429 ? "The server is busy. Try again in a minute." : `The server answered ${a.status}.`;
      const value = { ok: a.ok, status: a.status, detail };
      checked = { at: deps.now(), value };
      return value;
    })().finally(() => { checking = null; });
    return checking;
  }

  /** The accepted findings, as one FHIR transaction. Sent once: a create is never repeated on a server error. */
  async function postBundle(bundle: unknown): Promise<Sent> {
    if (!deps.key()) return NO_KEY;
    return words(await ask(`${BASE}/fhir-r4/`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify(bundle) }, { timeoutMs: 120_000, again: false }), true);
  }

  /** The images, outlines and measurement report of one scan, in one STOW-RS request. */
  async function stowScan(patient: string, tp: string): Promise<Sent & { files: number; stored?: number | null; failed?: number | null }> {
    if (typeof patient !== "string" || typeof tp !== "string" || !ID.test(patient) || !/^\d\d$/.test(tp)) return { ok: false, status: 400, detail: "Unknown scan.", files: 0 };
    if (!deps.key()) return { ...NO_KEY, files: 0 };
    const dir = path.join(/*turbopackIgnore: true*/ WEBDATA, "dicom", patient, tp);
    let names: string[];
    try {
      names = [...(await readdir(path.join(/*turbopackIgnore: true*/ dir, "mr"))).filter((f) => f.endsWith(".dcm")).sort().map((f) => path.join("mr", f)), "seg.dcm", "sr.dcm"];
    } catch {
      return { ok: false, status: 404, detail: "No DICOM export on this computer for that scan.", files: 0 };
    }
    const boundary = `lesionledger-${Date.now().toString(36)}`;
    const parts: Buffer[] = [];
    let files = 0;
    for (const name of names) {
      try {
        const data = await readFile(path.join(/*turbopackIgnore: true*/ dir, name));
        parts.push(Buffer.from(`--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`), data, Buffer.from("\r\n"));
        files++;
      } catch { /* a scan with no lesions has no outline or report file */ }
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    // Storing the same instances again changes nothing, so this request may be repeated after a server error.
    const a = await ask(`${BASE}/dicomweb/studies`, {
      method: "POST", headers: { "content-type": `multipart/related; type="application/dicom"; boundary=${boundary}`, accept: "application/dicom+json" }, body: new Uint8Array(Buffer.concat(parts)),
    }, { timeoutMs: 120_000, again: true });
    return { ...stowResult(a, files), files };
  }

  /** A GET with the key; status 0 when no answer came. */
  async function read(url: string, accept: string): Promise<{ status: number; body: unknown }> {
    const a = await ask(url, { headers: { accept } }, { timeoutMs: 60_000, again: true });
    try { return { status: a.status, body: a.text ? JSON.parse(a.text) : null }; } catch { return { status: a.status, body: null }; }
  }

  /**
   * Reads back what was sent for one scan, to prove the round trip rather than trust a "201":
   * the study's series on the DICOMweb server, the tracking UID inside the measurement report
   * the server returns, and the FHIR Observation found by that same tracking UID. Four reads at
   * most, one after another; nothing is written.
   */
  async function readBack(x: { studyUid: string; srSeriesUid: string | null; srSopUid: string | null; trackingUid: string | null }): Promise<ReadBack> {
    if (!deps.key()) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "No key on this computer." };
    const uid = /^[0-9.]+$/;
    if (typeof x.studyUid !== "string" || !uid.test(x.studyUid)) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "Not a study UID." };
    try {
      const series = await read(`${BASE}/dicomweb/studies/${x.studyUid}/series`, "application/dicom+json");
      if (series.status === 0) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "The server could not be reached." };
      if (series.status === 404 || series.status === 204) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "The server does not hold this study (it is deleted every night)." };
      if (series.status !== 200 || !Array.isArray(series.body)) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: `The server answered ${series.status}.` };
      // This server answers an unknown study with 200 and an empty list, not 404.
      if (!series.body.length) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "The server does not hold this study (it is deleted every night)." };
      const tag = (o: Record<string, { Value?: unknown[] }>, t: string) => o?.[t]?.Value?.[0];
      const dicom = (series.body as Record<string, { Value?: unknown[] }>[]).map((s) => ({ modality: String(tag(s, "00080060") ?? "?"), instances: Number(tag(s, "00201209") ?? 0) }));
      let trackingUidInReport: boolean | null = null;
      if (x.srSeriesUid && x.srSopUid && x.trackingUid && uid.test(x.srSeriesUid) && uid.test(x.srSopUid)) {
        const meta = await read(`${BASE}/dicomweb/studies/${x.studyUid}/series/${x.srSeriesUid}/instances/${x.srSopUid}/metadata`, "application/dicom+json");
        trackingUidInReport = meta.status === 200 ? JSON.stringify(meta.body).includes(x.trackingUid) : false;
      }
      let observations: number | null = null;
      if (x.trackingUid && uid.test(x.trackingUid)) {
        const obs = await read(`${BASE}/fhir-r4/Observation?identifier=${encodeURIComponent(`urn:dicom:uid|urn:oid:${x.trackingUid}`)}&_summary=count`, "application/fhir+json");
        observations = obs.status === 200 ? Number((obs.body as { total?: number })?.total ?? 0) : null;
      }
      const ok = dicom.length > 0 && trackingUidInReport !== false && (observations === null || observations > 0);
      return { ok, dicom, trackingUidInReport, observations, detail: ok ? "Read back from the server." : "Read back, but something sent is missing." };
    } catch {
      return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "The server could not be reached." };
    }
  }

  return { checkServer, postBundle, stowScan, readBack, ask };
}

const ID = /^[A-Za-z0-9_]+$/;

/**
 * A STOW-RS answer in words. "200" alone is not proof: the server answers 200 or 202 and
 * lists inside the answer which files it refused, so the lists are read.
 */
export function stowResult(a: Answer, files: number): Sent & { stored?: number | null; failed?: number | null } {
  if (a.failed || a.gaveUp || !a.ok) return words(a, true);
  const { stored, failed } = stowCounts(a.text);
  if (failed && stored === 0) return { ok: false, status: a.status, stored, failed, detail: `The server refused all ${failed} files.` };
  if (failed) return { ok: false, partial: true, status: a.status, stored, failed, detail: `The server stored ${stored ?? "some"} of ${files} files and refused ${failed}. Read back to see what it holds.` };
  if (a.status === 202) return { ok: false, partial: true, status: a.status, stored, failed, detail: "The server accepted only part of this scan (202). Read back to see what it holds." };
  const short = stored != null && stored < files;
  return { ok: true, status: a.status, stored, failed, detail: short ? `Accepted by the server. It lists ${stored} of ${files} files as stored: read back to check.` : "Accepted by the server." };
}

// The one client this server uses: one limiter and one kept key check for every request.
const live = siimClient({ fetch: (url, init) => fetch(url, init), key: siimKey, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() });
export const checkServer = live.checkServer;
export const postBundle = live.postBundle;
export const stowScan = live.stowScan;
export const readBack = live.readBack;
/** Any other request to the same server (the archive panel, pacs.ts): the same limiter and the same rules. */
export const ask = live.ask;
export const SIIM_BASE = BASE;
