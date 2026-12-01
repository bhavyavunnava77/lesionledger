import { describe, expect, it } from "vitest";
import { compare, context } from "@/lib/domain/ledger";
import { check, revise, type Decision } from "@/lib/domain/draft";
import { nextStep, stepNumber } from "@/lib/domain/next-step";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

// The guide under the draft says one thing: what the reader should do next. These checks
// walk a read through its four steps and make sure the guide never skips the decision.

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: (d / 10) ** 3 * 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 41, side: "right", ...extra });
const scan = (tp: string, f: number): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 3 });
// Scan 2 to scan 3: L1 grows from 6 to 11 mm, L3 is stable, L6 is new on the left.
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 3), scan("02", 3), scan("03", 3)],
  tracks: [
    { id: 1, scans: { "01": entry(28), "02": entry(6), "03": entry(11) }, cavity_at: {} },
    { id: 3, scans: { "02": entry(3.8), "03": entry(4) }, cavity_at: {} },
    { id: 6, scans: { "03": entry(4.2, { side: "left", axial_slice: 80 }) }, cavity_at: {} },
  ],
};
const rows = compare(CASE, "02", "03");
const ctx = context(CASE, "02", "03");
const QUIET = "Overall stable disease.";

/** What the screen works out before it asks the guide: the checks, and the sentences that are ready. */
const OK = { call: "accepted" as const };
function at(draft: string, decisions: Record<number, Decision>, selected: number | null, outlines: Record<number, { call: "accepted" | "edited" | "rejected" }> = {}) {
  const checks = check(draft, rows, decisions);
  const r = revise(draft, rows, decisions, ctx);
  const ready = r.text === draft ? [] : r.added.filter((id) => !draft.includes(r.inserted[id])).map((id) => ({ row: rows.find((x) => x.id === id)!, sentence: r.inserted[id] }));
  return { step: nextStep(checks, selected, ready, outlines), next: r.text };
}

describe("the next step", () => {
  it("starts by pointing at a change the draft does not mention", () => {
    const { step } = at(QUIET, {}, null);
    expect(step.kind).toBe("look");
    if (step.kind !== "look") return;
    expect(step.waiting).toBe(2);
    expect(step.why).toBe("missing");
    expect(stepNumber(step)).toBe(1);
  });

  it("asks for the outline call first, then the separate call on when it appeared, and not for any other lesion", () => {
    const first = at(QUIET, {}, null).step;
    if (first.kind !== "look") throw new Error("expected look");
    expect(at(QUIET, {}, first.row.id).step).toMatchObject({ kind: "outline", row: { id: first.row.id } });
    expect(at(QUIET, {}, first.row.id, { [first.row.id]: OK }).step).toMatchObject({ kind: "decide", row: { id: first.row.id }, outline: "accepted" });
    // A stable lesion on screen is not a decision the reader owes: the guide still points at the change.
    expect(at(QUIET, {}, 3).step.kind).toBe("look");
  });

  it("offers the sentence after the decision, and only then", () => {
    const { step } = at(QUIET, { 6: "confirmed" }, 6);
    expect(step.kind).toBe("add");
    if (step.kind !== "add") return;
    expect(step.items).toHaveLength(1);
    expect(step.items[0].sentence).toMatch(/^New 4\.2 mm .*\(L6, image 81\)\.$/);
  });

  it("moves to the next change after the sentence is in, and finishes when none is left", () => {
    const afterOne = at(QUIET, { 6: "confirmed" }, 6, { 6: OK }).next;
    const second = at(afterOne, { 6: "confirmed" }, 6, { 6: OK }).step;
    expect(second).toMatchObject({ kind: "look", row: { id: 1 }, waiting: 1 });
    const both = { 6: OK, 1: OK };
    const afterTwo = at(afterOne, { 6: "confirmed", 1: "confirmed" }, 1, both).next;
    const done = at(afterTwo, { 6: "confirmed", 1: "confirmed" }, 1, both).step;
    expect(done).toEqual({ kind: "done", hadChanges: true });
    expect(stepNumber(done)).toBe(5);
  });

  it("is not done while a timing call has no outline call beside it", () => {
    const afterOne = at(QUIET, { 6: "confirmed" }, 6).next;
    expect(at(afterOne, { 6: "confirmed" }, 6).step).toMatchObject({ kind: "outline", row: { id: 6 } });
  });

  it("a change set aside as not new needs no sentence and does not hold the read open", () => {
    const { step } = at(QUIET, { 6: "same_as_prior", 1: "same_as_prior" }, 6, { 6: OK, 1: OK });
    expect(step).toEqual({ kind: "done", hadChanges: true });
  });

  it("a draft that already names the lesion still waits for the reader's own decision", () => {
    const named = "L6 is new on the left. L1 has increased.";
    const { step } = at(named, {}, null);
    expect(step).toMatchObject({ kind: "look", why: "undecided", waiting: 2 });
    // The models stay hidden until the reader has decided, so the guide must not say the read is complete.
    expect(at(named, { 6: "confirmed" }, 6, { 6: OK }).step.kind).not.toBe("done");
    expect(at(named, { 6: "confirmed", 1: "confirmed" }, 1, { 6: OK, 1: OK }).step.kind).toBe("done");
    // A rejected outline answers both questions.
    expect(at(named, { 6: "not_a_lesion", 1: "confirmed" }, 1, { 6: { call: "rejected" }, 1: OK }).step.kind).toBe("done");
  });

  it("says there is nothing to do when no lesion is new or larger", () => {
    expect(nextStep([], null, [])).toEqual({ kind: "done", hadChanges: false });
  });
});
