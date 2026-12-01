"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { EXAMPLES } from "@/lib/domain/ask";

// Ask the registry in plain words. Claude writes the filter; rules do the counting; the
// filter is shown back so the reader can see what was really asked of the data.

type Top = { id: string; primary: string; matching: number; lesions: number; scans: number; loaded: boolean };
type Reply =
  | { status: "ok"; via: "claude" | "example"; model?: string; question: string; asked: string; left_out: string[]; answer: { lesions: number; patients: number; ofLesions: number; ofPatients: number; top: Top[] } }
  | { status: "outside"; question: string; left_out: string[]; message: string }
  | { status: "unavailable" | "error" | "refused" | "invalid" | "timeout"; message: string };

const n = (v: number) => v.toLocaleString("en-US");

export function AskRegistry({ connected }: { connected: boolean }) {
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = async (body: { question: string } | { example: number }) => {
    setBusy(true);
    try {
      setReply(await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()));
    } catch {
      setReply({ status: "error", message: "The question did not go through." });
    }
    setBusy(false);
  };

  return (
    <section className="glass min-w-0 px-5 py-4" aria-label="Ask the registry">
      <h2 className="text-[13px] font-medium text-ink-3">Ask the registry</h2>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (question.trim().length >= 4) void ask({ question }); }}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} aria-label="Your question" disabled={!connected}
          placeholder={connected ? "For example: lesions over 1 cm that came back in breast cancer patients" : "Claude is not connected here. Try one of the examples below."}
          className="h-10 min-w-0 flex-1 basis-[220px] rounded-lg bg-black/40 px-3 text-[14.5px] text-ink ring-1 ring-edge placeholder:text-ink-3 focus:ring-ice disabled:opacity-60" />
        <button className="btn btn-primary h-10 px-4 text-[14px]" disabled={!connected || busy || question.trim().length < 4}>{busy ? "Asking" : "Ask"}<ArrowRight size={15} aria-hidden /></button>
      </form>
      <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Examples">
        {EXAMPLES.map((ex, i) => <li key={ex.question} className="max-w-full"><button className="btn btn-quiet h-auto min-h-8 max-w-full whitespace-normal px-2.5 py-1 text-left text-[12.5px] leading-snug" disabled={busy} onClick={() => { setQuestion(ex.question); void ask({ example: i }); }}>{ex.question}</button></li>)}
      </ul>

      {reply ? (
        <div className="mt-4 border-t border-edge pt-4" role="status">
          {reply.status === "ok" ? (
            <>
              <p className="display text-[30px] leading-tight sm:text-[36px]"><span className="tnum">{n(reply.answer.lesions)}</span> lesion{reply.answer.lesions === 1 ? "" : "s"} in <span className="tnum">{n(reply.answer.patients)}</span> patient{reply.answer.patients === 1 ? "" : "s"}</p>
              <p className="mt-1 text-[13.5px] text-ink-2">Out of {n(reply.answer.ofLesions)} lesions in {n(reply.answer.ofPatients)} patients{reply.answer.ofPatients < 300 ? " who fit the patient part of the question" : ""}.</p>
              <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-[13.5px] sm:grid-cols-[170px_1fr]">
                <dt className="text-ink-3">What was asked of the data</dt><dd>{reply.asked}</dd>
                {reply.left_out.length ? <><dt className="text-ink-3">Left out of the filter</dt><dd className="text-larger">{reply.left_out.join("; ")}</dd></> : null}
              </dl>
              {reply.answer.top.length ? (
                <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Patients with the most such lesions">
                  {reply.answer.top.map((t) => {
                    const inner = <><span className="tnum font-semibold">{t.id}</span><span className="tnum text-ink-3"> {t.matching} of {t.lesions} · {t.primary}</span></>;
                    return <li key={t.id}>{t.loaded ? <Link href={`/case/${t.id}`} className="inline-block rounded-lg bg-ice/10 px-2 py-1 text-[12.5px] ring-1 ring-ice/30 hover:bg-ice/20">{inner}</Link> : <span className="inline-block rounded-lg bg-black/30 px-2 py-1 text-[12.5px] ring-1 ring-edge">{inner}</span>}</li>;
                  })}
                </ul>
              ) : null}
              <p className="mt-3 max-w-[90ch] text-[12px] leading-snug text-ink-3">
                {reply.via === "claude" ? `Claude (${reply.model}) wrote the filter from your words. ` : "This example's filter was written by hand; no model was used. "}
                Rules did the counting, over the collection&apos;s expert annotations. A pattern in annotations, not a count of lesions anyone missed. Patients in blue have scans loaded in this app.
              </p>
            </>
          ) : reply.status === "outside" ? (
            <>
              <p className="text-[16px] text-ink">{reply.message}</p>
              {reply.left_out.length ? <p className="mt-1 text-[13.5px] text-larger">{reply.left_out.join("; ")}</p> : null}
              <p className="mt-1 text-[13px] text-ink-2">It holds each lesion&apos;s size on every scan, the primary cancer, sex, the scanner&apos;s field strength, and whether radiation was given before each scan.</p>
            </>
          ) : (
            <p className="text-[14px] text-ink-2">{reply.message}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
