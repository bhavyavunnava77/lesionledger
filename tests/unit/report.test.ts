import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { compare, context } from "@/lib/domain/ledger";
import { check, revise, type Decision } from "@/lib/domain/draft";
import { choices, concluded, counts, evidence, headline, impressionParts, outlineWord, reviewStatus, scansUpTo, sentencesFor, statusWord } from "@/lib/domain/report";
import { emptyLookback } from "@/lib/domain/lookback";
import { layout, renderSlice, volume } from "@/lib/server/slice";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

// The report's words follow one rule: the outlines say what was drawn, the reader says what
// it means. These checks hold the wording to that rule, and the pictures to the scans.

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: (d / 10) ** 3 * 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 12, 10], centroid_mm: [0, 0, 0], axial_slice: 41, side: "right", ...extra });
const scan = (tp: string, f: number): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 3 });
// Scan 2 (1.5 T) to scan 3 (3 T): L1 grows from 6 to 11 mm, L3 is stable, L6 is first outlined on scan 3.
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 1.5), scan("02", 1.5), scan("03", 3)],
  tracks: [
    { id: 1, scans: { "01": entry(28), "02": entry(6, { axial_slice: 30 }), "03": entry(11) }, cavity_at: {} },
    { id: 3, scans: { "02": entry(3.8), "03": entry(4) }, cavity_at: {} },
    { id: 6, scans: { "03": entry(3.8, { side: "left", axial_slice: 80, centroid_vox: [20, 22, 81] }) }, cavity_at: {} },
  ],
};
const rows = compare(CASE, "02", "03");
const ctx = context(CASE, "02", "03");
const row = (id: number) => rows.find((r) => r.id === id)!;
const QUIET = "Overall stable disease.";

describe("the words a lesion carries", () => {
  it("is 'first outlined' until a reader says it is new, and 'new' only when they do", () => {
    expect(statusWord(row(6), null)).toBe("First outlined");
    expect(statusWord(row(6), null, true)).toBe("Focus under review");
    expect(statusWord(row(6), "confirmed")).toBe("New");
    expect(statusWord(row(6), "limited")).toBe("Comparison limited");
    expect(headline(row(6), null, ctx)).toBe("L6 · 3.8 mm · first outlined on this scan, not yet reviewed");
    for (const d of ["limited", "uncertain", "same_as_prior", "seen_before"] as Decision[]) expect(headline(row(6), d, ctx)).not.toMatch(/\bnew\b(?! *$)|· new$/);
    expect(headline(row(6), "confirmed", ctx)).toBe("L6 · 3.8 mm · new");
  });

  it("says a limited comparison in the report's words, with both field strengths", () => {
    expect(headline(row(6), "limited", ctx)).toBe("L6 · 3.8 mm · comparison limited; prior 1.5 T, current 3 T");
  });

  it("offers a choice that names the conclusion, never 'Confirm'", () => {
    expect(choices(row(6)).map((x) => x.label)).toEqual(["New", "Comparison limited", "Uncertain", "Not new"]);
    expect(choices(row(1)).map((x) => x.label)).toEqual(["Larger", "Comparison limited", "Uncertain"]);
    expect(concluded(row(1), "confirmed")).toBe("Larger");
    expect(headline(row(1), "confirmed", ctx)).toBe("L1 · 6.0 mm to 11 mm · larger (+83%)");
  });
});

describe("where the read stands", () => {
  const both = { 6: { call: "accepted" as const }, 1: { call: "accepted" as const } };
  const at = (draft: string, d: Record<number, Decision>, o: Record<number, { call: "accepted" }> = both) => reviewStatus(rows, d, check(draft, rows, d), o);
  it("is preliminary until every finding has a call", () => {
    expect(at(QUIET, {})).toEqual({ complete: false, text: "Ledger review in progress · 0 of 2 flagged findings reviewed" });
    expect(at(QUIET, { 6: "limited" }).text).toBe("Ledger review in progress · 1 of 2 flagged findings reviewed");
    // Accepting the outline is not the whole review: when the focus appeared is a call of its own.
    expect(at(QUIET, {}, both).text).toBe("Ledger review in progress · 0 of 2 flagged findings reviewed");
    expect(at(QUIET, { 6: "limited", 1: "confirmed" }, { 6: { call: "accepted" } }).text).toBe("Ledger review in progress · 1 of 2 flagged findings reviewed");
  });
  it("says what is left open once it is complete", () => {
    const d: Record<number, Decision> = { 6: "uncertain", 1: "confirmed" };
    const written = revise(QUIET, rows, d, context(CASE, "02", "03")).text;
    expect(at(written, d)).toEqual({ complete: true, text: "Ledger review complete · 2 of 2 flagged findings reviewed · 1 finding remains uncertain" });
    expect(at(QUIET, d).text).toBe("Ledger review complete · 2 of 2 flagged findings reviewed · 1 finding remains uncertain · 2 findings are not in the impression");
  });
  it("keeps what the outlines show apart from what the reader concluded", () => {
    const c = counts(rows, { 6: "limited" }, (ch) => ({ new: "first outlined", larger: "larger", stable: "stable" } as Record<string, string>)[ch] ?? ch);
    expect(c.outlines).toBe("1 first outlined · 1 larger · 1 stable");
    expect(c.reader).toBe("1 comparison limited");
  });
  it("names the scan when a lesion has no outline on it, and never shows a scan after the read", () => {
    expect(outlineWord("not_seen", "02", "Not seen")).toBe("without a scan-2 outline");
    expect(scansUpTo(CASE, "02").map((s) => s.tp)).toEqual(["01", "02"]);
  });
});

describe("the evidence under a finding", () => {
  it("is the current slice beside the prior slice, which says when the reader did not mark it", () => {
    const ev = evidence(CASE, row(6), ctx, null)!;
    expect(ev.current).toMatchObject({ tp: "03", at: [20, 22, 80], outlined: true, caption: "Current, scan 3, image 81. L6 outlined." });
    expect(ev.prior).toMatchObject({ tp: "02", at: [20, 22, 80], outlined: false, ring: "where", caption: "Prior, scan 2, image 81. Corresponding location · no reader mark." });
  });
  it("is the reader's own mark when there is one, on the scan they marked", () => {
    const lb = { ...emptyLookback(), verdict: "prior_correlate" as const, marks: { "01": [19, 23, 77] as [number, number, number] } };
    const ev = evidence(CASE, row(6), ctx, lb)!;
    expect(ev.prior).toMatchObject({ tp: "01", at: [19, 23, 77], ring: "mark", caption: "Scan 1, image 78. Marked by the reader." });
  });
  it("shows a lesion that grew on both scans, outlined", () => {
    expect(evidence(CASE, row(1), ctx, null)!.prior).toMatchObject({ tp: "02", outlined: true, caption: "Prior, scan 2, image 31. L1 outlined, 6.0 mm." });
  });
  it("ties each impression sentence to the lesion it speaks for", () => {
    const d: Record<number, Decision> = { 6: "limited" };
    const r = revise(QUIET, rows, d, ctx);
    const parts = impressionParts(r.text, r.inserted, {});
    expect(sentencesFor(6, parts)).toEqual([r.inserted[6]]);
    expect(r.inserted[6]).toMatch(/^3\.8 mm enhancing focus on the left \(L6, image 81\)\. Comparison with the earlier examination is limited by the change from 1\.5 T to 3 T, so whether it is new cannot be determined\.$/);
  });
});

describe("the pictures are the right way round", () => {
  it("puts the patient's right on the viewer's left and the front of the head at the top", () => {
    // RAS+ storage, as the display volumes are.
    expect(layout([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0.6, 0]])).toEqual({ h: 0, v: 1, hStep: -1, vStep: -1 });
    // Stored the other way round (LPS): the same picture comes out.
    expect(layout([[-1, 0, 0, 0], [0, -1, 0, 0], [0, 0, 1, 0]])).toEqual({ h: 0, v: 1, hStep: 1, vStep: 1 });
    expect(() => layout([[0, 0, 1, 0], [0, 1, 0, 0], [1, 0, 0, 0]])).toThrow(/head to foot/);
  });

  const file = path.join(process.cwd(), "webdata/ucsd/BMETS0105/02_t1c.nii.gz");
  it.skipIf(!existsSync(file))("on a real scan: a right-sided lesion lands left of a left-sided one, as in the workstation", async () => {
    const v = await volume(file);
    const { h, hStep } = layout(v.affine);
    const c = (await import(path.join(process.cwd(), "webdata/ucsd/BMETS0105/case.json"), { with: { type: "json" } })).default as Case;
    const screenX = (vox: number[]) => hStep * vox[h];
    const sided = c.tracks.flatMap((t) => Object.values(t.scans)).filter((e) => Math.abs(e.centroid_mm[0]) > 15);
    const right = sided.filter((e) => e.side === "right"), left = sided.filter((e) => e.side === "left");
    expect(right.length && left.length).toBeTruthy();
    expect(Math.max(...right.map((e) => screenX(e.centroid_vox)))).toBeLessThan(Math.min(...left.map((e) => screenX(e.centroid_vox))));
    const png = await renderSlice({ caseId: "BMETS0105", tp: "02", seq: "t1c", at: [105, 118, 95], fovMm: 64, outline: { label: 17, rgb: [255, 107, 87] }, ring: null, size: 200 });
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([200, 200]);
  });
});
