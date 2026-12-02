import Link from "next/link";
import { notFound } from "next/navigation";
import { CaseNav } from "@/components/case-nav";
import { Mark } from "@/components/mark";
import { CHANGE, Glyph } from "@/components/status";
import { compare, fmtMm, type Change } from "@/lib/domain/ledger";
import { CALL_WORDS, RANO, caseResponse, type Call } from "@/lib/domain/response";
import { followUpCase } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

const TONE: Record<Call, string> = {
  baseline: "text-ink-2 ring-edge", complete: "text-smaller ring-smaller/40 bg-smaller/10", partial: "text-smaller ring-smaller/40 bg-smaller/10",
  stable: "text-ink ring-edge-strong", progression: "text-new ring-new/45 bg-new/10", not_measurable: "text-ink-2 ring-edge",
};

export default async function ResponsePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await followUpCase(id);
  if (!c) notFound();
  const r = caseResponse(c);
  const targetIds = new Set(r.targets.map((t) => t.id));
  const first = (t: (typeof c.tracks)[number]) => c.scans.findIndex((s) => t.scans[s.tp]);
  const tracks = [...c.tracks].sort((a, b) => Number(targetIds.has(b.id)) - Number(targetIds.has(a.id)) || first(a) - first(b) || a.id - b.id);
  // How each lesion changed against the scan before, for the colour of its dot.
  const change: Record<string, Record<number, Change>> = {};
  c.scans.forEach((s, i) => {
    if (!i) return;
    change[s.tp] = Object.fromEntries(compare(c, c.scans[i - 1].tp, s.tp).map((row) => [row.id, row.change]));
  });

  // Sum-of-diameters chart.
  const W = 380, H = 200, L = 34, R = 30, T = 28, B = 30;
  // One like-for-like line: the targets still evaluable on the last scan, on every scan.
  const max = Math.max(...r.series, 1) * 1.12;
  const cut = r.targets.filter((x) => !r.evaluable.includes(x));
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(c.scans.length - 1, 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line70 = r.series[0] * (1 - RANO.responsePct / 100);

  // Lifelines chart.
  const RH = 22, LW = 760, LL = 64, LR = 24, LT = 30;
  const lx = (i: number) => LL + (i * (LW - LL - LR)) / Math.max(c.scans.length - 1, 1);
  const rad = (d: number) => Math.min(9.5, 2.2 + d * 0.26);
  const used = new Set<Change>(Object.values(change).flatMap((m) => Object.values(m)).filter((k) => k !== "not_seen" && k !== "resected"));

  return (
    <main className="mx-auto grid max-w-[1240px] gap-5 px-4 py-4 lg:px-8">
      <header className="glass flex flex-wrap items-center gap-x-5 gap-y-2 px-3.5 py-2">
        <Link href="/" className="flex items-center gap-2" aria-label="LesionLedger, home"><Mark size={22} /><span className="display text-[17px]">LesionLedger</span></Link>
        <span className="tnum text-[13.5px] font-semibold">{c.id}</span>
        <CaseNav id={c.id} at="/response" />
      </header>

      <section className="px-1">
        <h1 className="display max-w-[24ch] text-[34px] leading-[1.08] sm:text-[42px]">How this patient&apos;s disease has moved, scan by scan</h1>
        <p className="mt-3 max-w-[72ch] text-[15px] leading-relaxed text-ink-2">
          {c.primary} primary, {c.scans.length} scans, {c.tracks.length} lesion{c.tracks.length === 1 ? "" : "s"} followed. The call on each scan is the imaging part of RANO-BM, worked out from the ledger. It is not a response category: the full criteria also need the steroid dose, the clinical status, the non-target lesions and a confirming scan.
        </p>
      </section>

      <section aria-label="Call on each scan" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {r.scans.map((s) => {
          const meta = c.scans[s.index];
          return (
            <div key={s.index} className="glass flex flex-col gap-1.5 px-4 py-3">
              <p className="text-[12.5px] text-ink-3">Scan {s.index + 1}{meta.months_from_first != null && s.index ? `, month ${meta.months_from_first}` : ""}{meta.field_strength_t ? `, ${meta.field_strength_t} T` : ""}</p>
              <p><span className={`inline-block rounded-lg px-2 py-0.5 text-[14px] font-semibold ring-1 ${TONE[s.call]}`}>{CALL_WORDS[s.call]}</span></p>
              <p className="tnum text-[13.5px] text-ink-2">
                {r.targets.length ? <>Targets sum to <span className="font-semibold text-ink">{s.sum} mm</span>{s.vsFirstPct != null ? <span className="whitespace-nowrap"> ({s.vsFirstPct > 0 ? "+" : ""}{s.vsFirstPct}% from scan 1)</span> : null}</> : "No lesion of 10 mm or more at the first scan"}
              </p>
              {s.reasons.length ? <ul className="list-disc pl-4 text-[12.5px] leading-snug text-ink-2">{s.reasons.map((t) => <li key={t}>{t}</li>)}</ul> : null}
              {s.fresh.length ? <p className="text-[12.5px] text-new">First annotated here: {s.fresh.map((f) => `L${f}`).join(", ")}</p> : null}
              {s.equivocal.length ? <p className="text-[12.5px] text-larger">First annotated here, under 5 mm: {s.equivocal.map((f) => `L${f}`).join(", ")}</p> : null}
              {s.back.length ? <p className="text-[12.5px] text-back">Back after a scan without it: {s.back.map((f) => `L${f}`).join(", ")}</p> : null}
              {meta.radiation_before && s.index ? <p className="text-[12px] text-ink-3">Radiation was given before this scan.</p> : null}
            </div>
          );
        })}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
        <section className="glass px-4 py-3.5" aria-label="Sum of target diameters">
          <h2 className="text-[16px] font-semibold">Sum of target diameters</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {r.targets.length ? <>Targets, chosen at scan 1: {r.targets.map((t) => `L${t.id} (${fmtMm(t.d[0]!)}${cut.includes(t) ? ", resected" : ""})`).join(", ")}.{cut.length ? ` The line follows the ${r.evaluable.length} not resected: a sum that falls because a lesion was cut out is not a response.` : ""}</> : "Nothing measured 10 mm or more at scan 1, so there is no sum to follow."}
          </p>
          {r.targets.length ? (
            <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`Sum of target diameters on each scan: ${r.series.map((v) => `${v} mm`).join(", ")}`}>
              <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="rgb(190 208 255 / 0.25)" />
              <line x1={L} x2={W - R} y1={y(line70)} y2={y(line70)} stroke="#37c6c0" strokeDasharray="4 4" strokeWidth="1" opacity="0.7" />
              <text x={W - R} y={y(line70) - 5} textAnchor="end" fontSize="11" fill="#a5aec4">30% below scan 1</text>
              <path d={r.series.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join("")} fill="none" stroke="#a9c8ff" strokeWidth="2" />
              {r.scans.map((s, i) => (
                <g key={i}>
                  <circle cx={x(i)} cy={y(r.series[i])} r="4.5" fill="#04060b" stroke="#a9c8ff" strokeWidth="2" />
                  <text x={x(i)} y={y(r.series[i]) - 10} textAnchor="middle" fontSize="12" fontWeight="600" fill="#e9edf6">{r.series[i]} mm</text>
                  <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11.5" fill="#a5aec4">Scan {i + 1}</text>
                </g>
              ))}
            </svg>
          ) : null}
          <p className="mt-2 text-[12.5px] leading-snug text-ink-2">Each call describes that scan alone: an earlier progression is not carried forward. Enlargement after radiosurgery can be treatment effect.</p>
          <details className="mt-2 text-[12px] leading-snug text-ink-3">
            <summary className="cursor-pointer list-none text-ink-2 hover:text-ink"><span aria-hidden>› </span>The rules behind each call</summary>
            <p className="mt-1.5 max-w-[100ch]">Targets are up to {RANO.maxTargets} lesions of at least {RANO.measurableMm} mm at scan 1. Partial response at {RANO.responsePct}% below scan 1. Progression at {RANO.progressionPct}% above the smallest sum with one target up by {RANO.progressionAbsMm} mm or more, or a lesion of {RANO.equivocalMm} mm or more annotated for the first time. A first-time lesion under {RANO.equivocalMm} mm is equivocal until a later scan confirms it. A target that is not annotated counts as 0 mm, unless a resection cavity sits where it was: a resected target is left out of the sum from then on, on every scan it is compared with.</p>
          </details>
        </section>

        <section className="glass overflow-hidden px-4 py-3.5" aria-label="Every lesion across every scan">
          <h2 className="text-[16px] font-semibold">Every lesion, across every scan</h2>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-2">
            {(["new", "reappeared", "larger", "stable", "smaller"] as Change[]).filter((k) => used.has(k)).map((k) => <li key={k} className="inline-flex items-center gap-1.5"><Glyph change={k} size={12} />{CHANGE[k].word}</li>)}
            <li className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="4" fill="none" stroke="#a9c8ff" strokeWidth="1.6" /></svg>First scan</li>
          </ul>
          <div className="scroll mt-1 overflow-x-auto">
            <svg viewBox={`0 0 ${LW} ${LT + tracks.length * RH + 8}`} className="w-full min-w-[520px]" role="img" aria-label="One row per lesion and one column per scan. A dot is drawn where the lesion is annotated, sized by its diameter.">
              {c.scans.map((s, i) => <text key={s.tp} x={lx(i)} y={16} textAnchor="middle" fontSize="12" fill="#a5aec4">Scan {i + 1}</text>)}
              {tracks.map((t, row) => {
                const cy = LT + row * RH + RH / 2;
                const at = c.scans.map((s, i) => (t.scans[s.tp] ? i : -1)).filter((i) => i >= 0);
                return (
                  <g key={t.id}>
                    <text x={8} y={cy + 4} fontSize="12" fontWeight={targetIds.has(t.id) ? 700 : 400} fill={targetIds.has(t.id) ? "#e9edf6" : "#a5aec4"}>L{t.id}{targetIds.has(t.id) ? " ·T" : ""}</text>
                    <line x1={lx(0)} x2={lx(c.scans.length - 1)} y1={cy} y2={cy} stroke="rgb(190 208 255 / 0.08)" />
                    {at.slice(1).map((i, k) => <line key={i} x1={lx(at[k])} x2={lx(i)} y1={cy} y2={cy} stroke="rgb(190 208 255 / 0.45)" strokeWidth="1.4" strokeDasharray={i - at[k] > 1 ? "3 4" : undefined} />)}
                    {at.map((i) => {
                      const e = t.scans[c.scans[i].tp];
                      const k = i ? change[c.scans[i].tp]?.[t.id] : undefined;
                      const hex = k ? CHANGE[k].hex : "#a9c8ff";
                      return <circle key={i} cx={lx(i)} cy={cy} r={rad(e.diameter_mm)} fill={i ? hex : "#04060b"} stroke={hex} strokeWidth="1.6"><title>{`L${t.id}, scan ${i + 1}: ${fmtMm(e.diameter_mm)}${k ? `, ${CHANGE[k].word.toLowerCase()}` : ""}`}</title></circle>;
                    })}
                  </g>
                );
              })}
            </svg>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">T marks a target lesion. A dashed line spans a scan on which the lesion was not annotated.</p>
        </section>
      </div>
      <p className="px-1 text-[11.5px] text-ink-3">Research prototype, not a medical device. Scans and outlines: UCSD-BMETS-Longitudinal (The Cancer Imaging Archive, CC BY 4.0).</p>
    </main>
  );
}
