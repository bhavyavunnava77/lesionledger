import { notFound } from "next/navigation";
import { Workstation } from "@/components/workstation";
import { caseIndex, followUpCase } from "@/lib/server/cases";
import { aiProvider } from "@/lib/server/ai";
import { lookbackEvidence } from "@/lib/server/evidence";

export const dynamic = "force-dynamic";

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, index, evidence] = await Promise.all([followUpCase(id), caseIndex(), lookbackEvidence()]);
  if (!c) notFound();
  return <Workstation key={c.id} c={c} cases={index.ucsd} ai={{ provider: aiProvider() }} evidence={evidence} />;
}
