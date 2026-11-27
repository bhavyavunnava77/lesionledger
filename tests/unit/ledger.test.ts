import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { cautions, compare, context } from "@/lib/domain/ledger";
import { check, claims, numbersComeFrom, open, revise, sentenceFor, sentences } from "@/lib/domain/draft";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: (d / 10) ** 3 * 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 41, side: "right", ...extra });
const scan = (tp: string, f: number, rt = false): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: rt, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });

// Three scans: 1.5 T, then 3 T twice. L1 shrinks then regrows; L2 is resected; L3 is a
// 3.8 mm focus first seen on scan 2; L4 is on scans 1 and 3 only; L5 changes by 2 mm.
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 1.5), scan("02", 3, true), scan("03", 3)],
  tracks: [
    { id: 1, scans: { "01": entry(28), "02": entry(6), "03": entry(11) }, cavity_at: {} },
    { id: 2, scans: { "01": entry(29, { side: "left" }) }, cavity_at: { "02": true, "03": true } },
    { id: 3, scans: { "02": entry(3.8), "03": entry(4) }, cavity_at: {} },
    { id: 4, scans: { "01": entry(6), "03": entry(6.5) }, cavity_at: { "02": false } },
    { id: 5, scans: { "01": entry(6), "02": entry(4) }, cavity_at: { "03": false } },
  ],
};

describe("comparing two scans", () => {
  const rows = compare(CASE, "01", "02");
  const by = (id: number, r = rows) => r.find((x) => x.id === id)!;

  it("classifies each lesion from its longest diameter", () => {
    expect(by(1).change).toBe("smaller");
    expect(by(2).change).toBe("resected"); // a cavity sits where it was
    expect(by(3).change).toBe("new");
    expect(by(4).change).toBe("not_seen");
    expect(by(5).change).toBe("stable"); // 6 to 4 mm is 33% but under 3 mm absolute
  });

  it("puts the lesions that need a line in the report first", () => {
    expect(rows[0].id).toBe(3);
    expect(rows.filter((r) => r.needsAccount).map((r) => r.id)).toEqual([3]);
  });

  it("calls regrowth larger and a returning lesion reappeared, not new", () => {
    const later = compare(CASE, "02", "03");
    expect(by(1, later).change).toBe("larger");
    expect(by(1, later).pct).toBe(83);
    expect(by(4, later).change).toBe("reappeared");
    expect(by(4, later).seenEarlier).toEqual(["01"]);
  });

  it("warns that a small new focus after a 1.5 T to 3 T change may be newly visible", () => {
    const ctx = context(CASE, "01", "02");
    expect(ctx.fieldChange).toEqual({ from: 1.5, to: 3 });
    expect(ctx.radiationBetween).toBe(true);
    const c = cautions(by(3), ctx);
    expect(c[0]).toMatch(/1\.5 T to 3 T.*newly visible/);
    expect(c.some((x) => /Radiation/.test(x))).toBe(true);
    expect(cautions(by(1), ctx)).toEqual([]); // nothing to weigh for a shrinking lesion
  });
});

describe("checking the draft", () => {
  const rows = compare(CASE, "01", "02");
  const ctx = context(CASE, "01", "02");

  it("finds the lesion a correct overall impression leaves out", () => {
    const k = check("Marked interval decrease in metastatic burden.", rows, {});
    expect(open(k).map((x) => x.row.id)).toEqual([3]);
  });

  it("treats a general mention as weaker than naming the lesion", () => {
    expect(check("Decrease overall. There is a new small focus.", rows, {})[0].coverage).toBe("general");
    expect(check("Decrease overall. New 3.8 mm focus (L3, image 42).", rows, {})[0].coverage).toBe("linked");
  });

  it("does not read 'no new lesions' as a mention, and flags it once the reader confirms one", () => {
    expect(claims("No new lesions.").mentionsNew).toBe(false);
    expect(check("No new lesions.", rows, {})[0].coverage).toBe("unaddressed");
    expect(check("No new lesions.", rows, { 3: "confirmed" })[0].coverage).toBe("contradicts");
  });

  it("sets a lesion aside when the reader says it is not new", () => {
    expect(open(check("Decrease.", rows, { 3: "same_as_prior" }))).toEqual([]);
  });

  it("writes the added sentence only from ledger values and drops a contradicted denial", () => {
    const s = sentenceFor(rows[0], "confirmed", ctx)!;
    expect(s).toBe("New 3.8 mm enhancing focus on the right (L3, image 42). Field strength changed from 1.5 T to 3 T, which may account for its visibility.");
    const r = revise("Marked decrease. No new lesions.", rows, { 3: "confirmed" }, ctx);
    expect(r.added).toEqual([3]);
    expect(r.text).not.toMatch(/No new lesions/);
    expect(open(check(r.text, rows, { 3: "confirmed" }))).toEqual([]);
    expect(sentenceFor(rows[0], "uncertain", ctx)).toMatch(/^Indeterminate 3\.8 mm/);
  });

  it("finds lesion references in sentences", () => {
    expect(sentences("Stable. New focus (L3, image 42). Also L12.").map((x) => x.lesions)).toEqual([[], [3], [12]]);
  });

  it("rejects wording with a number the ledger never gave", () => {
    expect(numbersComeFrom("New 3.8 mm focus (L3, image 42).", "3.8 3 42").ok).toBe(true);
    expect(numbersComeFrom("New 5 mm focus (L3).", "3.8 3 42").stray).toEqual(["5"]);
  });
});

// Runs only where the public data has been downloaded and built (webdata/ is not in git).
const real = path.join(process.cwd(), "webdata/ucsd/BMETS0105/case.json");
describe.skipIf(!existsSync(real))("BMETS0105 from the public dataset", () => {
  it("scan 1 to 2: burden falls, the dominant lesion is resected, one small focus is new after 1.5 T to 3 T", () => {
    const c = JSON.parse(readFileSync(real, "utf8")) as Case;
    const rows = compare(c, "01", "02");
    const ctx = context(c, "01", "02");
    expect(ctx.totalCurrent).toBeLessThan(ctx.totalPrior / 100);
    expect(rows.find((r) => r.id === 1)!.change).toBe("resected");
    const need = rows.filter((r) => r.needsAccount);
    expect(need.map((r) => r.change)).toEqual(["new"]);
    expect(need[0].small).toBe(true);
    expect(cautions(need[0], ctx)[0]).toMatch(/newly visible/);
  });
});
