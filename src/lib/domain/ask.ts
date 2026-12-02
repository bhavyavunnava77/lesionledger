// Asking the registry a question in plain words.
//
// Claude turns the question into a filter (a Query). It answers nothing itself. Rules here
// run the filter over every lesion of the registry and count. The filter is then written
// back in plain words, by rules, so the reader can see exactly what was asked of the data.
// Whatever the question, the answer is a count in the collection's expert annotations: a
// pattern in annotations, never a count of lesions a radiologist missed.

export type Pattern = "any" | "came_back" | "new_after_first_scan" | "present_from_first_scan" | "gone_by_last_scan" | "grew" | "shrank";
export const PATTERNS: Pattern[] = ["any", "came_back", "new_after_first_scan", "present_from_first_scan", "gone_by_last_scan", "grew", "shrank"];

export type Query = {
  /** What a lesion must have done over the patient's scans. */
  pattern: Pattern;
  /** The largest the lesion ever measured (mm). */
  largest_mm_min: number | null;
  largest_mm_max: number | null;
  /** Radiation recorded between the scan where the lesion was first seen and a later scan. */
  radiation_after_first_seen: boolean | null;
  /** For lesions that came back: larger on return than ever before (by 3 mm and 20%). */
  came_back_larger: boolean | null;
  /** First outlined on a scan made at a higher field strength than the scan before. */
  first_seen_on_stronger_scanner: boolean | null;
  /** Conditions on the patient. */
  primary: string | null;
  sex: "Female" | "Male" | null;
  min_scans: number | null;
  /** A patient counts when at least this many of their lesions match. */
  min_matching_lesions: number;
};

export const EMPTY: Query = { pattern: "any", largest_mm_min: null, largest_mm_max: null, radiation_after_first_seen: null, came_back_larger: null, first_seen_on_stronger_scanner: null, primary: null, sex: null, min_scans: null, min_matching_lesions: 1 };

export type AskPatient = { id: string; primary: string; sex: string; scans: number; field: (number | null)[]; radiation: boolean[]; tracks: { d: (number | null)[] }[] };

/**
 * What Claude may return, made safe: unknown values are dropped, numbers are kept in range, and the cancer type must be one the registry holds.
 * A cancer type the registry does not hold is named back to the reader only when the reader's own question contains it: words the model
 * supplied are never shown as if the reader had asked for them.
 */
export function normalize(raw: unknown, primaries: string[], question = ""): { query: Query; dropped: string[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const dropped: string[] = [];
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
  const q: Query = { ...EMPTY };
  if (PATTERNS.includes(r.pattern as Pattern)) q.pattern = r.pattern as Pattern;
  q.largest_mm_min = num(r.largest_mm_min, 0, 200);
  q.largest_mm_max = num(r.largest_mm_max, 0, 200);
  if (q.largest_mm_min != null && q.largest_mm_max != null && q.largest_mm_min > q.largest_mm_max) [q.largest_mm_min, q.largest_mm_max] = [q.largest_mm_max, q.largest_mm_min];
  q.radiation_after_first_seen = bool(r.radiation_after_first_seen);
  q.came_back_larger = q.pattern === "came_back" ? bool(r.came_back_larger) : null;
  q.first_seen_on_stronger_scanner = bool(r.first_seen_on_stronger_scanner);
  if (typeof r.primary === "string" && r.primary.trim()) {
    const hit = primaries.find((p) => p.toLowerCase() === (r.primary as string).trim().toLowerCase());
    const given = (r.primary as string).trim().slice(0, 40);
    if (hit) q.primary = hit;
    else dropped.push(question.toLowerCase().includes(given.toLowerCase()) ? `cancer type "${given}"` : "the cancer type asked for");
  }
  if (r.sex === "Female" || r.sex === "Male") q.sex = r.sex;
  const scans = num(r.min_scans, 1, 20);
  q.min_scans = scans == null ? null : Math.round(scans);
  q.min_matching_lesions = Math.round(num(r.min_matching_lesions, 1, 1000) ?? 1);
  return { query: q, dropped };
}

const mm = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)} mm`;
const DID: Record<Pattern, string> = {
  any: "", came_back: "that were outlined, then not outlined on a later scan, then outlined again",
  new_after_first_scan: "first outlined after the patient's first scan", present_from_first_scan: "outlined on the patient's first scan",
  gone_by_last_scan: "outlined earlier and not outlined on the patient's last scan",
  grew: "that grew between first and last sighting (by 3 mm and 20%)", shrank: "that shrank between first and last sighting (by 3 mm and 30%)",
};

/** The filter in plain words, written by rules from the filter itself. */
export function describe(q: Query): string {
  const lesion: string[] = [];
  if (DID[q.pattern]) lesion.push(DID[q.pattern]);
  if (q.came_back_larger === true) lesion.push("larger on return than ever before");
  if (q.came_back_larger === false) lesion.push("not larger on return than before");
  if (q.largest_mm_min != null && q.largest_mm_max != null) lesion.push(`whose largest size was ${mm(q.largest_mm_min)} to ${mm(q.largest_mm_max)}`);
  else if (q.largest_mm_min != null) lesion.push(`that reached ${mm(q.largest_mm_min)} or more`);
  else if (q.largest_mm_max != null) lesion.push(`that never exceeded ${mm(q.largest_mm_max)}`);
  if (q.radiation_after_first_seen === true) lesion.push("with radiation recorded after they were first seen");
  if (q.radiation_after_first_seen === false) lesion.push("with no radiation recorded after they were first seen");
  if (q.first_seen_on_stronger_scanner === true) lesion.push("first outlined on a scan at a higher field strength than the one before");
  if (q.first_seen_on_stronger_scanner === false) lesion.push("not first outlined on a stronger scanner");
  const patient: string[] = [];
  if (q.primary) patient.push(`${q.primary.toLowerCase()} primary`);
  if (q.sex) patient.push(q.sex.toLowerCase());
  if (q.min_scans) patient.push(`${q.min_scans} or more scans`);
  const who = patient.length ? ` in patients with ${patient.join(", ")}` : "";
  const many = q.min_matching_lesions > 1 ? ` A patient counts with ${q.min_matching_lesions} or more such lesions.` : "";
  return `Lesions${lesion.length ? ` ${lesion.join(", ")}` : ""}${who}.${many}`;
}

/** Does one lesion's line of diameters match the lesion part of the filter? */
export function lesionMatches(q: Query, d: (number | null)[], field: (number | null)[], radiation: boolean[]): boolean {
  const seen = d.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0);
  if (!seen.length) return false;
  const first = seen[0], last = seen[seen.length - 1];
  const vals = seen.map((i) => d[i] as number);
  const largest = Math.max(...vals);
  if (q.largest_mm_min != null && largest < q.largest_mm_min) return false;
  if (q.largest_mm_max != null && largest > q.largest_mm_max) return false;
  // Back: present on a scan, absent on the next one or more, present again.
  let back = false, backLarger = false;
  for (const k of seen) {
    if (k > first && d[k - 1] == null) {
      back = true;
      const before = Math.max(...seen.filter((i) => i < k).map((i) => d[i] as number));
      if ((d[k] as number) >= before + 3 && (d[k] as number) >= before * 1.2) backLarger = true;
    }
  }
  const a = d[first] as number, b = d[last] as number;
  switch (q.pattern) {
    case "came_back": if (!back) return false; break;
    case "new_after_first_scan": if (first === 0) return false; break;
    case "present_from_first_scan": if (first !== 0) return false; break;
    case "gone_by_last_scan": if (last === d.length - 1) return false; break;
    case "grew": if (!(last > first && b >= a + 3 && b >= a * 1.2)) return false; break;
    case "shrank": if (!(last > first && b <= a - 3 && b <= a * 0.7)) return false; break;
  }
  if (q.came_back_larger != null && backLarger !== q.came_back_larger) return false;
  if (q.radiation_after_first_seen != null && radiation.slice(first + 1).some(Boolean) !== q.radiation_after_first_seen) return false;
  if (q.first_seen_on_stronger_scanner != null) {
    const up = first > 0 && field[first] != null && field[first - 1] != null && (field[first] as number) > (field[first - 1] as number);
    if (up !== q.first_seen_on_stronger_scanner) return false;
  }
  return true;
}

export type Answer = {
  lesions: number; patients: number;
  /** Out of: the lesions and patients left after the patient part of the filter alone. */
  ofLesions: number; ofPatients: number;
  top: { id: string; primary: string; matching: number; lesions: number; scans: number }[];
};

export function evaluate(q: Query, patients: AskPatient[]): Answer {
  let lesions = 0, ofLesions = 0, ofPatients = 0;
  const hits: Answer["top"] = [];
  for (const p of patients) {
    if (q.primary && p.primary !== q.primary) continue;
    if (q.sex && p.sex !== q.sex) continue;
    if (q.min_scans && p.scans < q.min_scans) continue;
    ofPatients++;
    ofLesions += p.tracks.length;
    const n = p.tracks.filter((t) => lesionMatches(q, t.d, p.field, p.radiation)).length;
    if (n >= q.min_matching_lesions && n > 0) {
      lesions += n;
      hits.push({ id: p.id, primary: p.primary || "Not given", matching: n, lesions: p.tracks.length, scans: p.scans });
    }
  }
  hits.sort((x, y) => y.matching - x.matching || x.id.localeCompare(y.id));
  return { lesions, patients: hits.length, ofLesions, ofPatients, top: hits.slice(0, 12) };
}

/** Questions that can be asked with no model at all: the filters are written here by hand. */
export const EXAMPLES: { question: string; query: Query }[] = [
  { question: "Lesions that came back after a scan without them", query: { ...EMPTY, pattern: "came_back" } },
  { question: "Lesions that came back larger than they had ever been, after radiation", query: { ...EMPTY, pattern: "came_back", came_back_larger: true, radiation_after_first_seen: true } },
  { question: "New lesions of 5 mm or more in melanoma patients", query: { ...EMPTY, pattern: "new_after_first_scan", largest_mm_min: 5, primary: "Melanoma" } },
  { question: "Small lesions first seen when the scanner got stronger", query: { ...EMPTY, pattern: "new_after_first_scan", largest_mm_max: 5, first_seen_on_stronger_scanner: true } },
];
