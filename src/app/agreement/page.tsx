"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Mark } from "@/components/mark";
import { compareRecords, parseRecord, type ReviewRecord } from "@/lib/domain/agreement";
import type { Decision } from "@/lib/domain/draft";
import { fmtMm } from "@/lib/domain/ledger";
import { fmtSeconds } from "@/lib/domain/timing";
import { CHANGE } from "@/components/status";

// Two readers' review records for the same scans, side by side. The files are read in this
// browser and go nowhere: nothing is uploaded and nothing is kept after the page closes.

const WORD: Record<Decision, string> = {
  confirmed: "Real, as outlined", limited: "Real, comparison limited", seen_before: "Real, seen on an earlier scan", same_as_prior: "Real, not new",
  uncertain: "Unsure", not_a_lesion: "Not a lesion",
};
type Slot = { name: string; record: ReviewRecord } | { name: string; why: string } | null;

function Picker({ which, slot, onLoad }: { which: "A" | "B"; slot: Slot; onLoad: (s: Slot) => void }) {
  const read = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = parseRecord(JSON.parse(await file.text()));
      onLoad(parsed.ok ? { name: file.name, record: parsed.record } : { name: file.name, why: parsed.why });
    } catch { onLoad({ name: file.name, why: "This file is not JSON." }); }
  };
  const r = slot && "record" in slot ? slot.record : null;
  return (
    <section className="glass px-4 py-4" aria-label={`Reader ${which}`}>
      <h2 className="text-[16px] font-semibold">Reader {which}</h2>
      <label className="mt-2 block text-[13px] text-ink-2">Review record (.json)
        <input type="file" accept="application/json,.json" aria-label={`Review record of reader ${which}`} onChange={(e) => read(e.target.files?.[0])}
          className="mt-1.5 block w-full text-[13px] text-ink-2 file:mr-3 file:rounded-lg file:border-0 file:bg-ice/15 file:px-3 file:py-1.5 file:text-[13px] file:font-semibold file:text-ice-ink" />
      </label>
      {slot && "why" in slot ? <p role="alert" className="mt-2 text-[13px] text-new">{slot.name}: {slot.why}</p> : null}
      {r ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13.5px]">
          <dt className="text-ink-3">Reader</dt><dd>{r.reader}</dd>
          <dt className="text-ink-3">Scans</dt><dd>{r.patient}, scan {r.prior_scan} to scan {r.current_scan}</dd>
          <dt className="text-ink-3">Outlines</dt><dd>{r.outline_source}{r.outline_model ? ` (${r.outline_model.model} ${r.outline_model.version})` : ""}</dd>
          <dt className="text-ink-3">Decisions</dt><dd>{r.items.length}</dd>
          <dt className="text-ink-3">Reading time</dt><dd>{r.reading_time ? fmtSeconds(r.reading_time.active_seconds) : "not recorded"}</dd>
        </dl>
      ) : null}
    </section>
  );
}

export default function AgreementPage() {
  const [a, setA] = useState<Slot>(null);
  const [b, setB] = useState<Slot>(null);
  const ra = a && "record" in a ? a.record : null, rb = b && "record" in b ? b.record : null;
  const cmp = useMemo(() => (ra && rb ? compareRecords(ra, rb) : null), [ra, rb]);
  const cell = (i: ReviewRecord["items"][number] | null) => (i ? <>{WORD[i.decision]}{i.active_seconds != null ? <span className="tnum block text-[12px] text-ink-3">{fmtSeconds(i.active_seconds)}</span> : null}</> : <span className="text-ink-3">No decision</span>);

  return (
    <main className="mx-auto grid max-w-[1180px] gap-6 px-4 py-5 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
        <nav className="flex gap-4 text-[13.5px] text-ink-2"><Link href="/cases" className="hover:text-ink">Cases</Link><Link href="/registry" className="hover:text-ink">Registry</Link><Link href="/models" className="hover:text-ink">Models</Link><Link href="/agreement" aria-current="page" className="font-semibold text-ink">Two readers</Link><Link href="/reader" className="hover:text-ink">My summary</Link><Link href="/study" className="hover:text-ink">Study</Link></nav>
      </header>

      <section>
        <h1 className="display max-w-[18ch] text-[38px] leading-[1.05] sm:text-[48px]">Two readers, the same scans</h1>
        <p className="mt-4 max-w-[68ch] text-[15.5px] leading-relaxed text-ink-2">
          Each reader reads the same pair of scans, then chooses Export and downloads their review record. Load the two records here to see where the readers differ and how long each took. The files are read in this browser. Nothing is uploaded.
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Picker which="A" slot={a} onLoad={setA} />
        <Picker which="B" slot={b} onLoad={setB} />
      </div>

      {!cmp ? (
        <p className="glass px-4 py-3 text-[14px] text-ink-2" role="status">Load both records to compare them.</p>
      ) : !cmp.sameScans ? (
        <p className="glass px-4 py-3 text-[14px] text-new" role="alert">These two records are for different scans, so nothing is compared.</p>
      ) : (
        <>
          <section className="glass px-4 py-4" aria-label="Summary">
            <p className="text-[20px] leading-snug" role="status">
              {cmp.both ? <>The same answer on <span className="tnum font-semibold">{cmp.same} of {cmp.both}</span> lesions that both readers decided.</> : "The two readers did not decide on any of the same lesions."}
            </p>
            <ul className="mt-2 space-y-1 text-[14px] text-ink-2">
              {cmp.onlyA || cmp.onlyB ? <li>Decided by one reader only: {cmp.onlyA} by reader A, {cmp.onlyB} by reader B.</li> : null}
              <li>{cmp.kappa != null ? <>Kappa <span className="tnum font-semibold text-ink">{cmp.kappa.toFixed(2)}</span>. </> : null}{cmp.kappaNote}</li>
              {ra?.reading_time && rb?.reading_time ? <li>Reading time: reader A {fmtSeconds(ra.reading_time.active_seconds)}, reader B {fmtSeconds(rb.reading_time.active_seconds)}. {ra.reading_time.rule}</li> : null}
              {!cmp.sameOutlines ? <li className="text-larger">The two readers were shown outlines from different sources or model versions. Their answers are not about the same outlines.</li> : null}
            </ul>
          </section>

          <section className="glass overflow-x-auto" aria-label="Lesion by lesion">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead className="text-[12.5px] text-ink-3">
                <tr><th className="px-4 py-2.5 font-medium">Lesion</th><th className="px-3 py-2.5 font-medium">Ledger</th><th className="px-3 py-2.5 font-medium">Reader A</th><th className="px-3 py-2.5 font-medium">Reader B</th><th className="px-4 py-2.5 font-medium">Same answer</th></tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {cmp.rows.map((r) => (
                  <tr key={r.lesion} className={r.same === false ? "bg-new/10" : undefined}>
                    <td className="px-4 py-2.5"><span className="tnum font-semibold">{r.lesion}</span><span className="block text-[12px] text-ink-3">image {r.image}</span></td>
                    <td className="px-3 py-2.5"><span className={CHANGE[r.change as keyof typeof CHANGE]?.text}>{CHANGE[r.change as keyof typeof CHANGE]?.word ?? r.change}</span><span className="tnum block text-[12px] text-ink-3">{fmtMm(r.diameter_mm)}</span></td>
                    <td className="px-3 py-2.5">{cell(r.a)}</td>
                    <td className="px-3 py-2.5">{cell(r.b)}</td>
                    <td className="px-4 py-2.5">{r.same == null ? <span className="text-ink-3">One reader only</span> : r.same ? "Yes" : <span className="font-semibold text-new">No</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      <p className="max-w-[80ch] text-[12.5px] leading-relaxed text-ink-3">
        Agreement between two readers is not accuracy. Both readers saw the same outlines, which tends to pull their answers together. Reading time is time active on the page with those scans open. A research prototype on public, de-identified data; not a medical device.
      </p>
    </main>
  );
}
