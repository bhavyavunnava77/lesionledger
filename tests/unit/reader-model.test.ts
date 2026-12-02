import { describe as suite, expect, it } from "vitest";
import { describe, earliestNext, leans, verdict, type RawReaderModel } from "@/lib/domain/reader-model";

const count = (outlined: number, of = 160, ci: [number, number] | null = [0.2, 0.6]) => ({ outlined, of, ci95_by_patient: ci });
const method = (name: string, outlined: number, extra: number) => ({ name, hard_calls: { "2 to under 5 mm": count(outlined) }, extra_marks_per_scan: extra });

function raw(over: Partial<RawReaderModel> = {}): RawReaderModel {
  return {
    reader: "dr-a", slug: "dr-a",
    version: { id: "curated-dr-a-0123456789ab", status: "candidate", added: "2026-12-01 16:57 UTC", base: "MIC-DKFZ/nnUNet_brats2024-met", trained_on_scans: 70,
      label_kind: "reader-specific", folds: { "0": { training_seconds: 1200, device: "NVIDIA A10G", trained_on_scans: 52 }, "1": { training_seconds: 1200, device: "NVIDIA L4", trained_on_scans: 52 } } },
    report: { patients: 19, scans: 74, methods: { curated: method("Curated", 55, 0.66), nnunet24: method("nnU-Net", 45, 0.16), qtim: method("QTIM", 79, 0.32), mixture: method("Mixture", 80, 0.35) },
      differences_on_hard_calls: { "curated minus nnunet24": { "2 to under 5 mm": { difference: 10, ci95_by_patient: [2, 19] } } } },
    gates: {
      "curated against nnunet24": { candidate: "Curated", against: "nnU-Net BraTS 2024", every_patient_never_seen: { decision: "fail", passed: false, reasons: [],
        gain: { band: "under 5 mm", lesions: 64, ci95_by_patient: [25, 112], beyond_chance: true }, extra_marks_per_scan: { candidate: 0.66, current: 0.16, allowed_rise: 0.25 } } },
      "curated against qtim": { candidate: "Curated", against: "QTIM Brain-Mets-Seg", every_patient_never_seen: { decision: "fail", passed: false, reasons: [],
        gain: { band: "under 5 mm", lesions: -58, ci95_by_patient: [-135, 4], beyond_chance: false }, extra_marks_per_scan: { candidate: 0.66, current: 0.32, allowed_rise: 0.25 } } },
      "mixture against qtim": { candidate: "Mixture", against: "QTIM", every_patient_never_seen: { decision: "fail", passed: false, reasons: [] } },
    },
    router: { experts: ["qtim", "curated", "aurora_t1_t1c_flair"], weights: { "qtim marked": 0.7, "qtim volume (log)": 0.7, "curated volume (log)": 1.2, "curated marked": 0.1, "aurora_t1_t1c_flair marked": -0.6, "size (log mm)": 0.4 } },
    cycle: { scans: 70, patients: 19, test_scans: 4, reading_time: { corrections: 0, timed: 0, median_seconds_per_scan: null, total_minutes: null }, due: { due: false, why: "0 new curated scans; a run needs 50", new_scans: 0, new_patients: 0 } },
    cadence: { min_new_scans: 50, min_new_patients: 10, min_days_between_runs: 30 },
    ...over,
  };
}

suite("a radiologist's own curated model, in plain words", () => {
  it("says how far their corrections moved the model, and whether that holds beyond chance", () => {
    const v = describe(raw());
    expect(v.headline).toBe("Your corrections moved it from 45 to 55 of 160 small new foci.");
    expect(v.detail[0]).toBe("That is 10 more than the model it started from (2 to 19 over patients, beyond chance).");
    expect(v.detail[1]).toBe("As trained it also makes 0.66 marks per scan you did not make, against 0.16 where it started: more than the gate allows.");
    expect(v.detail[2]).toBe("QTIM Brain-Mets-Seg still outlines more of them: 79.");
    expect(v.secondLook).toBeNull(); // nothing was vetted in this record
    expect(v.status).toEqual({ word: "Candidate · held back by the gate", tone: "held" });
  });

  it("orders the chart from where it started to the best published model, with ranges in lesions", () => {
    const v = describe(raw());
    expect(v.dots.map((d) => d.role)).toEqual(["start", "yours", "mixture", "best"]);
    const yours = v.dots[1];
    expect([yours.outlined, yours.low, yours.high]).toEqual([55, 32, 96]);
  });

  it("states each gate answer from its numbers, and only the curated model's gates", () => {
    const v = describe(raw());
    expect(v.verdicts).toHaveLength(2);
    expect(v.verdicts[0]).toMatchObject({ what: "As trained", word: "Held back", passed: false });
    expect(v.verdicts[0].plain).toBe("64 more of all your lesions under 5 mm (25 to 112 over patients, beyond chance); 0.66 extra marks per scan against 0.16, more than the 0.25 rise allowed.");
    expect(verdict({ against: "x", every_patient_never_seen: { decision: "not enough test data", passed: false, reasons: [] } }).word).toBe("Cannot tell yet");
  });

  it("counts towards the next training and dates it a month after the last run", () => {
    const v = describe(raw());
    expect(v.next.meters).toEqual([{ label: "New corrected scans", have: 0, need: 50 }, { label: "From different patients", have: 0, need: 10 }]);
    expect(v.next.earliest).toBe("31 December 2026");
    expect(earliestNext(undefined, 30)).toBeNull();
  });

  it("shows what the mixture listens to, by expert, most first", () => {
    expect(leans(raw().router)).toEqual([
      { expert: "qtim", name: "QTIM Brain-Mets-Seg", weight: 1.4 },
      { expert: "curated", name: "Your curated model", weight: 1.3 },
      { expert: "aurora_t1_t1c_flair", name: "AURORA, three sequences", weight: -0.6 },
    ]);
  });

  it("never invents reading time, and says why a stand-in has none", () => {
    expect(describe(raw()).time).toBe("No timed corrections yet.");
    const s = describe(raw({ reader: "ucsd-neuroradiologist (stand-in)" }));
    expect(s.standIn).toBe(true);
    expect(s.time).toContain("No reading time exists");
    const timed = describe(raw({ cycle: { ...raw().cycle!, reading_time: { corrections: 12, timed: 10, median_seconds_per_scan: 84, total_minutes: 16.5 } } }));
    expect(timed.time).toBe("10 timed corrections, 84 s per scan at the median, 16.5 minutes in all.");
  });

  it("before a first model: what it takes, and progress towards it", () => {
    const v = describe(raw({ version: null, report: null, gates: null, cycle: { ...raw().cycle!, scans: 12, patients: 4, due: { due: false, why: "12 new curated scans; a run needs 50", new_scans: 12, new_patients: 4 } } }));
    expect(v.trained).toBe(false);
    expect(v.status.word).toBe("Not trained yet");
    expect(v.next.meters.map((m) => m.have)).toEqual([12, 4]);
    expect(v.dots).toEqual([]);
  });

  it("a passed gate reads as waiting for a signature, never as released", () => {
    const g = raw().gates!;
    const passed = { ...g, "curated against nnunet24": { ...g["curated against nnunet24"], every_patient_never_seen: { ...g["curated against nnunet24"].every_patient_never_seen, passed: true, decision: "pass" } } };
    expect(describe(raw({ gates: passed })).status).toEqual({ word: "Candidate · passed, waiting for a signature", tone: "waiting" });
  });

  it("vetted: the marks it makes alone are held back, scored apart, and put to the reader as questions", () => {
    const base = raw();
    const report = { ...base.report!, methods: { ...base.report!.methods, curated_vetted: method("Vetted", 53, 0.39) } };
    const gates = { ...base.gates!,
      "curated_vetted against nnunet24": { candidate: "Vetted", against: "nnU-Net BraTS 2024", every_patient_never_seen: { decision: "pass", passed: true, reasons: [],
        gain: { band: "under 5 mm", lesions: 48, ci95_by_patient: [15, 90] as [number, number], beyond_chance: true }, extra_marks_per_scan: { candidate: 0.39, current: 0.16, allowed_rise: 0.25 } } },
      "curated_vetted against qtim": { candidate: "Vetted", against: "QTIM Brain-Mets-Seg", every_patient_never_seen: { decision: "fail", passed: false, reasons: [] } } };
    const v = describe(raw({ report, gates, secondLook: { questions: 53, reader_had_outlined: 25, reader_had_not: 28, scans: 74 } }));
    expect(v.dots.map((d) => d.role)).toEqual(["start", "yours", "vetted", "mixture", "best"]);
    expect(v.detail).toContain("Vetted, with the marks it makes alone held back, it outlines 53 and makes 0.39: that passes the gate against the model it started from.");
    // It passes only vetted: the status says so, and never reads as released.
    expect(v.status).toEqual({ word: "Candidate · passes vetted, waiting for a signature", tone: "waiting" });
    expect(v.verdicts.map((x) => `${x.what} ${x.word}`)).toEqual(["As trained Held back", "As trained Held back", "Vetted Passed", "Vetted Held back"]);
    expect(v.secondLook).toEqual({ questions: 53, outlined: 25, not: 28 });
    // A vetted model the gate still holds back says so.
    const held = describe(raw({ report, gates: { ...gates, "curated_vetted against nnunet24": { ...gates["curated_vetted against nnunet24"], every_patient_never_seen: { decision: "fail", passed: false, reasons: [] } } } }));
    expect(held.status.tone).toBe("held");
    expect(held.detail.join(" ")).toContain("the gate still holds it back");
  });
});
