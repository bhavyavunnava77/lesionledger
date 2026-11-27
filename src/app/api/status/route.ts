import { aiProvider, modelId } from "@/lib/server/ai";
import { caseIndex } from "@/lib/server/cases";

export async function GET() {
  const provider = aiProvider();
  const index = await caseIndex();
  return Response.json({ ok: true, ai: { provider, model: provider === "none" ? null : modelId(provider) }, cases: { followUp: index.ucsd.length, tissue: index.yale.length } }, { headers: { "cache-control": "no-store" } });
}
