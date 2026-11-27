import Link from "next/link";
import { HomeBrain } from "@/components/home-brain";
import { Mark } from "@/components/mark";
import { compare } from "@/lib/domain/ledger";
import { caseIndex, followUpCase } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

function Trend({ values }: { values: number[] }) {
  const max = Math.max(...values, 0.001), W = 64, H = 22;
  const x = (i: number) => 3 + (i * (W - 6)) / Math.max(values.length - 1, 1), y = (v: number) => H - 3 - (Math.sqrt(v) / Math.sqrt(max)) * (H - 6);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Total lesion volume on each scan: ${values.map((v) => `${v} mL`).join(", ")}`}>
      <path d={values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join("")} fill="none" stroke="#a9c8ff" strokeWidth="1.4" />
      {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="1.8" fill="#04060b" stroke="#a9c8ff" strokeWidth="1.1" />)}
    </svg>
  );
}

export default async function Home() {
  const index = await caseIndex();
  const lead = (await followUpCase("BMETS0105")) ?? (index.ucsd[0] ? await followUpCase(index.ucsd[0].id) : null);
  const leadPair = lead ? { prior: lead.scans[0].tp, current: lead.scans[1].tp } : null;
  const leadRows = lead && leadPair ? compare(lead, leadPair.prior, leadPair.current) : [];
  const smaller = leadRows.filter((r) => ["smaller", "not_seen", "resected"].includes(r.change)).length;
  const fresh = leadRows.filter((r) => r.change === "new").length;
  return (
    <main className="mx-auto grid min-h-dvh max-w-[1500px] gap-6 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-10 lg:px-10">
      <div>
        <p className="flex items-center gap-2"><Mark size={26} /><span className="display text-[19px]">LesionLedger</span></p>
        <h1 className="display mt-8 max-w-[15ch] text-[44px] leading-[1.02] sm:text-[60px]">Before you sign, which lesion tells a different story?</h1>
        <p className="mt-5 max-w-[56ch] text-[16.5px] leading-relaxed text-ink-2">
          A brain MRI with many metastases can be better overall and still hide one lesion that is new. LesionLedger lines up two scans, follows every lesion between them, and checks that the draft report accounts for each one that is new or larger.
        </p>

        <h2 className="mt-9 text-[13px] font-medium text-ink-3">Follow-up cases</h2>
        {index.ucsd.length ? (
          <ul className="glass mt-2 divide-y divide-edge overflow-hidden">
            {index.ucsd.map((x) => (
              <li key={x.id}>
                <Link href={`/case/${x.id}`} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 px-4 py-2.5 hover:bg-glass-2">
                  <span className="min-w-0">
                    <span className="tnum block text-[14.5px] font-semibold">{x.id}</span>
                    <span className="block truncate text-[12.5px] text-ink-3">{x.primary} primary, {x.scans} scans, {x.tracks} lesion{x.tracks === 1 ? "" : "s"} followed</span>
                  </span>
                  <span className="tnum hidden text-[12.5px] text-ink-3 sm:block">{x.fields.map((f) => (f == null ? "?" : f)).join(" / ")} T</span>
                  <Trend values={x.total_ml} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="glass mt-2 px-4 py-3 text-[13.5px] text-ink-2">No cases are built yet. Run scripts/build_cases.py after downloading the data (docs/DATA_CHECK.md).</p>
        )}

        {index.yale.length ? (
          <>
            <h2 className="mt-6 text-[13px] font-medium text-ink-3">Resected lesions with their tissue slides</h2>
            <ul className="mt-2 flex flex-wrap gap-2">
              {index.yale.map((x) => (
                <li key={x.id}><Link href={`/tissue/${x.id}`} className="btn h-auto flex-col items-start gap-0 py-1.5 text-left"><span className="text-[13px] first-letter:uppercase">{x.location}</span><span className="text-[11.5px] font-normal text-ink-3">{x.histology}, {x.size_cm_sheet} cm</span></Link></li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="mt-8 max-w-[70ch] text-[11.5px] leading-snug text-ink-3">
          Research prototype for the RSNA 2026 Vibe Coding Hackathon. Not a medical device. All scans, outlines and slides are public, de-identified research data from The Cancer Imaging Archive (UCSD-BMETS-Longitudinal and Brain-Mets-Lung-MRI-Path-Segs, both CC BY 4.0).
        </p>
      </div>

      {lead && leadPair ? (
        <div className="relative h-[420px] lg:h-[min(78dvh,760px)]">
          <HomeBrain c={lead} prior={leadPair.prior} current={leadPair.current} />
          <div className="glass pointer-events-none absolute bottom-4 left-4 max-w-[330px] px-3.5 py-2.5 text-[13px] leading-snug">
            <p className="font-semibold">{lead.id}, scan 1 to scan 2</p>
            <p className="mt-0.5 text-ink-2">{smaller} lesions smaller or gone. <span className="font-semibold text-new">{fresh} new</span>, ringed in red. A report can say the first and miss the second.</p>
          </div>
        </div>
      ) : null}
    </main>
  );
}
