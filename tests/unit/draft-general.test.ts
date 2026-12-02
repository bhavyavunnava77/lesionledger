import { describe, expect, it } from "vitest";
import { compare } from "@/lib/domain/ledger";
import { check, claims, open } from "@/lib/domain/draft";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

// A sentence about one lesion speaks for that lesion only. Found by the reconciliation evaluation
// (evaluation/reconciliation.eval.ts): a labelled sentence about one new lesion used to count as
// a general mention of "new" and silenced the check for a second new lesion left out.

const entry = (d: number): ScanEntry => ({ volume_ml: 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 4, side: "left" });
const scan = (tp: string): ScanMeta => ({ tp, field_strength_t: 3, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });
const CASE: Case = {
  id: "TEST", source: "test", primary: "Lung", sex: "Male", age_first_scan: 60, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01"), scan("02"), scan("03")],
  tracks: [
    { id: 1, scans: { "02": entry(6) }, cavity_at: {} },                      // new on scan 2
    { id: 2, scans: { "02": entry(4) }, cavity_at: {} },                      // new on scan 2
    { id: 3, scans: { "01": entry(5), "02": entry(12) }, cavity_at: {} },     // larger on scan 2
    { id: 4, scans: { "01": entry(5), "03": entry(7) }, cavity_at: {} },      // back on scan 3
  ],
};
const rows = compare(CASE, "01", "02");
const confirmed = { 1: "confirmed", 2: "confirmed", 3: "confirmed" } as const;
const openLabels = (draft: string, links = {}) => open(check(draft, rows, confirmed, links)).map((k) => k.row.label).sort();

describe("a sentence about one lesion does not cover another", () => {
  it("a labelled sentence about one new lesion leaves a second new lesion open", () => {
    expect(openLabels("New 6.0 mm enhancing focus on the left (L1, image 5). Lesion on the left increased from 5.0 mm to 12 mm (L3, image 5).")).toEqual(["L2"]);
  });
  it("a labelled sentence about a larger lesion is not a general mention of growth", () => {
    expect(claims("Lesion on the left increased from 5.0 mm to 12 mm (L3, image 5).").mentionsGrowth).toBe(false);
    expect(claims("The known lesions have increased in size.").mentionsGrowth).toBe(true);
  });
  it("a general sentence, about no particular lesion, still covers the lesions of its kind", () => {
    expect(openLabels("Several new enhancing lesions. The known lesion has increased in size.")).toEqual([]);
  });
  it("a sentence the reader accepted as describing one lesion speaks for that lesion only", () => {
    const own = "New 6 mm enhancing lesion in the left frontal lobe.";
    expect(openLabels(`${own} The known lesion is larger.`)).toEqual([]); // unlinked: a general mention of new
    expect(openLabels(`${own} The known lesion is larger.`, { 1: { sentence: own, issues: [] } })).toEqual(["L2"]);
  });
  it("a denial is read from every sentence, labelled or not", () => {
    expect(claims("No new lesions (L1 excepted).").deniesNew).toBe(true);
  });
  it("a recurrence in the reader's own words counts as a mention of a lesion that came back", () => {
    const back = compare(CASE, "02", "03").filter((r) => r.change === "reappeared");
    expect(back.map((r) => r.label)).toEqual(["L4"]);
    expect(open(check("Recurrent 7 mm enhancing lesion on the left at a treated site.", back, { 4: "confirmed" }))).toEqual([]);
    expect(open(check("Stable examination.", back, { 4: "confirmed" })).map((k) => k.row.label)).toEqual(["L4"]);
  });
});
