import { CORS, SERVICE } from "@/lib/domain/cds";

// CDS Hooks discovery (HL7 CDS Hooks 2.0): GET {base}/cds-services lists the services here.
// Open to any origin: it holds no patient data and no key, and CDS clients call it from browsers.

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ services: [SERVICE] }, { headers: CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
