import { cardsFor, CORS, draftOf, refuse, scanFor, SERVICE_ID, type HookRequest } from "@/lib/domain/cds";
import { caseIndex, followUpCase, standardsFor } from "@/lib/server/cases";

// The sign-off check, called by a reporting system at sign-off (CDS Hooks 2.0). Answers with
// cards; never stores what it was sent.

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if ((await ctx.params).id !== SERVICE_ID) return Response.json({ error: "No such service." }, { status: 404, headers: CORS });
  let body: HookRequest;
  try { body = await req.json(); } catch { return Response.json({ error: "The body is not JSON." }, { status: 400, headers: CORS }); }
  const why = refuse(body);
  if (why) return Response.json({ error: why }, { status: 400, headers: CORS });
  const uid = String(body.context!.studyInstanceUid), priorUid = body.context!.priorStudyInstanceUid as string | undefined;
  // Find the patient by the study: the UID is the only identifier a reporting system needs to send.
  for (const { id } of (await caseIndex()).ucsd) {
    const s = await standardsFor(id);
    const current = s ? scanFor(s, uid) : null;
    if (!s || !current) continue;
    const c = await followUpCase(id);
    if (!c) break;
    const order = c.scans.map((x) => x.tp);
    const prior = priorUid ? scanFor(s, priorUid) : order[order.indexOf(current) - 1] ?? null;
    if (!prior || order.indexOf(prior) >= order.indexOf(current)) {
      return Response.json({ error: priorUid ? "The prior study is not an earlier study of the same patient." : "This is the patient's first study: there is nothing to compare." }, { status: 400, headers: CORS });
    }
    const base = new URL(req.url).origin;
    return Response.json({ cards: cardsFor(c, prior, current, draftOf(body)!, base, () => crypto.randomUUID()) }, { headers: CORS });
  }
  // Not a study this prototype holds: no advice, as the specification asks.
  return Response.json({ cards: [] }, { headers: CORS });
}
