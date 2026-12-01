"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, CircleSlash, X } from "lucide-react";
import type { Case, ModelScan } from "@/lib/domain/types";
import { scanNo, type Context, type Row } from "@/lib/domain/ledger";
import type { Decision, OutlineRecord } from "@/lib/domain/draft";
import type { Lookback } from "@/lib/domain/lookback";
import type { Standards } from "@/lib/domain/standards";
import { evidence, impressionParts, OUTLINE_WORD } from "@/lib/domain/report";
import { traceFinding, type CallRecord } from "@/lib/domain/trace";
import type { Candidate } from "@/lib/server/provenance";
import { Picture } from "./report-view";
import { Glyph } from "./status";

// Trace this finding: one sentence of the report, followed back to everything it rests on.
// The decision trace holds only what the reader had at the time of the call. The models, and
// where every trained candidate came from, sit apart, after it.

const VIA: Record<CallRecord["via"], string> = { ledger: "in the ledger", guide: "in the guide under the draft", "look back": "in the blinded look back" };
const when = (c: Case, tp: string) => { const s = c.scans.find((x) => x.tp === tp)!; return `${s.months_from_first ? `month ${s.months_from_first}` : "first scan"}${s.field_strength_t ? `, ${s.field_strength_t} T` : ""}`; };

function Block({ title, children, tone = "plain", label }: { title: string; children: React.ReactNode; tone?: "plain" | "after"; label?: string }) {
  return (
    <section aria-label={label ?? title} className={`mt-5 rounded-[12px] px-4 py-4 sm:px-5 ${tone === "after" ? "border border-dashed border-[#b9c1d4] bg-[#f1f3f8]" : "border border-[#d9deea] bg-white"}`}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      <div className="mt-2 text-[14px] leading-relaxed text-[#2a3448]">{children}</div>
    </section>
  );
}

export function TraceView({ c, rows, ctx, id, decisions, outlines = {}, lookbacks, made, text, inserted, links, standards, models, undecided, outlineSource, onOpen, onReport }: {
  c: Case; rows: Row[]; ctx: Context; id: number; decisions: Record<number, Decision>; outlines?: Record<number, OutlineRecord>; lookbacks: Record<number, Lookback>; made: Record<number, CallRecord>;
  text: string; inserted: Record<number, string>; links: Record<number, { sentence: string }>; standards: Standards | null; models: ModelScan[]; undecided: number; outlineSource: string;
  onOpen: (id: number) => void; onReport: () => void;
}) {
  const row = rows.find((r) => r.id === id && r.current && r.needsAccount) ?? null;
  const parts = useMemo(() => impressionParts(text, inserted, links), [text, inserted, links]);
  const [cands, setCands] = useState<Candidate[] | null>(null);
  useEffect(() => {
    let dead = false;
    fetch("/api/provenance").then((r) => r.json()).then((j) => { if (!dead) setCands(j.candidates ?? []); }).catch(() => { if (!dead) setCands([]); });
    return () => { dead = true; };
  }, []);

  const shell = (body: React.ReactNode) => (
    <div className="report-layer fixed inset-0 z-40 overflow-y-auto bg-[#060912]/96 backdrop-blur-sm" role="region" aria-label="Trace this finding">
      <div className="no-print sticky top-0 z-10 border-b border-edge bg-[#0a0f1c]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center gap-2 px-3 py-2">
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={onReport}><ArrowLeft size={14} aria-hidden />Back to the report</button>
          {row ? <button className="btn h-8 px-2.5 text-[12.5px]" onClick={() => onOpen(row.id)}>Open {row.label} on the scans<ArrowUpRight size={14} aria-hidden /></button> : null}
        </div>
      </div>
      <article className="paper mx-auto my-3 max-w-[920px] rounded-[14px] px-4 py-5 sm:my-6 sm:px-10 sm:py-8">{body}</article>
    </div>
  );
  if (!row) return shell(<p className="text-[15px]">No flagged finding L{id} on these two scans. <button className="font-semibold text-[#2c56a6] underline" onClick={onReport}>Back to the report</button></p>);

  const s = standards?.lesions.find((l) => l.label === row.label);
  const t = traceFinding({
    c, row, ctx, decision: decisions[row.id], lookback: lookbacks[row.id], record: made[row.id], parts, inserted, links,
    trackingUid: s?.tracking_uid ?? null, segment: s?.scans[ctx.current.tp]?.segment ?? null, models, undecided, outlineSource,
  });
  const ev = evidence(c, row, ctx, lookbacks[row.id])!;
  const rec = t.call?.record ?? null;

  return shell(
    <>
      <p className="text-[12.5px] font-semibold text-[#3c4760]">Trace this finding</p>
      <h1 className="display mt-1 flex items-center gap-2 text-[26px] leading-tight sm:text-[30px]"><Glyph change={row.change} size={18} />{row.label}<span className="font-sans text-[17px] font-normal text-[#3c4760]">· {t.call ? t.call.word.toLowerCase() : "no call yet"}</span></h1>
      <p className="mt-1 text-[14px] text-[#3c4760]">{c.id}, scan {scanNo(ctx.current.tp)} ({when(c, ctx.current.tp)}) compared with scan {scanNo(ctx.prior.tp)} ({when(c, ctx.prior.tp)}). Why the report words it the way it does.</p>

      <Block title="The sentence in the report">
        {t.sentences.length ? t.sentences.map((x) => (
          <div key={x.text} className="mt-1">
            <button onClick={() => onOpen(row.id)} className="text-left text-[16px] leading-relaxed underline decoration-[#2c56a6]/45 decoration-2 underline-offset-4 hover:decoration-[#2c56a6]">&ldquo;{x.text}&rdquo;</button>
            <p className="mt-1 text-[13px] text-[#67718a]">{x.why}</p>
          </div>
        )) : <p className="font-semibold text-[#c8392a]">Not in the impression yet.</p>}
      </Block>

      <Block title="What it rests on">
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[180px_1fr]">
          <dt className="text-[#67718a]">Tracked lesion</dt><dd className="tnum">{t.lesion.label}{t.lesion.trackingUid ? <span className="block break-all text-[12px] text-[#67718a]">DICOM tracking UID {t.lesion.trackingUid}</span> : null}</dd>
          <dt className="text-[#67718a]">Current scan</dt><dd className="tnum">Scan {scanNo(t.current.scan)}, image {t.current.image}{t.current.field ? `, ${t.current.field} T` : ""}</dd>
          <dt className="text-[#67718a]">Outline</dt><dd className="tnum">{t.current.outline.diameter}, {t.current.outline.volume}. {t.current.outline.source}{t.current.outline.segment ? `, DICOM SEG segment ${t.current.outline.segment}` : ""}</dd>
          <dt className="text-[#67718a]">Prior scan</dt><dd className="tnum">Scan {scanNo(t.prior.scan)}, image {t.prior.image}{t.prior.field ? `, ${t.prior.field} T` : ""}. {t.prior.mark ? t.prior.label : row.prior ? t.prior.label : <>Corresponding location. <b>No reader mark</b>.</>}</dd>
        </dl>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-4">
          <Picture caseId={c.id} shot={ev.current} row={row} field={t.current.field} fov={64} onOpen={() => onOpen(row.id)} />
          <Picture caseId={c.id} shot={ev.prior} row={row} field={t.prior.field} fov={64} onOpen={() => onOpen(row.id)} />
        </div>
      </Block>

      <Block title="The reader's two calls" label="The reader's call">
        <p className="text-[13px] text-[#3c4760]">Made separately: whether today&apos;s outline is right, and when the focus first appeared.</p>
        <p className="mt-1.5"><span className="text-[#67718a]">Today&apos;s outline: </span>{outlines[row.id] ? <><span className="font-semibold">{OUTLINE_WORD[outlines[row.id].call]}</span><span className="text-[#3c4760]"> · made {outlines[row.id].via === "guide" ? "in the guide under the draft" : "in the ledger"} at {new Date(outlines[row.id].at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></> : <span className="text-[#8a4a00]">no call yet</span>}</p>
        <p className="mt-1"><span className="text-[#67718a]">When it appeared: </span></p>
        {t.call ? (
          <p><span className="text-[17px] font-semibold">{t.call.word}</span>{rec ? <span className="text-[#3c4760]"> · made {VIA[rec.via]} at {new Date(rec.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}</p>
        ) : <p className="text-[#8a4a00]">No call yet. Until the reader makes one, the outline is all this finding says.</p>}
      </Block>

      <Block title="Evidence available when the call was made" label="Evidence available when the call was made">
        {rec ? (
          <ul className="space-y-1.5">
            <li className="flex gap-2"><Check size={16} className="mt-[3px] shrink-0 text-[#0f7b76]" aria-hidden />Scans {rec.available.scans.map((tp) => `${scanNo(tp)} (${when(c, tp)})`).join(" and ")}; scan {scanNo(rec.available.compared[1])} compared with scan {scanNo(rec.available.compared[0])}.</li>
            <li className="flex gap-2"><Check size={16} className="mt-[3px] shrink-0 text-[#0f7b76]" aria-hidden />{rec.available.outlines}.</li>
            {rec.available.cautions.map((n) => <li key={n} className="flex gap-2"><Check size={16} className="mt-[3px] shrink-0 text-[#0f7b76]" aria-hidden />Shown beside the lesion: {n}</li>)}
            <li className="flex gap-2">{rec.available.marks.length ? <Check size={16} className="mt-[3px] shrink-0 text-[#0f7b76]" aria-hidden /> : <CircleSlash size={16} className="mt-[3px] shrink-0 text-[#67718a]" aria-hidden />}{rec.available.marks.length ? `Reader's marks: ${rec.available.marks.map((m) => `scan ${scanNo(m.scan)}, image ${m.image}`).join("; ")}.` : "No reader mark on an earlier scan."}</li>
            {/shown from the start/.test(rec.available.models)
              ? <li className="flex gap-2"><Check size={16} className="mt-[3px] shrink-0 text-[#0f7b76]" aria-hidden />{rec.available.models}.</li>
              : <li className="flex gap-2"><X size={16} className="mt-[3px] shrink-0 text-[#c8392a]" aria-hidden />Not shown: {rec.available.models.replace(/^Research model outputs: /, "research model outputs, ")}.</li>}
          </ul>
        ) : <p className="text-[#67718a]">Not recorded for this call: it was made before calls were recorded with their evidence.</p>}
      </Block>

      <Block title="AI comparison after review" tone="after" label="AI comparison after review">
        <p className="text-[13px] text-[#3c4760]">Revealed only after every flagged finding had the reader&apos;s call. Not part of the decision above.</p>
        {t.locked ? <p className="mt-2 font-semibold">Locked: {undecided} flagged {undecided === 1 ? "finding still needs" : "findings still need"} a call.</p>
          : !t.after.length ? <p className="mt-2">No model ran on this scan.</p>
          : (
            <ul className="mt-2 space-y-2">
              {t.after.map((m) => (
                <li key={m.model} className="rounded-[8px] bg-white px-3 py-2 ring-1 ring-[#d9deea]" aria-label={`${m.model} after review`}>
                  <p><span className="font-semibold">{m.model}</span> <span className="text-[#67718a]">· research model, run {m.ranAt}</span></p>
                  <p className={m.outlined ? "text-[#0b5f5b]" : "text-[#8a4a00]"}>{row.label}: {m.result}</p>
                  <p className="text-[12px] text-[#67718a]">{m.version}</p>
                </li>
              ))}
            </ul>
          )}
      </Block>

      <Block title="Training provenance" tone="after" label="Training provenance">
        <p className="text-[13px] text-[#3c4760]">The models above are published weights, run as their authors released them: not trained here. These are the candidates the retraining loop has trained. None is used in the app.</p>
        {cands === null ? <p className="mt-2 text-[#67718a]">Reading the records.</p> : !cands.length ? <p className="mt-2">No trained candidate on record.</p> : (
          <ul className="mt-2 space-y-2.5">
            {cands.map((k) => (
              <li key={k.id} className="rounded-[8px] bg-white px-3 py-2.5 ring-1 ring-[#d9deea]" aria-label={`Candidate ${k.id}`}>
                <p className="flex flex-wrap items-center gap-x-2"><span className="font-semibold">{k.what}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[12px] font-semibold ${k.verified ? "bg-[#e8f3f2] text-[#0b5f5b]" : "bg-[#fdf0e6] text-[#8a4a00]"}`}>{k.verified ? "Verified" : "Not verified"}</span></p>
                <dl className="tnum mt-1 grid gap-x-3 text-[12.5px] sm:grid-cols-[150px_1fr]">
                  <dt className="text-[#67718a]">Training examples</dt><dd>{k.labelSource}</dd>
                  <dt className="text-[#67718a]">Training-set hash</dt><dd className="break-all">{k.labelSet}</dd>
                  <dt className="text-[#67718a]">Base model</dt><dd className="break-all">{k.base}</dd>
                  <dt className="text-[#67718a]">Job</dt><dd className="break-all">{k.job ?? "not recorded"}{k.device ? `, ${k.device}` : ""}</dd>
                  <dt className="text-[#67718a]">Checkpoint</dt><dd className="break-all">{k.checkpoint}</dd>
                  <dt className="text-[#67718a]">Verification</dt><dd>{k.verification}</dd>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </>,
  );
}
