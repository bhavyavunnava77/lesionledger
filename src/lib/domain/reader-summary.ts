// What one reader has done, added up from the files the app gave them: review records
// (decisions on outlines, from Export) and feedback records (corrections, from the
// trainer). It is the reader's own mirror: time spent, what they decided, how far their
// corrections moved a model's outline. It is not a score. Nothing here says who is right.

export type ReaderSummary = {
  reader: string;
  patients: string[];
  /** From review records. */
  reads: { scans: number; activeSeconds: number; decisions: number; agree: number; disagree: number; unsure: number; lookBacks: number; secondsPerLesion: number | null;
    /** Calls on places only a model outlined. */
    modelMarks: { real: number; not_a_lesion: number; unsure: number; unanswered: number } };
  /** From the trainer's feedback records. */
  corrections: { scans: number; activeSeconds: number; fromEmpty: number; addedMl: number; removedMl: number; meanOverlap: number | null; marksRemoved: number; regionsAdded: number; tools: Record<string, number> };
};

type Rec = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** Sorts a pile of files into readers. A file that is neither kind of record is counted and left out. */
export function summarize(files: unknown[]): { readers: ReaderSummary[]; skipped: number } {
  const by = new Map<string, { s: ReaderSummary; perLesion: number[]; overlaps: number[] }>();
  let skipped = 0;
  const of = (reader: string) => {
    let x = by.get(reader);
    if (!x) {
      x = { perLesion: [], overlaps: [], s: { reader, patients: [],
        reads: { scans: 0, activeSeconds: 0, decisions: 0, agree: 0, disagree: 0, unsure: 0, lookBacks: 0, secondsPerLesion: null, modelMarks: { real: 0, not_a_lesion: 0, unsure: 0, unanswered: 0 } },
        corrections: { scans: 0, activeSeconds: 0, fromEmpty: 0, addedMl: 0, removedMl: 0, meanOverlap: null, marksRemoved: 0, regionsAdded: 0, tools: {} } } };
      by.set(reader, x);
    }
    return x;
  };
  for (const f of files) {
    const r = f as Rec | null;
    if (!r || typeof r !== "object" || typeof r.reader !== "string" || typeof r.patient !== "string") { skipped++; continue; }
    if (r.record === "outline review" && Array.isArray(r.items)) {
      const x = of(r.reader), s = x.s.reads;
      if (!x.s.patients.includes(r.patient)) x.s.patients.push(r.patient);
      s.scans++;
      s.activeSeconds += num((r.reading_time as Rec | null)?.active_seconds);
      for (const i of r.items as Rec[]) {
        s.decisions++;
        if (i.agreement === "agree") s.agree++; else if (i.agreement === "disagree") s.disagree++; else s.unsure++;
        if (i.look_back) s.lookBacks++;
        if (typeof i.active_seconds === "number") x.perLesion.push(i.active_seconds);
      }
      for (const m of (r.second_readers as Rec[] | undefined) ?? []) for (const mark of (m.model_only as Rec[] | undefined) ?? []) {
        const call = mark.reader_call;
        if (call === "real" || call === "not_a_lesion" || call === "unsure") s.modelMarks[call]++; else s.modelMarks.unanswered++;
      }
    } else if (r.record === "outline correction" && r.change && typeof r.change === "object") {
      const x = of(r.reader), s = x.s.corrections, ch = r.change as Rec;
      if (!x.s.patients.includes(r.patient)) x.s.patients.push(r.patient);
      s.scans++;
      s.activeSeconds += num((r.reading_time as Rec | null)?.active_seconds);
      if (!r.started_from) s.fromEmpty++;
      s.addedMl += num(ch.added_ml); s.removedMl += num(ch.removed_ml);
      s.marksRemoved += num(ch.marks_removed); s.regionsAdded += num(ch.regions_added);
      if (typeof ch.dice === "number") x.overlaps.push(ch.dice);
      for (const [tool, n] of Object.entries((r.tools_used as Record<string, unknown> | undefined) ?? {})) s.tools[tool] = (s.tools[tool] ?? 0) + num(n);
    } else skipped++;
  }
  const readers = [...by.values()].map(({ s, perLesion, overlaps }) => {
    s.patients.sort();
    s.reads.secondsPerLesion = median(perLesion);
    s.corrections.addedMl = round(s.corrections.addedMl); s.corrections.removedMl = round(s.corrections.removedMl);
    s.corrections.meanOverlap = overlaps.length ? round(overlaps.reduce((a, b) => a + b, 0) / overlaps.length, 2) : null;
    return s;
  }).sort((a, b) => a.reader.localeCompare(b.reader));
  return { readers, skipped };
}
