import { caseIndex, followUpCase } from "@/lib/server/cases";
import { compare } from "@/lib/domain/ledger";
import { StudyBoard } from "@/components/study-board";
import type { Task } from "@/lib/domain/study";

export const dynamic = "force-dynamic";

// The reader study's reading list: every pair of consecutive scans, in the demo patients,
// with at least one flagged lesion. Each reader gets their own order and arms (study.ts).
export default async function StudyPage() {
  const tasks: (Task & { lesions: number[] })[] = [];
  for (const { id } of (await caseIndex()).ucsd) {
    const c = await followUpCase(id);
    if (!c) continue;
    const tps = c.scans.map((s) => s.tp);
    for (let i = 1; i < tps.length; i++) {
      const lesions = compare(c, tps[i - 1], tps[i]).filter((r) => r.needsAccount).map((r) => r.id);
      if (lesions.length) tasks.push({ caseId: id, prior: tps[i - 1], current: tps[i], flagged: lesions.length, lesions });
    }
  }
  return <StudyBoard tasks={tasks} />;
}
