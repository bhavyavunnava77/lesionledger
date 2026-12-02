"use client";

import { useMemo, useRef, useState } from "react";
import type { Niivue } from "@niivue/niivue";
import { ArrowLeft, Check as CheckIcon, CircleAlert, Eye, Link2, Link2Off, MapPin } from "lucide-react";
import type { Case, Vec3 } from "@/lib/domain/types";
import { fmtMm, scanList, scanNo, type Context, type Row } from "@/lib/domain/ledger";
import { earlierScans, earliestMark, markDistanceMm, outlineFact, type Lookback, type Verdict } from "@/lib/domain/lookback";
import { ScanView, type Lut, type ScanHandle } from "./scan-view";
import { CHANGE, rgb } from "./status";
import { SourceTag } from "./source-tag";
import type { Evidence } from "@/lib/server/evidence";
import { expert, reader, sourceDetail, sourceLabel } from "@/lib/domain/sources";

// Look back: the focus is marked on the current scan; the earlier scans open at the
// same place with no outlines. The reader marks the earliest convincing evidence, or
// says there is none, or that the comparison is limited. Only then can the expert
// outlines be revealed. The verdict sets the sentence in the draft.

const ICE = "#a9c8ff";
const ZOOM = 2.2;

type Props = {
  c: Case;
  row: Row;
  ctx: Context;
  currentTp: string;
  value: Lookback;
  onChange: (lb: Lookback) => void;
  sentence: string | null;
  inDraft: boolean;
  onUse: () => void;
  onClose: () => void;
  evidence?: Evidence | null;
};

const VERDICTS: { id: Verdict; title: string; hint: string }[] = [
  { id: "prior_correlate", title: "Visible on an earlier scan", hint: "Mark it on every scan where you see it." },
  { id: "no_correlate", title: "No visible correlate on the earlier scans", hint: "Seen now, not seen before." },
  { id: "limited", title: "Comparison limited", hint: "The earlier scans cannot settle it." },
];

export function LookBack({ c, row, ctx, currentTp, value, onChange, sentence, inDraft, onUse, onClose, evidence }: Props) {
  const earlier = useMemo(() => earlierScans(c, currentTp), [c, currentTp]);
  const e = row.current!;
  const home: Vec3 = useMemo(() => [e.centroid_vox[0], e.centroid_vox[1], e.axial_slice], [e]);
  const refs = useRef<Record<string, ScanHandle | null>>({});
  const nvs = useRef<Record<string, Niivue>>({});
  const [linked, setLinked] = useState(true);
  const [onMark, setOnMark] = useState<Record<string, boolean>>({});
  const base = `/data/ucsd/${c.id}`;
  const hex = CHANGE[row.change].hex;
  const max = Math.max(0, ...c.tracks.map((t) => t.id));

  // Current scan: only this lesion is outlined. Earlier scans: every expert outline, once revealed.
  const luts = useMemo(() => {
    const make = (color: (id: number) => string | null): Lut => {
      const out: Lut = { R: [0], G: [0], B: [0], A: [0], I: [0], labels: [""] };
      for (let id = 1; id <= max; id++) {
        const col = color(id);
        const [r, g, b] = rgb(col ?? "#000000");
        out.R.push(r); out.G.push(g); out.B.push(b); out.A.push(col ? 255 : 0); out.I.push(id); out.labels.push(`L${id}`);
      }
      return out;
    };
    return { current: make((id) => (id === row.id ? hex : null)), earlier: make((id) => (id === row.id ? hex : ICE)) };
  }, [max, row.id, hex]);

  const link = (on: boolean) => {
    const all = Object.values(nvs.current);
    for (const nv of all) nv.broadcastTo(on ? all.filter((o) => o !== nv) : [], { "2d": true, "3d": false });
  };
  const ready = (tp: string, nv: Niivue) => {
    nvs.current[tp] = nv;
    link(linked);
    // Every scan shares one grid: centre them all on the same spot each time one finishes loading,
    // on the reader's earliest mark if there is one, otherwise where the lesion sits today.
    const at = earliestMark(value);
    for (const t of [...earlier, currentTp]) refs.current[t]?.focus(at ? value.marks[at] : home, ZOOM);
    if (at) setOnMark({ [at]: true });
  };
  const goTo = (tp: string, vox: Vec3) => {
    // Centre every scan on the same spot (they share one grid), then show the mark's ring.
    for (const t of [...earlier, currentTp]) refs.current[t]?.focus(vox, ZOOM);
    setOnMark({ [tp]: true });
  };
  const mark = (tp: string) => {
    const vox = refs.current[tp]?.where();
    if (!vox) return;
    onChange({ ...value, marks: { ...value.marks, [tp]: vox } });
    goTo(tp, vox);
  };
  const clear = (tp: string) => {
    const marks = { ...value.marks };
    delete marks[tp];
    onChange({ ...value, marks, verdict: value.verdict === "prior_correlate" && !Object.keys(marks).length ? null : value.verdict });
    setOnMark((m) => ({ ...m, [tp]: false }));
  };
  const hasMarks = Object.keys(value.marks).length > 0;
  const first = earliestMark(value);
  const wells = [...earlier, currentTp];
  const cols = wells.length === 4 ? "sm:grid-cols-2" : wells.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";

  return (
    <div className="grid min-h-0 flex-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className={`grid min-h-0 grid-cols-1 gap-2.5 ${cols}`}>
        {wells.map((tp) => {
          const meta = c.scans.find((s) => s.tp === tp)!;
          const isCur = tp === currentTp;
          const m = value.marks[tp];
          const months = meta.months_from_first != null && ctx.current.months_from_first != null ? ctx.current.months_from_first - meta.months_from_first : null;
          return (
            <div key={tp} className="well relative min-h-[230px] max-lg:h-[230px]">
              <ScanView
                ref={(h) => { refs.current[tp] = h; }}
                image={`${base}/${tp}_t1c.nii.gz`}
                labels={`${base}/${tp}_lesions.nii.gz`}
                edges={`${base}/${tp}_edges.nii.gz`}
                window={meta.window_t1c}
                lut={isCur ? luts.current : luts.earlier}
                overlay={isCur || value.revealed ? "outline" : "off"}
                onReady={(nv) => ready(tp, nv)}
                onLocation={(vox) => { if (m && (vox[0] !== m[0] || vox[1] !== m[1] || vox[2] !== m[2])) setOnMark((s) => (s[tp] ? { ...s, [tp]: false } : s)); }}
              />
              <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-2.5 text-[12px]">
                <p className="rounded-md bg-black/60 px-1.5 py-0.5 backdrop-blur"><span className="font-semibold">{isCur ? "Current" : `Scan ${scanNo(tp)}`}</span> <span className="tnum text-ink-2">{isCur ? `scan ${scanNo(tp)}` : months != null ? `${months} month${months === 1 ? "" : "s"} earlier` : ""}</span></p>
                <p className="tnum rounded-md bg-black/60 px-1.5 py-0.5 text-ink-2 backdrop-blur">{meta.field_strength_t ? `${meta.field_strength_t} T` : ""}</p>
              </div>
              {m && onMark[tp] ? <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-ice" /> : null}
              <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-1.5 p-2.5 text-[12px]">
                {isCur ? (
                  <>
                    <p className="pointer-events-none flex items-center gap-1.5 rounded-md bg-black/60 px-1.5 py-0.5 backdrop-blur"><span className="inline-block size-2 rounded-full" style={{ background: hex }} /><span className="tnum font-semibold">{row.label}</span><span className="tnum text-ink-2">{fmtMm(e.diameter_mm)}</span><span className="text-ink-2">· focus under review</span></p>
                    <SourceTag source={expert("UCSD")} onDark className="pointer-events-none" />
                  </>
                ) : m ? (
                  <>
                    <button className="btn h-7 px-2 text-[12px]" onClick={() => goTo(tp, m)} title={sourceDetail(reader(tp, m[2]))}><MapPin size={13} aria-hidden />{sourceLabel(reader(tp, m[2]))}</button>
                    <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => clear(tp)}>Clear</button>
                  </>
                ) : (
                  <button className="btn h-7 px-2 text-[12px]" onClick={() => mark(tp)} title="Click the spot on this scan, then choose this"><MapPin size={13} aria-hidden />Mark the focus here</button>
                )}
                {isCur ? null : value.revealed ? <SourceTag source={expert("UCSD")} onDark className="pointer-events-none ml-auto" /> : <span className="pointer-events-none ml-auto rounded-md bg-black/60 px-1.5 py-0.5 text-ink-3 backdrop-blur">Outlines hidden</span>}
              </div>
            </div>
          );
        })}
      </div>

      <aside className="glass scroll flex min-h-0 flex-col overflow-y-auto p-4" aria-label="Look back">
        <button className="btn btn-quiet -ml-2 h-7 self-start px-2 text-[12.5px]" onClick={onClose}><ArrowLeft size={14} aria-hidden />Back to the ledger</button>
        <h2 className="display mt-2 text-[24px] leading-tight">When did {row.label} first show?</h2>
        <p className="mt-1.5 text-[13.5px] leading-snug text-ink-2">
          It measures {fmtMm(e.diameter_mm)} on the current scan. {earlier.length === 1 ? "The earlier scan is" : `The ${earlier.length} earlier scans are`} open at the same place, without outlines. Scroll, click the spot if you see it, and mark it.
        </p>
        {ctx.fieldChange ? <p className="mt-2 flex gap-1.5 text-[12.5px] leading-snug"><CircleAlert size={14} className="mt-[1px] shrink-0 text-larger" aria-hidden />Scanner changed from {ctx.fieldChange.from} T to {ctx.fieldChange.to} T between the prior and current scans.</p> : null}

        {row.radiationSince.length ? <p className="mt-2 flex gap-1.5 text-[12.5px] leading-snug"><CircleAlert size={14} className="mt-[1px] shrink-0 text-larger" aria-hidden />Radiation was given before scan{row.radiationSince.length > 1 ? "s" : ""} {scanList(row.radiationSince)}. Which lesions were treated is not recorded.</p> : null}

        <button className="btn mt-3 h-8 self-start text-[12.5px]" aria-pressed={linked} onClick={() => { link(!linked); setLinked(!linked); }} title="Turn off to scroll one scan on its own and adjust the alignment">
          {linked ? <Link2 size={14} aria-hidden /> : <Link2Off size={14} aria-hidden />}{linked ? "Scans scroll together" : "Scans scroll separately"}
        </button>

        <fieldset className="mt-4">
          <legend className="text-[12.5px] font-medium text-ink-3">Your reading</legend>
          <div className="mt-1.5 space-y-1.5">
            {VERDICTS.map((v) => {
              const on = value.verdict === v.id;
              const blocked = v.id === "prior_correlate" && !hasMarks;
              return (
                <button key={v.id} role="radio" aria-checked={on} disabled={blocked} onClick={() => onChange({ ...value, verdict: v.id })}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left ring-1 transition-colors disabled:opacity-45 ${on ? "bg-ice/14 ring-ice" : "ring-edge hover:bg-glass"}`}>
                  <span className={`mt-[3px] grid size-4 shrink-0 place-items-center rounded-full ring-1 ${on ? "bg-ice ring-ice" : "ring-edge-strong"}`}>{on ? <CheckIcon size={11} className="text-[#06101f]" aria-hidden /> : null}</span>
                  <span>
                    <span className="block text-[13.5px] font-semibold">{v.title}{v.id === "prior_correlate" && first ? <span className="tnum font-normal text-ink-2"> (scan {scanNo(first)})</span> : null}</span>
                    <span className="block text-[12px] text-ink-3">{v.id === "prior_correlate" && first && earlier.length > 1 && !value.marks[ctx.prior.tp] ? `Not marked on scan ${scanNo(ctx.prior.tp)}, the one just before: the draft will call it recurrent at a known site.` : v.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-4 rounded-xl bg-black/30 p-3 ring-1 ring-edge">
          <p className="text-[12px] font-medium text-ink-3">{inDraft ? "The draft now says" : "The draft will say"}</p>
          <p className="mt-1 text-[14px] leading-relaxed">{sentence ?? <span className="text-ink-3">Choose a reading to see the sentence.</span>}</p>
          {sentence ? (
            inDraft ? <p className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] text-smaller"><CheckIcon size={14} aria-hidden />In the draft. Change your reading and it changes too.</p>
              : <button className="btn btn-primary mt-2.5" onClick={onUse}>Use in the draft</button>
          ) : null}
        </div>

        <div className="mt-4">
          <button className="btn" disabled={!value.verdict || value.revealed} onClick={() => onChange({ ...value, revealed: true })} title={value.verdict ? "" : "Give your reading first"}>
            <Eye size={14} aria-hidden />{value.revealed ? "Expert annotations revealed" : "Reveal expert annotations"}
          </button>
          {!value.verdict ? <p className="mt-1.5 text-[12px] text-ink-3">Available after your reading, so the outlines cannot lead it.</p> : null}
          {value.revealed ? (
            <ul className="mt-2.5 space-y-2 text-[12.5px] leading-snug">
              {earlier.map((tp) => {
                const f = outlineFact(c, row, tp);
                const m = value.marks[tp];
                const d = m ? markDistanceMm(c, row, m) : null;
                return (
                  <li key={tp}>
                    <span className="font-semibold">Scan {scanNo(tp)}.</span>{" "}
                    {f.outlined ? `The experts outlined this lesion here (${fmtMm(f.diameter_mm!)}).` : f.nearest ? `Nothing outlined at this spot. The nearest outline, ${f.nearest.label}, is ${f.nearest.distance_mm} mm away.` : `Nothing outlined within ${c.near_mm} mm of this spot.`}
                    {d != null ? <span className="text-ink-2"> Your mark is {d} mm from where the lesion sits on the current scan.</span> : null}
                  </li>
                );
              })}
              <li className="flex gap-1.5 text-ink-2"><CircleAlert size={14} className="mt-[1px] shrink-0 text-larger" aria-hidden />An absent outline does not establish that the lesion was absent.</li>
            </ul>
          ) : null}
        </div>

        {evidence ? (
          <p className="mt-auto border-t border-edge pt-3 text-[12px] leading-snug text-ink-3">
            Why look further back: across this collection, <span className="tnum font-semibold text-ink-2">{evidence.hits.toLocaleString("en-US")} of {evidence.eligible.toLocaleString("en-US")}</span> lesions that looked new against the previous scan alone had an expert annotation on an older scan (<span className="tnum">{evidence.patientsHit} of {evidence.patientsWithThree}</span> patients with three or more scans).{evidence.sizes ? ` ${evidence.sizes.backAtLeastSmall} of them measured ${evidence.sizes.smallMm} mm or more, and ${evidence.sizes.backLarger} came back larger than they had ever been.` : ""} This is a pattern in the annotations, not a count of missed lesions.
          </p>
        ) : null}
      </aside>
    </div>
  );
}
