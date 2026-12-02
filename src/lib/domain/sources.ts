// Who or what marked this spot? Every layer on a scan carries its source: the
// dataset's expert annotation, a mark the reader placed during a look back, or a
// model. A model is named as having run only when a run is on record, with its version.

export type AiRun = { model: string; version: string; ran_at: string };

export type Source =
  | { kind: "expert"; site: "UCSD" | "Yale" }
  | { kind: "reader"; scan: number; image: number }
  | { kind: "ai"; model: string; run: AiRun | null };

// The name shown for the AI layer when no model run is on record: a research model with public pretrained weights
// (github.com/QTIM-Lab/Brain-Mets-Seg). Its regulatory status has not been verified
// either way, so the label says only what has been: "research model".
export const AI_MODEL = "QTIM Brain-Mets-Seg";

export const expert = (site: "UCSD" | "Yale"): Source => ({ kind: "expert", site });
export const reader = (tp: string, slice: number): Source => ({ kind: "reader", scan: Number(tp), image: slice + 1 });
export const ai = (run?: AiRun | null): Source => ({ kind: "ai", model: run?.model ?? AI_MODEL, run: run ?? null });

export function sourceLabel(s: Source): string {
  if (s.kind === "expert") return `Expert annotation · ${s.site}`;
  if (s.kind === "reader") return `Your mark · scan ${s.scan}, image ${s.image}`;
  return `${s.model} · ${s.run ? "research model" : "not run"}`;
}

/** The longer note behind a label (shown on hover and to screen readers). */
export function sourceDetail(s: Source): string {
  if (s.kind === "expert") return s.site === "UCSD"
    ? "Outline supplied with UCSD-BMETS-Longitudinal: a model's first pass, corrected by hand and approved by a board-certified neuroradiologist."
    : "Outline of enhancing tumour supplied with Brain-Mets-Lung-MRI-Path-Segs (Yale).";
  if (s.kind === "reader") return "Placed by the reader during the look back, before the expert annotations were shown.";
  return s.run
    ? `Drawn by ${s.run.model}, version ${s.run.version}, run ${s.run.ran_at}. A research model; not an expert annotation.`
    : `${s.model} has not been run on this scan. Nothing is drawn for it.`;
}
