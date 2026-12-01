import { checkServer, postBundle, readBack, refusal, sameOrigin, siimKey, stowScan } from "@/lib/server/siim";
import { standardsFor } from "@/lib/server/cases";

// Whether this computer can reach the hackathon server, and the two things a reader can
// send there: the accepted findings (FHIR) and one scan's DICOM files. The key belongs on
// the presenter's computer only: a publicly hosted copy must run without SIIM_API_KEY,
// because this app has no sign-in and anyone with the link could otherwise press Send.

export const dynamic = "force-dynamic";

// ?check=1 makes one read on the server to see whether the key is accepted. It is refused
// when another site asks for it; a direct request (no browser) is the presenter's own.
export async function GET(req: Request) {
  const connected = Boolean(siimKey());
  if (new URL(req.url).searchParams.get("check") !== "1") return Response.json({ connected });
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return Response.json({ connected, check: null }, { status: 403 });
  return Response.json({ connected, check: connected ? await checkServer() : null }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (!siimKey()) return Response.json({ ok: false, status: 0, detail: "No key on this computer." }, { status: 503 });
  // Only this app's own Export screen may ask for a send: another site open in the same
  // browser cannot, and neither can a plain form post.
  if (!sameOrigin(req) || !(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return Response.json({ ok: false, status: 403, detail: "Sending is only possible from this app's Export screen." }, { status: 403 });
  }
  const text = await req.text();
  if (text.length > 2_000_000) return Response.json({ ok: false, status: 413, detail: "Too large." }, { status: 413 });
  let body: { kind?: string; bundle?: unknown; patient?: string; tp?: string; lesion?: string };
  try { body = JSON.parse(text); } catch { return Response.json({ ok: false, status: 400, detail: "Not JSON." }, { status: 400 }); }
  if (body.kind === "fhir") {
    const why = refusal(body.bundle);
    if (why) return Response.json({ ok: false, status: 400, detail: why }, { status: 400 });
    return Response.json(await postBundle(body.bundle));
  }
  if (body.kind === "dicom" && body.patient && body.tp) return Response.json(await stowScan(body.patient, body.tp));
  // Read back what was sent for one scan, and one lesion's tracking UID: identifiers come from our own files, never from the request.
  if (body.kind === "readback" && body.patient && body.tp && /^[A-Za-z0-9_]+$/.test(body.patient)) {
    const s = await standardsFor(body.patient);
    const scan = s?.scans.find((x) => x.tp === body.tp);
    if (!s || !scan) return Response.json({ ok: false, detail: "Unknown scan." }, { status: 404 });
    const lesion = s.lesions.find((l) => l.label === (body as { lesion?: string }).lesion) ?? s.lesions.find((l) => l.scans[body.tp!]);
    return Response.json(await readBack({ studyUid: scan.study_uid, srSeriesUid: scan.sr?.series_uid ?? null, srSopUid: scan.sr?.sop_uid ?? null, trackingUid: lesion?.tracking_uid ?? null }));
  }
  return Response.json({ ok: false, status: 400, detail: "Nothing to send." }, { status: 400 });
}
