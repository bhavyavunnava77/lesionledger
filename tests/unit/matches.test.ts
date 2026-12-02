import { describe, expect, it } from "vitest";
import { compare } from "@/lib/domain/ledger";
import { reviewRecord } from "@/lib/domain/exports";
import { matchChecks, matchRecord } from "@/lib/domain/matches";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

const entry = (d: number, parts = 1): ScanEntry => ({ volume_ml: 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 4, side: "left" });
const scan = (tp: string): ScanMeta => ({ tp, field_strength_t: 3, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });

const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01"), scan("02"), scan("03")],
  tracks: [
    { id: 1, scans: { "01": entry(20), "02": entry(8, 2), "03": entry(8, 1) }, cavity_at: {} },
    { id: 2, scans: { "01": entry(12), "02": entry(4) }, cavity_at: {} },
    { id: 3, scans: { "01": entry(9), "02": entry(5) }, cavity_at: {} },
    { id: 4, scans: { "02": entry(4) }, cavity_at: {} },
  ],
  matches: {
    "01-02": [
      { lesion: 1, kind: "split", prior_parts: 1, current_parts: 2, shared_voxels: 20, gap_mm: 0 },
      { lesion: 2, kind: "weak", prior_parts: 1, current_parts: 1, shared_voxels: 0, gap_mm: 2.4 },
      { lesion: 3, kind: "weak", prior_parts: 1, current_parts: 1, shared_voxels: 0, gap_mm: 6.6 },
      { lesion: 4, kind: "near", other: 2, distance_mm: 7.2 },
    ],
    "02-03": [{ lesion: 1, kind: "merge", prior_parts: 2, current_parts: 1, shared_voxels: 12, gap_mm: 0 }],
  },
};

describe("lesion matches a reader is asked to check", () => {
  it("asks nothing when the comparison has no listed match, or the case has no record of them", () => {
    expect(matchChecks(CASE, "01", "03")).toEqual([]);
    expect(matchChecks({ ...CASE, matches: undefined }, "01", "02")).toEqual([]);
  });

  it("says what the outlines show and what the rule did, for a split and a merge", () => {
    const [split] = matchChecks(CASE, "01", "02");
    expect(split).toMatchObject({ id: 1, label: "L1", kind: "split", title: "Split" });
    expect(split.facts).toBe("Outlined as one lesion on scan 1 and as 2 separate parts on scan 2.");
    expect(split.question).toBe("The matching rule keeps them as one lesion. Is it one lesion?");
    expect(split.words).toEqual({ same: "One lesion", separate: "Separate lesions", unsure: "Unsure" });
    const [merge] = matchChecks(CASE, "02", "03");
    expect(merge.title).toBe("Merge");
    expect(merge.facts).toBe("Outlined as 2 separate parts on scan 2 and as one lesion on scan 3.");
  });

  it("says why outlines that do not overlap were joined: within the margin, or through another scan", () => {
    const [, margin, through] = matchChecks(CASE, "01", "02");
    expect(margin.facts).toBe("The outlines on scan 1 and scan 2 do not overlap: they are 2.4 mm apart.");
    expect(margin.question).toBe("The rule joined them because they are within its 3 mm margin. Is it the same lesion?");
    expect(through.facts).toContain("6.6 mm apart");
    expect(through.question).toBe("The rule joined them through an outline on another scan. Is it the same lesion?");
  });

  it("offers a lesion close to another lesion's earlier outline as a possible match, which the rule did not make", () => {
    const near = matchChecks(CASE, "01", "02")[3];
    expect(near).toMatchObject({ id: 4, kind: "near", title: "Possible match" });
    expect(near.facts).toBe("Nothing is outlined at this place on scan 1, but L2 was outlined 7.2 mm away.");
    expect(near.question).toBe("The rule did not join them. Is this L2?");
    expect(near.words.same).toBe("Same lesion as L2");
  });

  it("records every question with the reader's answer, and null where none was given", () => {
    const rec = matchRecord(matchChecks(CASE, "01", "02"), { 1: "same", 4: "separate" });
    expect(rec.map((r) => [r.lesion, r.kind, r.rule_joined_them, r.reader_call])).toEqual([
      ["L1", "split", true, "same"], ["L2", "weak", true, null], ["L3", "weak", true, null], ["L4", "near", false, "separate"],
    ]);
    expect(rec[0]).toMatchObject({ prior_parts: 1, current_parts: 2, gap_mm: 0, other_lesion: null });
    expect(rec[3]).toMatchObject({ other_lesion: "L2", distance_mm: 7.2 });
  });

  it("puts the answers in the review record, beside the reader's other decisions", () => {
    const rows = compare(CASE, "01", "02");
    const record = reviewRecord({ c: CASE, standards: null as never, prior: "01", current: "02", rows, decisions: {}, outlines: {}, lookbacks: {}, outlineSource: "test", at: "2026-12-01T00:00:00Z", matchCalls: { 1: "unsure" } });
    expect(record.match_checks).toHaveLength(4);
    expect(record.match_checks[0]).toMatchObject({ lesion: "L1", kind: "split", reader_call: "unsure" });
    expect(reviewRecord({ c: CASE, standards: null as never, prior: "01", current: "03", rows: compare(CASE, "01", "03"), decisions: {}, outlines: {}, lookbacks: {}, outlineSource: "test", at: "x" }).match_checks).toEqual([]);
  });
});
