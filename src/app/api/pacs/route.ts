import { archive, look, retrieveSource, send, status, verify } from "@/lib/server/pacs";
import { isJson, readJsonObject } from "@/lib/server/body";
import { isPublicCopy } from "@/lib/server/siim";
import { asked, readRefused, whyRefused, writeRefused } from "@/lib/server/origin";

// The imaging archive panel: query, retrieve, store and verify over DICOMweb (pacs.ts). The
// archive's credentials stay on this server; the browser sees only what the archive answered.
// Every action is refused when another site asks for it, like sending is in /api/siim: a read
// here still spends the shared server's requests with this computer's key.

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_]{1,40}$/, TP = /^\d\d$/;

export async function GET(req: Request) {
  // Which archive is configured is told to this app's own pages only. (The public copy has none to tell.)
  if (!isPublicCopy() && readRefused(asked(req))) return Response.json({ archive: null, connected: false, why: "Only this app's PACS panel can ask." }, { status: 403, headers: { "cache-control": "no-store" } });
  const a = archive();
  return Response.json({ archive: a.name, connected: a.ready, why: a.why }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const refused = whyRefused(isJson(req) ? writeRefused(asked(req)) : "site", "Only this app's PACS panel can ask the archive.");
  if (refused) return Response.json({ ok: false, detail: refused, calls: [] }, { status: 403 });
  const read = await readJsonObject(req, 10_000);
  if (!read.ok) return Response.json({ ok: false, detail: read.message, calls: [] }, { status: read.status });
  const { action, patient, tp } = read.value;
  if (action === "status") return Response.json(await status());
  if (typeof patient !== "string" || !ID.test(patient) || typeof tp !== "string" || !TP.test(tp)) return Response.json({ ok: false, detail: "Unknown scan.", calls: [] }, { status: 400 });
  if (action === "look") return Response.json(await look(patient, tp));
  if (action === "retrieve") return Response.json(await retrieveSource(patient, tp));
  if (action === "send") return Response.json(await send(patient, tp, "derived"));
  if (action === "send-source") return Response.json(await send(patient, tp, "source"));
  if (action === "verify") return Response.json(await verify(patient, tp));
  return Response.json({ ok: false, detail: "Unknown action.", calls: [] }, { status: 400 });
}
