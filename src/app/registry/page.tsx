import { lookbackEvidence } from "@/lib/server/evidence";
import Link from "next/link";
import { Mark } from "@/components/mark";
import { AskRegistry } from "@/components/ask-registry";
import { RegistryWall } from "@/components/registry-wall";
import { aiProvider } from "@/lib/server/ai";
import { CALL_WORDS, type Call } from "@/lib/domain/response";
import { caseIndex } from "@/lib/server/cases";
import { registry } from "@/lib/server/registry";

export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-US");
const CALL_HEX: Record<Call, string> = { progression: "#ff6b57", stable: "#8f99ae", partial: "#37c6c0", complete: "#2a8f8b", not_measurable: "#5d6780", baseline: "#5d6780" };
const ORDER: Call[] = ["progression", "stable", "partial", "complete", "not_measurable"];

export default async function RegistryPage() {
  const index = await caseIndex();
  const r = await registry(index.ucsd.map((x) => x.id));
  const sizes = (await lookbackEvidence())?.sizes ?? null;
  return (
    <main className="mx-auto grid max-w-[1500px] gap-6 px-4 py-5 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
        <nav className="flex gap-4 text-[13.5px] text-ink-2"><Link href="/cases" className="hover:text-ink">Cases</Link><Link href="/registry" aria-current="page" className="font-semibold text-ink">Registry</Link><Link href="/models" className="hover:text-ink">Models</Link><Link href="/tissue" className="hover:text-ink">Tissue</Link></nav>
      </header>

      {!r ? (
        <p className="glass px-4 py-3 text-[14px] text-ink-2">The registry is not built yet. Run scripts/registry.py and copy its output to docs/registry.json.</p>
      ) : (
        <>
          <section className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-end">
            <div>
              <h1 className="display max-w-[20ch] text-[38px] leading-[1.05] sm:text-[52px]">{n(r.totals.lesions)} lesions, each with one line through time</h1>
              <p className="mt-4 max-w-[66ch] text-[15.5px] leading-relaxed text-ink-2">
                Every annotated brain metastasis in a public collection of {n(r.totals.patients)} patients and {n(r.totals.scans)} scans, given an identity and followed from scan to scan. That makes {n(r.totals.lesion_measurements)} measurements that belong to a named lesion, not to a report.
              </p>
              <p className="mt-3 max-w-[66ch] text-[14px] leading-relaxed text-ink-2">
                <span className="font-semibold text-back">{n(r.backLesions)} times</span>, in {r.backPatients} of the {r.withThree} patients with three or more scans, a lesion was annotated again after a scan without it. Compared with the previous scan alone, each of those would read as new.{sizes ? ` ${sizes.backAtLeastSmall} of them measured ${sizes.smallMm} mm or more, and ${sizes.backLarger} came back larger than they had ever been (${sizes.backLargerPatients} patients). ${sizes.backAfterRadiation} followed radiation, where a lesion that grows back can be recurrence or treatment effect.` : ""}
              </p>
            </div>
            <div className="glass px-4 py-3.5">
              <h2 className="text-[14.5px] font-semibold">Where each patient stood at the last scan</h2>
              <p className="mt-0.5 text-[12.5px] text-ink-2">The imaging part of RANO-BM, from the ledger. Not a response category.</p>
              <ul className="mt-3 grid gap-1.5">
                {ORDER.map((k) => {
                  const v = r.calls[k], w = (v / r.totals.patients) * 100;
                  return (
                    <li key={k} className="grid grid-cols-[150px_minmax(0,1fr)_44px] items-center gap-2 text-[13px]">
                      <span className="text-ink-2">{CALL_WORDS[k]}</span>
                      <span className="h-3.5 rounded-sm bg-black/40"><span className="block h-full rounded-sm" style={{ width: `${w}%`, background: CALL_HEX[k] }} /></span>
                      <span className="tnum text-right font-semibold">{v}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          <AskRegistry connected={aiProvider() !== "none"} />
          <RegistryWall patients={r.patients} />

          <p className="max-w-[92ch] text-[12px] leading-snug text-ink-3">
            Built from the expert annotation files of {r.collection}, CC BY 4.0, with no images. A lesion here is one connected region of the annotation: {n(r.under5)} of the {n(r.totals.lesions)} never reach 5 mm, and {r.heavyPatients} patients with more than 50 lesions hold {n(r.heavyLesions)} of them (the median patient has {r.medianPerPatient}). Lesions are joined across scans when their annotations overlap after growing by {r.linkMm} mm; that rule has not been checked against a radiologist. A lesion that returns is a pattern in annotations, not a missed lesion: it can respond to treatment, stop being annotated and recur. Scans of {r.patients.filter((p) => p.loaded).length} patients are on this computer and open in the workstation. Research prototype, not a medical device.
          </p>
        </>
      )}
    </main>
  );
}
