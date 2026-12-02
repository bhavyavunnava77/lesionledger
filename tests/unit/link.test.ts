import { describe, expect, it } from "vitest";
import { compare, context } from "@/lib/domain/ledger";
import { check, open, revise } from "@/lib/domain/draft";
import { anchors, candidates, live, MIN_QUOTE, numbered, vet, type Proposed } from "@/lib/domain/link";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: (d / 10) ** 3 * 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 41, side: "right", ...extra });
const scan = (tp: string, f: number, rt = false): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: rt, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 3 });

// Scan 2 to scan 3: L1 grows from 6 to 11 mm, L3 is stable, L4 is back after a scan without it,
// L6 is new on the left.
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 3), scan("02", 3, true), scan("03", 3)],
  tracks: [
    { id: 1, scans: { "01": entry(28), "02": entry(6), "03": entry(11) }, cavity_at: {} },
    { id: 3, scans: { "02": entry(3.8), "03": entry(4) }, cavity_at: {} },
    { id: 4, scans: { "01": entry(6), "03": entry(6.5, { axial_slice: 60 }) }, cavity_at: { "02": false } },
    { id: 6, scans: { "03": entry(4.2, { side: "left", axial_slice: 80 }) }, cavity_at: {} },
  ],
};
const rows = compare(CASE, "02", "03");
const ctx = context(CASE, "02", "03");
const DRAFT = "Overall stable disease. New 4 mm enhancing focus in the left frontal lobe. New 0.7 cm lesion on the right at image 61. The dominant right lesion measures 11 mm.";
const p = (over: Partial<Proposed>): Proposed => ({ sentence: 2, lesion: 6, quote: "4 mm enhancing focus in the left frontal lobe", stated_mm: 4, stated_side: "left", stated_change: "new", confidence: "clear", ...over });

describe("what the model is told", () => {
  it("is ledger values only, with the lesions that need a line marked", () => {
    const c = candidates(rows);
    expect(c.find((x) => x.id === 6)).toEqual({ id: 6, label: "L6", change: "new", needs_line: true, side: "left", enhancing: true, prior_mm: null, current_mm: 4.2, image: 81 });
    expect(c.find((x) => x.id === 3)!.needs_line).toBe(false);
    expect(numbered(DRAFT).map((s) => s.n)).toEqual([1, 2, 3, 4]);
  });
});

describe("rules over the model's proposals", () => {
  it("keeps a proposal whose words are in the sentence and whose values fit the ledger", () => {
    const { links, dropped } = vet([p({})], DRAFT, rows);
    expect(dropped).toBe(0);
    expect(links).toEqual([{ lesion: 6, label: "L6", sentence: "New 4 mm enhancing focus in the left frontal lobe.", quote: "4 mm enhancing focus in the left frontal lobe", sure: true, issues: [] }]);
  });

  it("drops a sentence, a lesion or words that are not there, and a lesion that needs no line", () => {
    const bad = [p({ sentence: 9 }), p({ lesion: 99 }), p({ quote: "5 mm focus in the cerebellum" }), p({ quote: "" }), p({ lesion: 3 })];
    expect(vet(bad, DRAFT, rows)).toEqual({ links: [], dropped: 5 });
  });

  it("says where the sentence and the ledger differ, from ledger values", () => {
    const side = vet([p({ stated_side: "right" })], DRAFT, rows).links[0];
    expect(side.issues).toEqual(["Draft says right. Ledger: left."]);
    const size = vet([p({ sentence: 4, lesion: 1, quote: "dominant right lesion measures 11 mm", stated_mm: 11, stated_side: "right", stated_change: "stable" })], DRAFT, rows).links[0];
    expect(size.issues).toEqual(["Draft calls it stable. Ledger: present on the prior scan and larger now."]);
    const wrongSize = vet([p({ sentence: 2, lesion: 1, stated_mm: 4, stated_side: null, stated_change: null })], DRAFT, rows).links[0];
    expect(wrongSize.issues).toEqual(["Draft says 4 mm. Ledger: 11 mm."]);
  });

  it("calls out a lesion the draft calls new that an older scan already showed", () => {
    const l = vet([p({ sentence: 3, lesion: 4, quote: "0.7 cm lesion on the right at image 61", stated_mm: 7, stated_side: "right", stated_change: "new" })], DRAFT, rows).links[0];
    expect(l.issues).toEqual(["Draft calls it new. Ledger: outlined on scan 1, not on the prior scan. A known site."]);
  });

  it("ignores a size the sentence does not contain", () => {
    // 9 is not written in sentence 2, so no size difference can be claimed from it.
    expect(vet([p({ stated_mm: 9 })], DRAFT, rows).links[0].issues).toEqual([]);
  });

  it("does not call a link clear when another lesion fits the same words", () => {
    // "A new lesion on the right" fits L4 (6.5 mm, right) and L1 (11 mm, right) alike.
    const vague = "A new lesion on the right.";
    const q = p({ sentence: 1, lesion: 4, quote: "new lesion on the right", stated_mm: null, stated_side: "right", stated_change: null });
    expect(vague && vet([q], vague, rows).links[0].sure).toBe(false);
    // With the image number in the sentence it is specific again.
    const exact = "A new lesion on the right at image 61.";
    expect(vet([q], exact, rows).links[0].sure).toBe(true);
    // Two lesions linked from one sentence are not each other's rivals.
    const both = "Two lesions on the right.";
    const pair = [p({ sentence: 1, lesion: 4, quote: "Two lesions on the right", stated_mm: null, stated_side: "right", stated_change: null }), p({ sentence: 1, lesion: 1, quote: "Two lesions on the right", stated_mm: null, stated_side: "right", stated_change: null })];
    expect(vet(pair, both, rows).links.map((l) => l.sure)).toEqual([true, true]);
  });

  it("links a lesion once, and not when the draft already names it", () => {
    expect(vet([p({}), p({ sentence: 3, quote: "lesion on the right" })], DRAFT, rows).links).toHaveLength(1);
    expect(vet([p({ sentence: 1, quote: "L6" })], "New focus L6 on the left.", rows).links).toHaveLength(0);
  });
});

// One flagged lesion, as in BMETS0105 scans 1 to 2: L17, first outlined at 3.8 mm on the right, image 96.
const ONE: Case = { ...CASE, scans: [scan("01", 1.5), scan("02", 3)], tracks: [{ id: 17, scans: { "02": entry(3.8, { axial_slice: 95 }) }, cavity_at: {} }, { id: 2, scans: { "01": entry(28), "02": entry(3.2) }, cavity_at: {} }] };
const one = compare(ONE, "01", "02");
const l17 = (sentence: string, over: Partial<Proposed> = {}) => vet([{ sentence: 1, lesion: 17, quote: sentence.replace(/\.$/, ""), stated_mm: null, stated_side: null, stated_change: null, confidence: "clear", ...over }], sentence, one);

describe("rules that keep a wrong link from hiding a lesion", () => {
  it("never link a sentence that denies new lesions, whatever the model says", () => {
    // With one flagged lesion there is no rival, so before this rule the link came back "clear".
    for (const denial of ["No new lesions.", "No evidence of new or additional enhancing lesions on the right.", "Without additional foci, 4 mm or larger, at image 96.", "Negative for new intracranial metastases."]) {
      expect(l17(denial), denial).toEqual({ links: [], dropped: 1 });
    }
    // Accepting such a link would have let the draft through: the check must still see the lesion as left out.
    expect(open(check("No new lesions.", one, {})).map((k) => k.row.id)).toEqual([17]);
  });

  it("drop a quote too short to point at anything", () => {
    const sentence = "There is a 4 mm enhancing focus on the right at image 96.";
    expect(MIN_QUOTE).toBe(4);
    for (const quote of ["a", "is", "4 m", " 4  mm ", "."]) expect(l17(sentence, { quote }), quote).toEqual({ links: [], dropped: 1 });
    expect(l17(sentence, { quote: "4 mm e" }).links).toHaveLength(1);
    expect(l17(sentence, { quote: "right" }).links).toHaveLength(1);
  });

  it("call a link clear only when the sentence itself carries the lesion's image, side or size", () => {
    const sure = (sentence: string, over: Partial<Proposed> = {}) => l17(sentence, over).links[0].sure;
    // Nothing in the sentence ties it to L17: possible at most, though the model said clear and no other lesion is flagged.
    expect(sure("There is an enhancing focus.")).toBe(false);
    expect(sure("Tiny enhancing focus, see scan 4 of the series.")).toBe(false); // a number that is not a size
    expect(sure("Enhancing focus on the left.")).toBe(false); // the wrong side is not an anchor
    expect(sure("A 9 mm enhancing focus.")).toBe(false); // nor is a size the ledger does not have
    // Each anchor alone is enough.
    expect(sure("Enhancing focus on the right.")).toBe(true);
    expect(sure("A 4 mm enhancing focus.")).toBe(true);
    expect(sure("A 0.4 cm enhancing focus.")).toBe(true);
    expect(sure("Enhancing focus at image 96.")).toBe(true);
    // The model's doubt is kept: an anchored sentence it called possible stays possible.
    expect(sure("Enhancing focus on the right.", { confidence: "possible" })).toBe(false);
    // What the model says the sentence states is not an anchor: the words must be in the sentence.
    expect(sure("There is an enhancing focus.", { stated_side: "right", stated_mm: 3.8 })).toBe(false);
  });

  it("read the anchors from the sentence by rules", () => {
    const e = { side: "right", diameter_mm: 3.8, axial_slice: 95 };
    expect(anchors("There is a 4 mm enhancing focus on the right at image 96.", e)).toEqual({ image: true, side: true, size: true });
    expect(anchors("A 4-mm right-sided focus.", e)).toEqual({ image: false, side: true, size: true });
    expect(anchors("3 foci, the largest 0.45 cm, on the LEFT (image 95).", e)).toEqual({ image: false, side: false, size: true });
    expect(anchors("Nothing is left of the 12 millimetre lesion; scan 4.", e)).toEqual({ image: false, side: false, size: false });
    expect(anchors("Focus near the midline, 96 mm from the vertex.", { ...e, side: "midline" })).toEqual({ image: true, side: true, size: false });
  });

  it("still return the key check's sentence about L17 as a clear link", () => {
    // scripts/check_keys.mjs: the live check expects exactly this.
    const draft = "Marked interval decrease in intracranial metastatic burden. There is a 4 mm enhancing focus on the right at image 96. No other change.";
    const proposal: Proposed = { sentence: 2, lesion: 17, quote: "4 mm enhancing focus on the right at image 96", stated_mm: 4, stated_side: "right", stated_change: null, confidence: "clear" };
    expect(vet([proposal], draft, one)).toEqual({ dropped: 0, links: [{ lesion: 17, label: "L17", sentence: "There is a 4 mm enhancing focus on the right at image 96.", quote: "4 mm enhancing focus on the right at image 96", sure: true, issues: [] }] });
  });
});

describe("the draft check with an accepted link", () => {
  const link = vet([p({})], DRAFT, rows).links[0];

  it("counts the lesion as in the draft, through the reader's own sentence", () => {
    const before = check(DRAFT, rows, {}).find((k) => k.row.id === 6)!;
    expect(before.coverage).toBe("general"); // "New ..." is in the draft, but tied to no lesion
    const after = check(DRAFT, rows, {}, { 6: link }).find((k) => k.row.id === 6)!;
    expect(after).toMatchObject({ coverage: "linked", linkedBy: "reader_link", issues: [] });
  });

  it("drops the link as soon as the sentence is edited", () => {
    const edited = DRAFT.replace("4 mm enhancing focus", "5 mm enhancing focus");
    expect(live({ 6: link }, DRAFT)).toEqual({ 6: link });
    expect(live({ 6: link }, edited)).toEqual({});
    expect(check(edited, rows, {}, { 6: link }).find((k) => k.row.id === 6)!.linkedBy).toBeUndefined();
  });

  it("adds no second sentence for a linked lesion", () => {
    const plain = "Stable disease. A 4 mm focus in the left frontal lobe.";
    const mine = { 6: { sentence: "A 4 mm focus in the left frontal lobe.", issues: [] } };
    expect(open(check(plain, rows, {})).map((k) => k.row.id)).toContain(6);
    expect(open(check(plain, rows, {}, mine)).map((k) => k.row.id)).not.toContain(6);
    expect(revise(plain, rows, { 6: "confirmed" }, ctx, { links: mine }).added).toEqual([]);
    expect(revise(plain, rows, { 6: "confirmed" }, ctx).added).toEqual([6]);
  });
});
