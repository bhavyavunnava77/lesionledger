"use client";

import { useEffect, useState } from "react";
import type { AwsStatus } from "@/lib/server/aws";

// What is on AWS at this moment, asked when the page opens: the SageMaker jobs that
// completed and what the private S3 bucket holds. On a copy with no AWS sign-in it says so,
// and the cards below remain the record written when the jobs ran.

type Answer = AwsStatus & { sendsCorrections?: boolean };

const HOLDS: Record<string, string> = {
  aurora: "The demo scans as the models receive them, AURORA's code and its output",
  nnunet_met: "nnU-Net's code and its output",
  retrain: "Training code, curated label sets and the fine-tune's output",
  corrections: "Readers' corrected outlines, waiting for the monthly review",
};
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function AwsLive() {
  const [a, setA] = useState<Answer | null>(null);
  useEffect(() => {
    let dead = false;
    fetch("/api/aws").then((r) => r.json()).then((j: Answer) => { if (!dead) setA(j); }).catch(() => { if (!dead) setA({ connected: false, why: "The request did not go through." }); });
    return () => { dead = true; };
  }, []);

  return (
    <section className="glass px-5 py-4" aria-label="On AWS now">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[13px] font-medium text-ink-3">On AWS now</h2>
        {a === null ? <span className="text-[12.5px] text-ink-3" role="status">Asking SageMaker and S3.</span>
          : a.connected ? <span className="tnum rounded-md bg-smaller/10 px-2 py-0.5 text-[12px] font-semibold text-smaller ring-1 ring-smaller/35" role="status">Read from SageMaker and S3 at {clock(a.checked)}</span>
          : <span className="rounded-md bg-black/40 px-2 py-0.5 text-[12px] font-semibold text-ink-2 ring-1 ring-edge" role="status">Not connected</span>}
      </div>

      {a === null ? null : !a.connected ? (
        <p className="mt-2 max-w-[80ch] text-[14px] leading-snug text-ink-2">{a.why} The cards below are the records written when the jobs ran; they do not depend on this connection.</p>
      ) : (
        <div className="mt-3 grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div>
            <h3 className="text-[14px]">SageMaker jobs that completed <span className="tnum text-ink-3">({a.jobs.length})</span></h3>
            <ul className="mt-2 space-y-2">
              {a.jobs.map((j) => (
                <li key={j.name} className="rounded-xl bg-black/30 px-3 py-2 ring-1 ring-edge">
                  <p className="text-[14px] leading-snug">{j.what}</p>
                  <p className="tnum mt-0.5 text-[12.5px] text-ink-2">
                    {when(j.started)}{j.machine ? `, one ${j.machine}` : ""}{j.billableSeconds ? `, ${Math.max(1, Math.round(j.billableSeconds / 60))} billed minutes` : ""}
                  </p>
                  <p className="tnum mt-0.5 break-all text-[11.5px] text-ink-3">{j.name}{j.output ? ` → ${j.output}` : ""}</p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12.5px] leading-snug text-ink-3">
              {a.running ? `${a.running} job${a.running === 1 ? " is" : "s are"} running now. ` : "Nothing is running now. "}
              {Object.keys(a.others).length ? `${Object.entries(a.others).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(" and ")}: when GPU capacity was short, one job was queued per machine type and the rest were stopped; early attempts that failed were fixed and run again. ` : ""}
              Each job is one GPU machine that starts, runs and shuts down. No server is left on.
            </p>
          </div>
          <div>
            <h3 className="text-[14px]">Private S3 bucket <span className="tnum text-ink-3">({a.region})</span></h3>
            <ul className="mt-2 divide-y divide-edge rounded-xl bg-black/30 ring-1 ring-edge">
              {[...a.store, ...(a.store.some((s) => s.prefix === "corrections") ? [] : [{ prefix: "corrections", objects: 0, bytes: 0 }])].map((s) => (
                <li key={s.prefix} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="tnum block text-[13.5px] font-semibold">{s.prefix}/</span>
                    <span className="block text-[12.5px] leading-snug text-ink-2">{HOLDS[s.prefix] ?? "Other files"}</span>
                  </span>
                  <span className="tnum self-center whitespace-nowrap text-right text-[12.5px] text-ink-2">{s.objects ? `${s.objects} files, ${size(s.bytes)}` : "empty"}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12.5px] leading-snug text-ink-3" data-corrections={a.corrections.records}>
              {a.corrections.records
                ? `${a.corrections.records} correction${a.corrections.records === 1 ? "" : "s"} from ${a.corrections.readers} reader${a.corrections.readers === 1 ? "" : "s"} in the bucket, for the next monthly review. `
                : "No reader's correction is in the bucket yet: no radiologist has saved one. "}
              {a.sendsCorrections ? "This copy sends each correction saved in the trainer to the bucket." : "This copy keeps saved corrections on its own computer and does not send them."}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
