import { notFound } from "next/navigation";
import { Tissue } from "@/components/tissue";
import { caseIndex, tissueCase } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

// Read from the slide files' own headers (the same for all five): scanned at 20x,
// 0.5254 micrometres per pixel. See docs/DATA_CHECK.md.
const SLIDE = { mpp: 0.5254, power: 20 };

export default async function TissuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, index] = await Promise.all([tissueCase(id), caseIndex()]);
  if (!c) notFound();
  return <Tissue c={c} cases={index.yale} slide={SLIDE} />;
}
