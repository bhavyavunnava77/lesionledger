import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { WEBDATA } from "./cases";

// Sending results to the hackathon's shared server (FHIR R4 and DICOMweb STOW-RS).
// The key is read from SIIM_API_KEY in .env.local and never leaves this file.
// Server rules followed here: one request at a time, wait when told to (Retry-After),
// and no retry after 403, 404 or 413. Nothing is sent unless a person presses Send.

const BASE = "https://hackathon.siim.org";
export const siimKey = () => process.env.SIIM_API_KEY?.trim() || null;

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

export const postBundle = (bundle: unknown) =>
  send(`${BASE}/fhir-r4/`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify(bundle) });

const ID = /^[A-Za-z0-9_]+$/;

/** The images, outlines and measurement report of one scan, in one STOW-RS request. */
export async function stowScan(patient: string, tp: string): Promise<Sent & { files: number }> {
  if (!ID.test(patient) || !/^\d\d$/.test(tp)) return { ok: false, status: 400, detail: "Unknown scan.", files: 0 };
  const dir = path.join(WEBDATA, "dicom", patient, tp);
  let names: string[];
  try {
    names = [...(await readdir(path.join(dir, "mr"))).filter((f) => f.endsWith(".dcm")).sort().map((f) => path.join("mr", f)), "seg.dcm", "sr.dcm"];
  } catch {
    return { ok: false, status: 404, detail: "No DICOM export on this computer for that scan.", files: 0 };
  }
  const boundary = `lesionledger-${Date.now().toString(36)}`;
  const parts: Buffer[] = [];
  let files = 0;
  for (const name of names) {
    try {
      const data = await readFile(path.join(dir, name));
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
