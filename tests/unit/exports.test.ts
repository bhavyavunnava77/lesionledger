import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { compare } from "@/lib/domain/ledger";
import { accepted, fhirBundle, reviewRecord } from "@/lib/domain/exports";
import { caseResponse, respond } from "@/lib/domain/response";
import type { Standards } from "@/lib/domain/standards";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";

const entry = (d: number, extra: Partial<ScanEntry> = {}): ScanEntry => ({ volume_ml: 0.5, enhancing_ml: 0.01, diameter_mm: d, voxels: 10, parts: 1, centroid_vox: [10, 10, 10], centroid_mm: [0, 0, 0], axial_slice: 41, side: "right", ...extra });
const scan = (tp: string): ScanMeta => ({ tp, field_strength_t: 3, scanner: "GE", months_from_first: Number(tp) * 3, radiation_before: false, window_t1c: [0, 1], window_t2f: [0, 1], has_cavity: false, total_ml: 1, lesions: 1 });

const CASE: Case = {
  id: "TEST", source: "test", primary: "Breast", sex: "Female", age_first_scan: 40, resection_before_first: false,
  voxel_mm: [1, 1, 1], shape: [10, 10, 10], centre_mm: [0, 0, 0], near: [], meshes: {}, link_mm: 3, near_mm: 10,
  scans: [scan("01"), scan("02")],
  tracks: [
    { id: 1, scans: { "01": entry(20), "02": entry(12) }, cavity_at: {} },
    { id: 2, scans: { "02": entry(4, { side: "left" }) }, cavity_at: {} },
    { id: 3, scans: { "02": entry(6) }, cavity_at: {} },
  ],
};
const STANDARDS: Standards = {
  patient: "TEST", written_with: "test", checked_at: "now", frame_of_reference_uids: ["1.2.3"], problems: [], ok: true,
  checks: { measurements_expected: 0, measurements_matched: 0, lesion_scans_expected: 0, lesion_scans_found: 0, seg_voxels_compared: 0, seg_voxels_equal: 0, image_voxels_compared: 0, image_voxels_equal: 0 },
  scans: [{ tp: "02", study_uid: "1.2.3.2", mr: { series_uid: "1.2.3.2.1", images: 10, bytes: 1 }, tree: [],
    seg: { file: "dicom/TEST/02/seg.dcm", series_uid: "1.2.3.2.2", sop_uid: "1.2.3.2.2.1", segments: 3, bytes: 1 },
    sr: { file: "dicom/TEST/02/sr.dcm", series_uid: "1.2.3.2.3", sop_uid: "1.2.3.2.3.1", groups: 3, bytes: 1, complete: "COMPLETE", verified: "UNVERIFIED" } }],
  lesions: [1, 2, 3].map((n) => ({ label: `L${n}`, tracking_uid: `1.2.3.9.${n}`, scans: { "02": { diameter_mm: 1, volume_ml: 1, side: "right", segment: n } } })),
};

describe("exporting what the reader accepted", () => {
  const rows = compare(CASE, "01", "02");
  let n = 0;
  const input = { c: CASE, standards: STANDARDS, prior: "01", current: "02", rows, lookbacks: {}, outlineSource: "Expert annotation · UCSD", at: "2026-11-27T00:00:00Z", uuid: () => `id-${++n}` };

  it("exports nothing the reader has not accepted", () => {
    expect(accepted(rows, { 2: "uncertain", 3: "not_a_lesion" })).toHaveLength(0);
    const b = fhirBundle({ ...input, decisions: { 2: "uncertain", 3: "not_a_lesion" }, draft: "x" });
    expect(b.entry.map((e) => e.resource.resourceType)).toEqual(["Patient", "ImagingStudy"]);
  });

  const b = fhirBundle({ ...input, decisions: { 2: "confirmed", 3: "not_a_lesion" }, draft: "New 4.0 mm focus on the left (L2, image 42)." });
  const of = (t: string) => b.entry.filter((e) => e.resource.resourceType === t).map((e) => e.resource as unknown as Record<string, never>);

  it("carries the lesion's DICOM tracking identifier on the finding", () => {
    const [obs] = of("Observation");
    expect(of("Observation")).toHaveLength(1);
    expect(JSON.stringify(obs.identifier)).toContain("urn:oid:1.2.3.9.2");
    expect(JSON.stringify(obs.component)).toContain('"value":4');
    expect(obs.status).toBe("preliminary");
  });

  it("names the outline's source, the software and the reader separately", () => {
    const [p] = of("Provenance");
    const agents = (p.agent as { type: { coding: { code: string }[] }; who: { display: string } }[]).map((a) => [a.type.coding[0].code, a.who.display]);
    expect(agents.map((a) => a[0])).toEqual(["author", "assembler", "verifier"]);
    expect(agents[0][1]).toContain("Expert annotation");
    expect(agents[2][1]).toContain("Reader");
    expect(JSON.stringify(p.entity)).toContain("segment 2");
  });

  it("links the study by its DICOM identifier and never marks anything final", () => {
    expect(JSON.stringify(of("ImagingStudy")[0].identifier)).toContain("urn:oid:1.2.3.2");
    expect(of("DiagnosticReport")[0].status).toBe("preliminary");
    expect(JSON.stringify(b)).not.toContain('"final"');
  });

  it("records agreement and disagreement in the review record", () => {
    const r = reviewRecord({ ...input, decisions: { 2: "confirmed", 3: "not_a_lesion", 1: "uncertain" } });
    expect(r.counts).toEqual({ agree: 1, disagree: 1, unsure: 1 });
    expect(r.items.find((i) => i.lesion === "L3")).toMatchObject({ agreement: "disagree", tracking_uid: "1.2.3.9.3", image: 42 });
    expect(r.note).toMatch(/does not change any model/);
  });
});

describe("the imaging part of RANO-BM", () => {
  const line = (id: number, ...d: (number | null)[]) => ({ id, d });

  it("chooses up to five targets of at least 10 mm at the first scan", () => {
    const r = respond([line(1, 30, 30), line(2, 9.9, 9), line(3, 12, 12), line(4, 11, 11), line(5, 14, 14), line(6, 13, 13), line(7, 10, 10)], 2);
    expect(r.targets.map((t) => t.id)).toEqual([1, 5, 6, 3, 4]);
    expect(r.scans[0]).toMatchObject({ call: "baseline", sum: 80 });
  });

  it("calls a partial response at 30% down and stable short of it", () => {
    expect(respond([line(1, 20, 14)], 2).scans[1].call).toBe("partial");
    expect(respond([line(1, 20, 14.5)], 2).scans[1].call).toBe("stable");
  });

  it("measures progression from the smallest sum, and needs 5 mm in one target", () => {
    expect(respond([line(1, 20, 10, 15)], 3).scans[2]).toMatchObject({ call: "progression", vsNadirPct: 50 });
    expect(respond([line(1, 20, 10, 13)], 3).scans[2].call).toBe("partial"); // up 30% but only 3 mm
  });

  it("calls progression for a lesion never annotated before, not for one that returns", () => {
    const fresh = respond([line(1, 20, 12), line(2, null, 6)], 2).scans[1];
    expect(fresh).toMatchObject({ call: "progression", fresh: [2], equivocal: [] });
    const tiny = respond([line(1, 20, 12), line(2, null, 4)], 2).scans[1];
    expect(tiny).toMatchObject({ call: "partial", fresh: [], equivocal: [2] }); // under 5 mm: equivocal until confirmed
    const back = respond([line(1, 20, 12, 12), line(2, 4, null, 4)], 3).scans[2];
    expect(back).toMatchObject({ call: "partial", fresh: [], back: [2] });
  });

  it("says so when nothing is measurable at the first scan", () => {
    expect(respond([line(1, 6, 7)], 2).scans[1].call).toBe("not_measurable");
  });

  it("only calls complete when no lesion at all is annotated", () => {
    expect(respond([line(1, 20, null)], 2).scans[1].call).toBe("complete");
    expect(respond([line(1, 20, null), line(2, 5, 5)], 2).scans[1].call).toBe("partial");
  });
});

describe("the standard files of the built cases", () => {
  const dir = path.join(process.cwd(), "webdata/ucsd");
  const ids = existsSync(dir) ? ["BMETS0105", "BMETS0232"].filter((id) => existsSync(path.join(dir, id, "standards.json"))) : [];
  it.skipIf(!ids.length)("read back to the same ledger, voxel for voxel", () => {
    for (const id of ids) {
      const s = JSON.parse(readFileSync(path.join(dir, id, "standards.json"), "utf8")) as Standards;
      const c = JSON.parse(readFileSync(path.join(dir, id, "case.json"), "utf8")) as Case;
      expect(s.ok).toBe(true);
      expect(s.checks.measurements_matched).toBe(s.checks.measurements_expected);
      expect(s.checks.seg_voxels_equal).toBe(s.checks.seg_voxels_compared);
      expect(s.frame_of_reference_uids).toHaveLength(1);
      if (s.second_reader) expect(s.second_reader.entries_matched).toBe(s.second_reader.entries_expected);
      expect(s.lesions).toHaveLength(c.tracks.length);
      expect(new Set(s.lesions.map((l) => l.tracking_uid)).size).toBe(c.tracks.length);
      expect(caseResponse(c).scans).toHaveLength(c.scans.length);
    }
  });
});
