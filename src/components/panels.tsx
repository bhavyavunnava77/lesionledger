"use client";

import { useEffect, useRef } from "react";
import { Check as CheckIcon, CircleAlert, History, Link2, Pencil, RotateCcw, ScanEye, Zap } from "lucide-react";
import type { Case } from "@/lib/domain/types";
import { cautions, fmtMl, fmtMm, scanNo, type Context, type Row } from "@/lib/domain/ledger";
import { type Check, type Coverage, type Decision, type OutlineCall, type OutlineRecord } from "@/lib/domain/draft";
import { choices, concluded, impressionParts, OUTLINE_CHOICES, OUTLINE_WORD, statusWord } from "@/lib/domain/report";
import { CHANGE, Glyph } from "./status";
import { SourceTag } from "./source-tag";
import { expert } from "@/lib/domain/sources";

/* ---------- Scan timeline ---------- */

export function Timeline({ c, prior, current, onPick }: { c: Case; prior: string; current: string; onPick: (prior: string, current: string) => void }) {
  return (
    <ol className="flex w-max items-stretch whitespace-nowrap" aria-label="Scans over time">
      {c.scans.map((s, i) => {
        const isCur = s.tp === current, isPrior = s.tp === prior;
        const pick = () => (i === 0 ? onPick(c.scans[0].tp, c.scans[1].tp) : onPick(c.scans[i - 1].tp, s.tp));
        return (
          <li key={s.tp} className="flex items-center">
            {i > 0 ? (
              <span className="relative mx-0.5 flex w-6 items-center 2xl:mx-1 2xl:w-12" aria-hidden>
                <span className="h-px w-full bg-edge-strong" />
                {s.radiation_before ? <Zap size={12} className="absolute left-1/2 -translate-x-1/2 -translate-y-[9px] text-larger" /> : null}
              </span>
            ) : null}
            <button
              onClick={pick}
              aria-pressed={isCur}
              title={`Scan ${scanNo(s.tp)}: ${s.scanner}${s.radiation_before ? "; radiation given before this scan" : ""}`}
              className={`flex flex-col items-start rounded-xl px-2.5 py-1 text-left ring-1 transition-colors ${isCur ? "bg-ice text-[#06101f] ring-ice" : isPrior ? "bg-ice/10 ring-ice/60" : "ring-transparent hover:bg-glass"}`}
            >
              <span className="tnum text-[12.5px] font-semibold leading-tight">{isCur ? "Current" : isPrior ? "Prior" : `Scan ${scanNo(s.tp)}`}</span>
              <span className={`tnum text-[11.5px] leading-tight ${isCur ? "text-[#06101f]/70" : "text-ink-3"}`}>
                {s.months_from_first ? `${s.months_from_first} mo` : "first"} {s.field_strength_t ? `${s.field_strength_t} T` : ""}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Ledger ---------- */

/** The scans a reader at the current scan could have seen: none from after it. */
const upTo = (c: Case, current: string) => c.scans.slice(0, c.scans.findIndex((s) => s.tp === current) + 1);

function Spark({ row, c, prior, current }: { row: Row; c: Case; prior: string; current: string }) {
  const tps = upTo(c, current).map((s) => s.tp);
  const vals = tps.map((tp) => row.track.scans[tp]?.diameter_mm ?? null);
  const max = Math.max(...vals.map((v) => v ?? 0), 6);
  const W = 58, H = 20, x = (i: number) => 4 + (i * (W - 8)) / (tps.length - 1), y = (v: number) => H - 3 - (v / max) * (H - 6);
  const segs: string[] = [];
  vals.forEach((v, i) => { if (v != null && vals[i - 1] != null) segs.push(`M${x(i - 1)} ${y(vals[i - 1]!)}L${x(i)} ${y(v)}`); });
  const hex = CHANGE[row.change].hex;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Longest diameter on each scan: ${vals.map((v) => (v == null ? "absent" : `${v} mm`)).join(", ")}`}>
      <path d={`M2 ${H - 2.5}H${W - 2}`} stroke="rgb(190 208 255 / 0.14)" />
      <path d={segs.join("")} stroke={hex} strokeWidth="1.4" fill="none" strokeLinecap="round" />
      {vals.map((v, i) => {
        const on = tps[i] === prior || tps[i] === current;
        return v == null ? <circle key={i} cx={x(i)} cy={H - 2.5} r="1.4" fill="none" stroke="rgb(190 208 255 / 0.3)" strokeWidth="0.9" /> : <circle key={i} cx={x(i)} cy={y(v)} r={on ? 2.3 : 1.5} fill={on ? hex : "#04060b"} stroke={hex} strokeWidth="1.1" />;
      })}
    </svg>
  );
}

/** Longest diameter on every scan, on a time axis, with radiation marked. */
function Trend({ row, c, prior, current }: { row: Row; c: Case; prior: string; current: string }) {
  const W = 336, H = 108, L = 42, R = 46, T = 14, B = 24;
  const scans = upTo(c, current);
  const months = scans.map((s, i) => s.months_from_first ?? i * 3);
  const span = Math.max(months[months.length - 1] - months[0], 1);
  const vals = scans.map((s) => row.track.scans[s.tp]?.diameter_mm ?? null);
  const top = Math.max(10, Math.ceil(Math.max(...vals.map((v) => v ?? 0)) / 5) * 5);
  const x = (i: number) => L + ((months[i] - months[0]) / span) * (W - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const hex = CHANGE[row.change].hex;
  const segs: string[] = [];
  vals.forEach((v, i) => { if (v != null && vals[i - 1] != null) segs.push(`M${x(i - 1)} ${y(vals[i - 1]!)}L${x(i)} ${y(v)}`); });
  const lastSeen = vals.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0).pop();
  // Month labels need about 34 px each. The two scans being compared are labelled first,
  // then the others where there is room, so close scans never print over each other.
  const labelled = new Set<number>();
  const fits = (i: number) => [...labelled].every((j) => Math.abs(x(i) - x(j)) >= 34);
  scans.forEach((sc, i) => { if ((sc.tp === prior || sc.tp === current) && fits(i)) labelled.add(i); });
  scans.forEach((_, i) => { if (!labelled.has(i) && fits(i)) labelled.add(i); });
  return (
    <figure className="mt-2">
      <figcaption className="text-[12px] text-ink-3">Longest diameter on each scan</figcaption>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Longest diameter by scan: ${vals.map((v, i) => `scan ${i + 1} ${v == null ? "not annotated" : `${v} mm`}`).join(", ")}`}>
        <path d={`M${L} ${y(0)}H${W - R}M${L} ${y(top)}H${W - R}`} stroke="rgb(190 208 255 / 0.13)" />
        <text x={L - 6} y={y(top) + 4} textAnchor="end" fontSize="10.5" fill="#717c96">{top} mm</text>
        <text x={L - 6} y={y(0) + 4} textAnchor="end" fontSize="10.5" fill="#717c96">0</text>
        {scans.map((s, i) => i > 0 && s.radiation_before ? (
          <g key={`rt${s.tp}`}><path d={`M${(x(i - 1) + x(i)) / 2} ${T - 2}V${y(0)}`} stroke="#f0b541" strokeWidth="1" strokeDasharray="2 3" opacity="0.7" /><text x={(x(i - 1) + x(i)) / 2} y={T - 3} textAnchor="middle" fontSize="9.5" fill="#f0b541">radiation</text></g>
        ) : null)}
        <path d={segs.join("")} stroke={hex} strokeWidth="2" fill="none" strokeLinecap="round" />
        {vals.map((v, i) => {
          const on = scans[i].tp === prior || scans[i].tp === current;
          return (
            <g key={i}>
              {v == null
                ? <circle cx={x(i)} cy={y(0)} r="3.2" fill="#04060b" stroke="rgb(190 208 255 / 0.4)" strokeWidth="1.2" strokeDasharray="2 1.6" />
                : <circle cx={x(i)} cy={y(v)} r={on ? 4.2 : 3} fill={on ? hex : "#04060b"} stroke={hex} strokeWidth="1.6" />}
              {labelled.has(i) ? <text x={x(i)} y={H - 7} textAnchor="middle" fontSize="10.5" fill={on ? "#a5aec4" : "#717c96"} fontWeight={on ? 600 : 400}>{months[i] ? `${months[i]} mo` : "first"}</text> : null}
            </g>
          );
        })}
        {lastSeen != null ? <text x={x(lastSeen) + 8} y={y(vals[lastSeen]!) + 4} fontSize="11.5" fontWeight="600" fill="#e9edf6">{fmtMm(vals[lastSeen]!)}</text> : null}
      </svg>
    </figure>
  );
}


export function Ledger({ c, rows, ctx, prior, current, selected, decisions, outlines = {}, asking, onSelect, onDecide, onOutline, onLookBack, after, onShowModels }: {
  c: Case; rows: Row[]; ctx: Context; prior: string; current: string; selected: number | null;
  /** The lesion and the call the next-step guide is asking for. On a phone its buttons are in the bar at the bottom, so they are not repeated here. */
  asking?: { id: number; what: "outline" | "decide" } | null;
  /** The reader's call on today's outline, per lesion. */
  outlines?: Record<number, OutlineRecord>;
  onOutline?: (id: number, o: OutlineCall | null) => void;
  /** After every call is made: what each model did with this lesion (their saved outputs). Null while they are locked. */
  after?: ((id: number) => { model: string; outlined: boolean }[]) | null;
  onShowModels?: (id: number) => void;
  decisions: Record<number, Decision>; onSelect: (id: number) => void; onDecide: (id: number, d: Decision | null) => void; onLookBack?: (id: number) => void;
}) {
  const groups: { title: string; rows: Row[] }[] = [
    { title: "Needs a line in the report", rows: rows.filter((r) => r.needsAccount) },
    { title: "Stable or smaller", rows: rows.filter((r) => r.change === "stable" || r.change === "smaller") },
    { title: "No longer seen", rows: rows.filter((r) => r.change === "not_seen" || r.change === "resected") },
  ].filter((g) => g.rows.length);
  // The lesion whose detail was last brought into view, so it is scrolled to once, not on every render.
  const shownFor = useRef<number | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pb-2 pt-3.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px]">Lesion ledger</h2>
          <p className="tnum text-[12px] text-ink-3">{fmtMl(ctx.totalPrior)} to {fmtMl(ctx.totalCurrent)} in all</p>
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1" aria-label="Lesions by change">
          {(Object.keys(CHANGE) as Row["change"][]).map((ch) => {
            const n = rows.filter((r) => r.change === ch).length;
            return n ? <li key={ch} className="inline-flex items-center gap-1 text-[12.5px] text-ink-2"><Glyph change={ch} size={11} /><span className="tnum font-semibold text-ink">{n}</span>{CHANGE[ch].word.toLowerCase()}</li> : null;
          })}
        </ul>
      </div>
      <div className="scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.map((g) => (
          <section key={g.title} className="mb-1.5">
            <h3 className="px-2 pb-1 pt-2 text-[12px] font-medium text-ink-3">{g.title} <span className="tnum">({g.rows.length})</span></h3>
            <ul>
              {g.rows.map((r) => {
                const on = selected === r.id, m = CHANGE[r.change], e = r.current ?? r.prior!, d = decisions[r.id], o = outlines[r.id]?.call ?? null;
                const called = r.needsAccount && (d || o);
                const notes = on ? cautions(r, ctx) : [];
                return (
                  <li key={r.id} className="max-lg:scroll-mb-[190px] max-lg:scroll-mt-[250px]">
                    <button onClick={() => onSelect(r.id)} aria-expanded={on} className={`grid w-full grid-cols-[18px_34px_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2 py-1.5 text-left ${on ? "bg-glass-2 ring-1 ring-edge-strong" : "hover:bg-glass"}`}>
                      <Glyph change={r.change} />
                      <span className="tnum text-[13px] font-semibold">{r.label}</span>
                      <span className="min-w-0">
                        <span className={`block truncate text-[13px] font-medium ${called ? "text-ice-ink" : m.text}`}>{called ? <><CheckIcon size={12} className="mr-1 inline-block align-[-1px]" aria-hidden />{statusWord(r, d, false, o)}</> : <>{m.word}{r.pct != null && r.change !== "stable" ? <span className="tnum"> {r.pct > 0 ? "+" : ""}{r.pct}%</span> : null}</>}</span>
                        <span className="tnum block truncate text-[12px] text-ink-3">{r.prior ? fmtMm(r.prior.diameter_mm) : "absent"} to {r.current ? fmtMm(r.current.diameter_mm) : "absent"}, {e.side}</span>
                      </span>
                      <Spark row={r} c={c} prior={prior} current={current} />
                    </button>
                    {on ? (
                      <div ref={(el) => { if (el && shownFor.current !== r.id) { shownFor.current = r.id; el.parentElement?.scrollIntoView({ block: "nearest" }); } }} className="mx-2 mb-2 mt-1 rounded-xl bg-black/30 px-3 py-2.5 ring-1 ring-edge">
                        <p className="tnum text-[12px] text-ink-2">Image {e.axial_slice + 1}, volume {fmtMl(e.volume_ml)}{r.current && r.prior ? ` (was ${fmtMl(r.prior.volume_ml)})` : ""}.</p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">Measured on <SourceTag source={expert("UCSD")} /></p>
                        <Trend row={r} c={c} prior={prior} current={current} />
                        {notes.map((n) => (
                          <p key={n} className="mt-1.5 flex gap-1.5 text-[12.5px] leading-snug text-ink"><CircleAlert size={14} className="mt-[1px] shrink-0 text-larger" aria-hidden />{n}</p>
                        ))}
                        {onLookBack && r.current && (r.change === "new" || r.change === "reappeared") ? (
                          <button className="btn mt-2.5 h-8 w-full justify-start" onClick={() => onLookBack(r.id)}><History size={14} aria-hidden />Look back: when did it first show?</button>
                        ) : null}
                        {r.needsAccount ? (
                          <div className="mt-2.5 space-y-2.5" role="group" aria-label={`Your calls on ${r.label}`}>
                            <div role="group" aria-label="Today's outline">
                              <p className="text-[12px] text-ink-3"><span className="tnum font-semibold text-ink-2">1</span> · Today&apos;s outline: is it right?</p>
                              {o ? (
                                <p className="mt-1 flex items-center justify-between gap-2 text-[12.5px] text-ice-ink">
                                  <span className="inline-flex items-center gap-1.5"><CheckIcon size={14} aria-hidden />{OUTLINE_WORD[o]}</span>
                                  <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => onOutline?.(r.id, null)}>Undo</button>
                                </p>
                              ) : (
                                <div className={`mt-1 flex flex-wrap gap-1.5 ${asking?.id === r.id && asking.what === "outline" ? "max-lg:hidden" : ""}`}>
                                  {OUTLINE_CHOICES.map((x, i) => <button key={x.c} className={`btn h-8 ${i ? "" : "btn-primary"}`} onClick={() => onOutline?.(r.id, x.c)}>{x.label}</button>)}
                                </div>
                              )}
                            </div>
                            {o === "rejected" ? null : (
                              <div role="group" aria-label="When it appeared">
                                <p className="text-[12px] text-ink-3"><span className="tnum font-semibold text-ink-2">2</span> · {r.change === "larger" ? "Has it really grown?" : "When did it first appear? Is it new?"} <span className="text-ink-3">A separate call.</span></p>
                                {d ? (
                                  <p className="mt-1 flex items-center justify-between gap-2 text-[12.5px] text-ice-ink">
                                    <span className="inline-flex items-center gap-1.5"><CheckIcon size={14} aria-hidden />Your call: {concluded(r, d).toLowerCase()}</span>
                                    <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => onDecide(r.id, null)}>Undo</button>
                                  </p>
                                ) : (
                                  <div className={`mt-1 flex flex-wrap gap-1.5 ${asking?.id === r.id && asking.what === "decide" ? "max-lg:hidden" : ""}`}>
                                    {choices(r).map((x, i) => <button key={x.d} className={`btn h-8 ${i || !o ? "" : "btn-primary"}`} onClick={() => onDecide(r.id, x.d)}>{x.label}</button>)}
                                  </div>
                                )}
                              </div>
                            )}
                            {after ? (
                              <div className="rounded-lg bg-black/25 px-2.5 py-2 ring-1 ring-edge" role="group" aria-label="The models, after your calls">
                                <p className="text-[12px] text-ink-3">After your calls, from the models&apos; saved outputs:</p>
                                <ul className="mt-1 text-[12.5px]">{after(r.id).map((x) => <li key={x.model}><span className="font-semibold">{x.model}</span>: <span className={x.outlined ? "text-smaller" : "text-larger"}>{x.outlined ? `outlined ${r.label}` : "no matching outline"}</span></li>)}</ul>
                                {onShowModels ? <button className="btn btn-quiet mt-1 h-7 px-2 text-[12px]" onClick={() => onShowModels(r.id)}><ScanEye size={13} aria-hidden />Show their outlines on the scan</button> : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <p className="px-2 pt-2 text-[11.5px] leading-snug text-ink-3">
          Lesions are the outlines supplied with the dataset, approved by a neuroradiologist. Flags use the longest axial diameter: larger from +20%, smaller from −30%, each by at least 3 mm.
        </p>
      </div>
    </div>
  );
}

/* ---------- Draft impression ---------- */

const COVER: Record<Coverage, { word: string; cls: string }> = {
  unaddressed: { word: "Not in the draft", cls: "text-new" },
  contradicts: { word: "Draft says no new lesions", cls: "text-new" },
  general: { word: "Mentioned, not linked to this lesion", cls: "text-larger" },
  linked: { word: "In the draft", cls: "text-smaller" },
  set_aside: { word: "Set aside by the reader", cls: "text-ink-3" },
};

export function Draft({ text, inserted, illustrative, editing, checks, claude, links, onLink, onEdit, onChange, onReset, onJump, children }: {
  text: string; inserted: Record<number, string>; illustrative: boolean; editing: boolean; checks: Check[];
  /** Whether Claude is connected on this computer (it only proposes which sentence describes which lesion). */
  claude: boolean;
  /** The guide to the next step, shown under the draft. */
  children?: React.ReactNode;
  /** Sentences of the reader's own that they accepted as describing a lesion, by lesion. */
  links: Record<number, { sentence: string }>; onLink: () => void;
  onEdit: (on: boolean) => void; onChange: (t: string) => void; onReset: () => void; onJump: (id: number) => void;
}) {
  const parts = impressionParts(text, inserted, links);
  // When a sentence is added or rewritten, bring it into view: the draft is short on room and
  // the reader should see what their decision just wrote.
  const box = useRef<HTMLDivElement>(null);
  const added = Object.values(inserted).join("|");
  const before = useRef(added);
  useEffect(() => {
    if (added === before.current) return;
    before.current = added;
    const all = box.current?.querySelectorAll("[data-added]");
    all?.[all.length - 1]?.scrollIntoView({ block: "center" });
  }, [added]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-4 pb-1 pt-2.5">
        <h2 className="whitespace-nowrap text-[15px]">Draft impression</h2>
        <div className="flex flex-wrap items-center gap-x-1 max-lg:-ml-2">
          {illustrative ? <span className="whitespace-nowrap rounded-md bg-black/35 px-1.5 py-0.5 text-[11.5px] text-ink-3 ring-1 ring-edge" title="The public dataset has no reports. This draft was written for the demonstration.">Illustrative draft</span> : null}
          <button className="btn btn-quiet h-7 px-2 text-[12px]" onClick={() => onEdit(!editing)} title="Write or change the impression yourself">{editing ? <CheckIcon size={13} aria-hidden /> : <Pencil size={13} aria-hidden />}{editing ? "Done" : "Edit"}</button>
          {text.trim() && checks.length ? <button className="btn btn-quiet h-7 whitespace-nowrap px-2 text-[12px]" onClick={onLink} title={claude ? "Described a lesion in your own words? Claude proposes which of your sentences describes which lesion. Nothing counts until you accept it." : "Claude is not connected on this computer. Name a lesion by its label (for example L17) and the draft check finds it."}><Link2 size={13} aria-hidden />Match my sentences</button> : null}
          <button className="btn btn-quiet h-7 whitespace-nowrap px-2 text-[12px]" onClick={onReset} title="Put the starting draft back and clear your decisions for these two scans"><RotateCcw size={13} aria-hidden />Start over</button>
        </div>
      </div>
      <div ref={box} className="scroll min-h-[46px] flex-1 overflow-y-auto px-4 pb-1">
        {editing ? (
          <textarea value={text} onChange={(e) => onChange(e.target.value)} aria-label="Draft impression" className="h-28 w-full resize-none rounded-xl bg-black/40 p-3 text-[14.5px] leading-relaxed text-ink ring-1 ring-edge focus:ring-ice" />
        ) : (
          <p className="text-[15px] leading-normal">
            {parts.length ? parts.map((s, i) =>
              s.lesion != null ? (
                <button key={`${i}-${s.text}`} data-added={inserted[s.lesion] === s.text ? "" : undefined} onClick={() => onJump(s.lesion!)} className={`mr-1 rounded-md bg-ice/10 px-1 text-left text-ice-ink ring-1 ring-ice/30 hover:bg-ice/20 ${inserted[s.lesion] === s.text ? "just-added" : ""}`} title="Show this lesion on both scans">{s.text}</button>
              ) : (
                <span key={i} className="mr-1">{s.text}</span>
              ),
            ) : <span className="text-ink-3">No draft yet. Choose Edit to write one.</span>}
          </p>
        )}
      </div>
      {checks.length ? (
        <div className="flex items-start gap-2 px-4 pb-2 pt-1.5">
          <p className="shrink-0 pt-1 text-[12px] text-ink-3">Needs a line</p>
          <ul className="scroll flex max-h-[30px] flex-wrap gap-1.5 overflow-y-auto [@media(min-height:860px)]:max-h-[62px]" aria-label="Changes that need a line in the report">
            {checks.map((k) => {
              const hot = k.coverage === "unaddressed" || k.coverage === "contradicts";
              return (
                <li key={k.row.id}>
                  <button onClick={() => onJump(k.row.id)} title="Show this lesion on both scans" className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[12.5px] ring-1 hover:bg-glass ${hot ? "bg-new/10 ring-new/40" : "ring-edge"}`}>
                    <Glyph change={k.row.change} size={12} />
                    <span className="tnum font-semibold">{k.row.label}</span>
                    {k.linkedBy && k.issues?.length
                      ? <span className="text-larger" title={k.issues.join(" ")}>In the draft, differs from the ledger</span>
                      : <span className={COVER[k.coverage].cls}>{k.linkedBy ? "In the draft, your sentence" : COVER[k.coverage].word}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {children}
    </div>
  );
}
