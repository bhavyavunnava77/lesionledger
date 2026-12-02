// A radiologist's own curated model, said in plain words: what their corrections changed, what the
// gate decided and why, when it trains next, and what their mixture of experts listens to.
// Pure: it reads the records the retraining loop wrote (retrain/cycle.py) and adds nothing to them.
// Every figure is from patients each version never trained on; every claim follows from a number.

export type Interval = [number, number] | null;
export type Count = { outlined: number; of: number; ci95_by_patient: Interval };
export type Difference = { difference: number; ci95_by_patient: Interval };
export type GateAnswer = {
  decision: string; passed: boolean; reasons: string[];
  gain?: { band: string; lesions: number; ci95_by_patient: [number, number]; beyond_chance: boolean; worse_beyond_chance?: boolean };
  extra_marks_per_scan?: { candidate: number; current: number; allowed_rise: number };
};
export type RawReaderModel = {
  reader: string;
  slug: string;
  version: {
    id: string; status: string; added: string; base?: string; data_snapshot?: string; label_kind?: string;
    trained_on_scans?: number; folds?: Record<string, { training_seconds: number; device: string; trained_on_scans: number }>;
  } | null;
  report: {
    patients: number; scans: number;
    methods: Record<string, { name: string; hard_calls: Record<string, Count>; extra_marks_per_scan: number }>;
    differences_on_hard_calls?: Record<string, Record<string, Difference>>;
  } | null;
  gates: Record<string, { candidate: string; against: string; every_patient_never_seen: GateAnswer }> | null;
  router: { experts: string[]; weights: Record<string, number> } | null;
  cycle: {
    scans: number; patients: number; test_scans: number;
    reading_time: { corrections: number; timed: number; median_seconds_per_scan: number | null; total_minutes: number | null };
    due: { due: boolean; why: string; new_scans?: number; new_patients?: number };
  } | null;
  cadence: { min_new_scans: number; min_new_patients: number; min_days_between_runs: number } | null;
  /** The marks the curated model makes alone (retrain/vetting.py): held back from its vetted outline. */
  secondLook?: { questions: number; reader_had_outlined: number; reader_had_not: number; scans: number } | null;
};

export const BAND = "2 to under 5 mm";
export const CURATED = "curated", VETTED = "curated_vetted", BASE = "nnunet24", BEST = "qtim", MIXTURE = "mixture";
export const EXPERT_NAMES: Record<string, string> = {
  curated: "Your curated model", curated_vetted: "Your model, vetted", qtim: "QTIM Brain-Mets-Seg", nnunet24: "nnU-Net BraTS 2024", brats23_1: "BraTS-METS 2023 winner",
  aurora: "AURORA, contrast T1", aurora_t1_t1c_flair: "AURORA, three sequences", mixture: "Your mixture",
};

export type Dot = { key: string; label: string; role: "start" | "yours" | "vetted" | "mixture" | "best"; outlined: number; of: number; low: number | null; high: number | null; extraPerScan: number };
export type Verdict = { what: "As trained" | "Vetted"; against: string; passed: boolean; word: string; plain: string };
export type Lean = { expert: string; name: string; weight: number };
export type Meter = { label: string; have: number; need: number };
export type ReaderModelView = {
  reader: string;
  standIn: boolean;
  trained: boolean;
  status: { word: string; tone: "held" | "waiting" | "shadow" | "released" | "none" };
  headline: string;
  detail: string[];
  dots: Dot[];
  of: number;
  verdicts: Verdict[];
  /** What it marks alone, put to the reader as questions; null when nothing was vetted. */
  secondLook: { questions: number; outlined: number; not: number } | null;
  next: { due: boolean; meters: Meter[]; earliest: string | null; why: string };
  leans: Lean[];
  time: string;
  lineage: { label: string; value: string }[];
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fixed = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

/** The day a reader's model may train again: a month after their last run (the cadence rule). */
export function earliestNext(added: string | undefined, days: number): string | null {
  if (!added) return null;
  const t = Date.parse(added.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isFinite(t) ? day(new Date(t + days * 86_400_000)) : null;
}

/** What a reader's mixture listens to: each expert's weights summed (marked, marked when small, size).
 *  On standardised features, so a larger number means its mark sways the mixture more. */
export function leans(router: RawReaderModel["router"]): Lean[] {
  if (!router) return [];
  return router.experts.map((e) => ({
    expert: e, name: EXPERT_NAMES[e] ?? e,
    weight: Math.round(Object.entries(router.weights).filter(([f]) => f.startsWith(`${e} `)).reduce((a, [, w]) => a + w, 0) * 100) / 100,
  })).sort((a, b) => b.weight - a.weight);
}

/** The gate's answer in a sentence a radiologist can act on. */
export function verdict(g: { against: string; every_patient_never_seen: GateAnswer }, what: Verdict["what"] = "As trained"): Verdict {
  const a = g.every_patient_never_seen;
  const parts: string[] = [];
  if (a.gain) {
    const [lo, hi] = a.gain.ci95_by_patient;
    const n = a.gain.lesions;
    // The gate's band is every lesion under 5 mm you outlined, new or not (gate.py: TARGET_BAND).
    // Beyond chance in either direction: the whole interval above zero (a gain) or below it (a loss).
    const range = `${Math.round(lo)} to ${Math.round(hi)} over patients${a.gain.beyond_chance || hi < 0 ? ", beyond chance" : ", within chance"}`;
    parts.push(n > 0 ? `${n} more of all your lesions under 5 mm (${range})` : n < 0 ? `${-n} fewer of all your lesions under 5 mm (${range})` : `no more of your lesions under 5 mm (${range})`);
  }
  if (a.extra_marks_per_scan) {
    const { candidate, current, allowed_rise } = a.extra_marks_per_scan;
    const rise = candidate - current;
    parts.push(rise > allowed_rise ? `${fixed(candidate)} extra marks per scan against ${fixed(current)}, more than the ${fixed(allowed_rise)} rise allowed`
      : `extra marks per scan ${fixed(candidate)} against ${fixed(current)}`);
  }
  if (a.decision === "not enough test data") parts.push("too few lesions to decide");
  const word = a.passed ? "Passed" : a.decision === "not enough test data" ? "Cannot tell yet" : "Held back";
  return { what, against: g.against, passed: a.passed, word, plain: parts.length ? `${parts[0][0].toUpperCase()}${parts.join("; ").slice(1)}.` : a.reasons.join(" ") };
}

export function describe(raw: RawReaderModel): ReaderModelView {
  const standIn = /^STAND-IN/i.test(raw.version?.label_kind ?? "") || /stand-in/i.test(raw.reader);
  const cad = raw.cadence ?? { min_new_scans: 50, min_new_patients: 10, min_days_between_runs: 30 };
  const due = raw.cycle?.due;
  const next = {
    due: !!due?.due,
    meters: [
      { label: "New corrected scans", have: Math.min(due?.new_scans ?? raw.cycle?.scans ?? 0, cad.min_new_scans), need: cad.min_new_scans },
      { label: "From different patients", have: Math.min(due?.new_patients ?? raw.cycle?.patients ?? 0, cad.min_new_patients), need: cad.min_new_patients },
    ],
    earliest: raw.version ? earliestNext(raw.version.added, cad.min_days_between_runs) : null,
    why: due ? `${due.why[0].toUpperCase()}${due.why.slice(1)}.` : "Not checked yet.",
  };
  const rt = raw.cycle?.reading_time;
  const time = !rt || !rt.timed ? (standIn ? "No reading time exists for these outlines: they are the collection's expert annotation, standing in for a radiologist's corrections." : "No timed corrections yet.")
    : `${plural(rt.timed, "timed correction")}, ${rt.median_seconds_per_scan} s per scan at the median, ${rt.total_minutes} minutes in all.`;
  const m = raw.report?.methods;
  if (!raw.version || !m || !m[CURATED]) {
    return {
      reader: raw.reader, standIn, trained: false, status: { word: "Not trained yet", tone: "none" },
      headline: "Your curated model trains once your corrections are enough to learn from.",
      detail: [`It needs ${cad.min_new_scans} corrected scans from ${cad.min_new_patients} patients, and trains at most once every ${cad.min_days_between_runs} days.`],
      dots: [], of: 0, verdicts: [], secondLook: null, next, leans: leans(raw.router), time, lineage: [],
    };
  }
  const c = (k: string) => m[k]?.hard_calls[BAND];
  const yours = c(CURATED)!, vetted = c(VETTED), start = c(BASE), best = c(BEST), mix = c(MIXTURE);
  const of = yours.of;
  const dot = (key: string, role: Dot["role"], v: Count | undefined): Dot[] => v ? [{
    key, role, label: key === BASE ? `Where it started: ${EXPERT_NAMES[BASE]}` : key === BEST ? `Best published model: ${EXPERT_NAMES[BEST]}` : EXPERT_NAMES[key] ?? key,
    outlined: v.outlined, of: v.of, low: v.ci95_by_patient ? v.ci95_by_patient[0] * v.of : null, high: v.ci95_by_patient ? v.ci95_by_patient[1] * v.of : null,
    extraPerScan: m[key].extra_marks_per_scan,
  }] : [];
  const dots = [...dot(BASE, "start", start), ...dot(CURATED, "yours", yours), ...dot(VETTED, "vetted", vetted), ...dot(MIXTURE, "mixture", mix), ...dot(BEST, "best", best)];
  const verdicts = Object.entries(raw.gates ?? {}).flatMap(([k, g]) =>
    k.startsWith(`${CURATED} against`) ? [verdict(g)] : k.startsWith(`${VETTED} against`) ? [verdict(g, "Vetted")] : []);
  const vettedVsStart = raw.gates?.[`${VETTED} against ${BASE}`]?.every_patient_never_seen;
  const vsStart = raw.gates?.[`${CURATED} against ${BASE}`]?.every_patient_never_seen;
  const vsBest = raw.gates?.[`${CURATED} against ${BEST}`]?.every_patient_never_seen;
  const passedAny = !!(vsStart?.passed || vsBest?.passed);
  const status: ReaderModelView["status"] = raw.version.status === "released" ? { word: "Released", tone: "released" }
    : raw.version.status === "shadow" ? { word: "In shadow", tone: "shadow" }
    : passedAny ? { word: "Candidate · passed, waiting for a signature", tone: "waiting" }
    : vettedVsStart?.passed ? { word: "Candidate · passes vetted, waiting for a signature", tone: "waiting" }
    : { word: "Candidate · held back by the gate", tone: "held" };
  const moved = start ? yours.outlined - start.outlined : null;
  const headline = start
    ? `Your corrections moved it from ${start.outlined} to ${yours.outlined} of ${of} small new foci.`
    : `It outlined ${yours.outlined} of ${of} small new foci.`;
  const detail: string[] = [];
  const diff = raw.report?.differences_on_hard_calls?.[`${CURATED} minus ${BASE}`]?.[BAND];
  if (moved != null && diff?.ci95_by_patient) {
    const [lo, hi] = diff.ci95_by_patient;
    detail.push(`That is ${moved >= 0 ? `${moved} more` : `${-moved} fewer`} than the model it started from (${Math.round(lo)} to ${Math.round(hi)} over patients${lo > 0 ? ", beyond chance" : ", within chance"}).`);
  }
  const ex = vsStart?.extra_marks_per_scan;
  if (ex && ex.candidate - ex.current > ex.allowed_rise) {
    detail.push(`As trained it also makes ${fixed(ex.candidate)} marks per scan you did not make, against ${fixed(ex.current)} where it started: more than the gate allows.`);
  }
  if (vetted && m[VETTED]) {
    detail.push(`Vetted, with the marks it makes alone held back, it outlines ${vetted.outlined} and makes ${fixed(m[VETTED].extra_marks_per_scan)}: ${vettedVsStart?.passed ? "that passes the gate against the model it started from" : "the gate still holds it back"}.`);
  }
  if (best && best.outlined > yours.outlined) detail.push(`${EXPERT_NAMES[BEST]} still outlines more of them: ${best.outlined}.`);
  const folds = Object.values(raw.version.folds ?? {});
  const gpuMin = Math.round(folds.reduce((a, f) => a + f.training_seconds, 0) / 60);
  const devices = [...new Set(folds.map((f) => f.device.replace(/^NVIDIA /, "")))].join(" and ");
  const lineage = [
    { label: "Started from", value: raw.version.base ?? "the published model" },
    { label: "Trained on", value: `${plural(raw.version.trained_on_scans ?? 0, "of your corrected scans", "of your corrected scans")}${raw.cycle ? `, ${plural(raw.cycle.patients, "patient")}` : ""}` },
    { label: "How it was tested", value: `${plural(folds.length, "version")}, each trained without a quarter of your patients and scored on that quarter. On ${raw.cycle?.test_scans ? plural(raw.cycle.test_scans, "test scan") : "test patients"} they vote.` },
    { label: "Training", value: folds.length ? `${gpuMin} minutes of GPU time on ${devices}` : "not recorded" },
    { label: "Scored on", value: `${plural(raw.report!.scans, "scan")} of ${plural(raw.report!.patients, "patient")}, against your own outlines` },
    { label: "Version", value: `${raw.version.id}, ${raw.version.added}` },
  ];
  const look = raw.secondLook ? { questions: raw.secondLook.questions, outlined: raw.secondLook.reader_had_outlined, not: raw.secondLook.reader_had_not } : null;
  return { reader: raw.reader, standIn, trained: true, status, headline, detail, dots, of, verdicts, secondLook: look, next, leans: leans(raw.router), time, lineage };
}
