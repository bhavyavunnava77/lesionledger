"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, Printer, ScanEye } from "lucide-react";
import type { Case, ModelCall, ModelScan } from "@/lib/domain/types";
import { cautions, fmtMl, fmtMm, scanNo, type Context, type Row } from "@/lib/domain/ledger";
import type { Check, Decision, OutlineRecord } from "@/lib/domain/draft";
import type { Lookback } from "@/lib/domain/lookback";
import { concluded, counts, evidence, headline, impressionParts, OUTLINE_WORD, outlineWord, reviewStatus, scansUpTo, sentencesFor, type Shot } from "@/lib/domain/report";
import { callKey } from "./second-reader";
import { CHANGE, Glyph } from "./status";
import { Mark } from "./mark";

// The report answers one question: why did the reader use this wording? It is built from
// the same measurements, decisions and marks as the workstation, at the moment it is
// opened. The reader's impression leads; under each finding sit the two images that
// explain its sentence; a click on the sentence goes back to that evidence on the scans.
// It is a sheet of paper on purpose: it prints, and it saves as a PDF, as it looks here.

/** Change colours, deepened to read on white paper. */
const INK: Record<Row["change"], string> = { new: "#c8392a", reappeared: "#b23c82", larger: "#956200", stable: "#5b6680", smaller: "#0f7b76", not_seen: "#68708a", resected: "#68708a" };
const hex = (c: string) => c.replace("#", "");

function shotUrl(caseId: string, s: Shot, row: Row, fov: number) {
  const q = new URLSearchParams({ case: caseId, scan: s.tp, x: String(Math.round(s.at[0])), y: String(Math.round(s.at[1])), image: String(Math.round(s.at[2]) + 1), fov: String(fov), size: "420" });
  if (s.outlined) { q.set("lesion", String(row.id)); q.set("color", hex(CHANGE[row.change].hex)); }
  if (s.ring) q.set("ring", s.ring);
  return `/api/slice?${q}`;
}

export function Picture({ caseId, shot, row, field, fov, onOpen }: { caseId: string; shot: Shot; row: Row; field: number | null; fov: number; onOpen: () => void }) {
  return (
    <figure className="min-w-0">
      <button onClick={onOpen} className="group relative block w-full overflow-hidden rounded-[10px] bg-black ring-1 ring-black/10 print:pointer-events-none" title="Open this place on the scans">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shotUrl(caseId, shot, row, fov)} alt={shot.caption} width={420} height={420} className="block aspect-square w-full" />
        <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[11.5px] font-semibold text-white">
          <span className="tnum">{row.label}</span> <span className="whitespace-nowrap font-normal text-white/75">· scan {scanNo(shot.tp)} · image {Math.round(shot.at[2]) + 1}{field ? <span className="max-sm:hidden"> · {field} T</span> : null}</span>
        </span>
        {/* 1 cm, on the picture's own scale. */}
        <span className="absolute bottom-2 right-2 flex flex-col items-center gap-0.5 text-[10.5px] text-white/85 [text-shadow:0_0_3px_#000]" style={{ width: `${(10 / fov) * 100}%` }}>
          1 cm<span className="block h-[4px] w-full border-x border-b border-white/85" />
        </span>
        {shot.ring ? (
          <span className={`absolute bottom-2 left-2 max-w-[62%] rounded px-1.5 py-0.5 text-left text-[11px] font-semibold leading-tight ${shot.ring === "mark" ? "bg-[#a9c8ff] text-[#06101f]" : "bg-black/75 text-white"}`}>
            {shot.ring === "mark" ? "Reader's mark" : "Corresponding location · no reader mark"}
          </span>
        ) : null}
        <span className="absolute right-2 top-2 hidden items-center gap-1 rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-semibold text-[#0f1626] group-hover:inline-flex print:hidden">Open<ArrowUpRight size={12} aria-hidden /></span>
      </button>
      <figcaption className="mt-1.5 text-[12.5px] leading-snug text-[#3c4760]">{shot.caption}</figcaption>
    </figure>
  );
}

export function ReportView({ c, prior, current, rows, ctx, decisions, outlines = {}, lookbacks, text, illustrative, inserted, links, checks, models, calls, reader, map, modelsShown = false, onOpen, onTrace, onBack, onModels }: {
  c: Case; prior: string; current: string; rows: Row[]; ctx: Context;
  decisions: Record<number, Decision>; outlines?: Record<number, OutlineRecord>; lookbacks: Record<number, Lookback>;
  text: string; illustrative: boolean; inserted: Record<number, string>; links: Record<number, { sentence: string }>; checks: Check[];
  models: ModelScan[]; calls: Record<string, ModelCall>; reader: string;
  /** A study read in the arm where the models were on screen from the start. */
  modelsShown?: boolean;
  /** The small 3D brain, for orientation only. */
  map: React.ReactNode;
  onOpen: (id: number) => void; onTrace: (id: number) => void; onBack: () => void; onModels: () => void;
}) {
  const parts = useMemo(() => impressionParts(text, inserted, links), [text, inserted, links]);
  const status = reviewStatus(rows, decisions, checks, outlines);
  const tally = counts(rows, decisions, (ch) => outlineWord(ch, current, CHANGE[ch].word), outlines);
  const [trajectory, setTrajectory] = useState(false);
  const findings = rows.filter((r) => r.needsAccount);
  const undecided = findings.filter((r) => !(outlines[r.id] && (outlines[r.id].call === "rejected" || decisions[r.id]))).length;
  const scan = (tp: string) => c.scans.find((s) => s.tp === tp)!;
  const when = (tp: string) => { const s = scan(tp); return s.months_from_first ? `month ${s.months_from_first}` : "first scan"; };
  const fov = 64;

  // The saved PDF is named after the patient and the two scans.
  useEffect(() => {
    const was = document.title;
    const name = `LesionLedger report ${c.id} scan ${scanNo(prior)} to ${scanNo(current)}`;
    const before = () => { document.title = name; };
    const after = () => { document.title = was; };
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => { removeEventListener("beforeprint", before); removeEventListener("afterprint", after); document.title = was; };
  }, [c.id, prior, current]);

  // The read is made at the current scan. Its table holds the scans up to it and the
  // lesions on the two scans compared; anything later is hindsight, kept to a labelled appendix.
  const order = scansUpTo(c, current).map((s) => s.tp);
  const allOrder = c.scans.map((s) => s.tp);
  const later = allOrder.length > order.length;
  const inPair = new Map(rows.map((r) => [r.id, r]));
  const every = [...rows.map((r) => r.track), ...c.tracks.filter((t) => !inPair.has(t.id)).sort((a, b) => a.id - b.id)];

  return (
    <div className="report-layer fixed inset-0 z-40 overflow-y-auto bg-[#060912]/96 backdrop-blur-sm" role="region" aria-label="Report view">
      <div className="no-print sticky top-0 z-10 border-b border-edge bg-[#0a0f1c]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center gap-2 px-3 py-2">
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={onBack}><ArrowLeft size={14} aria-hidden />Back to the scans</button>
          <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-ink-2"><span className="max-sm:hidden">Same measurements, decisions and marks as the workstation. Click a sentence or a picture to open its evidence.</span></p>
          <button className="btn btn-primary h-8 px-2.5 text-[12.5px]" onClick={() => print()}><Printer size={14} aria-hidden />Save as PDF</button>
        </div>
      </div>

      <article className="paper mx-auto my-3 max-w-[920px] rounded-[14px] px-4 py-5 sm:my-6 sm:px-10 sm:py-9 print:m-0 print:max-w-none print:rounded-none print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-[#d9deea] pb-4">
          <div>
            <p className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c4760]"><Mark size={18} />LesionLedger</p>
            <h1 className="display mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[26px] leading-tight sm:text-[30px] print:text-[24px]">Brain MRI follow-up<span className="rounded-md bg-[#eef0f6] px-2 py-0.5 font-sans text-[12.5px] font-semibold tracking-normal text-[#3c4760] ring-1 ring-[#d3d8e6]">Illustrative research read</span></h1>
            <p className="tnum mt-1 text-[14px] text-[#3c4760]">
              Scan {scanNo(current)} ({when(current)}{scan(current).field_strength_t ? `, ${scan(current).field_strength_t} T` : ""}) compared with scan {scanNo(prior)} ({when(prior)}{scan(prior).field_strength_t ? `, ${scan(prior).field_strength_t} T` : ""})
            </p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
            <dt className="text-[#67718a]">Patient</dt><dd className="tnum">{c.id}, {c.primary.toLowerCase()} primary{c.sex ? `, ${c.sex.toLowerCase()}` : ""}{c.age_first_scan ? `, ${c.age_first_scan} at first scan` : ""}</dd>
            {reader.trim() ? <><dt className="text-[#67718a]">Reader</dt><dd>{reader.trim()}</dd></> : null}
            <dt className="text-[#67718a]">Outlines</dt><dd>Expert annotation, UCSD</dd>
          </dl>
        </header>

        <p role="status" className={`mt-4 inline-flex rounded-md px-2.5 py-1 text-[13px] font-semibold ring-1 ${status.complete ? "bg-[#e8f3f2] text-[#0b5f5b] ring-[#9fd1cd]" : "bg-[#fdf0e6] text-[#8a4a00] ring-[#f0c79b]"}`}>{status.text}</p>

        <section className="mt-5" aria-label="Impression">
          <h2 className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold text-[#67718a]">
            Impression
            {illustrative ? <span className="font-normal">· illustrative draft written for the demonstration; the dataset has no reports</span> : null}
          </h2>
          <p className="mt-2 max-w-[72ch] text-[18px] leading-[1.6] sm:text-[19px] print:text-[15px]">
            {parts.length ? parts.map((p, i) => p.lesion != null && inPair.get(p.lesion)?.current ? (
              // A link, not a button, so the sentence flows with the rest of the paragraph.
              <a key={i} href={`?lesion=${p.lesion}`} onClick={(e) => { e.preventDefault(); onOpen(p.lesion!); }} className="mr-1 rounded-[3px] underline decoration-[#2c56a6]/45 decoration-2 underline-offset-[5px] hover:bg-[#e6edfb] hover:decoration-[#2c56a6] print:no-underline" title={`Open ${inPair.get(p.lesion)!.label} on the scans`}>{p.text}{p.text.includes(`L${p.lesion}`) ? null : <sup className="tnum ml-0.5 text-[11px] font-semibold text-[#2c56a6] no-underline">L{p.lesion}</sup>}</a>
            ) : <span key={i} className="mr-1">{p.text}</span>) : <span className="text-[#67718a]">No impression written yet.</span>}
          </p>
        </section>

        <section className="mt-6 grid gap-px overflow-hidden rounded-[10px] bg-[#d9deea] ring-1 ring-[#d9deea] sm:grid-cols-3" aria-label="Measurements">
          <div className="bg-[#f7f8fb] px-4 py-3 print:py-2"><p className="text-[12.5px] text-[#67718a]">Lesions tracked on these scans</p><p className="tnum mt-0.5 text-[22px] font-semibold">{rows.length}</p></div>
          <div className="bg-[#f7f8fb] px-4 py-3 print:py-2"><p className="text-[12.5px] text-[#67718a]">Total annotated volume</p><p className="tnum mt-0.5 text-[22px] font-semibold">{fmtMl(ctx.totalPrior)} <span className="text-[15px] font-normal text-[#67718a]">to</span> {fmtMl(ctx.totalCurrent)}</p></div>
          <div className="bg-[#f7f8fb] px-4 py-3 print:py-2"><p className="text-[12.5px] text-[#67718a]">Flagged findings reviewed</p><p className="tnum mt-0.5 text-[22px] font-semibold">{findings.length - undecided} <span className="text-[15px] font-normal text-[#67718a]">of {findings.length}</span></p></div>
        </section>
        <dl className="mt-3 grid gap-x-4 gap-y-1 text-[13.5px] sm:grid-cols-[150px_1fr]">
          <dt className="text-[#67718a]">The outlines show</dt><dd className="tnum">{tally.outlines || "no lesions"}</dd>
          <dt className="text-[#67718a]">The reader concluded</dt><dd className="tnum">{tally.reader || (findings.length ? "nothing yet" : "no finding needed a call")}</dd>
        </dl>

        <section className="mt-8" aria-label="Findings">
          <h2 className="display text-[21px]">Why each finding is worded as it is</h2>
          {findings.length ? null : <p className="mt-2 text-[14px] text-[#3c4760]">No lesion was outlined for the first time, outlined again, or grew between these scans.</p>}
          {findings.map((r) => {
            const d = decisions[r.id], lb = lookbacks[r.id];
            const ev = evidence(c, r, ctx, lb);
            const said = sentencesFor(r.id, parts);
            const notes = cautions(r, ctx);
            return (
              <article key={r.id} className="mt-4 rounded-[12px] border border-[#d9deea] bg-white px-4 py-4 sm:px-5 print:mt-3 print:py-3" aria-label={`Finding ${r.label}`}>
                <h3 className="flex break-after-avoid items-start gap-2 text-[17px] font-semibold leading-snug" style={{ color: INK[r.change] }}>
                  <span className="mt-[4px]"><Glyph change={r.change} size={14} /></span>
                  <button onClick={() => onTrace(r.id)} className="tnum text-left underline decoration-current/30 decoration-2 underline-offset-4 hover:decoration-current print:no-underline" title="Trace this finding: why it is worded this way">{headline(r, d, ctx, lb)}</button>
                </h3>
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 text-[13px]" aria-label={`The reader's two calls on ${r.label}`}>
                  <dt className="text-[#67718a]">Today&apos;s outline</dt><dd>{outlines[r.id] ? OUTLINE_WORD[outlines[r.id].call] : <span className="text-[#8a4a00]">not yet reviewed</span>}</dd>
                  {outlines[r.id]?.call === "rejected" ? null : <><dt className="text-[#67718a]">When it appeared</dt><dd>{d ? concluded(r, d) : <span className="text-[#8a4a00]">not yet called</span>}</dd></>}
                </dl>
                <p className="mt-1 text-[13px] text-[#67718a]"><span className="hidden print:inline">{sentencesFor(r.id, parts).length ? " Its sentence is linked in the impression above." : ""}</span></p>
                <div className="mt-3 break-inside-avoid rounded-[8px] bg-[#f2f4f9] px-3 py-2.5 print:hidden">
                  <p className="text-[12px] font-semibold text-[#67718a]">In the impression</p>
                  {said.length ? said.map((s) => (
                    <button key={s} onClick={() => onOpen(r.id)} className="mt-1 block text-left text-[15px] leading-relaxed underline decoration-[#2c56a6]/45 decoration-2 underline-offset-4 hover:decoration-[#2c56a6] print:no-underline">&ldquo;{s}&rdquo;</button>
                  )) : d === "same_as_prior" || d === "not_a_lesion"
                    ? <p className="mt-1 text-[14.5px] text-[#3c4760]">No sentence: the reader set it aside ({concluded(r, d).toLowerCase()}).</p>
                    : <p className="mt-1 text-[14.5px] font-semibold text-[#c8392a]">Not in the impression.</p>}
                </div>
                {/* The two pictures lead. On paper the cautions sit beside them, so the reasoning stays on one page. */}
                <div className="mt-3 grid break-inside-avoid gap-3 print:mt-2 print:grid-cols-[minmax(0,2.1fr)_minmax(0,0.9fr)] print:items-start print:gap-4">
                  {ev ? (
                    <div className="grid grid-cols-2 gap-2.5 sm:gap-4 print:gap-3">
                      <Picture caseId={c.id} shot={ev.current} row={r} field={scan(ev.current.tp).field_strength_t} fov={fov} onOpen={() => onOpen(r.id)} />
                      <Picture caseId={c.id} shot={ev.prior} row={r} field={scan(ev.prior.tp).field_strength_t} fov={fov} onOpen={() => onOpen(r.id)} />
                    </div>
                  ) : null}
                  {notes.length ? (
                    <div>
                      <p className="text-[12px] font-semibold text-[#67718a]">Shown to the reader before the call</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[13px] leading-snug text-[#3c4760] print:space-y-1 print:text-[11px]">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
                    </div>
                  ) : null}
                </div>
                <div className="no-print mt-3 flex flex-wrap gap-x-5 gap-y-1">
                  <button className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#2c56a6] hover:underline" onClick={() => onTrace(r.id)}>Trace this finding<ArrowUpRight size={14} aria-hidden /></button>
                  <button className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#2c56a6] hover:underline" onClick={() => onOpen(r.id)}>Open {r.label} on the scans<ArrowUpRight size={14} aria-hidden /></button>
                </div>
              </article>
            );
          })}
        </section>

        <section className="mt-8 print:mt-0 print:break-before-page" aria-label="Lesion history">
          <h2 className="display text-[21px]">Every lesion on these scans, scan by scan</h2>
          <p className="mt-1 text-[13px] text-[#67718a]">Longest axial diameter of the expert outline, on the scans up to this read. A dash: no outline on that scan. The two scans compared are shaded.</p>
          <History rows={rows} tracks={rows.map((r) => r.track)} order={order} prior={prior} current={current} when={when} decisions={decisions} />
          {later ? (
            <button className="no-print mt-2 text-[13px] font-semibold text-[#2c56a6] hover:underline" aria-pressed={trajectory} onClick={() => setTrajectory(!trajectory)}>
              {trajectory ? "Hide the retrospective trajectory" : `Show the retrospective trajectory (scans after this read, for research)`}
            </button>
          ) : null}
        </section>

        {later && trajectory ? (
          <section className="mt-8 rounded-[12px] border border-dashed border-[#b9c1d4] px-4 py-4 print:break-before-page" aria-label="Retrospective trajectory">
            <h2 className="display text-[19px]">Appendix · retrospective trajectory</h2>
            <p className="mt-1 text-[13px] text-[#3c4760]">Scans after this read, which the reader did not have at month {scan(current).months_from_first ?? 0}. For research only; nothing above uses them. Includes lesions first outlined later.</p>
            <History rows={rows} tracks={every} order={allOrder} prior={prior} current={current} when={when} decisions={decisions} />
          </section>
        ) : null}

        <section className="mt-8 grid gap-6 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] print:mt-4 print:gap-4">
          <div aria-label="Orientation map">
            <h2 className="text-[13px] font-semibold text-[#67718a]">Where the lesions are</h2>
            <div className="no-print relative mt-2 h-[210px] overflow-hidden rounded-[10px] bg-[#060912]">{map}</div>
            <p className="mt-1.5 text-[12px] leading-snug text-[#67718a]">For orientation only. Each lesion coloured by what its outline did between the two scans.<span className="hidden print:inline"> The map is shown on screen; the pictures above are the evidence.</span></p>
          </div>
          <div aria-label="Research models">
            <h2 className="text-[13px] font-semibold text-[#67718a]">{modelsShown ? "Research models, on screen from the start of this read (study arm)" : "Research models, shown after the reader\u2019s call"}</h2>
            {!models.length ? <p className="mt-2 text-[13.5px] text-[#3c4760]">No model ran on this scan.</p>
              : undecided && !modelsShown ? <p className="mt-2 text-[13.5px] text-[#3c4760]">Hidden until every finding has the reader&apos;s call ({undecided} to go). {models.length} model{models.length === 1 ? "" : "s"} ran on this scan.</p>
              : (
                <>
                  <ul className="mt-2 space-y-2.5">
                    {models.map((m) => {
                      const only = m.lesions.filter((l) => l.status === "model_only");
                      return (
                        <li key={m.model} className="rounded-[8px] bg-white px-3 py-2 ring-1 ring-[#d9deea]">
                          <p className="text-[14px] font-semibold">{m.model} <span className="font-normal text-[#67718a]">· research model</span></p>
                          <ul className="mt-1 text-[13px] leading-snug text-[#3c4760]">
                            {findings.map((r) => { const s = m.lesions.find((l) => l.lesion === r.label)?.status; return <li key={r.id}><span className="tnum font-semibold text-[#0f1626]">{r.label}</span>: {s === "both" ? "outlined it too" : s === "expert_only" ? "did not outline it" : "no record"}</li>; })}
                            {only.length ? only.map((l) => { const call = calls[callKey(m, l.lesion)]; return <li key={l.lesion}>{l.lesion}{l.image ? `, image ${l.image}` : ""}: post-review model candidate · {call ? `reader: ${call === "real" ? "real lesion" : call === "not_a_lesion" ? "not a lesion" : "unsure"}` : "unreviewed"}</li>; }) : <li>No place only the model outlined.</li>}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                  <button className="no-print mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#2c56a6] hover:underline" onClick={onModels}><ScanEye size={14} aria-hidden />Open the second reader</button>
                </>
              )}
          </div>
        </section>

        <footer className="mt-8 border-t border-[#d9deea] pt-3 text-[11.5px] leading-relaxed text-[#67718a] print:mt-3 print:pt-2 print:text-[9.5px]">
          Sizes and volumes are measured on the expert outlines (UCSD); the words &ldquo;first outlined&rdquo; and &ldquo;outlined again&rdquo; describe those outlines only. &ldquo;New&rdquo; appears only where the reader concluded it. Research prototype on public, de-identified data (UCSD-BMETS-Longitudinal, The Cancer Imaging Archive, CC BY 4.0); not a medical device and not for diagnosis. An illustrative research read made in the workstation: no radiologist has used this tool yet. Not signed.
        </footer>
      </article>
    </div>
  );
}

function History({ rows, tracks, order, prior, current, when, decisions }: {
  rows: Row[]; tracks: Row["track"][]; order: string[]; prior: string; current: string; when: (tp: string) => string; decisions: Record<number, Decision>;
}) {
  const inPair = new Map(rows.map((r) => [r.id, r]));
  return (
    <div className="mt-3 overflow-x-auto rounded-[10px] ring-1 ring-[#d9deea]">
      <table className="tnum w-full min-w-[520px] border-collapse bg-white text-[13px] print:text-[10.5px] [&_td]:print:py-0.5 [&_th]:print:py-0.5">
        <thead>
          <tr className="text-left text-[12px] text-[#67718a]">
            <th scope="col" className="px-3 py-2 font-semibold">Lesion</th>
            {order.map((tp) => <th key={tp} scope="col" className={`px-3 py-2 font-semibold ${tp === prior || tp === current ? "bg-[#eef2fa] text-[#0f1626]" : ""}`}>Scan {scanNo(tp)}<span className="block font-normal">{when(tp)}</span></th>)}
            <th scope="col" className="px-3 py-2 font-semibold">Outlines, scan {scanNo(prior)} to {scanNo(current)}</th>
            <th scope="col" className="px-3 py-2 font-semibold">Reader&apos;s call</th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((t) => {
            const r = inPair.get(t.id);
            return (
              <tr key={t.id} className="border-t border-[#e6e9f1]">
                <th scope="row" className="px-3 py-1.5 text-left font-semibold">L{t.id}</th>
                {order.map((tp) => <td key={tp} className={`px-3 py-1.5 ${tp === prior || tp === current ? "bg-[#f5f7fc]" : ""}`}>{t.scans[tp] ? fmtMm(t.scans[tp].diameter_mm) : t.cavity_at[tp] ? <span className="text-[#67718a]">resected</span> : <span className="text-[#9aa3b8]">–</span>}</td>)}
                <td className="px-3 py-1.5">{r ? <span className="inline-flex items-center gap-1.5" style={{ color: INK[r.change] }}><Glyph change={r.change} size={11} />{outlineWord(r.change, current, CHANGE[r.change].word).replace(/^./, (x) => x.toUpperCase())}</span> : <span className="text-[#9aa3b8]">not on these scans</span>}</td>
                <td className="px-3 py-1.5">{r?.needsAccount ? (decisions[r.id] ? concluded(r, decisions[r.id]) : <span className="text-[#8a4a00]">not yet</span>) : <span className="text-[#9aa3b8]">no call needed</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
