import { describe, expect, it } from "vitest";
import { cardsFor, draftOf, MAX_DRAFT, refuse, SERVICE } from "@/lib/domain/cds";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

// The sign-off check as a CDS Hooks 2.0 service: what it accepts, and the cards it returns.

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: 0.02, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 12, 40], centroid_mm: [0, 0, 0], axial_slice: 95, side: "right", ...extra });
const scan = (tp: string, f: number, m: number): ScanMeta => ({ tp, field_strength_t: f, scanner: "GE", months_from_first: m, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });
const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01", 1.5, 0), scan("02", 3, 7)],
  tracks: [{ id: 17, scans: { "02": entry(3.8) }, cavity_at: {} }, { id: 2, scans: { "01": entry(28), "02": entry(3.2) }, cavity_at: {} }],
};
let n = 0;
const uuid = () => `u${++n}`;
const ok = { hook: "report-sign", hookInstance: "abc", context: { studyInstanceUid: "1.2.3", draftImpression: "Stable." } };

describe("the service's contract", () => {
  it("is described for discovery with the required fields", () => {
    expect(SERVICE).toMatchObject({ hook: "report-sign", id: "lesionledger-signoff" });
    expect(SERVICE.description.length).toBeGreaterThan(0);
  });
  it("refuses a call it cannot answer, and says why", () => {
    expect(refuse(ok)).toBeNull();
    expect(refuse({ ...ok, hook: "order-sign" })).toMatch(/report-sign/);
    expect(refuse({ ...ok, hookInstance: "" })).toMatch(/hookInstance/);
    expect(refuse({ ...ok, context: { studyInstanceUid: "1.2.3" } })).toMatch(/draft impression is required/);
  });
  it("refuses a draft longer than an impression can be, instead of checking half of it", () => {
    expect(refuse({ ...ok, context: { studyInstanceUid: "1.2.3", draftImpression: "x".repeat(MAX_DRAFT) } })).toBeNull();
    expect(refuse({ ...ok, context: { studyInstanceUid: "1.2.3", draftImpression: "x".repeat(MAX_DRAFT + 1) } })).toMatch(/too long: 4,000 characters/);
    expect(refuse({ ...ok, context: { studyInstanceUid: "1.2.3", report: { resourceType: "DiagnosticReport", conclusion: "x".repeat(MAX_DRAFT + 1) } } })).toMatch(/too long/);
  });
  it("refuses a context of the wrong type without failing", () => {
    for (const context of [null, "text", 7, [], { studyInstanceUid: 5, draftImpression: "x" }, { studyInstanceUid: "1.2.3", report: "text" }]) {
      expect(refuse({ ...ok, context } as never)).toEqual(expect.any(String));
    }
  });
  it("takes the draft as text, or as a FHIR DiagnosticReport's conclusion", () => {
    expect(draftOf({ context: { report: { resourceType: "DiagnosticReport", conclusion: "No new lesions." } } })).toBe("No new lesions.");
    expect(draftOf({ context: { report: { resourceType: "Observation", conclusion: "x" } } })).toBeNull();
  });
});

describe("the cards", () => {
  const base = "https://example.org";
  it("warn about each change the draft leaves out, in the outlines' words, with a link to that lesion", () => {
    const [card, ...rest] = cardsFor(CASE, "01", "02", "Marked decrease in metastatic burden.", base, uuid);
    expect(rest).toEqual([]);
    expect(card).toMatchObject({ indicator: "warning", summary: "L17 (first outlined on this scan, 3.8 mm, right, image 96) is not in the draft", source: { url: `${base}/` },
      links: [{ label: "Open L17 in LesionLedger", url: `${base}/case/TEST?scans=01-02&lesion=17`, type: "absolute" }] });
    expect(card.summary.length).toBeLessThan(140);
    expect(card.detail).toMatch(/Whether it is new is the radiologist's call/);
    expect(card.detail).toMatch(/Scanner changed from 1\.5 T to 3 T/);
    expect(JSON.stringify(card)).not.toMatch(/\bL17 is new\b|new lesion L17/);
  });
  it("are critical when the draft denies new lesions and one was first outlined", () => {
    expect(cardsFor(CASE, "01", "02", "No new lesions.", base, uuid)[0]).toMatchObject({ indicator: "critical", summary: "Draft says no new lesions; L17 was first outlined on this scan (3.8 mm)" });
  });
  it("say so plainly when the draft accounts for every change, and say nothing when nothing changed", () => {
    expect(cardsFor(CASE, "01", "02", "New 3.8 mm focus on the right (L17).", base, uuid)).toMatchObject([{ indicator: "info", summary: "The draft accounts for every flagged change (1)" }]);
    const quiet: Case = { ...CASE, tracks: [CASE.tracks[1]] };
    expect(cardsFor(quiet, "01", "02", "Smaller.", base, uuid)).toEqual([]);
  });
});
