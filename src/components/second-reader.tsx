"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { fmtMm, type Row } from "@/lib/domain/ledger";
import type { ModelCall, ModelScan, Vec3 } from "@/lib/domain/types";
import { CHANGE } from "./status";

// Research models' outlines, as second readers. The ledger stays the expert's. The models
// are hidden until the reader has decided on every change that needs a line, so their
// marks cannot steer the read. With two models, the lesions they disagree on come first:
// that is where a reader's eyes are most useful. What the reader then says about a
// model's extra marks is the feedback that goes back to whoever maintains it.

export type { ModelCall };
const CALL_WORD: Record<ModelCall, string> = { real: "Real lesion", not_a_lesion: "Not a lesion", unsure: "Unsure" };

/** Ring colours for the models, in order. No lesion status uses white or lime. */
export const MODEL_RINGS: { word: string; rgb: [number, number, number] }[] = [{ word: "white", rgb: [255, 255, 255] }, { word: "lime", rgb: [198, 244, 50] }, { word: "sky", rgb: [120, 190, 255] }];
export const callKey = (m: ModelScan, id: string) => (m.key ? `${m.key}:${id}` : id);

export function SecondReader({ scan, readers, rows, undecided, rings, calls, trainer, voxelMm, onRing, onCall, onShowLesion, onShowPlace, onClose }: {
  /** Where the trainer for this scan opens (a new window); the model's key is added to it. */
  trainer: string;
  scan: string; readers: ModelScan[]; rows: Row[]; undecided: number; rings: Record<string, boolean>; calls: Record<string, ModelCall>; voxelMm: Vec3;
  onRing: (key: string, on: boolean) => void; onCall: (id: string, call: ModelCall | null) => void;
  onShowLesion: (id: number) => void; onShowPlace: (vox: Vec3, key: string) => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const byLabel = new Map(rows.map((r) => [r.label, r]));
  const status = (m: ModelScan, label: string) => m.lesions.find((l) => l.lesion === label) ?? null;
  const labels = readers[0].lesions.filter((l) => l.status !== "model_only").map((l) => l.lesion);
  const found = (label: string) => readers.map((m) => status(m, label)?.status === "both");
  const split = (label: string) => { const f = found(label); return f.some(Boolean) && !f.every(Boolean); };
  // Disagreement between models first, then what no model outlined, then what all did.
  const rank = (label: string) => (split(label) ? 0 : found(label).some(Boolean) ? 2 : 1);
  const ordered = [...labels].sort((a, b) => rank(a) - rank(b));
  const disagreements = labels.filter(split).length;
  // A model's extra mark that another model also made within 5 mm.
  const alsoBy = (m: ModelScan, vox: Vec3 | undefined) => !vox ? [] : readers.filter((o) => o !== m && o.lesions.some((l) => l.status === "model_only" && l.centre_voxel
    && Math.hypot(...l.centre_voxel.map((v, i) => (v - vox[i]) * voxelMm[i])) <= 5)).map((o) => o.model);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Second reader" onClick={onClose}>
      <div className="glass scroll max-h-[92dvh] w-full max-w-[820px] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="display text-[20px]">Second reader{readers.length > 1 ? "s" : ""}: {readers.map((m) => m.model).join(" and ")}</h2>
            <p className="mt-1 text-[13px] leading-snug text-ink-2">{readers.length > 1 ? "Research models" : "A research model"}, run on scan {Number(scan)}{readers.length === 1 ? ` on ${readers[0].ran_at}` : ""}. {readers.length > 1 ? "They do" : "It does"} not change the ledger, which stays the expert&apos;s outlines.</p>
          </div>
          <button className="btn btn-quiet h-8 w-8 p-0" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>

        {undecided ? (
          <div className="mt-5 rounded-xl bg-black/35 p-3.5 ring-1 ring-edge" role="status">
            <p className="text-[15px] text-ink">Finish your own read first: {undecided} change{undecided === 1 ? "" : "s"} still to decide.</p>
            <p className="mt-1 text-[13px] leading-snug text-ink-2">The model stays hidden until you have confirmed, questioned or set aside every lesion that is new, back or larger on this scan. A second reader is only worth having if it cannot steer the first.</p>
          </div>
        ) : (
          <>
            <ul className="mt-4 space-y-2.5">
              {readers.map((m, i) => (
                <li key={m.key ?? ""} className="rounded-xl bg-black/30 p-3 ring-1 ring-edge">
                  <p className="text-[15px]" role="status">
                    {readers.length > 1 ? <span className="font-semibold">{m.model}: </span> : null}
                    <span className="tnum font-semibold">{m.counts.both}</span> outlined by both, <span className="tnum font-semibold">{m.counts.expert_only}</span> by the expert only, <span className="tnum font-semibold">{m.counts.model_only}</span> by the model only.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button className="btn h-8 px-3 text-[13px]" aria-pressed={Boolean(rings[m.key ?? ""])} onClick={() => onRing(m.key ?? "", !rings[m.key ?? ""])}>
                      <span aria-hidden className="inline-block h-3 w-3 rounded-full ring-1 ring-black/40" style={{ background: `rgb(${MODEL_RINGS[i % MODEL_RINGS.length].rgb.join(" ")})` }} />
                      {rings[m.key ?? ""] ? `Hide ${readers.length > 1 ? `${m.model}'s` : "the model's"} outline` : `Draw ${readers.length > 1 ? `${m.model}'s` : "the model's"} outline on the current scan`}
                    </button>
                    <a className="btn btn-quiet h-8 px-3 text-[13px]" href={`${trainer}${m.key ? `&model=${m.key}` : ""}`} target="_blank" rel="noopener">Correct {readers.length > 1 ? "it" : "the model's outline"} in the trainer</a>
                    <span className="text-[12.5px] text-ink-3">A {MODEL_RINGS[i % MODEL_RINGS.length].word} ring. The trainer opens in a new window and is timed.</span>
                  </div>
                </li>
              ))}
            </ul>
            {readers.length > 1 ? <p className="mt-3 text-[14.5px]" role="status">The models disagree on <span className="tnum font-semibold">{disagreements} of {labels.length}</span> lesion{labels.length === 1 ? "" : "s"} the expert outlined on this scan.</p> : null}

            {ordered.length ? (
              <section className="mt-3" aria-label="Lesions the expert outlined">
                <h3 className="text-[13px] font-medium text-ink-3">Lesions the expert outlined on this scan</h3>
                <ul className="mt-1.5 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
                  {ordered.map((label) => {
                    const row = byLabel.get(label);
                    const first = status(readers[0], label);
                    return (
                      <li key={label} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13.5px] ${split(label) ? "bg-larger/10" : ""}`}>
                        <span className="tnum w-9 font-semibold">{label}</span>
                        {row?.current ? <span className="w-[120px] text-ink-2"><span className={CHANGE[row.change].text}>{CHANGE[row.change].word}</span>, {fmtMm(row.current.diameter_mm)}</span> : <span className="w-[120px] text-ink-3">{first?.expert_ml} mL</span>}
                        <span className="min-w-0 flex-1 space-y-0.5">
                          {readers.map((m) => {
                            const l = status(m, label);
                            const hit = l?.status === "both";
                            return <span key={m.key ?? ""} className={`block ${hit ? "text-ink-2" : "text-larger"}`}>{readers.length > 1 ? `${m.model}: ` : "Model "}{hit ? `outlined it too${l?.dice != null ? ` (overlap ${l.dice.toFixed(2)})` : ""}` : "did not outline it"}</span>;
                          })}
                        </span>
                        {row ? <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => onShowLesion(row.id)}>Show</button> : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {readers.map((m) => {
              const extra = m.lesions.filter((l) => l.status === "model_only");
              return (
                <section key={m.key ?? ""} className="mt-4" aria-label={`Outlined by ${m.model} only`}>
                  <h3 className="text-[13px] font-medium text-ink-3">Outlined by {readers.length > 1 ? m.model : "the model"} only</h3>
                  {extra.length ? (
                    <ul className="mt-1.5 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
                      {extra.map((l) => {
                        const id = callKey(m, l.lesion), others = alsoBy(m, l.centre_voxel);
                        return (
                          <li key={l.lesion} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-[13.5px]">
                            <span className="tnum w-9 font-semibold">{l.lesion}</span>
                            <span className="tnum w-[150px] text-ink-2">image {l.image}, {l.model_ml} mL{others.length ? <span className="block text-[12px] text-ink-3">also marked by {others.join(", ")}</span> : null}</span>
                            <span className="flex flex-1 flex-wrap gap-1" role="group" aria-label={`Your call on ${l.lesion}${readers.length > 1 ? ` of ${m.model}` : ""}`}>
                              {(Object.keys(CALL_WORD) as ModelCall[]).map((k) => (
                                <button key={k} className="btn h-7 px-2 text-[12px]" aria-pressed={calls[id] === k} onClick={() => onCall(id, calls[id] === k ? null : k)}>{CALL_WORD[k]}</button>
                              ))}
                            </span>
                            {l.centre_voxel ? <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => onShowPlace(l.centre_voxel!, m.key ?? "")}>Show</button> : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : <p className="mt-1.5 text-[13.5px] text-ink-2">Nothing. {readers.length > 1 ? m.model : "The model"} outlined no place the expert did not.</p>}
                </section>
              );
            })}
            <p className="mt-2 text-[12.5px] leading-snug text-ink-3">A mark only a model made is not automatically wrong: it can be a small lesion nobody outlined, a vessel, or a treated site. Your call goes into the review record.</p>
          </>
        )}

        <ul className="mt-4 space-y-1 text-[11.5px] leading-snug text-ink-3">
          {readers.map((m) => <li key={m.key ?? ""}>{m.model} {m.version}.</li>)}
          <li>Agreement with the expert outline is agreement, not accuracy. Neither model publishes a sensitivity figure for lesions of 3 to 6 mm. Research models; not for diagnosis.</li>
        </ul>
      </div>
    </div>
  );
}
