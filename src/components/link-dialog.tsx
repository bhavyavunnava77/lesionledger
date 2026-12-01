"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { fmtMm, type Row } from "@/lib/domain/ledger";
import type { Link } from "@/lib/domain/link";
import { CHANGE } from "./status";

// Claude proposes which of the reader's sentences describes which lesion. Nothing here
// changes the draft or the check until the reader ticks a link and accepts it.

type Result =
  | { status: "ok"; links: Link[]; dropped: number; model: string | null }
  | { status: "unavailable" | "refused" | "invalid" | "timeout" | "error"; message: string };

export type AcceptedLinks = { links: Link[]; model: string | null };

/** The sentence with the words that point at the lesion set apart. */
function Quoted({ sentence, quote }: { sentence: string; quote: string }) {
  const at = sentence.toLowerCase().indexOf(quote.toLowerCase());
  if (at < 0) return <>{sentence}</>;
  return <>{sentence.slice(0, at)}<mark className="rounded bg-ice/20 px-0.5 text-ink">{sentence.slice(at, at + quote.length)}</mark>{sentence.slice(at + quote.length)}</>;
}

export function LinkDialog({ caseId, prior, current, draft, rows, onAccept, onClose }: {
  caseId: string; prior: string; current: string; draft: string; rows: Row[];
  onAccept: (a: AcceptedLinks) => void; onClose: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ case: caseId, prior, current, draft }), signal: stop.signal })
      .then((r) => r.json())
      .then((j: Result) => setResult(j))
      .catch((e) => { if (e?.name !== "AbortError") setResult({ status: "error", message: "The request did not go through." }); });
    return () => stop.abort();
    // Asked once, for the draft as it was when the dialog opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const links = result?.status === "ok" ? result.links : [];
  const chosen = links.filter((l) => picked[l.lesion]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Link the draft to lesions" onClick={onClose}>
      <div className="glass scroll max-h-[92dvh] w-full max-w-[680px] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="display text-[20px]">Which sentence describes which lesion</h2>
            <p className="mt-1 text-[13px] text-ink-2">Claude reads your draft and proposes links. Rules check each one against the ledger. A link counts only when you accept it.</p>
          </div>
          <button className="btn btn-quiet h-8 w-8 p-0" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>

        {result === null ? (
          <p className="mt-5 text-[14px] text-ink-2" role="status">Reading the draft. This takes a few seconds.</p>
        ) : result.status !== "ok" ? (
          <div className="mt-5 rounded-xl bg-black/35 p-3 ring-1 ring-edge" role="status">
            <p className="text-[14px] text-ink">{result.status === "unavailable" ? "Claude is not connected on this computer." : "No links this time."}</p>
            <p className="mt-1 text-[13px] text-ink-2">{result.status === "unavailable" ? "The draft check still works: name a lesion by its label (for example L17), or add the reviewed findings." : result.message}</p>
          </div>
        ) : !links.length ? (
          <p className="mt-5 text-[14px] text-ink-2" role="status">No sentence in the draft describes one single lesion that is new, back or larger. Nothing to link.</p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {links.map((l) => {
              const row = byId.get(l.lesion);
              const e = row?.current;
              return (
                <li key={l.lesion} className={`rounded-xl p-3 ring-1 ${picked[l.lesion] ? "bg-ice/10 ring-ice/40" : "bg-black/30 ring-edge"}`}>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#8fb4ff]" checked={Boolean(picked[l.lesion])} onChange={(ev) => setPicked((p) => ({ ...p, [l.lesion]: ev.target.checked }))} aria-label={`Accept the link to ${l.label}`} />
                    <span className="min-w-0">
                      <span className="block text-[14.5px] leading-snug text-ink-2">&ldquo;<Quoted sentence={l.sentence} quote={l.quote} />&rdquo;</span>
                      <span className="mt-1.5 block text-[13px] text-ink">
                        <span className="tnum font-semibold">{l.label}</span>
                        {row && e ? <span className="text-ink-2"> in the ledger: {CHANGE[row.change].word.toLowerCase()}, {fmtMm(e.diameter_mm)}, {e.side === "midline" ? "midline" : e.side}, image {e.axial_slice + 1}</span> : null}
                      </span>
                      {l.sure ? null : <span className="mt-1 block text-[12.5px] text-larger">Could also be another lesion. Check the image before accepting.</span>}
                      {l.issues.map((s) => <span key={s} className="mt-1 block text-[12.5px] text-new">{s}</span>)}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-[11.5px] leading-snug text-ink-3">
            {result?.status === "ok" && result.model ? `Proposed by Claude (${result.model}). ` : ""}
            {result?.status === "ok" && result.dropped ? `${result.dropped} proposal${result.dropped === 1 ? "" : "s"} failed the rule check and ${result.dropped === 1 ? "is" : "are"} not shown. ` : ""}
            Sizes and changes come from the ledger, never from Claude.
          </p>
          <div className="flex gap-2">
            <button className="btn h-8 px-3 text-[13px]" onClick={onClose}>{links.length ? "Cancel" : "Close"}</button>
            {links.length ? <button className="btn btn-primary h-8 px-3 text-[13px]" disabled={!chosen.length} onClick={() => onAccept({ links: chosen, model: result?.status === "ok" ? result.model : null })}>{chosen.length ? `Accept ${chosen.length} link${chosen.length === 1 ? "" : "s"}` : "Tick a link to accept"}</button> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
