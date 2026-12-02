"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CircleAlert, CircleDashed, LoaderCircle, Send, Server, X } from "lucide-react";

// The imaging archive, in one compact panel: is it reachable, what does it hold for this
// patient (QIDO-RS), does the source examination come back intact (WADO-RS), send this scan's
// outlines and measurement report (STOW-RS), and prove the round trip by retrieving them again.
// Every line is what the archive answered: the requests and their status codes are listed at
// the bottom. The archive's key never reaches this page (src/app/api/pacs/route.ts).

type Call = { service: string; request: string; status: number; ms: number; note: string };
type Answer = { ok: boolean; detail: string; calls?: Call[] };
type Look = Answer & { studies?: { uid: string; modalities: string[]; series: number; instances: number; isThisScan: boolean }[]; series?: { uid: string; modality: string; instances: number; what: string }[]; source?: boolean; outlines?: boolean; report?: boolean; expectedImages?: number };
type Verify = Answer & { checks?: { name: string; ok: boolean; detail: string }[] };
type State<T> = { busy: boolean; answer: T | null };
const IDLE = { busy: false, answer: null };

function Mark({ s }: { s: State<Answer> }) {
  if (s.busy) return <LoaderCircle size={16} className="animate-spin text-ice-ink" aria-label="Working" />;
  if (!s.answer) return <CircleDashed size={16} className="text-ink-3" aria-label="Not done yet" />;
  return s.answer.ok ? <Check size={16} className="text-smaller" aria-label="Done" /> : <CircleAlert size={16} className="text-new" aria-label="Failed" />;
}

export function PacsPanel({ patient, tp, undecided, accepted, bundle, firstAccepted, onClose }: {
  patient: string; tp: string;
  /** Flagged changes the reader has not decided yet: the send waits for the review. */
  undecided: number;
  /** Findings the reader accepted, and the FHIR bundle that holds them (built only when asked for). */
  accepted: number; bundle: (() => unknown) | null; firstAccepted?: string;
  onClose: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const [conn, setConn] = useState<State<Answer>>(IDLE);
  const [look, setLook] = useState<State<Look>>(IDLE);
  const [source, setSource] = useState<State<Answer>>(IDLE);
  const [sent, setSent] = useState<State<Answer & { needsSource?: boolean }>>(IDLE);
  const [fhir, setFhir] = useState<State<Answer>>(IDLE);
  const [trip, setTrip] = useState<State<Verify>>(IDLE);
  const [fhirBack, setFhirBack] = useState<State<Answer>>(IDLE);
  const [log, setLog] = useState<(Call & { at: string })[]>([]);
  const fhirServer = name === "hackathon.siim.org";

  const call = useCallback(async <T extends Answer>(action: string, set: (s: State<T>) => void, url = "/api/pacs", body: Record<string, unknown> = {}): Promise<T> => {
    set({ busy: true, answer: null });
    let answer: T;
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, patient, tp, ...body }) });
      answer = await res.json() as T;
      if (typeof answer?.ok !== "boolean") answer = { ok: false, detail: `This app's server answered ${res.status}.` } as T;
    } catch {
      answer = { ok: false, detail: "The request did not reach this app's server." } as T;
    }
    const at = new Date().toLocaleTimeString("en-GB", { hour12: false });
    if (answer.calls?.length) setLog((all) => [...all, ...answer.calls!.map((c) => ({ ...c, at }))]);
    set({ busy: false, answer });
    return answer;
  }, [patient, tp]);

  const query = useCallback(() => call<Look>("look", setLook), [call]);
  const verify = useCallback(async () => {
    const v = await call<Verify>("verify", setTrip);
    if (fhirServer && firstAccepted) {
      // The FHIR findings, found again on the server by the lesion's DICOM tracking identifier.
      setFhirBack({ busy: true, answer: null });
      try {
        const r = await fetch("/api/siim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "readback", patient, tp, lesion: firstAccepted }) }).then((x) => x.json()) as { observations?: number | null };
        const n = r.observations;
        setFhirBack({ busy: false, answer: { ok: Boolean(n), detail: n == null ? "The FHIR server could not be asked." : n ? `${n} FHIR Observation${n === 1 ? "" : "s"} for ${firstAccepted} found on the server by its DICOM tracking identifier.` : `No FHIR Observation for ${firstAccepted} is on the server.` } });
      } catch { setFhirBack({ busy: false, answer: { ok: false, detail: "The FHIR read-back did not reach this app's server." } }); }
    }
    return v;
  }, [call, fhirServer, firstAccepted, patient, tp]);

  // On opening: is the archive there, and what does it hold for this patient? Two reads, once.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void (async () => {
      try { const g = await fetch("/api/pacs").then((r) => r.json()) as { archive: string; connected: boolean; why: string | null }; setName(g.archive); if (!g.connected) { setConn({ busy: false, answer: { ok: false, detail: g.why ?? "No archive is connected." } }); return; } } catch { setConn({ busy: false, answer: { ok: false, detail: "This app's server did not answer." } }); return; }
      const c = await call<Answer>("status", setConn);
      if (c.ok) await query();
    })();
  }, [call, query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const sendAll = async () => {
    const s = await call<Answer & { needsSource?: boolean }>("send", setSent);
    if (!s.ok) return;
    if (fhirServer && bundle && accepted) {
      setFhir({ busy: true, answer: null });
      try {
        const r = await fetch("/api/siim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "fhir", bundle: bundle() }) }).then((x) => x.json()) as { ok: boolean; status: number; detail: string };
        setFhir({ busy: false, answer: { ok: r.ok, detail: `FHIR transaction: ${r.status || "no answer"}. ${r.detail}` } });
        setLog((all) => [...all, { service: "FHIR", request: "POST /fhir-r4 (transaction)", status: r.status, ms: 0, note: r.detail.slice(0, 120), at: new Date().toLocaleTimeString("en-GB", { hour12: false }) }]);
      } catch { setFhir({ busy: false, answer: { ok: false, detail: "The FHIR findings did not reach this app's server." } }); }
    }
    await query();
    await verify();
  };
  const putSource = async () => { const s = await call<Answer>("send-source", setSource); if (s.ok) await query(); };

  const connected = Boolean(conn.answer?.ok);
  const here = look.answer?.source;
  const row = "grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3";
  const what = "text-[14px] font-semibold";
  const said = (a: Answer | null, idle: string) => <p className={`mt-0.5 text-[13px] leading-snug ${a && !a.ok ? "text-new" : "text-ink-2"}`} role={a ? "status" : undefined}>{a ? a.detail : idle}</p>;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="PACS" onClick={onClose}>
      <div className="glass scroll max-h-[92dvh] w-full max-w-[760px] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="display flex items-center gap-2 text-[20px]"><Server size={18} aria-hidden />Imaging archive</h2>
            <p className="mt-1 text-[13px] leading-snug text-ink-2">Scan {Number(tp)} of {patient}, over DICOMweb{name && name !== "none" ? <> with <span className="tnum font-semibold text-ink">{name}</span></> : null}. Each line below is what the archive answered.</p>
          </div>
          <button className="btn btn-quiet h-8 w-8 p-0" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>

        <ol className="mt-4 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
          <li className={row} aria-label="Connection">
            <Mark s={conn} />
            <div><p className={what}>Connection</p>{said(conn.answer, "Asking the archive.")}</div>
            <button className="btn btn-quiet h-8 px-2.5 text-[12.5px]" disabled={conn.busy} onClick={() => void call<Answer>("status", setConn)}>Check again</button>
          </li>

          <li className={row} aria-label="Query">
            <Mark s={look} />
            <div>
              <p className={what}>What the archive holds <span className="font-normal text-ink-3">· QIDO-RS</span></p>
              {said(look.answer, connected ? "Not asked yet." : "Waiting for the connection.")}
              {look.answer?.studies?.length ? (
                <ul className="mt-1.5 space-y-1 text-[12.5px] text-ink-2">
                  {look.answer.studies.map((s) => (
                    <li key={s.uid} className="tnum">
                      Study …{s.uid.slice(-8)} · {s.modalities.join(", ") || "?"} · {s.series} series, {s.instances} objects{s.isThisScan ? <span className="font-semibold text-ice-ink"> · this scan</span> : null}
                      {s.isThisScan && look.answer?.series?.length ? <span className="block pl-3 text-ink-3">{look.answer.series.map((x) => `${x.modality} ${x.instances} (${x.what})`).join(" · ")}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <button className="btn btn-quiet h-8 px-2.5 text-[12.5px]" disabled={!connected || look.busy} onClick={() => void query()}>Ask again</button>
          </li>

          <li className={row} aria-label="Source examination">
            <Mark s={source} />
            <div>
              <p className={what}>Source examination <span className="font-normal text-ink-3">· WADO-RS</span></p>
              {said(source.answer, look.answer && !here ? `The archive does not hold this examination yet. Its ${look.answer.expectedImages ?? ""} images are converted from the public NIfTI files, so they have to be put there first.` : "Retrieve the images from the archive and compare each with the file it came from.")}
            </div>
            {look.answer && !here
              ? <button className="btn h-8 px-2.5 text-[12.5px]" disabled={!connected || source.busy} onClick={() => void putSource()}>Put it on the archive</button>
              : <button className="btn h-8 px-2.5 text-[12.5px]" disabled={!connected || !here || source.busy} onClick={() => void call<Answer>("retrieve", setSource)}>Retrieve</button>}
          </li>

          <li className={row} aria-label="Send to PACS">
            <Mark s={sent} />
            <div>
              <p className={what}>Outlines and measurement report <span className="font-normal text-ink-3">· STOW-RS</span></p>
              {said(sent.answer, undecided ? `Finish the review first: ${undecided} change${undecided === 1 ? "" : "s"} still to decide.` : "The segmentation (SEG) and the TID 1500 report (SR) of this scan, each lesion with its tracking identifier.")}
              {fhir.answer || fhir.busy ? said(fhir.answer, "Sending the accepted findings as FHIR.") : !sent.answer && !undecided && fhirServer ? <p className="mt-0.5 text-[12.5px] text-ink-3">{accepted ? `Your ${accepted} accepted finding${accepted === 1 ? "" : "s"} follow${accepted === 1 ? "s" : ""} as FHIR.` : "No finding is accepted, so no FHIR finding is sent."}</p> : null}
            </div>
            <button className="btn btn-primary h-8 px-3 text-[12.5px]" disabled={!connected || !here || Boolean(undecided) || sent.busy || fhir.busy} onClick={() => void sendAll()} title={undecided ? "After your review" : !here ? "The examination has to be on the archive first" : "Writes to the archive"}><Send size={13} aria-hidden />Send to PACS</button>
          </li>

          <li className={row} aria-label="Round trip">
            <Mark s={trip} />
            <div>
              <p className={what}>Round trip <span className="font-normal text-ink-3">· retrieved again and checked</span></p>
              {said(trip.answer, "Fetch the outlines and the report back from the archive and check them against this scan's record.")}
              {trip.answer?.checks?.length ? (
                <ul className="mt-1.5 space-y-1">
                  {trip.answer.checks.map((c) => (
                    <li key={c.name} className="flex gap-1.5 text-[12.5px] leading-snug text-ink-2">
                      {c.ok ? <Check size={13} className="mt-[2px] shrink-0 text-smaller" aria-label="Holds" /> : <CircleAlert size={13} className="mt-[2px] shrink-0 text-new" aria-label="Does not hold" />}
                      <span><span className="font-semibold text-ink">{c.name}.</span> {c.detail}</span>
                    </li>
                  ))}
                  {fhirBack.answer ? (
                    <li className="flex gap-1.5 text-[12.5px] leading-snug text-ink-2">
                      {fhirBack.answer.ok ? <Check size={13} className="mt-[2px] shrink-0 text-smaller" aria-label="Holds" /> : <CircleAlert size={13} className="mt-[2px] shrink-0 text-new" aria-label="Does not hold" />}
                      <span><span className="font-semibold text-ink">FHIR findings.</span> {fhirBack.answer.detail}</span>
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </div>
            <button className="btn h-8 px-2.5 text-[12.5px]" disabled={!connected || trip.busy} onClick={() => void verify()}>Verify</button>
          </li>
        </ol>

        <details className="mt-3 rounded-xl bg-black/25 px-4 py-2.5 ring-1 ring-edge" open={log.some((c) => c.status !== 200)}>
          <summary className="cursor-pointer text-[13px] text-ink-2">Server responses <span className="tnum text-ink-3">({log.length})</span></summary>
          {log.length ? (
            <ul className="tnum mt-2 space-y-0.5 font-mono text-[11.5px] leading-snug text-ink-2" aria-label="Server responses">
              {log.map((c, i) => (
                <li key={i} className="grid grid-cols-[58px_62px_38px_minmax(0,1fr)] gap-x-2">
                  <span className="text-ink-3">{c.at}</span><span>{c.service}</span>
                  <span className={c.status >= 200 && c.status < 300 ? "text-smaller" : "text-new"}>{c.status || "—"}</span>
                  <span className="min-w-0 break-words">{c.request}{c.ms ? <span className="text-ink-3"> · {c.ms} ms</span> : null}{c.note ? <span className="text-ink-3"> · {c.note}</span> : null}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1.5 text-[12.5px] text-ink-3">No request yet.</p>}
        </details>

        <p className="mt-3 text-[12px] leading-snug text-ink-3">Public, de-identified research scans only. The shared archive deletes uploads every night. The key stays on this app&apos;s server. No clinical PACS or viewer has loaded these objects.</p>
      </div>
    </div>
  );
}
