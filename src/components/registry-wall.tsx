"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { RULES, type Change } from "@/lib/domain/ledger";
import { CALL_WORDS } from "@/lib/domain/response";
import type { RegistryPatient } from "@/lib/server/registry";
import { CHANGE, Glyph } from "./status";

// The wall: one card per patient, one line per lesion, one column per scan.
// A dot is drawn where the lesion is annotated, sized by its diameter and coloured by
// what it did since the scan before.

const MAX_ROWS = 26;

function changeAt(d: (number | null)[], i: number): Change | null {
  const now = d[i];
  if (now == null || i === 0) return null;
  const before = d[i - 1];
  if (before == null) return d.slice(0, i - 1).some((v) => v != null) ? "reappeared" : "new";
  const pct = ((now - before) / before) * 100, abs = Math.abs(now - before) >= RULES.minAbsMm;
  return abs && pct >= RULES.largerPct ? "larger" : abs && pct <= -RULES.smallerPct ? "smaller" : "stable";
}

function Lines({ p }: { p: RegistryPatient }) {
  const rows = p.lines.slice(0, MAX_ROWS), W = 176, RH = 7, L = 10, R = 10, T = 6;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(p.scans - 1, 1);
  const H = T + Math.max(rows.length, 1) * RH + 4;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${p.lines.length} lesions across ${p.scans} scans`}>
      {Array.from({ length: p.scans }, (_, i) => <line key={i} x1={x(i)} x2={x(i)} y1={2} y2={H - 2} stroke="rgb(190 208 255 / 0.09)" />)}
      {rows.map((d, row) => {
        const cy = T + row * RH + RH / 2;
        const at = d.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0);
        return (
          <g key={row}>
            {at.slice(1).map((i, k) => <line key={i} x1={x(at[k])} x2={x(i)} y1={cy} y2={cy} stroke="rgb(190 208 255 / 0.4)" strokeWidth="0.9" strokeDasharray={i - at[k] > 1 ? "2 2.5" : undefined} />)}
            {at.map((i) => {
              const k = changeAt(d, i);
              const hex = k ? CHANGE[k].hex : "#a9c8ff";
              return <circle key={i} cx={x(i)} cy={cy} r={Math.min(3.1, 1.1 + d[i]! * 0.07)} fill={i ? hex : "#04060b"} stroke={hex} strokeWidth="0.9" />;
            })}
          </g>
        );
      })}
    </svg>
  );
}

function Card({ p }: { p: RegistryPatient }) {
  const body = (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="tnum text-[13px] font-semibold">{p.id}</span>
        <span className="truncate text-[11.5px] text-ink-3">{p.primary}</span>
      </div>
      <div className="mt-1.5">{p.lines.length ? <Lines p={p} /> : <p className="py-3 text-[12px] text-ink-3">No lesion annotated</p>}</div>
      <p className="mt-1 text-[11.5px] leading-snug text-ink-3">
        {p.lines.length} lesion{p.lines.length === 1 ? "" : "s"}, {p.scans} scans{p.lines.length > MAX_ROWS ? `, ${MAX_ROWS} shown` : ""}
        {p.back ? <span className="text-back">, {p.back} back</span> : null}
      </p>
      <p className="text-[11.5px] text-ink-2">{CALL_WORDS[p.call]}{p.loaded ? <span className="text-ice"> · open scans</span> : null}</p>
    </>
  );
  const cls = "glass block px-3 py-2.5";
  return p.loaded ? <Link href={`/case/${p.id}`} className={`${cls} ring-1 ring-ice/45 hover:bg-glass-2`}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function RegistryWall({ patients }: { patients: RegistryPatient[] }) {
  const [primary, setPrimary] = useState("all");
  const [only, setOnly] = useState<"all" | "back" | "loaded">("all");
  const [sort, setSort] = useState<"id" | "lesions">("lesions");
  const [shown, setShown] = useState(60);
  const primaries = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of patients) m.set(p.primary, (m.get(p.primary) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [patients]);
  const list = useMemo(() => {
    const f = patients.filter((p) => (primary === "all" || p.primary === primary) && (only === "all" || (only === "back" ? p.back > 0 : p.loaded)));
    return sort === "lesions" ? [...f].sort((a, b) => b.lines.length - a.lines.length || a.id.localeCompare(b.id)) : f;
  }, [patients, primary, only, sort]);
  const lesions = list.reduce((n, p) => n + p.lines.length, 0);

  return (
    <section aria-label="Every patient's lesions">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-[12.5px] text-ink-3">Primary cancer
          <select value={primary} onChange={(e) => { setPrimary(e.target.value); setShown(60); }} className="h-8 rounded-lg bg-black/40 px-2 text-[13px] text-ink ring-1 ring-edge">
            <option value="all">All ({patients.length})</option>
            {primaries.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
          </select>
        </label>
        <div className="seg text-[12.5px]" role="group" aria-label="Which patients">
          {([["all", "Everyone"], ["back", "With a returning lesion"], ["loaded", "Scans on this computer"]] as const).map(([k, word]) => (
            <button key={k} aria-pressed={only === k} onClick={() => { setOnly(k); setShown(60); }} className={`rounded-lg px-2.5 py-1 ${only === k ? "bg-glass-2 font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}>{word}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-ink-3">Order
          <select value={sort} onChange={(e) => setSort(e.target.value as "id" | "lesions")} className="h-8 rounded-lg bg-black/40 px-2 text-[13px] text-ink ring-1 ring-edge">
            <option value="lesions">Most lesions first</option><option value="id">Patient number</option>
          </select>
        </label>
        <p role="status" className="tnum ml-auto text-[13px] text-ink-2">{list.length} patient{list.length === 1 ? "" : "s"}, {lesions.toLocaleString("en-US")} lesions</p>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
        {(["new", "reappeared", "larger", "stable", "smaller"] as Change[]).map((k) => <li key={k} className="inline-flex items-center gap-1.5"><Glyph change={k} size={11} />{CHANGE[k].word}</li>)}
        <li className="inline-flex items-center gap-1.5"><svg width="11" height="11" aria-hidden><circle cx="5.5" cy="5.5" r="3.6" fill="none" stroke="#a9c8ff" strokeWidth="1.5" /></svg>First scan</li>
        <li className="text-ink-3">One row per lesion, one column per scan. A dashed line spans a scan without the lesion.</li>
      </ul>
      {list.length ? (
        <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {list.slice(0, shown).map((p) => <li key={p.id}><Card p={p} /></li>)}
        </ul>
      ) : <p className="glass mt-3 px-4 py-3 text-[13.5px] text-ink-2">No patient matches. Choose Everyone to see the whole registry.</p>}
      {shown < list.length ? <div className="mt-4 text-center"><button className="btn" onClick={() => setShown((v) => v + 120)}>Show {Math.min(120, list.length - shown)} more patients</button></div> : null}
    </section>
  );
}
