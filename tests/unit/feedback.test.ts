import { describe, expect, it } from "vitest";
import { KAPPA_MIN, compareRecords, parseRecord, type ReviewRecord } from "@/lib/domain/agreement";
import type { Decision } from "@/lib/domain/draft";
import { IDLE_MS, accrue, emptyReading, fmtSeconds } from "@/lib/domain/timing";
import { correctionRecord, correctionStats, regionsOf, removeRegionAt } from "@/lib/domain/correction";
import { summarize } from "@/lib/domain/reader-summary";

describe("reading time", () => {
  const on = { visible: true, idleMs: 0, lesion: null, lookingBack: false };

  it("counts a second only when the page is on screen and the reader was active", () => {
    const r = emptyReading();
    expect(accrue(r, on).seconds).toBe(1);
    expect(accrue(r, { ...on, visible: false })).toBe(r); // another tab
    expect(accrue(r, { ...on, idleMs: IDLE_MS })).toBe(r); // walked away
    expect(accrue(r, { ...on, idleMs: IDLE_MS - 1 }).seconds).toBe(1);
  });

  it("gives the second to the selected lesion, and to its look back when one is open", () => {
    let r = emptyReading();
    r = accrue(r, { ...on, lesion: 4 });
    r = accrue(r, { ...on, lesion: 4, lookingBack: true });
    r = accrue(r, { ...on, lesion: 7 });
    r = accrue(r, on);
    expect(r).toEqual({ seconds: 4, lesions: { 4: 2, 7: 1 }, lookBack: { 4: 1 } });
  });

  it("is written in minutes and seconds", () => {
    expect(fmtSeconds(40)).toBe("40 s");
    expect(fmtSeconds(95)).toBe("1 min 35 s");
  });
});

const AGREE = { confirmed: "agree", limited: "agree", seen_before: "agree", same_as_prior: "agree", uncertain: "unsure", not_a_lesion: "disagree" } as const;
function record(reader: string, decisions: Record<string, Decision>, over: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    record: "outline review", record_version: 2, app: { name: "LesionLedger", version: "0.3" }, recorded_at: "2026-11-30T00:00:00Z",
    patient: "TEST", prior_scan: 1, current_scan: 2, study_uid: null, outline_source: "Expert annotation · UCSD", outline_model: null,
    reader, reader_label_given: true, reading_time: { active_seconds: 100, rule: "rule" }, counts: { agree: 0, disagree: 0, unsure: 0 },
    items: Object.entries(decisions).map(([lesion, decision]) => ({ lesion, tracking_uid: null, change: "new" as const, decision, agreement: AGREE[decision], diameter_mm: 4, volume_ml: 0.03, image: 10, centre_voxel: [1, 1, 1] as [number, number, number], look_back: null, active_seconds: 9, look_back_seconds: 0 })),
    note: "", ...over,
  } as ReviewRecord;
}

describe("two readers on the same scans", () => {
  it("only accepts a review record", () => {
    expect(parseRecord({ resourceType: "Bundle" })).toEqual({ ok: false, why: "This is not a review record from the Export screen." });
    expect(parseRecord({ record: "outline review", patient: "TEST" })).toEqual({ ok: false, why: "The record is incomplete." });
    expect(parseRecord(JSON.parse(JSON.stringify(record("A", { L1: "confirmed" })))).ok).toBe(true);
  });

  it("counts the lesions both decided, and puts the differences first", () => {
    const a = record("A", { L1: "confirmed", L2: "not_a_lesion", L3: "confirmed" });
    const b = record("B", { L1: "seen_before", L2: "confirmed", L9: "uncertain" });
    const c = compareRecords(a, b);
    expect(c).toMatchObject({ sameScans: true, sameOutlines: true, both: 2, same: 1, onlyA: 1, onlyB: 1, kappa: null });
    expect(c.rows[0]).toMatchObject({ lesion: "L2", same: false }); // the disagreement leads
    // "Real, as outlined" and "real, seen on an earlier scan" are the same answer to "is this a lesion".
    expect(c.rows.find((r) => r.lesion === "L1")!.same).toBe(true);
    expect(c.kappaNote).toMatch(/not shown under 20 lesions/);
  });

  it("compares nothing when the records are for different scans", () => {
    const c = compareRecords(record("A", { L1: "confirmed" }), record("B", { L1: "confirmed" }, { current_scan: 3 }));
    expect(c).toMatchObject({ sameScans: false, rows: [], both: 0 });
  });

  it("says when the readers were shown different outlines", () => {
    const withModel = record("B", { L1: "confirmed" }, { outline_source: "Some model · research model", outline_model: { model: "Some model", version: "2", ran_at: "x" } });
    expect(compareRecords(record("A", { L1: "confirmed" }), withModel).sameOutlines).toBe(false);
  });

  it("gives kappa only from 20 shared lesions", () => {
    const ids = Array.from({ length: KAPPA_MIN }, (_, i) => `L${i + 1}`);
    // A: 10 real, 10 not. B agrees on 8 of each. Observed 16/20 = 0.8, by chance 0.5, kappa 0.6.
    const a = record("A", Object.fromEntries(ids.map((id, i) => [id, i < 10 ? "confirmed" : "not_a_lesion"])));
    const b = record("B", Object.fromEntries(ids.map((id, i) => [id, i < 8 || (i >= 10 && i < 12) ? "confirmed" : "not_a_lesion"])));
    expect(compareRecords(a, b)).toMatchObject({ both: 20, same: 16, kappa: 0.6 });
    const all = record("A", Object.fromEntries(ids.map((id) => [id, "confirmed"])));
    const c = compareRecords(all, all);
    expect(c.kappa).toBeNull();
    expect(c.kappaNote).toMatch(/undefined/);
  });
});

describe("what a reader changed in the trainer", () => {
  // A 4 x 4 x 2 grid. The model made two marks: mark 1 is two voxels, mark 2 is one voxel.
  const dims: [number, number, number] = [4, 4, 2];
  const at = (x: number, y: number, z: number) => x + y * 4 + z * 16;
  const labels = new Uint8Array(32);
  labels[at(0, 0, 0)] = 1; labels[at(1, 0, 0)] = 1; labels[at(3, 3, 1)] = 2;

  it("is nothing when the outline is left as the model drew it", () => {
    const mask = labels.map((v) => (v ? 1 : 0));
    expect(correctionStats(labels, mask, dims, 0.001)).toEqual({ model_ml: 0.003, corrected_ml: 0.003, added_ml: 0, removed_ml: 0, dice: 1, marks_kept: 2, marks_removed: 0, regions_added: 0 });
  });

  it("counts what was added and removed, marks dropped, and regions the model never touched", () => {
    const mask = new Uint8Array(32);
    mask[at(0, 0, 0)] = 1; // half of mark 1 kept, mark 2 erased
    mask[at(0, 1, 0)] = 1; // grown next to mark 1: not a new region
    mask[at(3, 0, 1)] = 1; // far from both marks: a new region
    const s = correctionStats(labels, mask, dims, 0.001);
    expect(s).toMatchObject({ model_ml: 0.003, corrected_ml: 0.003, added_ml: 0.002, removed_ml: 0.002, marks_kept: 1, marks_removed: 1, regions_added: 1 });
    expect(s.dice).toBeCloseTo(1 / 3, 2);
  });

  it("lists the regions of the outline, and takes a whole region out in one go", () => {
    const mask = new Uint8Array(32);
    mask[at(0, 0, 0)] = 1; mask[at(1, 0, 0)] = 1; mask[at(1, 1, 1)] = 1; // one region across two images (touching diagonally)
    mask[at(3, 3, 1)] = 1; // the model's mark 2, alone
    mask[at(3, 0, 0)] = 1; // drawn by the reader, away from any mark
    const regions = regionsOf(labels, mask, dims);
    expect(regions.map((r) => [r.voxels, r.fromModel])).toEqual([[3, true], [1, false], [1, true]]);
    expect(removeRegionAt(mask, dims, [1, 1, 1])).toBe(3); // the whole region, from any voxel in it
    expect(regionsOf(labels, mask, dims)).toHaveLength(2);
    expect(removeRegionAt(mask, dims, [2, 2, 0])).toBe(0); // nothing there
    expect(removeRegionAt(mask, dims, [9, 9, 9])).toBe(0); // outside the scan
  });

  it("has no overlap figure when both are empty", () => {
    expect(correctionStats(new Uint8Array(32), new Uint8Array(32), dims, 0.001).dice).toBeNull();
  });

  it("says in the record that the expert outline was not shown and that it changes no model", () => {
    const r = correctionRecord({ patient: "TEST", scan: "02", reader: " Reader A ", at: "2026-11-30T00:00:00Z", activeSeconds: 75, model: { model: "M", version: "1", ran_at: "x" },
      stats: correctionStats(labels, labels.map((v) => (v ? 1 : 0)), dims, 0.001), app: { name: "LesionLedger", version: "0.3" } });
    expect(r).toMatchObject({ record: "outline correction", scan: 2, reader: "Reader A", expert_outline_shown: false, started_from: { model: "M" }, reading_time: { active_seconds: 75 } });
    expect(r.note).toMatch(/does not change any model/);
  });
});

describe("a reader's own summary", () => {
  const review = (reader: string, patient: string, seconds: number, items: { agreement: string; active_seconds?: number; look_back?: object | null }[], calls: (string | null)[] = []) =>
    ({ record: "outline review", reader, patient, reading_time: { active_seconds: seconds }, items, second_readers: [{ model: "M", model_only: calls.map((c, i) => ({ id: `M${i + 1}`, reader_call: c })) }] });
  const correction = (reader: string, patient: string, seconds: number, change: object, from: object | null, tools: object) =>
    ({ record: "outline correction", reader, patient, scan: 2, reading_time: { active_seconds: seconds }, change, started_from: from, tools_used: tools });

  it("adds up reads and corrections for each reader, and leaves other files out", () => {
    const { readers, skipped } = summarize([
      review("Reader A", "P1", 100, [{ agreement: "agree", active_seconds: 30, look_back: {} }, { agreement: "disagree", active_seconds: 10 }], ["real", "not_a_lesion", null]),
      review("Reader A", "P2", 50, [{ agreement: "unsure", active_seconds: 20 }]),
      correction("Reader A", "P1", 40, { added_ml: 0.05, removed_ml: 0.02, dice: 0.8, marks_removed: 1, regions_added: 2 }, { model: "M" }, { brush: 3, grow: 1 }),
      correction("Reader A", "P3", 60, { added_ml: 0.1, removed_ml: 0, dice: 0.6, marks_removed: 0, regions_added: 1 }, null, { brush: 1 }),
      review("Reader B", "P1", 70, [{ agreement: "agree" }]),
      { resourceType: "Bundle" }, null,
    ]);
    expect(skipped).toBe(2);
    expect(readers.map((r) => r.reader)).toEqual(["Reader A", "Reader B"]);
    const a = readers[0];
    expect(a.patients).toEqual(["P1", "P2", "P3"]);
    expect(a.reads).toMatchObject({ scans: 2, activeSeconds: 150, decisions: 3, agree: 1, disagree: 1, unsure: 1, lookBacks: 1, secondsPerLesion: 20, modelMarks: { real: 1, not_a_lesion: 1, unsure: 0, unanswered: 1 } });
    expect(a.corrections).toEqual({ scans: 2, activeSeconds: 100, fromEmpty: 1, addedMl: 0.15, removedMl: 0.02, meanOverlap: 0.7, marksRemoved: 1, regionsAdded: 3, tools: { brush: 4, grow: 1 } });
    expect(readers[1].reads.secondsPerLesion).toBeNull(); // an older record without per-lesion times
    expect(readers[1].corrections.scans).toBe(0);
  });
});
