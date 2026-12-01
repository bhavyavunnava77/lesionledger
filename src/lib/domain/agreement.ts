import type { Agreement, reviewRecord } from "./exports";

// Two readers, the same scans: where do their decisions on the outlines differ?
// Each reader exports a review record from the reading screen; this compares two of them.
// It measures agreement between readers. It does not measure who is right, and both
// readers saw the same outlines, which tends to pull their answers together.

export type ReviewRecord = ReturnType<typeof reviewRecord>;
type Item = ReviewRecord["items"][number];

/** Kappa on fewer lesions than this is noise, so it is not shown. */
export const KAPPA_MIN = 20;

/** A parsed file is a review record, or a sentence saying why it is not. */
export function parseRecord(json: unknown): { ok: true; record: ReviewRecord } | { ok: false; why: string } {
  const r = json as Partial<ReviewRecord> | null;
  if (!r || typeof r !== "object" || r.record !== "outline review") return { ok: false, why: "This is not a review record from the Export screen." };
  if (typeof r.patient !== "string" || typeof r.current_scan !== "number" || typeof r.prior_scan !== "number" || !Array.isArray(r.items)) return { ok: false, why: "The record is incomplete." };
  const good = r.items.every((i) => i && typeof i.lesion === "string" && ["agree", "disagree", "unsure"].includes(i.agreement));
  if (!good) return { ok: false, why: "The record holds a decision this page does not know." };
  return { ok: true, record: r as ReviewRecord };
}

export type Compared = {
  /** False when the two records are for different patients or scans: nothing is compared. */
  sameScans: boolean;
  /** False when the readers were shown outlines from different sources or model versions. */
  sameOutlines: boolean;
  rows: { lesion: string; change: string; diameter_mm: number; image: number; a: Item | null; b: Item | null; same: boolean | null }[];
  both: number;
  same: number;
  onlyA: number;
  onlyB: number;
  /** Cohen's kappa over agree / disagree / unsure; null when too few lesions or when it is undefined. */
  kappa: number | null;
  kappaNote: string;
};

const num = (label: string) => Number(label.replace(/\D/g, "")) || 0;

export function compareRecords(a: ReviewRecord, b: ReviewRecord): Compared {
  const sameScans = a.patient === b.patient && a.prior_scan === b.prior_scan && a.current_scan === b.current_scan;
  const model = (r: ReviewRecord) => (r.outline_model ? `${r.outline_model.model} ${r.outline_model.version}` : "");
  const sameOutlines = a.outline_source === b.outline_source && model(a) === model(b);
  if (!sameScans) return { sameScans, sameOutlines, rows: [], both: 0, same: 0, onlyA: 0, onlyB: 0, kappa: null, kappaNote: "" };
  const A = new Map(a.items.map((i) => [i.lesion, i])), B = new Map(b.items.map((i) => [i.lesion, i]));
  const labels = [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => num(x) - num(y));
  const rows = labels.map((lesion) => {
    const ia = A.get(lesion) ?? null, ib = B.get(lesion) ?? null;
    const any = (ia ?? ib)!;
    return { lesion, change: any.change, diameter_mm: any.diameter_mm, image: any.image, a: ia, b: ib, same: ia && ib ? ia.agreement === ib.agreement : null };
  });
  // Differences first: they are what the two readers should look at together.
  rows.sort((x, y) => Number(x.same !== false) - Number(y.same !== false));
  const paired = rows.filter((r) => r.a && r.b);
  const same = paired.filter((r) => r.same).length;
  let kappa: number | null = null;
  let kappaNote = `Kappa is not shown under ${KAPPA_MIN} lesions that both readers decided: on so few it is noise.`;
  if (paired.length >= KAPPA_MIN) {
    const cats: Agreement[] = ["agree", "disagree", "unsure"];
    const n = paired.length;
    const pe = cats.reduce((sum, c) => sum + (paired.filter((r) => r.a!.agreement === c).length / n) * (paired.filter((r) => r.b!.agreement === c).length / n), 0);
    if (pe >= 1) kappaNote = "Kappa is undefined here: both readers gave the same single answer to every lesion.";
    else { kappa = Math.round(((same / n - pe) / (1 - pe)) * 100) / 100; kappaNote = "Cohen's kappa over three answers: real, not a lesion, unsure."; }
  }
  return { sameScans, sameOutlines, rows, both: paired.length, same, onlyA: rows.filter((r) => r.a && !r.b).length, onlyB: rows.filter((r) => !r.a && r.b).length, kappa, kappaNote };
}
