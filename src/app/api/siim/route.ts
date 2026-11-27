import { postBundle, siimKey, stowScan } from "@/lib/server/siim";

// Whether this computer can reach the hackathon server, and the two things a reader can
// send there: the accepted findings (FHIR) and one scan's DICOM files.

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ connected: Boolean(siimKey()) });
}

export async function POST(req: Request) {
  if (!siimKey()) return Response.json({ ok: false, status: 0, detail: "No key on this computer." }, { status: 503 });
  const text = await req.text();
  if (text.length > 2_000_000) return Response.json({ ok: false, status: 413, detail: "Too large." }, { status: 413 });
  let body: { kind?: string; bundle?: { resourceType?: string; type?: string }; patient?: string; tp?: string };
  try { body = JSON.parse(text); } catch { return Response.json({ ok: false, status: 400, detail: "Not JSON." }, { status: 400 }); }
  if (body.kind === "fhir" && body.bundle?.resourceType === "Bundle" && body.bundle.type === "transaction") return Response.json(await postBundle(body.bundle));
  if (body.kind === "dicom" && body.patient && body.tp) return Response.json(await stowScan(body.patient, body.tp));
  return Response.json({ ok: false, status: 400, detail: "Nothing to send." }, { status: 400 });
}
