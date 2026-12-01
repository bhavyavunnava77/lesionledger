import { awsStatus, sendsCorrections } from "@/lib/server/aws";

// What is on AWS now, for the Models page: the SageMaker jobs that ran and what the private
// S3 bucket holds. Read-only. A copy with no AWS sign-in answers { connected: false }.

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ ...(await awsStatus()), sendsCorrections: sendsCorrections() });
}
