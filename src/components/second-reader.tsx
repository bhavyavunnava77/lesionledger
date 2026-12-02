"use client";

import { useEffect, useRef } from "react";
import { Eye, EyeOff, Lock, X } from "lucide-react";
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

  const panel = useRef<HTMLDivElement>(null);
  // On a phone the panel is further down the page than the button that opens it: bring it up to just
  // under the scans, which stay at the top (the scroll margin is their height).
  useEffect(() => { panel.current?.scrollIntoView({ block: window.matchMedia("(max-width: 1023px)").matches ? "start" : "nearest" }); }, []);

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

  const short = (m: ModelScan) => m.model.split(" ")[0];
  const ring = (i: number) => MODEL_RINGS[i % MODEL_RINGS.length];
  const dot = (i: number, on = true) => <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={on ? { background: `rgb(${ring(i).rgb.join(" ")})` } : { boxShadow: `inset 0 0 0 1.5px rgb(${ring(i).rgb.join(" ")})` }} />;
  const whose = (m: ModelScan) => (readers.length > 1 ? `${m.model}'s` : "the model's");
  const cols = { gridTemplateColumns: `34px minmax(0,1fr) repeat(${readers.length}, 62px) 40px` };

  // A panel in the ledger's place, beside the images and not over them: what a model outlined is
  // seen on the scan itself.
  return (
    <div ref={panel} className="absolute inset-0 z-10 flex flex-col overflow-hidden rounded-[inherit] bg-[#080b13] max-lg:scroll-mt-[236px] sm:max-lg:scroll-mt-[316px]" role="dialog" aria-label="Second reader">
      <div className="scroll flex-1 overflow-y-auto p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="display text-[19px] leading-tight">Second reader{readers.length > 1 ? "s" : ""}</h2>
            <p className="mt-1.5 text-[13px] leading-snug text-ink-2">{readers.length > 1 ? `${readers.length} research models` : "A research model"}, run on scan {Number(scan)}{readers.length === 1 ? ` on ${readers[0].ran_at}` : ""}. {readers.length > 1 ? "They do" : "It does"} not change the ledger, which stays the expert&apos;s outlines.</p>
          </div>
          <button className="btn h-8 shrink-0 px-2.5 text-[12.5px]" onClick={onClose} aria-label="Close" title="Back to the lesion ledger (Esc)"><X size={14} aria-hidden />Ledger</button>
        </div>

        {undecided ? (
          <div className="mt-4 rounded-xl bg-black/35 p-3.5 ring-1 ring-edge">
            <p className="flex items-start gap-2 text-[15px] text-ink" role="status"><Lock size={15} aria-hidden className="mt-[3px] shrink-0 text-ink-3" />Finish your own read first: {undecided} change{undecided === 1 ? "" : "s"} still to decide.</p>
            <p className="mt-2 text-[13px] leading-snug text-ink-2">{readers.length > 1 ? "The models stay" : "The model stays"} hidden until you have decided on every lesion that is new, back or larger on this scan, so {readers.length > 1 ? "they" : "it"} cannot steer your read.</p>
            <p className="mt-3 text-[13px] font-medium text-ink">Then you will see</p>
            <ul className="mt-1.5 space-y-1.5 text-[13px] leading-snug text-ink-2">
              {readers.map((m, i) => <li key={m.key ?? ""} className="flex items-center gap-2">{dot(i)}{m.model}&apos;s outline on the image, as a {ring(i).word} ring</li>)}
              <li className="flex items-start gap-2"><span aria-hidden className="mt-[7px] inline-block h-1 w-2.5 shrink-0 rounded-full bg-ink-3" />For each lesion, whether {readers.length > 1 ? "each model" : "the model"} outlined it as well</li>
              <li className="flex items-start gap-2"><span aria-hidden className="mt-[7px] inline-block h-1 w-2.5 shrink-0 rounded-full bg-ink-3" />Any place a model marked that the expert did not</li>
            </ul>
          </div>
        ) : (
          <>
            <ul className="mt-4 space-y-2">
              {readers.map((m, i) => {
                const on = Boolean(rings[m.key ?? ""]);
                return (
                  <li key={m.key ?? ""} className="rounded-xl bg-black/30 p-2.5 ring-1 ring-edge">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex min-w-0 items-center gap-2 text-[14px] font-semibold">{dot(i)}<span className="truncate">{m.model}</span></p>
                      <button className="btn h-7 shrink-0 px-2.5 text-[12.5px]" aria-pressed={on} onClick={() => onRing(m.key ?? "", !on)}
                        aria-label={on ? `Hide ${whose(m)} outline` : `Draw ${whose(m)} outline on the current scan`} title={`A ${ring(i).word} ring on the current scan`}>
                        {on ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}{on ? "On the image" : "Hidden"}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-snug text-ink-2" role="status">
                      {readers.length > 1 ? <span className="sr-only">{m.model}: </span> : null}
                      <span className="tnum font-semibold text-ink">{m.counts.both}</span> outlined by both, <span className="tnum font-semibold text-ink">{m.counts.expert_only}</span> by the expert only, <span className="tnum font-semibold text-ink">{m.counts.model_only}</span> by the model only.
                    </p>
                    <a className="mt-1 inline-block text-[12.5px] text-ice-ink underline decoration-dotted underline-offset-2 hover:text-ink" href={`${trainer}${m.key ? `&model=${m.key}` : ""}`} target="_blank" rel="noopener" title="Opens in a new window and is timed">Correct {readers.length > 1 ? "it" : "the model's outline"} in the trainer</a>
                  </li>
                );
              })}
            </ul>

            {ordered.length ? (
              <section className="mt-4" aria-label="Lesions the expert outlined">
                <div className="grid items-end gap-x-1.5 px-2.5 text-[12px] text-ink-3" style={cols}>
                  <h3 className="col-span-2 text-[13px] font-medium">Expert&apos;s lesions</h3>
                  {readers.map((m, i) => <span key={m.key ?? ""} aria-hidden title={m.model} className="flex items-center justify-center gap-1 truncate">{dot(i)}{short(m)}</span>)}
                  <span />
                </div>
                <ul className="mt-1.5 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
                  {ordered.map((label) => {
                    const row = byLabel.get(label);
                    const first = status(readers[0], label);
                    return (
                      <li key={label} className={`grid items-center gap-x-1.5 px-2.5 py-2 text-[13px] ${split(label) ? "bg-larger/10" : ""}`} style={cols}>
                        <span className="tnum font-semibold">{label}</span>
                        {row?.current ? <span className="min-w-0 leading-tight text-ink-2"><span className={`block ${CHANGE[row.change].text}`}>{CHANGE[row.change].word}</span><span className="tnum text-[12px] text-ink-3">{fmtMm(row.current.diameter_mm)}</span></span> : <span className="tnum text-ink-3">{first?.expert_ml} mL</span>}
                        {readers.map((m, i) => {
                          const l = status(m, label);
                          const hit = l?.status === "both";
                          return (
                            <span key={m.key ?? ""} className="flex items-center justify-center gap-1" title={`${m.model} ${hit ? `outlined it too${l?.dice != null ? ` (overlap ${l.dice.toFixed(2)})` : ""}` : "did not outline it"}`}>
                              <span className="sr-only"> {readers.length > 1 ? `${m.model}: ` : "Model "}{hit ? `outlined it too${l?.dice != null ? ` (overlap ${l.dice.toFixed(2)})` : ""}` : "did not outline it"} </span>
                              {hit ? <>{dot(i)}{l?.dice != null ? <span aria-hidden className="tnum text-[11.5px] text-ink-2">{l.dice.toFixed(2)}</span> : null}</> : <span aria-hidden className="text-[15px] font-semibold leading-none text-larger">–</span>}
                            </span>
                          );
                        })}
                        {row ? <button className="btn btn-quiet h-7 justify-self-end px-1.5 text-[12px]" onClick={() => onShowLesion(row.id)} aria-label={`Show ${label}`}>Show</button> : <span />}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1.5 px-0.5 text-[12px] leading-snug text-ink-3">A dot: the model outlined the lesion too; the number is how far its outline overlaps the expert&apos;s (1 is identical). A dash: it did not.</p>
                {readers.length > 1 ? <p className="mt-2 text-[13.5px]" role="status">The models disagree on <span className="tnum font-semibold">{disagreements} of {labels.length}</span> lesion{labels.length === 1 ? "" : "s"} the expert outlined on this scan.</p> : null}
              </section>
            ) : null}

            {readers.map((m, i) => {
              const extra = m.lesions.filter((l) => l.status === "model_only");
              return (
                <section key={m.key ?? ""} className="mt-4" aria-label={`Outlined by ${m.model} only`}>
                  <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink-3">{dot(i)}Outlined by {readers.length > 1 ? m.model : "the model"} only</h3>
                  {extra.length ? (
                    <ul className="mt-1.5 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
                      {extra.map((l) => {
                        const id = callKey(m, l.lesion), others = alsoBy(m, l.centre_voxel);
                        return (
                          <li key={l.lesion} className="px-2.5 py-2 text-[13px]">
                            <div className="flex items-center gap-2">
                              <span className="tnum w-8 font-semibold">{l.lesion}</span>
                              <span className="tnum min-w-0 flex-1 text-ink-2">image {l.image}, {l.model_ml} mL{others.length ? <span className="text-[12px] text-ink-3"> · also marked by {others.join(", ")}</span> : null}</span>
                              {l.centre_voxel ? <button className="btn btn-quiet h-7 px-1.5 text-[12px]" onClick={() => onShowPlace(l.centre_voxel!, m.key ?? "")} aria-label={`Show ${l.lesion}`}>Show</button> : null}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1 pl-10" role="group" aria-label={`Your call on ${l.lesion}${readers.length > 1 ? ` of ${m.model}` : ""}`}>
                              {(Object.keys(CALL_WORD) as ModelCall[]).map((k) => (
                                <button key={k} className="btn h-7 px-2 text-[12px]" aria-pressed={calls[id] === k} onClick={() => onCall(id, calls[id] === k ? null : k)}>{CALL_WORD[k]}</button>
                              ))}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : <p className="mt-1.5 text-[13px] text-ink-2">Nothing. {readers.length > 1 ? m.model : "The model"} outlined no place the expert did not.</p>}
                </section>
              );
            })}
            <p className="mt-2 text-[12px] leading-snug text-ink-3">A mark only a model made is not automatically wrong: it can be a small lesion nobody outlined, a vessel, or a treated site. Your call goes into the review record.</p>
          </>
        )}

        <p className="mt-4 text-[12px] leading-snug text-ink-3">Agreement with the expert outline is agreement, not accuracy. Neither model publishes a sensitivity figure for lesions of 3 to 6 mm. Research models; not for diagnosis.</p>
        <details className="mt-1.5 text-[11.5px] leading-snug text-ink-3">
          <summary className="cursor-pointer hover:text-ink-2">Model versions</summary>
          <ul className="mt-1 space-y-1">{readers.map((m) => <li key={m.key ?? ""}>{m.model} {m.version}.</li>)}</ul>
        </details>
      </div>
    </div>
  );
}
