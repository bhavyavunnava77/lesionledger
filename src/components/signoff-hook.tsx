"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, PenLine } from "lucide-react";
import { draftFor } from "@/lib/domain/drafts";
import { HOOK, SERVICE_ID, type Card } from "@/lib/domain/cds";

// What a reporting system would do at sign-off: call the CDS Hooks service with the two
// studies' UIDs and the draft, and show the cards it gets back. A stand-in for the reporting
// system, built here so the call can be seen; the service is the real one.

const TONE: Record<Card["indicator"], string> = {
  critical: "bg-new/12 ring-new/45",
  warning: "bg-larger/10 ring-larger/40",
  info: "bg-glass ring-edge",
};
const WORD: Record<Card["indicator"], string> = { critical: "Critical", warning: "Warning", info: "Info" };

/** The little Markdown the cards use: bold, and list items. */
function Detail({ text }: { text: string }) {
  return (
    <div className="mt-1.5 space-y-1 text-[13px] leading-snug text-ink-2">
      {text.split("\n").filter(Boolean).map((line, i) => {
        const bullet = line.startsWith("- ");
        const parts = (bullet ? line.slice(2) : line).split(/\*\*(.+?)\*\*/g);
        const body = parts.map((p, j) => (j % 2 ? <b key={j} className="text-ink">{p}</b> : <span key={j}>{p}</span>));
        return bullet ? <p key={i} className="flex gap-1.5"><span aria-hidden>•</span><span>{body}</span></p> : <p key={i}>{body}</p>;
      })}
    </div>
  );
}

export function SignoffHook({ caseId, scans }: { caseId: string; scans: { tp: string; uid: string }[] }) {
  const pairs = useMemo(() => scans.slice(1).map((s, i) => ({ prior: scans[i], current: s })), [scans]);
  const [at, setAt] = useState(0);
  const pair = pairs[at];
  const [draft, setDraft] = useState(() => (pair ? draftFor(caseId, pair.prior.tp, pair.current.tp) : ""));
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<"none" | "request" | "response">("none");
  if (!pair) return null;

  const request = {
    hook: HOOK, hookInstance: "(a new UUID for each call)",
    context: { studyInstanceUid: pair.current.uid, priorStudyInstanceUid: pair.prior.uid, draftImpression: draft },
  };
  const sign = async () => {
    setBusy(true); setError(null); setCards(null);
    try {
      const r = await fetch(`/cds-services/${SERVICE_ID}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...request, hookInstance: crypto.randomUUID() }) });
      const j = await r.json();
      if (!r.ok) setError(j.error ?? "The service refused the call."); else setCards(j.cards);
    } catch {
      setError("The call did not go through.");
    } finally {
      setBusy(false);
    }
  };
  const choose = (i: number) => { setAt(i); setDraft(draftFor(caseId, pairs[i].prior.tp, pairs[i].current.tp)); setCards(null); setError(null); };

  return (
    <section className="glass overflow-hidden" aria-label="Sign-off check for a reporting system">
      <div className="px-4 pb-3 pt-3.5">
        <h2 className="text-[16px] font-semibold">Called by a reporting system at sign-off</h2>
        <p className="mt-0.5 max-w-[90ch] text-[13px] leading-snug text-ink-2">
          The same check, as a CDS Hooks 2.0 service. At sign-off the reporting system sends the two studies&apos; Study Instance UIDs and the draft; it gets back a card for each change the draft leaves out, with a link that opens that lesion here. Discovery: <Link className="font-mono text-[12px] text-ice-ink underline" href="/cds-services" prefetch={false}>/cds-services</Link>. The panel below stands in for the reporting system; the service it calls is the real one.
        </p>
      </div>
      <div className="grid gap-4 border-t border-edge px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <div className="seg text-[12.5px]" role="group" aria-label="Studies">
            {pairs.map((p, i) => <button key={p.current.tp} aria-pressed={i === at} onClick={() => choose(i)}>Scan {Number(p.current.tp)} vs {Number(p.prior.tp)}</button>)}
          </div>
          <label className="mt-3 block text-[12px] text-ink-3" htmlFor="hook-draft">Draft impression, as dictated</label>
          <textarea id="hook-draft" value={draft} onChange={(e) => { setDraft(e.target.value); setCards(null); }} className="mt-1 h-28 w-full resize-none rounded-xl bg-black/40 p-3 text-[14px] leading-relaxed text-ink ring-1 ring-edge focus:ring-ice" />
          <p className="tnum mt-1 break-all text-[11.5px] text-ink-3">Current study {pair.current.uid}<br />Prior study {pair.prior.uid}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn btn-primary h-9" onClick={sign} disabled={busy || !draft.trim()}><PenLine size={15} aria-hidden />{busy ? "Checking" : "Sign report"}</button>
            <button className="btn btn-quiet h-9 text-[12.5px]" aria-pressed={shown === "request"} onClick={() => setShown(shown === "request" ? "none" : "request")}>The request</button>
            {cards ? <button className="btn btn-quiet h-9 text-[12.5px]" aria-pressed={shown === "response"} onClick={() => setShown(shown === "response" ? "none" : "response")}>The response</button> : null}
          </div>
          {shown !== "none" ? (
            <pre className="scroll mt-2 max-h-[260px] overflow-auto rounded-xl bg-black/45 p-3 font-mono text-[11px] leading-[1.5] text-ink-2 ring-1 ring-edge">
              {shown === "request" ? `POST /cds-services/${SERVICE_ID}\n${JSON.stringify(request, null, 2)}` : JSON.stringify({ cards }, null, 2)}
            </pre>
          ) : null}
        </div>
        <div aria-live="polite">
          <p className="text-[12px] text-ink-3">What the reporting system shows before it signs</p>
          {error ? <p className="mt-2 rounded-xl bg-new/10 p-3 text-[13.5px] text-new ring-1 ring-new/40" role="alert">{error}</p> : null}
          {cards === null && !error ? <p className="mt-2 text-[13.5px] text-ink-3">Press Sign report.</p> : null}
          {cards && !cards.length ? <p className="mt-2 text-[13.5px] text-ink-2">No cards: nothing was first outlined, outlined again or larger between these studies.</p> : null}
          <ul className="mt-2 space-y-2.5" aria-label="Cards">
            {(cards ?? []).map((k) => (
              <li key={k.uuid} className={`rounded-xl px-3.5 py-3 ring-1 ${TONE[k.indicator]}`} aria-label={`${WORD[k.indicator]} card`}>
                <p className="text-[12px] font-semibold text-ink-3">{WORD[k.indicator]} · {k.source.label}</p>
                <p className="mt-1 text-[14.5px] font-semibold leading-snug">{k.summary}</p>
                <Detail text={k.detail} />
                {k.links.map((l) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noopener" className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ice-ink underline underline-offset-2">{l.label}<ExternalLink size={13} aria-hidden /></a>
                ))}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
