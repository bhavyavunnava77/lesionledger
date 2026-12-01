"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Mark } from "@/components/mark";
import { summarize } from "@/lib/domain/reader-summary";
import { fmtSeconds, TIME_RULE } from "@/lib/domain/timing";
import type { ReaderModelView } from "@/lib/domain/reader-model";
import { CuratedModels } from "@/components/curated-model";

// A reader's own summary, from the files the app gave them, read in this browser only, and
// their own curated model, from the retraining loop's records on this computer. A mirror, not
// a score: time, decisions, how far their corrections moved a model's outline, and what their
// corrections taught a model of their own.

const TOOL: Record<string, string> = { loop: "loop", brush: "brush", grow: "grow from a click", erase_loop: "erase loop", erase_brush: "erase brush", remove: "whole region removed" };

export function ReaderMirror({ models }: { models: ReaderModelView[] }) {
  const [files, setFiles] = useState<unknown[]>([]);
  const [bad, setBad] = useState(0);
  const { readers, skipped } = useMemo(() => summarize(files), [files]);
  const add = async (list: FileList | null) => {
    if (!list) return;
    const out: unknown[] = [];
    let broken = 0;
    for (const f of Array.from(list)) { try { out.push(JSON.parse(await f.text())); } catch { broken++; } }
    setFiles((all) => [...all, ...out]);
    setBad((n) => n + broken);
  };
  return (
    <main className="mx-auto grid max-w-[1180px] gap-6 px-4 py-5 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
        <nav className="flex flex-wrap gap-4 text-[13.5px] text-ink-2"><Link href="/cases" className="hover:text-ink">Cases</Link><Link href="/registry" className="hover:text-ink">Registry</Link><Link href="/models" className="hover:text-ink">Models</Link><Link href="/agreement" className="hover:text-ink">Two readers</Link><Link href="/reader" aria-current="page" className="font-semibold text-ink">My summary</Link><Link href="/study" className="hover:text-ink">Study</Link></nav>
      </header>

      <section>
        <h1 className="display max-w-[18ch] text-[38px] leading-[1.05] sm:text-[48px]">What your reading added up to</h1>
        <p className="mt-4 max-w-[68ch] text-[15.5px] leading-relaxed text-ink-2">
          Add the files the app gave you: review records from Export, and feedback records from the trainer. This page adds them up for each reader label it finds. The files are read in this browser. Nothing is uploaded.
        </p>
      </section>

      <CuratedModels models={models} fileReaders={readers.map((r) => r.reader)} />

      <section className="glass px-4 py-4">
        <label className="block text-[13px] text-ink-2">Your records (.json), as many as you like
          <input type="file" multiple accept="application/json,.json" aria-label="Your records" onChange={(e) => { void add(e.target.files); e.target.value = ""; }}
            className="mt-1.5 block w-full text-[13px] text-ink-2 file:mr-3 file:rounded-lg file:border-0 file:bg-ice/15 file:px-3 file:py-1.5 file:text-[13px] file:font-semibold file:text-ice-ink" />
        </label>
        <p className="mt-2 text-[13px] text-ink-2" role="status">
          {files.length ? `${files.length - skipped} record${files.length - skipped === 1 ? "" : "s"} read.` : "No records yet."}
          {skipped + bad ? ` ${skipped + bad} file${skipped + bad === 1 ? " was" : "s were"} not a record from this app and ${skipped + bad === 1 ? "was" : "were"} left out.` : ""}
        </p>
        {files.length ? <button className="btn btn-quiet mt-1 h-8 px-2.5 text-[12.5px]" onClick={() => { setFiles([]); setBad(0); }}>Clear</button> : null}
      </section>

      {readers.map((r) => (
        <section key={r.reader} className="glass px-5 py-4" aria-label={`Summary for ${r.reader}`}>
          <h2 className="display text-[22px]">{r.reader}</h2>
          <p className="mt-0.5 text-[13px] text-ink-3">{r.patients.length} patient{r.patients.length === 1 ? "" : "s"}: {r.patients.join(", ")}</p>
          <div className="mt-3 grid gap-5 md:grid-cols-2">
            <div>
              <h3 className="text-[13px] font-medium text-ink-3">Reading</h3>
              {r.reads.scans ? (
                <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[14px]">
                  <dt className="text-ink-2">Scans read</dt><dd className="tnum text-right">{r.reads.scans}</dd>
                  <dt className="text-ink-2">Active time</dt><dd className="tnum text-right">{fmtSeconds(r.reads.activeSeconds)}</dd>
                  <dt className="text-ink-2">Time on a lesion, median</dt><dd className="tnum text-right">{r.reads.secondsPerLesion == null ? "not recorded" : fmtSeconds(Math.round(r.reads.secondsPerLesion))}</dd>
                  <dt className="text-ink-2">Outlines you agreed with</dt><dd className="tnum text-right">{r.reads.agree} of {r.reads.decisions}</dd>
                  <dt className="text-ink-2">Outlines you said were not a lesion</dt><dd className="tnum text-right">{r.reads.disagree}</dd>
                  <dt className="text-ink-2">Left as unsure</dt><dd className="tnum text-right">{r.reads.unsure}</dd>
                  <dt className="text-ink-2">Blinded look backs</dt><dd className="tnum text-right">{r.reads.lookBacks}</dd>
                  <dt className="text-ink-2">Models&apos; extra marks you called real</dt><dd className="tnum text-right">{r.reads.modelMarks.real}</dd>
                  <dt className="text-ink-2">Called not a lesion</dt><dd className="tnum text-right">{r.reads.modelMarks.not_a_lesion}</dd>
                  <dt className="text-ink-2">Unsure, or not answered</dt><dd className="tnum text-right">{r.reads.modelMarks.unsure + r.reads.modelMarks.unanswered}</dd>
                </dl>
              ) : <p className="mt-1.5 text-[13.5px] text-ink-2">No review record for this reader.</p>}
            </div>
            <div>
              <h3 className="text-[13px] font-medium text-ink-3">Correcting a model in the trainer</h3>
              {r.corrections.scans ? (
                <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[14px]">
                  <dt className="text-ink-2">Scans corrected</dt><dd className="tnum text-right">{r.corrections.scans}</dd>
                  <dt className="text-ink-2">Of those, outlined from an empty scan</dt><dd className="tnum text-right">{r.corrections.fromEmpty}</dd>
                  <dt className="text-ink-2">Active time</dt><dd className="tnum text-right">{fmtSeconds(r.corrections.activeSeconds)}</dd>
                  <dt className="text-ink-2">Added to the models&apos; outlines</dt><dd className="tnum text-right">{r.corrections.addedMl} mL</dd>
                  <dt className="text-ink-2">Taken out</dt><dd className="tnum text-right">{r.corrections.removedMl} mL</dd>
                  <dt className="text-ink-2">Overlap with the model, mean</dt><dd className="tnum text-right">{r.corrections.meanOverlap == null ? "none" : r.corrections.meanOverlap.toFixed(2)}</dd>
                  <dt className="text-ink-2">Model marks removed entirely</dt><dd className="tnum text-right">{r.corrections.marksRemoved}</dd>
                  <dt className="text-ink-2">New regions drawn</dt><dd className="tnum text-right">{r.corrections.regionsAdded}</dd>
                  <dt className="text-ink-2">Tools</dt><dd className="max-w-[230px] text-right text-[13px] text-ink-2">{Object.entries(r.corrections.tools).filter(([, n]) => n).map(([t, n]) => `${TOOL[t] ?? t} ${n}`).join(", ") || "none recorded"}</dd>
                </dl>
              ) : <p className="mt-1.5 text-[13.5px] text-ink-2">No trainer record for this reader.</p>}
            </div>
          </div>
        </section>
      ))}

      <p className="max-w-[80ch] text-[12.5px] leading-relaxed text-ink-3">
        A mirror, not a score: nothing here says who is right. Active time is {TIME_RULE.toLowerCase().replace(/\.$/, "")}. Your corrections train a curated model of your own; they join the shared model only when a second reader agrees with them, and the Models page shows what is shared. Every reader&apos;s model on this computer is shown to whoever opens this page here: a hosted copy needs sign-in before it shows anyone their model. Research prototype on public, de-identified data.
      </p>
    </main>
  );
}
