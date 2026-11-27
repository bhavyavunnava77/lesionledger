"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Send, X } from "lucide-react";
import type { Case } from "@/lib/domain/types";
import type { Decision } from "@/lib/domain/draft";
import type { Row } from "@/lib/domain/ledger";
import type { Lookback } from "@/lib/domain/lookback";
import { accepted, fhirBundle, reviewRecord } from "@/lib/domain/exports";
import { scanOf, type Standards } from "@/lib/domain/standards";

// What leaves the workstation for other systems: the findings the reader accepted, the
// reader's decisions on each outline, and the standard files for the current scan.

type Props = {
  c: Case; standards: Standards | null; prior: string; current: string; rows: Row[];
  decisions: Record<number, Decision>; lookbacks: Record<number, Lookback>; draft: string; draftComplete: boolean; outlineSource: string; onClose: () => void;
};

function save(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

export function ExportDialog({ c, standards, prior, current, rows, decisions, lookbacks, draft, draftComplete, outlineSource, onClose }: Props) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [sent, setSent] = useState<Record<string, string>>({});
  const scan = scanOf(standards, current);
  const good = useMemo(() => accepted(rows, decisions), [rows, decisions]);
  const decided = rows.filter((r) => decisions[r.id]).length;
  const base = `${c.id}_scan${Number(current)}`;

  useEffect(() => {
    let live = true;
    fetch("/api/siim").then((r) => r.json()).then((d) => { if (live) setConnected(Boolean(d.connected)); }).catch(() => { if (live) setConnected(false); });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => { live = false; window.removeEventListener("keydown", esc); };
  }, [onClose]);

  const input = () => ({ c, standards: standards!, prior, current, rows, decisions, lookbacks, outlineSource, at: new Date().toISOString() });
  const bundle = () => fhirBundle({ ...input(), draft: draftComplete ? draft : null });
  const post = async (key: string, body: unknown) => {
    setSent((s) => ({ ...s, [key]: "Sending" }));
    try {
      const r = await fetch("/api/siim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
      setSent((s) => ({ ...s, [key]: r.ok ? `Sent. ${r.detail}` : `Not sent (${r.status || "no connection"}). ${r.detail}` }));
    } catch {
      setSent((s) => ({ ...s, [key]: "Not sent. The request did not reach this app's server." }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Export" onClick={onClose}>
      <div className="glass scroll max-h-[92dvh] w-full max-w-[640px] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="display text-[20px]">Export scan {Number(current)}</h2>
            <p className="mt-1 text-[13px] text-ink-2">Everything here is built from what is on this screen. Nothing is marked final: the reader is not signed in and the report is not signed.</p>
          </div>
          <button className="btn btn-quiet h-8 w-8 p-0" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>

        {!standards || !scan ? (
          <p className="mt-4 rounded-xl bg-black/35 p-3 text-[13.5px] text-ink-2 ring-1 ring-edge">The standard files for this patient are not built yet. Run scripts/export_standards.py, then scripts/read_standards.py.</p>
        ) : (
          <div className="mt-4 grid gap-3">
            <section className="rounded-xl bg-black/30 p-3.5 ring-1 ring-edge">
              <h3 className="text-[14.5px] font-semibold">Accepted findings, as FHIR</h3>
              <p className="mt-1 text-[13px] leading-snug text-ink-2">
                {good.length
                  ? <>{good.length} finding{good.length === 1 ? "" : "s"} you accepted ({good.map((r) => r.label).join(", ")}). Each carries its lesion&apos;s tracking identifier, and names the outline&apos;s source, the software and the reader separately.{draftComplete ? " The draft impression is included." : " The draft is left out until it accounts for every change."}</>
                  : "No finding is accepted yet. Mark a lesion Confirmed in the ledger and it appears here."}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button className="btn" disabled={!good.length} onClick={() => save(`${base}_findings.fhir.json`, bundle())}><Download size={14} aria-hidden />Download bundle</button>
                <button className="btn" disabled={!good.length || !connected} onClick={() => post("fhir", { kind: "fhir", bundle: bundle() })}><Send size={14} aria-hidden />Send to the hackathon server</button>
              </div>
              {sent.fhir ? <p role="status" className="mt-2 text-[12.5px] text-ink-2">{sent.fhir}</p> : null}
            </section>

            <section className="rounded-xl bg-black/30 p-3.5 ring-1 ring-edge">
              <h3 className="text-[14.5px] font-semibold">Outlines and measurements, as DICOM</h3>
              <p className="mt-1 text-[13px] leading-snug text-ink-2">
                {scan.sr && scan.seg
                  ? <>{scan.seg.segments} outlined lesion{scan.seg.segments === 1 ? "" : "s"} as a segmentation, and a measurement report in which each lesion keeps the same tracking identifier on every scan.</>
                  : "No lesion is annotated on this scan, so there is no outline or measurement file for it."}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {scan.seg ? <a className="btn" href={`/data/${scan.seg.file}`} download={`${base}_seg.dcm`}><Download size={14} aria-hidden />Outlines ({kb(scan.seg.bytes)})</a> : null}
                {scan.sr ? <a className="btn" href={`/data/${scan.sr.file}`} download={`${base}_sr.dcm`}><Download size={14} aria-hidden />Measurement report ({kb(scan.sr.bytes)})</a> : null}
                <button className="btn" disabled={!connected} onClick={() => post("dicom", { kind: "dicom", patient: c.id, tp: current })}><Send size={14} aria-hidden />Send scan ({scan.mr.images} images)</button>
                <Link className="btn btn-quiet" href={`/case/${c.id}/standards`}>See what is inside</Link>
              </div>
              {sent.dicom ? <p role="status" className="mt-2 text-[12.5px] text-ink-2">{sent.dicom}</p> : null}
            </section>

            <section className="rounded-xl bg-black/30 p-3.5 ring-1 ring-edge">
              <h3 className="text-[14.5px] font-semibold">Your decisions on the outlines</h3>
              <p className="mt-1 text-[13px] leading-snug text-ink-2">
                {decided ? `${decided} decision${decided === 1 ? "" : "s"}: where you agreed with an outline, where you did not, and what you marked on a look back.` : "No decisions yet."} A record for whoever maintains the source of the outlines. It does not change any model.
              </p>
              <div className="mt-2.5"><button className="btn" disabled={!decided} onClick={() => save(`${base}_review.json`, reviewRecord(input()))}><Download size={14} aria-hidden />Download review record</button></div>
            </section>

            <p className="text-[12px] leading-snug text-ink-3">
              {connected == null ? "Checking for a hackathon server key." : connected
                ? "A hackathon server key is on this computer. Sending writes to a shared server that is wiped every night."
                : "Sending is off: there is no hackathon server key on this computer. Sending has not been tried against the real server yet."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
