import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { WEBDATA } from "./cases";

// Sending results to the hackathon's shared server (FHIR R4 and DICOMweb STOW-RS).
// The key is read from SIIM_API_KEY in .env.local and never leaves this file.
// Server rules followed here: one request at a time, wait when told to (Retry-After),
// and no retry after 403, 404 or 413. Nothing is sent unless a person presses Send.

const BASE = "https://hackathon.siim.org";
/** True on the hosted, public copy (set in its Dockerfile). The app has no sign-in, so that copy sends nothing and keeps nothing, even if a key were set by mistake. */
export const isPublicCopy = () => process.env.LESIONLEDGER_PUBLIC === "1";
export const siimKey = () => (isPublicCopy() ? null : process.env.SIIM_API_KEY?.trim() || null);

export type Sent = { ok: boolean; status: number; detail: string };

async function send(url: string, init: RequestInit): Promise<Sent> {
  const key = siimKey();
  if (!key) return { ok: false, status: 0, detail: "No key on this computer." };
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { ...init, headers: { ...init.headers, apikey: key }, signal: AbortSignal.timeout(120_000) });
    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || 2, 30);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const body = (await res.text()).slice(0, 400);
    return { ok: res.ok, status: res.status, detail: res.ok ? "Accepted by the server." : body || res.statusText };
  }
  return { ok: false, status: 429, detail: "The server asked us to slow down twice. Try again in a minute." };
}

// What may leave with our key: a transaction that only creates the five kinds of record the
// export writes. Anything else (a delete, an update, another record type) is refused here,
// so the route cannot be used to send something a reader did not see on the Export screen.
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

/** True when the request comes from this app's own pages, not from another site open in the same browser. */
export function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin"), host = req.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

/**
 * One read that changes nothing on the server (a count of the demo patients), to learn
 * whether the key is accepted. No retry: a refused key stays refused.
 */
export async function checkServer(): Promise<Sent> {
  const key = siimKey();
  if (!key) return { ok: false, status: 0, detail: "No key on this computer." };
  try {
    const res = await fetch(`${BASE}/fhir-r4/Patient?name=SIIM&_summary=count`, { headers: { apikey: key, accept: "application/fhir+json" }, signal: AbortSignal.timeout(20_000) });
    await res.body?.cancel();
    const detail = res.ok ? "The server accepted the key." : res.status === 401 || res.status === 403 ? "The server refused the key." : res.status === 429 ? "The server is busy. Try again in a minute." : `The server answered ${res.status}.`;
    return { ok: res.ok, status: res.status, detail };
  } catch {
    return { ok: false, status: 0, detail: "The server could not be reached." };
  }
}

export const postBundle = (bundle: unknown) =>
  send(`${BASE}/fhir-r4/`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify(bundle) });

const ID = /^[A-Za-z0-9_]+$/;

/** The images, outlines and measurement report of one scan, in one STOW-RS request. */
export async function stowScan(patient: string, tp: string): Promise<Sent & { files: number }> {
  if (!ID.test(patient) || !/^\d\d$/.test(tp)) return { ok: false, status: 400, detail: "Unknown scan.", files: 0 };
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
  const sent = await send(`${BASE}/dicomweb/studies`, {
    method: "POST", headers: { "content-type": `multipart/related; type="application/dicom"; boundary=${boundary}`, accept: "application/dicom+json" }, body: new Uint8Array(Buffer.concat(parts)),
  });
  return { ...sent, files };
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

/** A GET with the key, one at a time, honouring Retry-After once; no retry after 403, 404 or 413. */
async function read(url: string, accept: string): Promise<{ status: number; body: unknown }> {
  const key = siimKey();
  if (!key) return { status: 0, body: null };
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers: { apikey: key, accept }, signal: AbortSignal.timeout(60_000) });
    if (res.status === 429 && attempt === 0) { await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get("retry-after")) || 2, 30) * 1000)); continue; }
    const text = await res.text();
    try { return { status: res.status, body: text ? JSON.parse(text) : null }; } catch { return { status: res.status, body: null }; }
  }
  return { status: 429, body: null };
}

/**
 * Reads back what was sent for one scan, to prove the round trip rather than trust a "201":
 * the study's series on the DICOMweb server, the tracking UID inside the measurement report
 * the server returns, and the FHIR Observation found by that same tracking UID. Four reads at
 * most, one after another; nothing is written.
 */
export async function readBack(x: { studyUid: string; srSeriesUid: string | null; srSopUid: string | null; trackingUid: string | null }): Promise<ReadBack> {
  if (!siimKey()) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "No key on this computer." };
  const uid = /^[0-9.]+$/;
  if (!uid.test(x.studyUid)) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "Not a study UID." };
  try {
    const series = await read(`${BASE}/dicomweb/studies/${x.studyUid}/series`, "application/dicom+json");
    if (series.status === 404 || series.status === 204) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: "The server does not hold this study (it is deleted every night)." };
    if (series.status !== 200 || !Array.isArray(series.body)) return { ok: false, dicom: [], trackingUidInReport: null, observations: null, detail: `The server answered ${series.status || "nothing"}.` };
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
