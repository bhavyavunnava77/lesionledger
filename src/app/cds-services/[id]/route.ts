import { cardsFor, CORS, draftOf, refuse, scanFor, SERVICE_ID, type HookRequest } from "@/lib/domain/cds";
import { caseIndex, followUpCase, standardsFor } from "@/lib/server/cases";
import { readJsonObject } from "@/lib/server/body";
import { baseOf } from "@/lib/server/origin";

// The sign-off check, called by a reporting system at sign-off (CDS Hooks 2.0). Answers with
// cards; never stores what it was sent. Open to any caller, so the request is read with a
// ceiling: a hook call with one impression is a few kilobytes.

export const dynamic = "force-dynamic";
const MAX_BODY = 64_000;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if ((await ctx.params).id !== SERVICE_ID) return Response.json({ error: "No such service." }, { status: 404, headers: CORS });
  const read = await readJsonObject(req, MAX_BODY);
  if (!read.ok) return Response.json({ error: read.status === 413 ? "The request is too large for this service." : read.message === "Not JSON." ? "The body is not JSON." : "The body is not a CDS Hooks request." }, { status: read.status, headers: CORS });
  const body = read.value as HookRequest;
  const why = refuse(body);
  if (why) return Response.json({ error: why }, { status: 400, headers: CORS });
  const uid = String(body.context!.studyInstanceUid), priorUid = body.context!.priorStudyInstanceUid as string | null | undefined;
  // Find the patient by the study: the UID is the only identifier a reporting system needs to send.
  for (const { id } of (await caseIndex()).ucsd) {
    const s = await standardsFor(id);
    const current = s ? scanFor(s, uid) : null;
    if (!s || !current) continue;
    const c = await followUpCase(id);
    if (!c) break;
    const order = c.scans.map((x) => x.tp);
    const at = order.indexOf(current);
    if (priorUid) {
      // A prior the caller named must be an earlier study of this patient: anything else is the caller's mistake.
      const prior = scanFor(s, priorUid);
      if (!prior || at < 0 || order.indexOf(prior) < 0 || order.indexOf(prior) >= at) return Response.json({ error: "The prior study is not an earlier study of the same patient." }, { status: 400, headers: CORS });
      return Response.json({ cards: cardsFor(c, prior, current, draftOf(body)!, baseOf(req), () => crypto.randomUUID()) }, { headers: CORS });
    }
    // No prior named: the study before it. A first study has nothing to compare, which is
    // not an error in the call: there is no advice to give, so no cards.
    if (at < 1) break;
    return Response.json({ cards: cardsFor(c, order[at - 1], current, draftOf(body)!, baseOf(req), () => crypto.randomUUID()) }, { headers: CORS });
  }
  // Not a study this prototype holds, or nothing to compare it with: no advice, as the specification asks.
  return Response.json({ cards: [] }, { headers: CORS });
}
