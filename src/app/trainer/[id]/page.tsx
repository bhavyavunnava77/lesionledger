import { notFound } from "next/navigation";
import { Trainer } from "@/components/trainer";
import { followUpCase } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

// The trainer: one scan, the model's outline as an editable layer, and a clock. The
// reader corrects the outline; what they changed and how long it took is the feedback.
export default async function TrainerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ scan?: string; model?: string; start?: string; lesion?: string }> }) {
  const [{ id }, { scan, model, start, lesion }] = await Promise.all([params, searchParams]);
  const c = await followUpCase(id);
  if (!c) notFound();
  const tp = c.scans.find((s) => s.tp === scan)?.tp ?? c.scans[c.scans.length - 1].tp;
  const from = c.moreModels?.[tp]?.find((m) => m.key === model)?.key ?? "";
  // "Edit outline" on the reading screen opens the expert's outline of one lesion here, to correct.
  const expertStart = start === "expert";
  const focus = Number(lesion);
  return <Trainer key={`${c.id}-${tp}-${expertStart ? "expert" : from}`} c={c} tp={tp} modelKey={from} expert={expertStart} focus={Number.isInteger(focus) && focus > 0 ? focus : null} />;
}
