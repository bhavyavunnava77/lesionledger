import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { WEBDATA } from "@/lib/server/cases";
import { isPublicCopy, sameOrigin } from "@/lib/server/siim";
import { sendsCorrections, storeCorrection } from "@/lib/server/aws";

// Keeps a reader's corrected outline and its feedback record on this computer, under
// results/corrections/<reader>/. Off unless LESIONLEDGER_SAVE_CORRECTIONS=1: the app has
// no sign-in, so a publicly hosted copy must not accept files. The trainer can always
// download both files instead.
//
// With LESIONLEDGER_CORRECTIONS_TO_S3=1 as well, both files are also copied to the private
// AWS bucket (corrections/<reader>/), which is where the retraining loop collects them
// (retrain/pull.py). If that copy fails the files are still on this computer, and the
// answer says so.

export const dynamic = "force-dynamic";
const enabled = () => process.env.LESIONLEDGER_SAVE_CORRECTIONS === "1" && !isPublicCopy();
const ID = /^[A-Za-z0-9_]{1,40}$/, TP = /^\d\d$/;

export function GET() {
  return Response.json({ enabled: enabled(), toS3: enabled() && sendsCorrections() });
}

export async function POST(req: Request) {
  if (!enabled()) return Response.json({ ok: false, detail: "Saving on this server is off. Use the download buttons." }, { status: 503 });
  if (!sameOrigin(req)) return Response.json({ ok: false, detail: "Only the trainer can save here." }, { status: 403 });
  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ ok: false, detail: "Not a form." }, { status: 400 }); }
  const mask = form.get("mask"), text = form.get("record");
  if (!(mask instanceof Blob) || typeof text !== "string" || mask.size > 3_000_000 || text.length > 20_000) return Response.json({ ok: false, detail: "Nothing to save, or too large." }, { status: 400 });
  let record: { patient?: unknown; scan?: unknown; reader?: unknown; record?: unknown };
  try { record = JSON.parse(text); } catch { return Response.json({ ok: false, detail: "The record is not JSON." }, { status: 400 }); }
  const patient = String(record.patient ?? ""), tp = String(record.scan ?? "").padStart(2, "0");
  if (record.record !== "outline correction" || !ID.test(patient) || !TP.test(tp)) return Response.json({ ok: false, detail: "Unknown scan." }, { status: 400 });

  // The scan's own grid comes from its lesion map on disk, never from the request.
  let ref: Buffer;
  try { ref = gunzipSync(await readFile(path.join(/*turbopackIgnore: true*/ WEBDATA, "ucsd", patient, `${tp}_lesions.nii.gz`))); } catch { return Response.json({ ok: false, detail: "Unknown scan." }, { status: 404 }); }
  const dims = [ref.readInt16LE(42), ref.readInt16LE(44), ref.readInt16LE(46)];
  const voxels = dims[0] * dims[1] * dims[2];
  let raw: Buffer;
  try { raw = gunzipSync(Buffer.from(await mask.arrayBuffer()), { maxOutputLength: voxels + 16 }); } catch { return Response.json({ ok: false, detail: "The mask could not be read." }, { status: 400 }); }
  if (raw.length !== voxels) return Response.json({ ok: false, detail: "The mask is not on the scan's grid." }, { status: 400 });
  for (let i = 0; i < raw.length; i++) raw[i] = raw[i] ? 1 : 0;

  // A NIfTI file on the scan's grid: the scan's own header, with the data type set to one byte per voxel.
  const header = Buffer.from(ref.subarray(0, 352));
  header.writeInt16LE(2, 70); // datatype: unsigned char
  header.writeInt16LE(8, 72); // bits per voxel
  header.writeFloatLE(352, 108); // data start
  header.writeFloatLE(1, 112); header.writeFloatLE(0, 116); // no intensity scaling
  const who = (typeof record.reader === "string" ? record.reader : "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "reader";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const dir = path.join(/*turbopackIgnore: true*/ process.cwd(), "results", "corrections", who);
  const base = `${patient}_${tp}_${stamp}`;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${base}.nii.gz`), gzipSync(Buffer.concat([header, raw])));
  await writeFile(path.join(dir, `${base}.json`), JSON.stringify({ ...record, mask_file: `${base}.nii.gz` }, null, 1));
  const local = `Saved on this computer as results/corrections/${who}/${base}.nii.gz`;
  if (!sendsCorrections()) return Response.json({ ok: true, detail: local, file: `${who}/${base}` });
  const sent = await storeCorrection(who, [path.join(dir, `${base}.nii.gz`), path.join(dir, `${base}.json`)]);
  return Response.json({ ok: true, detail: sent.ok ? `${local}, and in the private AWS bucket under ${sent.where} for the next monthly review` : `${local}. Not copied to AWS: ${sent.why}`, file: `${who}/${base}`, s3: sent.ok });
}
