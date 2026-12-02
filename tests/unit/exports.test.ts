import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { compare } from "@/lib/domain/ledger";
import { APP, accepted, fhirBundle, reviewRecord } from "@/lib/domain/exports";
import { caseResponse, respond } from "@/lib/domain/response";
import type { Standards } from "@/lib/domain/standards";
import type { Case, ScanEntry, ScanMeta } from "@/lib/domain/types";
import { refusal } from "@/lib/server/siim";
import { sameOrigin } from "@/lib/server/origin";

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

  it("carries the reader's label, the reading time and the model version, when there are any", () => {
    const plain = reviewRecord({ ...input, decisions: { 2: "confirmed" } });
    expect(plain).toMatchObject({ reader: "Reader at this workstation (not signed in)", reader_label_given: false, reading_time: null, outline_model: null });
    expect(plain.items[0].active_seconds).toBeNull();
    const timed = reviewRecord({ ...input, decisions: { 2: "confirmed", 3: "not_a_lesion" }, reader: "  Reader A ", reading: { seconds: 95, lesions: { 2: 40 }, lookBack: { 2: 12 } } });
    expect(timed).toMatchObject({ reader: "Reader A", reader_label_given: true, record_version: 2 });
    expect(timed.reading_time).toEqual({ active_seconds: 95, rule: "Seconds with the page on screen and input in the last 30 seconds." });
    expect(timed.items.find((i) => i.lesion === "L2")).toMatchObject({ active_seconds: 40, look_back_seconds: 12 });
    expect(timed.items.find((i) => i.lesion === "L3")).toMatchObject({ active_seconds: 0, look_back_seconds: 0 });
    // A model that ran beside the expert is a second reader: the outlines the reader judged stay the expert's.
    const model = { model: "Some model", version: "1.2", ran_at: "2026-11-30 18:00 UTC", counts: { both: 1, expert_only: 1, model_only: 1 }, note: "",
      lesions: [{ lesion: "L2", status: "both" as const, expert_ml: 0.5, model_ml: 0.4, dice: 0.7 }, { lesion: "L3", status: "expert_only" as const, expert_ml: 0.02, model_ml: null, dice: null },
        { lesion: "M1", status: "model_only" as const, expert_ml: null, model_ml: 0.03, dice: null, centre_voxel: [5, 6, 7] as [number, number, number], image: 8 }] };
    const ran = reviewRecord({ ...input, decisions: { 2: "confirmed", 3: "confirmed" }, second: { models: [model, { ...model, model: "Other model", key: "other" }], calls: { M1: "not_a_lesion", "other:M1": "real" } } });
    expect(ran.second_readers.map((r) => [r.model, r.model_only[0].reader_call])).toEqual([["Some model", "not_a_lesion"], ["Other model", "real"]]);
    expect(ran.items.find((i) => i.lesion === "L3")!.model_statuses).toEqual({ "Some model": "expert_only", "Other model": "expert_only" });
    expect(ran.outline_model).toBeNull();
    expect(ran.second_reader).toMatchObject({ model: "Some model", version: "1.2", shown_only_after_the_readers_decisions: true, counts: { both: 1, expert_only: 1, model_only: 1 } });
    expect(ran.second_reader!.model_only).toEqual([{ id: "M1", image: 8, centre_voxel: [5, 6, 7], model_ml: 0.03, reader_call: "not_a_lesion" }]);
    expect(ran.items.map((i) => [i.lesion, i.model_status])).toEqual(expect.arrayContaining([["L2", "both"], ["L3", "expert_only"]]));
    expect(plain.second_reader).toBeNull();
    expect(plain.items[0].model_status).toBeNull();
  });
});

describe("what may be sent to the hackathon server with our key", () => {
  let n = 0;
  const input = { c: CASE, standards: STANDARDS, prior: "01", current: "02", rows: compare(CASE, "01", "02"), lookbacks: {}, outlineSource: "Expert annotation · UCSD", at: "2026-11-27T00:00:00Z", uuid: () => `send-${++n}` };
  const good = () => fhirBundle({ ...input, decisions: { 2: "confirmed", 3: "not_a_lesion" }, draft: "New 4.0 mm focus on the left (L2, image 42)." });
  it("lets the app's own export through", () => {
    expect(refusal(good())).toBeNull();
  });
  it("refuses a delete, an update, or a record type the export does not write", () => {
    const del = JSON.parse(JSON.stringify(good()));
    del.entry[0].request.method = "DELETE";
    expect(refusal(del)).toMatch(/only create/);
    const put = JSON.parse(JSON.stringify(good()));
    put.entry[0].request = { method: "PUT", url: `${put.entry[0].resource.resourceType}/123` };
    expect(refusal(put)).toMatch(/only create/);
    const other = JSON.parse(JSON.stringify(good()));
    other.entry[0].resource = { resourceType: "MedicationRequest" };
    other.entry[0].request = { method: "POST", url: "MedicationRequest" };
    expect(refusal(other)).toMatch(/does not send/);
    expect(refusal({ resourceType: "Bundle", type: "batch", entry: [] })).toMatch(/Not a transaction/);
    expect(refusal(null)).toMatch(/Not a transaction/);
  });
  it("accepts a send only from this app's own pages", () => {
    const req = (h: Record<string, string>) => new Request("http://localhost:3130/api/siim", { method: "POST", headers: h });
    expect(sameOrigin(req({ origin: "http://localhost:3130", host: "localhost:3130", "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(sameOrigin(req({ origin: "https://example.org", host: "localhost:3130", "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(sameOrigin(req({ origin: "https://example.org", host: "localhost:3130" }))).toBe(false);
    expect(sameOrigin(req({ host: "localhost:3130" }))).toBe(false); // no origin: not a browser page of ours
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

  it("a resected target is left out of the sums: surgery is not a response", () => {
    // Two targets of 30 and 20 mm. The 30 mm one is cut out before scan 2; the other is unchanged.
    const cut = { id: 1, d: [30, null, null], resected: [false, true, true] };
    const kept = { id: 2, d: [20, 20, 13] };
    const r = respond([cut, kept], 3);
    // Counted as 0 mm it would read "down 60%, partial response". Like for like it is stable.
    expect(r.scans[1]).toMatchObject({ call: "stable", sum: 20, firstSum: 20, vsFirstPct: 0, resected: [1] });
    expect(r.scans[1].reasons.join(" ")).toContain("L1 resected: left out of the sum from here on. The remaining targets summed to 20 mm on scan 1");
    expect(r.scans[2].reasons.join(" ")).not.toContain("resected"); // said once, where the cavity first shows
    // A real response of the remaining target still counts, against its own first size.
    expect(r.scans[2]).toMatchObject({ call: "partial", sum: 13, firstSum: 20, vsFirstPct: -35 });
    expect(r.evaluable.map((t) => t.id)).toEqual([2]);
    expect(r.series).toEqual([20, 20, 13]);
    // The first scan still lists every target chosen there.
    expect(r.scans[0]).toMatchObject({ sum: 50, resected: [] });
    // A target that merely stops being annotated (no cavity) still counts as 0 mm.
    expect(respond([{ id: 1, d: [30, null] }, kept], 2).scans[1]).toMatchObject({ call: "partial", sum: 20, firstSum: 50 });
    // Every target resected: nothing left to measure.
    expect(respond([cut], 2).scans[1]).toMatchObject({ call: "not_measurable", sum: 0 });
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

describe("the version written into every record", () => {
  it("is the version in package.json, as major.minor", () => {
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { version: string };
    expect(APP.version).toBe(pkg.version.split(".").slice(0, 2).join("."));
  });
});
