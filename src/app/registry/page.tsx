import { lookbackEvidence } from "@/lib/server/evidence";
import { AppNav } from "@/components/app-nav";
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
      <AppNav at="/registry" />

      {!r ? (
        <p className="glass px-4 py-3 text-[14px] text-ink-2">The registry is not built yet. Run scripts/registry.py and copy its output to docs/registry.json.</p>
      ) : (
        <>
          <section className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-end">
            <div>
              <h1 className="display max-w-[20ch] text-[38px] leading-[1.05] sm:text-[52px]">{n(r.totals.lesions)} lesions, each with one line through time</h1>
              <p className="mt-4 max-w-[66ch] text-[15.5px] leading-relaxed text-ink-2">
                Every annotated brain metastasis of {n(r.totals.patients)} patients and {n(r.totals.scans)} scans, followed from scan to scan: {n(r.totals.lesion_measurements)} measurements that belong to a named lesion.
              </p>
              <p className="mt-3 max-w-[66ch] text-[14px] leading-relaxed text-ink-2">
                <span className="font-semibold text-back">{n(r.backLesions)} times</span>, in {r.backPatients} of the {r.withThree} patients with three or more scans, a lesion was annotated again after a scan without it. Against the previous scan alone, each would read as new.{sizes ? ` ${sizes.backAtLeastSmall} measured ${sizes.smallMm} mm or more; ${sizes.backLarger} came back larger than ever.` : ""}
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
            Built from the expert annotation files of {r.collection}, CC BY 4.0. A lesion is one connected region of the annotation; {n(r.under5)} of the {n(r.totals.lesions)} never reach 5 mm. Lesions are joined across scans when their annotations overlap within {r.linkMm} mm, a rule not checked against a radiologist. A lesion that returns is a pattern in annotations, not a missed lesion. Research prototype, not a medical device.
          </p>
        </>
      )}
    </main>
  );
}
