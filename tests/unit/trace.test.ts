import { describe, expect, it } from "vitest";
import { compare, context } from "@/lib/domain/ledger";
import { revise } from "@/lib/domain/draft";
import { impressionParts } from "@/lib/domain/report";
import { recordCall, traceFinding } from "@/lib/domain/trace";
import { labelSource } from "@/lib/server/provenance";
import type { Case, ModelScan, ScanEntry, ScanMeta } from "@/lib/domain/types";

// A trace holds only what the reader had at the call; the models come after, apart.

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: 0.02, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 12, 40], centroid_mm: [0, 0, 0], axial_slice: 40, side: "right", ...extra });
const scan = (tp: string, f: number, m: number): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: m, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });
// Scan 2 at 3 T compared with scan 1 at 1.5 T; the lesion grows on scans 3 and 4, which the read must not know.
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 1.5, 0), scan("02", 3, 7), scan("03", 3, 11), scan("04", 3, 12)],
  tracks: [{ id: 17, scans: { "02": entry(3.8), "03": entry(6.1), "04": entry(9) }, cavity_at: {} }],
};
const rows = compare(CASE, "01", "02"), ctx = context(CASE, "01", "02"), row = rows[0];
const model = (name: string, status: "both" | "expert_only"): ModelScan => ({ model: name, version: "v", ran_at: "2026-11-30", counts: { both: 0, expert_only: 0, model_only: 0 }, lesions: [{ lesion: "L17", status, expert_ml: 0.02, model_ml: null, dice: status === "both" ? 0.71 : null }], note: "" });

describe("a call is recorded with what the reader had", () => {
  it("holds scans 1 and 2 only, the models locked, and no mark", () => {
    const r = recordCall(CASE, row, ctx, "limited", "ledger", null, "2026-12-01T10:00:00Z");
    expect(r.available.scans).toEqual(["01", "02"]);
    expect(r.available.compared).toEqual(["01", "02"]);
    expect(r.available.marks).toEqual([]);
    expect(r.available.models).toMatch(/locked until every flagged finding had the reader's call/);
    expect(JSON.stringify(r)).not.toMatch(/"0[34]"|6\.1|month 1[12]/);
  });
});

describe("the trace of one finding", () => {
  const r = revise("Stable.", rows, { 17: "limited" }, ctx);
  const base = { c: CASE, row, ctx, decision: "limited" as const, parts: impressionParts(r.text, r.inserted, {}), inserted: r.inserted, links: {}, trackingUid: "1.2.3", segment: 4, outlineSource: "Expert annotation · UCSD" };
  it("names the sentence's source, the outline, the prior location without a mark, and the call", () => {
    const t = traceFinding({ ...base, models: [], undecided: 0 });
    expect(t.sentences).toHaveLength(1);
    expect(t.sentences[0].source).toBe("template");
    expect(t.current).toMatchObject({ scan: "02", image: 41, field: 3, outline: { diameter: "3.8 mm", source: "Expert annotation · UCSD", segment: 4 } });
    expect(t.prior).toMatchObject({ scan: "01", image: 41, field: 1.5, mark: null, label: "No reader mark" });
    expect(t.call?.word).toBe("Comparison limited");
  });
  it("keeps the models out until every call is made, then says who outlined it", () => {
    const models = [model("AURORA", "expert_only"), model("nnU-Net BraTS 2024", "both")];
    expect(traceFinding({ ...base, models, undecided: 1 })).toMatchObject({ locked: true, after: [] });
    const after = traceFinding({ ...base, models, undecided: 0 }).after;
    expect(after.map((m) => m.result)).toEqual(["No matching outline", "Outlined it too (overlap with the expert outline, Dice 0.71)"]);
  });
});

describe("training examples are named by what they really are", () => {
  it("never calls a smoke test or synthetic edits radiologist corrections", () => {
    expect(labelSource("SMOKE TEST: expert outlines, not reader corrections.")).toBe("Expert annotation (smoke test), not radiologist corrections");
    expect(labelSource("SYNTHETIC reader edits for an integration test")).toBe("Synthetic edits made by an integration test, not radiologist corrections");
    expect(labelSource("reader corrections")).toBe("Radiologist corrections agreed by two readers");
    expect(labelSource(undefined)).toBe("Unknown: the label set does not say");
  });
});
