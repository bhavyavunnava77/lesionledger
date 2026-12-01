import { candidates } from "@/lib/server/provenance";

// The trained candidates and their provenance, for the trace and the Models page. Read-only.
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ candidates: await candidates() });
}
