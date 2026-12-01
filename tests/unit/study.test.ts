import { describe, expect, it } from "vitest";
import { assign, byArm, type Task } from "@/lib/domain/study";

// The study's assignment must be fixed by the label, balanced, and differ between readers;
// the comparison must count only study reads, by arm.

const tasks: Task[] = Array.from({ length: 9 }, (_, i) => ({ caseId: `P${i}`, prior: "01", current: "02", flagged: 1 }));

describe("assignment", () => {
  it("is the same every time for a label, ignoring case and spaces at the ends", () => {
    expect(assign("R1", tasks)).toEqual(assign("  r1 ", tasks));
  });
  it("puts about half the tasks in each arm, alternating along the reader's own order", () => {
    const a = assign("R1", tasks);
    const shown = a.filter((t) => t.arm === "shown").length;
    expect(Math.abs(shown - (tasks.length - shown))).toBeLessThanOrEqual(1);
    for (let i = 1; i < a.length; i++) expect(a[i].arm).not.toBe(a[i - 1].arm);
    expect(a.map((t) => t.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(a[0].href).toMatch(/^\/case\/P\d\?scans=01-02&arm=(shown|hidden)$/);
  });
  it("gives different readers different assignments, and no list without a label", () => {
    const arms = (r: string) => assign(r, tasks).map((t) => `${t.caseId}:${t.arm}`).join(",");
    expect(new Set(["R1", "R2", "R3", "R4"].map(arms)).size).toBeGreaterThan(1);
    expect(assign("   ", tasks)).toEqual([]);
  });
});

describe("results by arm", () => {
  const rec = (arm: string | null, items: object[]) => ({ record: "outline review", study: arm ? { arm } : null, items });
  it("counts flagged lesions, calls, seconds and small foci called new, by arm, and leaves non-study reads apart", () => {
    const r = byArm([
      rec("shown", [{ flagged: true, decision: "confirmed", outline_call: { call: "accepted" }, active_seconds: 30, diameter_mm: 3.8 }, { flagged: false, decision: "confirmed" }]),
      rec("shown", [{ flagged: true, decision: "limited", outline_call: { call: "accepted" }, active_seconds: 50, diameter_mm: 4.2 }]),
      rec("hidden", [{ flagged: true, decision: "uncertain", outline_call: { call: "edited" }, active_seconds: 70, diameter_mm: 3.8 }]),
      rec(null, [{ flagged: true, decision: "confirmed" }]),
      { not: "a record" },
    ]);
    expect(r.outside).toBe(1);
    expect(r.arms.find((a) => a.arm === "shown")).toMatchObject({ reads: 2, findings: 2, secondsPerFinding: 40, small: 2, smallCalledNew: 1, timing: { confirmed: 1, limited: 1 }, outline: { accepted: 2 } });
    expect(r.arms.find((a) => a.arm === "hidden")).toMatchObject({ reads: 1, findings: 1, secondsPerFinding: 70, small: 1, smallCalledNew: 0, outline: { edited: 1 } });
  });
});
