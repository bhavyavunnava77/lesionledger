import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { cautions, compare, context, scanList } from "@/lib/domain/ledger";
import { check, claims, numbersComeFrom, open, revise, sentenceFor, sentences } from "@/lib/domain/draft";
import { earlierScans, markDistanceMm, outlineFact, type Lookback } from "@/lib/domain/lookback";
import { ai, expert, reader, sourceDetail, sourceLabel } from "@/lib/domain/sources";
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

describe("a lesion that comes back or grows after radiation", () => {
  // Radiation was given before scan 2. Comparing scan 2 with scan 3, none lies between the pair.
  const rows = compare(CASE, "02", "03");
  const ctx = context(CASE, "02", "03");
  const by = (id: number) => rows.find((x) => x.id === id)!;

  it("counts radiation since the lesion was first seen, not only between the two scans", () => {
    expect(ctx.radiationBetween).toBe(false);
    expect(by(4).radiationSince).toEqual(["02"]); // on scan 1, gone on scan 2, back on scan 3
    expect(by(1).radiationSince).toEqual(["02"]); // regrew from 6 to 11 mm
    expect(by(3).radiationSince).toEqual([]); // first seen on scan 2, after that radiation
    expect(compare(CASE, "01", "02").find((x) => x.id === 3)!.radiationSince).toEqual([]);
  });

  it("warns of treatment effect for the returning lesion and the regrowing one", () => {
    const back = cautions(by(4), ctx);
    expect(back[0]).toMatch(/^Radiation was given before scan 2, after this lesion was first seen\. Growth at a treated site can be recurrence or treatment effect\./);
    expect(back[1]).toBe("Outlined on scan 1 (up to 6.0 mm), not on the prior scan. A known site, not a new one.");
    expect(cautions(by(1), ctx)[0]).toMatch(/recurrence or treatment effect/);
  });

  it("writes the returning lesion as recurrent at a known site and names the radiation", () => {
    expect(sentenceFor(by(4), "confirmed", ctx)).toBe("Recurrent 6.5 mm enhancing focus on the right (L4, image 42), at the site of a lesion that measured 6.0 mm on scan 1 and was not seen on the prior examination. Radiation was given since it was first seen, so recurrence and treatment effect are both possible.");
    // Marked on scan 1 only, not on the scan just before: it went away and came back.
    const lb: Lookback = { verdict: "prior_correlate", marks: { "01": [1, 1, 7] }, revealed: false };
    expect(sentenceFor(by(4), "seen_before", ctx, lb, 2)).toBe("Recurrent 6.5 mm enhancing focus on the right (L4, image 42): present on scan 1 (image 8), not seen on the prior examination. Radiation was given since it was first seen, so recurrence and treatment effect are both possible.");
  });

  it("says when a diameter spans separate parts", () => {
    const split = compare({ ...CASE, tracks: [{ id: 9, scans: { "02": entry(6), "03": entry(11, { parts: 2 }) }, cavity_at: {} }] }, "02", "03")[0];
    expect(cautions(split, ctx).at(-1)).toMatch(/2 separate parts.*measured across them/);
  });

  it("lists scans in words", () => {
    expect([scanList(["02"]), scanList(["02", "03"]), scanList(["01", "02", "04"])]).toEqual(["2", "2 and 3", "1, 2 and 4"]);
  });
});

describe("looking back for when a lesion first became visible", () => {
  const rows = compare(CASE, "02", "03");
  const ctx = context(CASE, "02", "03");
  const l4 = rows.find((r) => r.id === 4)!; // on scans 1 and 3, not outlined on scan 2
  const first = compare(CASE, "01", "02");
  const ctx1 = context(CASE, "01", "02");
  const l3 = first.find((r) => r.id === 3)!; // 3.8 mm, first outlined on scan 2 after 1.5 T to 3 T
  const lb = (verdict: Lookback["verdict"], marks: Lookback["marks"] = {}): Lookback => ({ verdict, marks, revealed: false });

  it("lists the scans before the current one, oldest first", () => {
    expect(earlierScans(CASE, "03")).toEqual(["01", "02"]);
    expect(earlierScans(CASE, "01")).toEqual([]);
  });

  it("words the sentence from the reader's verdict", () => {
    expect(sentenceFor(l3, "seen_before", ctx1, lb("prior_correlate", { "01": [10, 10, 40] }))).toBe("3.8 mm enhancing focus on the right (L3, image 42), visible in retrospect on scan 1 (image 41).");
    expect(sentenceFor(l3, "confirmed", ctx1, lb("no_correlate"))).toBe("New 3.8 mm enhancing focus on the right (L3, image 42), with no correlate on the earlier examination. Field strength changed from 1.5 T to 3 T, which may account for its visibility.");
    expect(sentenceFor(l3, "uncertain", ctx1, lb("limited"))).toBe("3.8 mm enhancing focus on the right (L3, image 42). Comparison with the earlier examination is limited by the change from 1.5 T to 3 T, so whether it is new cannot be determined.");
    expect(sentenceFor(l4, "confirmed", ctx, lb("no_correlate"), 2)).toMatch(/no correlate on the 2 earlier examinations\.$/);
  });

  it("cites the earliest marked scan when several are marked", () => {
    expect(sentenceFor(l4, "seen_before", ctx, lb("prior_correlate", { "02": [1, 1, 9], "01": [1, 1, 7] }), 2)).toMatch(/visible in retrospect on scan 1 \(image 8\)\.$/);
  });

  it("rewrites its own sentence when the reader changes their mind, and nothing else", () => {
    const draft = "Marked decrease. No new lesions.";
    const a = revise(draft, first, { 3: "confirmed" }, ctx1, { lookbacks: { 3: lb("no_correlate") } });
    expect(a.text).toBe(`Marked decrease. ${a.inserted[3]}`); // the denial is dropped beside a confirmed new lesion
    const b = revise(a.text, first, { 3: "seen_before" }, ctx1, { lookbacks: { 3: lb("prior_correlate", { "01": [10, 10, 40] }) }, inserted: a.inserted });
    expect(b.text).toBe("Marked decrease. 3.8 mm enhancing focus on the right (L3, image 42), visible in retrospect on scan 1 (image 41).");
    const c = revise(b.text, first, {}, ctx1, { inserted: b.inserted }); // decision undone
    expect(c.text).toBe("Marked decrease.");
  });

  it("keeps 'no new lesions' when the reader finds the lesion on an earlier scan", () => {
    const r = revise("Stable. No new lesions.", first, { 3: "seen_before" }, ctx1, { lookbacks: { 3: lb("prior_correlate", { "01": [10, 10, 40] }) } });
    expect(r.text).toMatch(/^Stable\. No new lesions\. 3\.8 mm/);
    expect(open(check(r.text, first, { 3: "seen_before" }))).toEqual([]);
  });

  it("leaves a sentence the reader has edited alone", () => {
    const a = revise("Decrease.", first, { 3: "confirmed" }, ctx1);
    const edited = a.text.replace("New 3.8 mm", "Tiny new");
    const b = revise(edited, first, { 3: "uncertain" }, ctx1, { inserted: a.inserted });
    expect(b.text).toBe(edited);
  });

  it("says what the expert outlines hold at that spot on an earlier scan", () => {
    expect(outlineFact(CASE, l4, "01")).toMatchObject({ outlined: true, diameter_mm: 6 });
    const f = outlineFact(CASE, l4, "02");
    expect(f.outlined).toBe(false);
    expect(f.nearest?.distance_mm).toBe(0); // the test lesions share one position
  });

  it("measures a reader's mark against the lesion's position", () => {
    expect(markDistanceMm(CASE, l3, [10, 10, 41])).toBe(0);
    expect(markDistanceMm(CASE, l3, [13, 14, 41])).toBe(5);
  });
});

describe("naming who or what marked a spot", () => {
  it("labels each layer by its source", () => {
    expect(sourceLabel(expert("UCSD"))).toBe("Expert annotation · UCSD");
    expect(sourceLabel(expert("Yale"))).toBe("Expert annotation · Yale");
    expect(sourceLabel(reader("01", 120))).toBe("Your mark · scan 1, image 121");
  });

  it("names a model as run only when a run is on record, and never claims more than 'research model'", () => {
    expect(sourceLabel(ai())).toBe("QTIM Brain-Mets-Seg · not run");
    expect(sourceLabel(ai(null))).toBe("QTIM Brain-Mets-Seg · not run");
    const run = { model: "QTIM Brain-Mets-Seg", version: "weights 2024-05", ran_at: "2026-11-30" };
    expect(sourceLabel(ai(run))).toBe("QTIM Brain-Mets-Seg · research model");
    expect(sourceDetail(ai(run))).toContain("version weights 2024-05");
    for (const s of [ai(), ai(run)]) expect(`${sourceLabel(s)} ${sourceDetail(s)}`).not.toMatch(/FDA|cleared|approved/i);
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
