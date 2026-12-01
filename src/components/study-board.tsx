"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Mark } from "./mark";
import { ARM_WORD, assign, byArm, type Task } from "@/lib/domain/study";

// The reader study, run from one page: a reader types their label and gets their reading
// list, each read in its arm; their exported review records come back here and are compared
// by arm. Everything stays in this browser.

type Saved = { decisions?: Record<string, Record<string, string>>; outlines?: Record<string, Record<string, { call: string }>> };

/** Both calls made on every flagged lesion of this task, in this browser's saved read. */
function done(t: Task & { lesions: number[] }): boolean {
  try {
    const s = JSON.parse(localStorage.getItem(`lesionledger.read.v1.${t.caseId}`) ?? "null") as Saved | null;
    const k = `${t.prior}-${t.current}`, d = s?.decisions?.[k] ?? {}, o = s?.outlines?.[k] ?? {};
    return t.lesions.every((id) => o[id] && (o[id].call === "rejected" || d[id]));
  } catch {
    return false;
  }
}

export function StudyBoard({ tasks }: { tasks: (Task & { lesions: number[] })[] }) {
  const [reader, setReader] = useState("");
  const [status, setStatus] = useState<Record<string, boolean>>({});
  const [files, setFiles] = useState<unknown[]>([]);
  const list = useMemo(() => assign(reader, tasks), [reader, tasks]);
  const result = useMemo(() => byArm(files), [files]);
  const findings = tasks.reduce((n, t) => n + t.flagged, 0);

  /* eslint-disable react-hooks/set-state-in-effect -- browser storage exists only after hydration: the label and each task's status are read from it here. */
  useEffect(() => {
    try { setReader(localStorage.getItem("lesionledger.study.reader") ?? ""); } catch { /* no storage */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("lesionledger.study.reader", reader); } catch { /* no storage */ }
    const s: Record<string, boolean> = {};
    for (const t of tasks) s[`${t.caseId}-${t.prior}-${t.current}`] = done(t);
    setStatus(s);
  }, [reader, tasks]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const add = async (picked: FileList | null) => {
    if (!picked) return;
    const out: unknown[] = [];
    for (const f of Array.from(picked)) { try { out.push(JSON.parse(await f.text())); } catch { /* not JSON: left out */ } }
    setFiles((all) => [...all, ...out]);
  };

  return (
    <main className="mx-auto grid max-w-[1180px] gap-6 px-4 py-5 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
        <nav className="flex flex-wrap gap-4 text-[13.5px] text-ink-2"><Link href="/cases" className="hover:text-ink">Cases</Link><Link href="/models" className="hover:text-ink">Models</Link><Link href="/reader" className="hover:text-ink">My summary</Link><Link href="/study" aria-current="page" className="font-semibold text-ink">Study</Link></nav>
      </header>

      <section>
        <h1 className="display max-w-[22ch] text-[38px] leading-[1.05] sm:text-[48px]">Do the models change the call when you see them first?</h1>
        <p className="mt-4 max-w-[72ch] text-[15.5px] leading-relaxed text-ink-2">
          Each reading task is read in one of two arms. <b className="text-ink">{ARM_WORD.hidden}</b>: the models&apos; outlines stay locked until you have made both calls on every flagged lesion. <b className="text-ink">{ARM_WORD.shown}</b>: they are on screen when the read opens. Your label fixes your order and your arms, about half in each; anyone can recompute it. The reading clock, your two calls on each lesion and the arm go into the review record you export.
        </p>
        <p className="mt-2 max-w-[72ch] text-[13.5px] leading-snug text-ink-3">
          {tasks.length} reading tasks, {findings} flagged lesions, in five public patients: a pilot. It shows the procedure works and how large a difference might be. It cannot settle the question, and no reader has taken it yet.
        </p>
      </section>

      <section className="glass px-5 py-4" aria-label="Your reading list">
        <label className="block max-w-[420px] text-[13px] text-ink-2" htmlFor="study-reader">Your reader label (not your name)</label>
        <input id="study-reader" value={reader} onChange={(e) => setReader(e.target.value.slice(0, 60))} placeholder="for example R1" className="mt-1.5 h-9 w-full max-w-[420px] rounded-lg bg-black/40 px-3 text-[14px] text-ink ring-1 ring-edge focus:ring-ice" />
        {list.length ? (
          <ol className="mt-4 grid gap-2">
            {list.map((t) => {
              const key = `${t.caseId}-${t.prior}-${t.current}`;
              return (
                <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-black/25 px-3.5 py-2.5 ring-1 ring-edge" aria-label={`Task ${t.order}`}>
                  <span className="tnum w-6 text-[13px] text-ink-3">{t.order}</span>
                  <span className="tnum min-w-[190px] text-[14px] font-semibold">{t.caseId}, scan {Number(t.current)} vs {Number(t.prior)}</span>
                  <span className="text-[13px] text-ink-2">{t.flagged} flagged</span>
                  <span className={`rounded-md px-2 py-0.5 text-[12px] font-semibold ring-1 ${t.arm === "shown" ? "bg-back/12 text-back ring-back/40" : "bg-ice/10 text-ice-ink ring-ice/35"}`}>{ARM_WORD[t.arm]}</span>
                  <span className="ml-auto flex items-center gap-3">
                    {status[key] ? <span className="text-[12.5px] text-smaller">Both calls made</span> : null}
                    <Link href={t.href} className="btn h-8 px-3 text-[12.5px]">Read</Link>
                  </span>
                </li>
              );
            })}
          </ol>
        ) : <p className="mt-3 text-[13.5px] text-ink-3">Type a label to get your list.</p>}
        <p className="mt-3 text-[12.5px] text-ink-3">After each read, open Export and download the review record, with your label in it. Bring the records back below.</p>
      </section>

      <section className="glass px-5 py-4" aria-label="Results by arm">
        <h2 className="text-[16px] font-semibold">Results by arm</h2>
        <label className="mt-2 block text-[13px] text-ink-2">Review records (.json), from every reader
          <input type="file" multiple accept="application/json,.json" aria-label="Review records" onChange={(e) => { void add(e.target.files); e.target.value = ""; }}
            className="mt-1.5 block w-full text-[13px] text-ink-2 file:mr-3 file:rounded-lg file:border-0 file:bg-ice/15 file:px-3 file:py-1.5 file:text-[13px] file:font-semibold file:text-ice-ink" />
        </label>
        {files.length ? (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="tnum w-full min-w-[560px] text-left text-[13.5px]">
                <thead className="text-[12px] text-ink-3"><tr><th className="py-1.5 pr-4 font-medium">Arm</th><th className="pr-4 font-medium">Reads</th><th className="pr-4 font-medium">Flagged lesions</th><th className="pr-4 font-medium">Median seconds per lesion</th><th className="pr-4 font-medium">Under 5 mm called new</th><th className="font-medium">Calls on when it appeared</th></tr></thead>
                <tbody>
                  {result.arms.map((a) => (
                    <tr key={a.arm} className="border-t border-edge" aria-label={`Arm ${a.arm}`}>
                      <td className="py-2 pr-4">{ARM_WORD[a.arm]}</td>
                      <td className="pr-4">{a.reads}</td>
                      <td className="pr-4">{a.findings}</td>
                      <td className="pr-4">{a.secondsPerFinding ?? "–"}</td>
                      <td className="pr-4">{a.small ? `${a.smallCalledNew} of ${a.small}` : "–"}</td>
                      <td className="text-[12.5px] text-ink-2">{Object.entries(a.timing).map(([w, n]) => `${n} ${w.replace(/_/g, " ")}`).join(" · ") || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12.5px] text-ink-3">{result.outside ? `${result.outside} record${result.outside === 1 ? " was" : "s were"} not made in the study and ${result.outside === 1 ? "is" : "are"} left out. ` : ""}Counts, not a test: with this few lesions a difference between arms can be chance.</p>
          </>
        ) : <p className="mt-2 text-[13px] text-ink-3">No records yet.</p>}
      </section>
    </main>
  );
}
