import { readFile } from "node:fs/promises";
import path from "node:path";
import type { RawReaderModel } from "@/lib/domain/reader-model";

// Every radiologist's own curated model, as the retraining loop left it on this computer:
// retrain/registry.json (their versions carry "reader"), retrain/reviews/cycle-latest.json (their
// cadence and reading time), results/readers/<slug>/ (their scores and gate answers) and
// retrain/mixture/router-<slug>.json (their mixture). Read-only: the app never trains or promotes.

async function read<T>(...parts: string[]): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), ...parts), "utf8")) as T;
  } catch {
    return null;
  }
}

/** The loop's own workspace name for a reader (retrain/readers.py: slug). */
export function slugOf(reader: string): string {
  return reader.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "reader";
}

type Version = NonNullable<RawReaderModel["version"]> & { reader?: string | null; trained_on_scans?: unknown };
type CycleReader = NonNullable<RawReaderModel["cycle"]> & { reader: string | null };

export async function readerModels(): Promise<RawReaderModel[]> {
  const [registry, cycle] = await Promise.all([
    read<{ versions: Version[] }>("retrain", "registry.json"),
    read<{ readers?: CycleReader[]; cadence?: RawReaderModel["cadence"] }>("retrain", "reviews", "cycle-latest.json"),
  ]);
  const versions = (registry?.versions ?? []).filter((v) => v.reader);
  const names = new Set<string>([...versions.map((v) => v.reader as string), ...(cycle?.readers ?? []).flatMap((r) => (r.reader ? [r.reader] : []))]);
  const out: RawReaderModel[] = [];
  for (const reader of [...names].sort((a, b) => a.localeCompare(b))) {
    const slug = slugOf(reader);
    const mine = versions.filter((v) => v.reader === reader);
    const v = mine[mine.length - 1];
    const [report, gate, router, look] = await Promise.all([
      read<RawReaderModel["report"]>("results", "readers", slug, "mixture_report.json"),
      read<{ gates: RawReaderModel["gates"] }>("results", "readers", slug, "gate.json"),
      read<RawReaderModel["router"]>("retrain", "mixture", `router-${slug}.json`),
      read<{ summary: NonNullable<RawReaderModel["secondLook"]> }>("results", "readers", slug, "second_look.json"),
    ]);
    const c = (cycle?.readers ?? []).find((r) => r.reader === reader) ?? null;
    out.push({
      reader, slug,
      version: v ? { ...v, trained_on_scans: Array.isArray(v.trained_on_scans) ? v.trained_on_scans.length : (v.trained_on_scans as number | undefined) } : null,
      report, gates: gate?.gates ?? null, router: router ? { experts: router.experts, weights: router.weights } : null,
      cycle: c ? { scans: c.scans, patients: c.patients, test_scans: c.test_scans, reading_time: c.reading_time, due: c.due } : null,
      cadence: cycle?.cadence ?? null,
      secondLook: look?.summary ?? null,
    });
  }
  return out;
}
