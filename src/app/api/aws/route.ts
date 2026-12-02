import { awsStatus, sendsCorrections } from "@/lib/server/aws";
import { asked, readRefused, whyRefused } from "@/lib/server/origin";
import { isPublicCopy } from "@/lib/server/siim";

// What is on AWS now, for the Models page: the SageMaker jobs that ran and what the private
// S3 bucket holds. Read-only. A copy with no AWS sign-in answers { connected: false }.
// The answer describes a private account, so it is given to this app's own pages only, at
// an address on this server's list; the bucket's name is not part of it.

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // The public copy never asks AWS anything: it says so to whoever asks.
  if (isPublicCopy()) return Response.json({ ...(await awsStatus()), sendsCorrections: false });
  const refused = whyRefused(readRefused(asked(req)), "Only this app's Models page can ask what is on AWS.");
  if (refused) return Response.json({ connected: false, why: refused, sendsCorrections: false }, { status: 403, headers: { "cache-control": "no-store" } });
  return Response.json({ ...(await awsStatus()), sendsCorrections: sendsCorrections() }, { headers: { "cache-control": "no-store" } });
}
