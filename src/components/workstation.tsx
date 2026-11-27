"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Niivue } from "@niivue/niivue";
import { Contrast, FileOutput, Keyboard, LayoutGrid, Maximize2, Microscope, Minimize2, Repeat, Ruler, X, ZoomIn } from "lucide-react";
import type { Case, CaseIndex } from "@/lib/domain/types";
import { compare, context, fmtMm, scanNo } from "@/lib/domain/ledger";
import { check, open, revise, sentenceFor, type Decision } from "@/lib/domain/draft";
import { earlierScans, emptyLookback, type Lookback, type Verdict } from "@/lib/domain/lookback";
import { draftFor } from "@/lib/domain/drafts";
import { ScanView, type Lut, type Overlay, type ScanHandle } from "./scan-view";
import { Draft, Ledger, Timeline } from "./panels";
import { LookBack } from "./lookback";
import { CHANGE, rgb } from "./status";
import { Mark } from "./mark";
import { SourceTag } from "./source-tag";
import type { Evidence } from "@/lib/server/evidence";
import { ai as aiSource, expert, sourceLabel } from "@/lib/domain/sources";
import type { Standards } from "@/lib/domain/standards";
import { CaseNav } from "./case-nav";
import { ExportDialog } from "./export-dialog";
import type { Frame3D, Lesion3D } from "./brain3d";

const Brain3D = dynamic(() => import("./brain3d"), { ssr: false, loading: () => <div className="grid h-full place-items-center text-[12.5px] text-ink-3">Building the 3D view</div> });

type Pair = { prior: string; current: string };
const keyOf = (p: Pair) => `${p.prior}-${p.current}`;

/** Open on the first pair of scans that has a draft to check. */
function firstPair(c: Case): Pair {
  for (let i = 1; i < c.scans.length; i++) if (draftFor(c.id, c.scans[i - 1].tp, c.scans[i].tp)) return { prior: c.scans[i - 1].tp, current: c.scans[i].tp };
  return { prior: c.scans[0].tp, current: c.scans[1].tp };
}

export function Workstation({ c, cases, ai, evidence, standards }: { c: Case; cases: CaseIndex["ucsd"]; ai: { provider: string }; evidence: Evidence | null; standards: Standards | null }) {
  const router = useRouter();
  const [pair, setPair] = useState<Pair>(() => firstPair(c));
  const priorTp = pair.prior, currentTp = pair.current;
  const [selected, setSelected] = useState<number | null>(null);
  const [seq, setSeq] = useState<"t1c" | "t2f">("t1c");
  const [overlay, setOverlay] = useState<Overlay>("outline");
  const [zoom, setZoom] = useState(true);
  const [editing, setEditing] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, Record<number, Decision>>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [slice, setSlice] = useState<{ i: number; n: number } | null>(null);
  // Look-back reviews, and the sentences this tool has put in the draft (so they can be rewritten).
  const [lookbacks, setLookbacks] = useState<Record<string, Record<number, Lookback>>>({});
  const [inserted, setInserted] = useState<Record<string, Record<number, string>>>({});
  const [looking, setLooking] = useState<number | null>(null);
  // Reading tools.
  const [blink, setBlink] = useState(false); // the current well shows the prior scan while on
  const [planes, setPlanes] = useState(false); // axial, coronal and sagittal together
  const [reading, setReading] = useState(false); // the two scans take the whole height, on neutral grey
  const [drag, setDrag] = useState<"window" | "measure">("window");
  const [preset, setPreset] = useState<"default" | "narrow" | "wide">("default");
  const [wins, setWins] = useState<{ prior?: [number, number]; current?: [number, number] }>({});
  const [help, setHelp] = useState(false);
  const [exporting, setExporting] = useState(false);
  const closeExport = useCallback(() => setExporting(false), []);

  const k = keyOf(pair);
  const start = draftFor(c.id, pair.prior, pair.current);
  const text = drafts[k] ?? start;
  const dec = useMemo(() => decisions[k] ?? {}, [decisions, k]);
  const rows = useMemo(() => compare(c, priorTp, currentTp), [c, priorTp, currentTp]);
  const ctx = useMemo(() => context(c, priorTp, currentTp), [c, priorTp, currentTp]);
  const checks = useMemo(() => check(text, rows, dec), [text, rows, dec]);
  const openItems = open(checks);
  const lbs = useMemo(() => lookbacks[k] ?? {}, [lookbacks, k]);
  const mine = useMemo(() => inserted[k] ?? {}, [inserted, k]);
  const earlier = useMemo(() => earlierScans(c, currentTp).length, [c, currentTp]);
  const canAdd = useMemo(() => revise(text, rows, dec, ctx, { lookbacks: lbs, inserted: mine, earlier }).text !== text, [text, rows, dec, ctx, lbs, mine, earlier]);

  // Colour every lesion by what it did between the two scans; dim the rest when one is chosen.
  const lut = useMemo<Lut>(() => {
    const n = Math.max(0, ...c.tracks.map((t) => t.id));
    const out: Lut = { R: [0], G: [0], B: [0], A: [0], I: [0], labels: [""] };
    for (let id = 1; id <= n; id++) {
      const row = rows.find((r) => r.id === id);
      const [r, g, b] = rgb(row ? CHANGE[row.change].hex : CHANGE.stable.hex);
      out.R.push(r); out.G.push(g); out.B.push(b); out.A.push(selected == null || selected === id ? 255 : 120); out.I.push(id); out.labels.push(`L${id}`);
    }
    return out;
  }, [c, rows, selected]);

  const selRow = rows.find((r) => r.id === selected) ?? null;
  const priorRef = useRef<ScanHandle>(null), currentRef = useRef<ScanHandle>(null);
  const nvs = useRef<{ prior?: Niivue; current?: Niivue }>({});
  const link = () => {
    const { prior, current } = nvs.current;
    if (!prior || !current) return;
    prior.broadcastTo(current, { "2d": true, "3d": false });
    current.broadcastTo(prior, { "2d": true, "3d": false });
  };

  const focus = useCallback((id: number | null, z = zoom) => {
    const row = rows.find((r) => r.id === id);
    const e = row ? row.current ?? row.prior : null;
    if (!e) return;
    // The slice where the lesion is largest, which is also the image number the ledger gives.
    for (const ref of [priorRef, currentRef]) ref.current?.focus([e.centroid_vox[0], e.centroid_vox[1], e.axial_slice], z && !planes ? 2.2 : 1);
  }, [rows, zoom, planes]);

  const select = (id: number) => { setSelected(id); focus(id); };
  const choose = (p: Pair) => { setPair(p); setSelected(null); setEditing(false); setLooking(null); };

  const review = () => {
    if (!openItems.length) return;
    const at = openItems.findIndex((x) => x.row.id === selected);
    select(openItems[(at + 1) % openItems.length].row.id);
  };

  /** Bring the draft in line with the decisions; sentences this tool wrote are rewritten. */
  const write = (nextDec: Record<number, Decision>, nextLbs: Record<number, Lookback>) => {
    const r = revise(text, rows, nextDec, ctx, { lookbacks: nextLbs, inserted: mine, earlier });
    setDrafts((all) => ({ ...all, [k]: r.text }));
    setInserted((all) => ({ ...all, [k]: r.inserted }));
  };
  const decide = (id: number, d: Decision | null) => {
    const nextDec = { ...dec };
    if (d) nextDec[id] = d; else delete nextDec[id];
    // A decision made in the ledger replaces any look-back reading for that lesion (its marks are kept).
    const nextLbs = lbs[id] ? { ...lbs, [id]: { ...lbs[id], verdict: null } } : lbs;
    setDecisions((all) => ({ ...all, [k]: nextDec }));
    setLookbacks((all) => ({ ...all, [k]: nextLbs }));
    if (mine[id] !== undefined) write(nextDec, nextLbs); // already in the draft: the draft follows
  };
  const FROM_VERDICT: Record<Verdict, Decision> = { prior_correlate: "seen_before", no_correlate: "confirmed", limited: "uncertain" };
  const setLookback = (id: number, lb: Lookback) => {
    const nextLbs = { ...lbs, [id]: lb };
    const nextDec = { ...dec };
    if (lb.verdict) nextDec[id] = FROM_VERDICT[lb.verdict]; else delete nextDec[id];
    setLookbacks((all) => ({ ...all, [k]: nextLbs }));
    setDecisions((all) => ({ ...all, [k]: nextDec }));
    if (mine[id] !== undefined) write(nextDec, nextLbs);
  };
  const add = () => write(dec, lbs);
  const reset = () => {
    const without = <T,>(all: Record<string, T>) => { const n = { ...all }; delete n[k]; return n; };
    setDrafts(without); setDecisions(without); setLookbacks(without); setInserted(without);
    setEditing(false);
    setLooking(null);
  };
  /** A sentence in the draft reopens the evidence behind it: the look back if there was one. */
  const jump = (id: number) => { if (lbs[id]?.verdict && rows.some((r) => r.id === id && r.current)) { setSelected(id); setLooking(id); } else { setLooking(null); select(id); } };
  const lookRow = looking != null ? rows.find((r) => r.id === looking && r.current) ?? null : null;
  const lookLb = lookRow ? lbs[lookRow.id] ?? emptyLookback() : null;
  const lookSentence = lookRow && lookLb?.verdict ? sentenceFor(lookRow, FROM_VERDICT[lookLb.verdict], ctx, lookLb, earlier) : null;

  const lesions3d = useMemo<Lesion3D[]>(() => rows.map((r) => {
    const e = r.current ?? r.prior!;
    return { id: r.id, mesh: `t${r.id}_${r.current ? currentTp : priorTp}`, color: CHANGE[r.change].hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
  }), [rows, priorTp, currentTp]);
  const slab = selRow ? (selRow.current ?? selRow.prior!).centroid_mm[2] : null;

  // The time-lapse: every scan in turn, each lesion coloured by what it did since the scan before.
  const frames = useMemo<Frame3D[]>(() => c.scans.map((s, i) => {
    const before = i ? c.scans[i - 1].tp : s.tp;
    const lesions = compare(c, before, s.tp).map((r): Lesion3D => {
      const e = r.current ?? r.prior!;
      return { id: r.id, mesh: `t${r.id}_${r.current ? s.tp : before}`, color: i ? CHANGE[r.change].hex : CHANGE.stable.hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
    });
    return { label: `Scan ${scanNo(s.tp)}${s.months_from_first ? `, month ${s.months_from_first}` : ", first scan"}${s.field_strength_t ? `, ${s.field_strength_t} T` : ""}`, lesions };
  }), [c]);

  const base = `/data/ucsd/${c.id}`;
  const baseWindow = (role: "prior" | "current"): [number, number] => { const m = role === "prior" ? ctx.prior : ctx.current; return seq === "t1c" ? m.window_t1c : m.window_t2f; };
  const applyPreset = (p: typeof preset) => {
    setPreset(p);
    for (const [role, ref] of [["prior", priorRef], ["current", currentRef]] as const) {
      const [lo, hi] = baseWindow(role), mid = (lo + hi) / 2, half = ((hi - lo) / 2) * (p === "narrow" ? 0.6 : p === "wide" ? 1.5 : 1);
      ref.current?.setWindow(Math.round(mid - half), Math.round(mid + half));
    }
  };
  const step = (by: 1 | -1) => {
    if (!rows.length) return;
    const at = rows.findIndex((r) => r.id === selected);
    select(rows[(at + by + rows.length) % rows.length].id);
  };

  // Keys, as on a reading station. Ignored while typing in the draft.
  const keys = useRef<Record<string, () => void>>({});
  // Refreshed after every render, so each key acts on what is on screen now.
  useEffect(() => {
    keys.current = {
      arrowdown: () => step(1), j: () => step(1), arrowup: () => step(-1), k: () => step(-1),
      " ": review, n: review,
      "1": () => setSeq("t1c"), "2": () => setSeq("t2f"),
      o: () => setOverlay(overlay === "outline" ? "fill" : overlay === "fill" ? "off" : "outline"),
      z: () => { const v = !zoom; setZoom(v); if (selected != null) focus(selected, v); },
      p: () => setPlanes((v) => !v),
      r: () => setReading((v) => !v),
      m: () => setDrag((d) => (d === "window" ? "measure" : "window")),
      l: () => { if (selRow?.current && earlier && (selRow.change === "new" || selRow.change === "reappeared")) setLooking(selRow.id); },
      "?": () => setHelp((v) => !v),
      escape: () => { setHelp(false); setLooking(null); },
    };
  });
  useEffect(() => {
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return Boolean(t && (t.isContentEditable || ["TEXTAREA", "INPUT", "SELECT"].includes(t.tagName))); };
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "b") { setBlink(true); return; }
      const run = keys.current[key];
      if (!run || e.repeat) return;
      e.preventDefault();
      run();
    };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "b") setBlink(false); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const well = (role: "prior" | "current") => {
    const tp = pair[role], meta = role === "prior" ? ctx.prior : ctx.current;
    const flipped = role === "current" && blink; // the prior scan, shown in the current well
    const shown = flipped ? ctx.prior : meta;
    const w = wins[role];
    return (
      <div className={`well relative min-h-[190px] sm:min-h-[240px] ${flipped ? "ring-2 ring-larger" : ""}`}>
        <ScanView
          ref={role === "prior" ? priorRef : currentRef}
          image={`${base}/${tp}_${seq}.nii.gz`}
          labels={`${base}/${tp}_lesions.nii.gz`}
          edges={`${base}/${tp}_edges.nii.gz`}
          window={seq === "t1c" ? meta.window_t1c : meta.window_t2f}
          lut={lut}
          overlay={overlay}
          view={planes ? "multiplanar" : "axial"}
          alt={role === "current" ? { image: `${base}/${priorTp}_${seq}.nii.gz`, window: baseWindow("prior") } : null}
          showAlt={flipped}
          drag={drag}
          onWindow={(lo, hi) => setWins((all) => ({ ...all, [role]: [Math.round(lo), Math.round(hi)] }))}
          onReady={(nv) => { nvs.current[role] = nv; link(); if (selected != null) focus(selected); }}
          onSlice={role === "current" ? (i, n) => setSlice({ i, n }) : undefined}
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-2.5 text-[12px]">
          <p className={`rounded-md px-1.5 py-0.5 backdrop-blur ${flipped ? "bg-larger text-[#1a1203]" : "bg-black/55"}`}><span className="font-semibold">{flipped ? "Prior" : role === "prior" ? "Prior" : "Current"}</span> <span className={`tnum ${flipped ? "" : "text-ink-2"}`}>scan {scanNo(flipped ? priorTp : tp)}{flipped ? ", shown while you hold B" : ""}</span></p>
          <p className="tnum rounded-md bg-black/55 px-1.5 py-0.5 text-ink-2 backdrop-blur">{shown.field_strength_t ? `${shown.field_strength_t} T` : ""} {shown.months_from_first ? `month ${shown.months_from_first}` : "first scan"}{w && !flipped ? <span className="text-ink-3"> W {w[1] - w[0]} L {Math.round((w[0] + w[1]) / 2)}</span> : null}</p>
        </div>
        {selRow ? (
          <p className="pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[12px] backdrop-blur">
            <span className="inline-block size-2 rounded-full" style={{ background: CHANGE[selRow.change].hex }} />
            <span className="tnum font-semibold">{selRow.label}</span>
            <span className="tnum text-ink-2">{(role === "prior" || flipped ? selRow.prior : selRow.current) ? fmtMm((role === "prior" || flipped ? selRow.prior : selRow.current)!.diameter_mm) : "not on this scan"}</span>
          </p>
        ) : null}
        {role === "current" && slice ? <p className="tnum pointer-events-none absolute bottom-2.5 right-2.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] text-ink-2 backdrop-blur">Image {slice.i} of {slice.n}</p> : null}
      </div>
    );
  };

  const aiNote = ai.provider === "none"
    ? "Added sentences come from a fixed template using ledger values only. Claude is not connected on this computer."
    : "Added sentences come from a fixed template using ledger values only.";

  return (
    <div className="relative isolate mx-auto flex min-h-dvh max-w-[1760px] flex-col gap-2.5 overflow-clip p-2.5 lg:h-dvh">
      {/* The room's light: warm while a change is missing from the draft, cool once none is. */}
      {reading
        ? <div aria-hidden className="fixed inset-0 -z-10 bg-[#0a0a0b]" /> /* neutral grey around the images while reading */
        : <div aria-hidden className="roomlight" style={{ background: openItems.length ? "rgb(255 107 87 / 0.5)" : "rgb(55 198 192 / 0.42)" }} />}
      <header className="glass flex flex-wrap items-center gap-x-5 gap-y-2 px-3.5 py-2">
        <Link href="/cases" className="flex items-center gap-2" aria-label="LesionLedger, all cases"><Mark size={22} /><span className="display text-[17px]">LesionLedger</span></Link>
        <label className="flex items-center gap-2 text-[12.5px] text-ink-3">
          Case
          <select value={c.id} onChange={(e) => router.push(`/case/${e.target.value}`)} className="h-8 rounded-lg bg-black/40 px-2 text-[13px] text-ink ring-1 ring-edge">
            {cases.map((x) => <option key={x.id} value={x.id}>{x.id} ({x.primary.toLowerCase()})</option>)}
          </select>
        </label>
        <Timeline c={c} prior={pair.prior} current={pair.current} onPick={(prior, current) => choose({ prior, current })} />
        <button className="btn btn-quiet h-8 px-2 text-[12.5px]" aria-pressed={pair.prior === c.scans[0].tp} onClick={() => choose({ prior: c.scans[0].tp, current: pair.current === c.scans[0].tp ? c.scans[1].tp : pair.current })} title="Compare the current scan with the first scan">Against first scan</button>
        <CaseNav id={c.id} at="" />
        <div className="ml-auto flex items-center gap-3">
          <Link href="/tissue" className="btn btn-quiet h-8 px-2 text-[12.5px]"><Microscope size={14} aria-hidden />Tissue cases</Link>
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={() => setExporting(true)}><FileOutput size={14} aria-hidden />Export</button>
          <p role="status" className={`rounded-lg px-2.5 py-1 text-[13px] font-semibold ring-1 ${openItems.length ? "bg-new/12 text-new ring-new/40" : "bg-smaller/10 text-smaller ring-smaller/35"}`}>
            {openItems.length ? `${openItems.length} change${openItems.length === 1 ? "" : "s"} not in the draft` : "Draft accounts for every change"}
          </p>
        </div>
      </header>

      {lookRow && lookLb ? (
        <LookBack key={`${k}-${lookRow.id}`} c={c} row={lookRow} ctx={ctx} currentTp={currentTp} value={lookLb} onChange={(lb) => setLookback(lookRow.id, lb)}
          sentence={lookSentence} inDraft={Boolean(lookSentence && text.includes(lookSentence))} onUse={add} onClose={() => { setLooking(null); }} evidence={evidence} />
      ) : (
      <div className={`grid min-h-0 flex-1 grid-cols-2 gap-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_390px] ${reading ? "lg:grid-rows-[auto_minmax(0,1fr)]" : "lg:grid-rows-[auto_minmax(0,1.3fr)_minmax(0,1fr)]"}`}>
        <div className="glass col-span-2 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-1.5">
          <div className="seg" role="group" aria-label="Sequence">
            <button aria-pressed={seq === "t1c"} onClick={() => setSeq("t1c")}>T1 with contrast</button>
            <button aria-pressed={seq === "t2f"} onClick={() => setSeq("t2f")}>FLAIR</button>
          </div>
          <div className="seg" role="group" aria-label="Lesion outlines">
            <button aria-pressed={overlay === "outline"} onClick={() => setOverlay("outline")}>Outline</button>
            <button aria-pressed={overlay === "fill"} onClick={() => setOverlay("fill")}>Fill</button>
            <button aria-pressed={overlay === "off"} onClick={() => setOverlay("off")}>Hide</button>
          </div>
          <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={zoom} onClick={() => { const z = !zoom; setZoom(z); if (selected != null) focus(selected, z); else for (const r of [priorRef, currentRef]) r.current?.reset(); }}>
            <ZoomIn size={14} aria-hidden />{zoom ? "Zoom to lesion: on" : "Zoom to lesion: off"}
          </button>
          <button className={`btn h-[30px] px-2.5 text-[12.5px] ${blink ? "bg-larger text-[#1a1203]" : ""}`} aria-pressed={blink} title="Hold B, or hold this button: the current scan flips to the prior at the same place"
            onPointerDown={() => setBlink(true)} onPointerUp={() => setBlink(false)} onPointerLeave={() => setBlink(false)} onKeyDown={(e) => { if (e.key === "Enter") setBlink(true); }} onKeyUp={() => setBlink(false)}>
            <Repeat size={14} aria-hidden />Blink prior
          </button>
          <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={planes} onClick={() => setPlanes(!planes)} title="Axial, coronal and sagittal together (P)"><LayoutGrid size={14} aria-hidden />3 planes</button>
          <div className="seg" role="group" aria-label="Window">
            <span className="flex items-center pl-2 pr-1 text-ink-3" aria-hidden><Contrast size={13} /></span>
            {(["default", "narrow", "wide"] as const).map((p) => <button key={p} aria-pressed={preset === p} onClick={() => applyPreset(p)}>{p === "default" ? "Default" : p === "narrow" ? "Narrow" : "Wide"}</button>)}
          </div>
          <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={drag === "measure"} onClick={() => setDrag(drag === "measure" ? "window" : "measure")} title="Right-drag on a scan measures a distance instead of changing the window (M)"><Ruler size={14} aria-hidden />{drag === "measure" ? "Right-drag measures" : "Right-drag windows"}</button>
          <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={reading} onClick={() => setReading(!reading)} title="The two scans take the whole height, on neutral grey (R)">{reading ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}{reading ? "Leave reading mode" : "Reading mode"}</button>
          <button className="btn btn-quiet h-[30px] px-2 text-[12.5px]" onClick={() => setHelp(true)} title="Keyboard shortcuts (?)"><Keyboard size={14} aria-hidden />Keys</button>
          <span className="flex flex-wrap items-center gap-1.5" aria-label="Where the outlines come from">
            <SourceTag source={expert("UCSD")} />
            <SourceTag source={aiSource(c.ai)} />
          </span>
          <ul className="ml-auto hidden flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-2 min-[1700px]:flex" aria-label="Key">
            {(["new", "reappeared", "larger", "stable", "smaller", "not_seen"] as const).map((ch) => <li key={ch} className="inline-flex items-center gap-1"><span className="inline-block size-2 rounded-full" style={{ background: CHANGE[ch].hex }} />{CHANGE[ch].word}</li>)}
          </ul>
        </div>

        {well("prior")}
        {well("current")}

        <aside className={`glass col-span-2 flex min-h-[360px] flex-col lg:col-span-1 lg:col-start-3 ${reading ? "lg:row-span-2" : "lg:row-span-3"} lg:row-start-1`} aria-label="Lesion ledger">
          <Ledger c={c} rows={rows} ctx={ctx} prior={pair.prior} current={pair.current} selected={selected} decisions={dec} onSelect={select} onDecide={decide} onLookBack={earlier ? (id) => { setSelected(id); setLooking(id); } : undefined} />
        </aside>

        {reading ? null : <>
        <section className="glass relative col-span-2 min-h-[280px] overflow-hidden lg:col-span-1" aria-label="3D view">
          <Brain3D meshUrl={`${base}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={lesions3d} selected={selected} onSelect={select} slab={slab} distance={385} spin frames={frames} />
          <p className="pointer-events-none absolute left-3.5 top-3 text-[12.5px] text-ink-2"><span className="font-semibold text-ink">3D</span> current scan, lesions at true size; rings are markers</p>
          <p className="pointer-events-none absolute bottom-3 left-3.5 text-[11.5px] text-ink-3">Drag to turn. Click a lesion to open it.</p>
        </section>

        <section className="glass col-span-2 min-h-[280px] lg:col-span-1" aria-label="Draft impression">
          <Draft text={text} inserted={mine} illustrative={text === start && Boolean(start)} editing={editing} checks={checks} openCount={openItems.length} canAdd={canAdd} aiNote={aiNote}
            onEdit={setEditing} onChange={(t) => setDrafts((all) => ({ ...all, [k]: t }))} onReview={review} onAdd={add} onReset={reset} onJump={jump} />
        </section>
        </>}
      </div>
      )}
      {help ? <Shortcuts onClose={() => setHelp(false)} /> : null}
      {exporting ? <ExportDialog c={c} standards={standards} prior={priorTp} current={currentTp} rows={rows} decisions={dec} lookbacks={lbs} draft={text} draftComplete={!openItems.length && Boolean(text.trim())}
        outlineSource={c.ai ? sourceLabel(aiSource(c.ai)) : sourceLabel(expert("UCSD"))} onClose={closeExport} /> : null}
      <p className="px-1 text-[11.5px] text-ink-3">
        Research prototype, not a medical device. Scans and outlines: UCSD-BMETS-Longitudinal (The Cancer Imaging Archive, CC BY 4.0).
      </p>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["↓ / J", "Next lesion"], ["↑ / K", "Previous lesion"], ["Space / N", "Next change missing from the draft"],
  ["Hold B", "Blink: show the prior scan in the current well"], ["P", "Three planes"], ["Z", "Zoom to lesion on or off"],
  ["1 / 2", "T1 with contrast / FLAIR"], ["O", "Outlines: outline, fill, hide"], ["M", "Right-drag measures or windows"],
  ["R", "Reading mode"], ["L", "Look back at earlier scans (new lesions)"], ["Scroll", "Move through images"], ["Right-drag", "Window, or measure"], ["?", "This list"], ["Esc", "Close"],
];

function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={onClose}>
      <div className="glass w-full max-w-[560px] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h2 className="display text-[20px]">Keys</h2><button className="btn btn-quiet h-8 px-2" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button></div>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13.5px]">
          {SHORTCUTS.map(([key, what]) => <div key={key} className="contents"><dt><kbd className="tnum rounded-md bg-black/40 px-1.5 py-0.5 text-[12.5px] font-semibold ring-1 ring-edge">{key}</kbd></dt><dd className="text-ink-2">{what}</dd></div>)}
        </dl>
      </div>
    </div>
  );
}
