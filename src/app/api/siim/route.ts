import { checkServer, postBundle, readBack, refusal, siimKey, stowScan } from "@/lib/server/siim";
import { standardsFor } from "@/lib/server/cases";
import { isJson, readJsonObject } from "@/lib/server/body";
import { asked, readRefused, whyRefused, writeRefused } from "@/lib/server/origin";

// Whether this computer can reach the hackathon server, and the two things a reader can
// send there: the accepted findings (FHIR) and one scan's DICOM files. The key belongs on
// the presenter's computer only: a publicly hosted copy must run without SIIM_API_KEY,
// because this app has no sign-in and anyone with the link could otherwise press Send.

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_]{1,40}$/, TP = /^\d\d$/;

// ?check=1 makes one read on the server to see whether the key is accepted (kept for half a
// minute). It is refused when another site asks for it, and at an address that is not on
// this server's list; a direct request (no browser) on this computer is the presenter's own.
export async function GET(req: Request) {
  const connected = Boolean(siimKey());
  if (new URL(req.url).searchParams.get("check") !== "1") return Response.json({ connected });
  const refused = whyRefused(readRefused(asked(req)), "Only this app's Export screen can ask for the check.");
  if (refused) return Response.json({ connected, check: connected ? { ok: false, status: 403, detail: refused } : null }, { status: 403 });
  return Response.json({ connected, check: connected ? await checkServer() : null }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (!siimKey()) return Response.json({ ok: false, status: 0, detail: "No key on this computer." }, { status: 503 });
  // Only this app's own Export screen may ask for a send: another site open in the same
  // browser cannot, and neither can a plain form post.
  const refused = whyRefused(isJson(req) ? writeRefused(asked(req)) : "site", "Sending is only possible from this app's Export screen.");
  if (refused) return Response.json({ ok: false, status: 403, detail: refused }, { status: 403 });
  const read = await readJsonObject(req, 2_000_000);
  if (!read.ok) return Response.json({ ok: false, status: read.status, detail: read.status === 413 ? "Too large." : read.message }, { status: read.status });
  const { kind, bundle, patient, tp, lesion } = read.value;
  if (kind === "fhir") {
    const why = refusal(bundle);
    if (why) return Response.json({ ok: false, status: 400, detail: why }, { status: 400 });
    return Response.json(await postBundle(bundle));
  }
  const scan = typeof patient === "string" && ID.test(patient) && typeof tp === "string" && TP.test(tp) ? { patient, tp } : null;
  if ((kind === "dicom" || kind === "readback") && !scan) return Response.json({ ok: false, status: 400, detail: "Unknown scan." }, { status: 400 });
  if (kind === "dicom" && scan) return Response.json(await stowScan(scan.patient, scan.tp));
  // Read back what was sent for one scan, and one lesion's tracking UID: identifiers come from our own files, never from the request.
  if (kind === "readback" && scan) {
    const s = await standardsFor(scan.patient);
    const found = s?.scans.find((x) => x.tp === scan.tp);
    if (!s || !found) return Response.json({ ok: false, detail: "Unknown scan." }, { status: 404 });
    const one = (typeof lesion === "string" ? s.lesions.find((l) => l.label === lesion) : undefined) ?? s.lesions.find((l) => l.scans[scan.tp]);
    return Response.json(await readBack({ studyUid: found.study_uid, srSeriesUid: found.sr?.series_uid ?? null, srSopUid: found.sr?.sop_uid ?? null, trackingUid: one?.tracking_uid ?? null }));
  }
  return Response.json({ ok: false, status: 400, detail: "Nothing to send." }, { status: 400 });
}
