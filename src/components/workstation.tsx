"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Niivue } from "@niivue/niivue";
import { ChevronLeft, ChevronRight, Contrast, FileOutput, ScanEye, Keyboard, LayoutGrid, Lock, Maximize2, Server, Microscope, Minimize2, Repeat, Ruler, X, ZoomIn, ZoomOut } from "lucide-react";
import type { Case, CaseIndex, ScanMeta } from "@/lib/domain/types";
import { compare, context, fmtMm, scanNo } from "@/lib/domain/ledger";
import { check, open, revise, sentenceFor, type Decision, type OutlineCall, type OutlineRecord } from "@/lib/domain/draft";
import { isReviewed } from "@/lib/domain/report";
import { earlierScans, emptyLookback, type Lookback, type Verdict } from "@/lib/domain/lookback";
import { draftFor } from "@/lib/domain/drafts";
import { live, type Link as SentenceLink } from "@/lib/domain/link";
import { accrue, emptyReading, type Reading } from "@/lib/domain/timing";
import { ScanView, type Lut, type Overlay, type ScanHandle } from "./scan-view";
import { Draft, Ledger, PriorPicker, Timeline } from "./panels";
import { LookBack } from "./lookback";
import { CHANGE, rgb } from "./status";
import { Mark } from "./mark";
import { SourceTag } from "./source-tag";
import type { Evidence } from "@/lib/server/evidence";
import { ai as aiSource, expert, sourceLabel } from "@/lib/domain/sources";
import type { Standards } from "@/lib/domain/standards";
import { CaseNav } from "./case-nav";
import { ExportDialog } from "./export-dialog";
import { PacsPanel } from "./pacs-panel";
import { accepted, fhirBundle } from "@/lib/domain/exports";
import { LinkDialog } from "./link-dialog";
import { NextStep } from "./next-step";
import { ReportView } from "./report-view";
import { TraceView } from "./trace-view";
import { recordCall, type CallRecord } from "@/lib/domain/trace";
import { ARM_WORD, type Arm } from "@/lib/domain/study";
import { nextStep } from "@/lib/domain/next-step";
import { MODEL_RINGS, SecondReader, type ModelCall } from "./second-reader";
import { matchChecks, type MatchCall } from "@/lib/domain/matches";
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
  const [seq, setSeq] = useState<Seq>("t1c");
  const [overlay, setOverlay] = useState<Overlay>("outline");
  const [zoom, setZoom] = useState(true);
  const [editing, setEditing] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, Record<number, Decision>>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [slice, setSlice] = useState<{ i: number; n: number } | null>(null);
  // Look-back reviews, and the sentences this tool has put in the draft (so they can be rewritten).
  const [lookbacks, setLookbacks] = useState<Record<string, Record<number, Lookback>>>({});
  const [inserted, setInserted] = useState<Record<string, Record<number, string>>>({});
  // Sentences of the reader's own that they accepted as describing a lesion (proposed by Claude).
  const [links, setLinks] = useState<Record<string, Record<number, SentenceLink>>>({});
  const [linking, setLinking] = useState(false);
  const closeLinking = useCallback(() => setLinking(false), []);
  // Reading time per pair of scans, and the label the reader types for their record. Kept
  // in a ref: a clock that ticks every second must not redraw the screen every second.
  const clock = useRef<Record<string, Reading>>({});
  const watch = useRef<{ k: string; lesion: number | null; lookingBack: boolean }>({ k: "", lesion: null, lookingBack: false });
  const [readerLabel, setReaderLabel] = useState("");
  // The model as a second reader: its panel, its white ring, and the reader's calls on its extra marks.
  const [second, setSecond] = useState(false);
  const closeSecond = useCallback(() => setSecond(false), []);
  const [rings, setRings] = useState<Record<string, Record<string, boolean>>>({});
  const [modelCalls, setModelCalls] = useState<Record<string, Record<string, ModelCall>>>({});
  // The reader's answers on the lesion matches the ledger asks them to check (matches.ts).
  const [matchCalls, setMatchCalls] = useState<Record<string, Record<number, MatchCall>>>({});
  // For each call: when, where, and what evidence was in front of the reader (trace.ts).
  const [made, setMade] = useState<Record<string, Record<number, CallRecord>>>({});
  // The reader's call on today's outline, per lesion: accepted, edited or rejected. Kept apart from the call on when it appeared.
  const [outlines, setOutlines] = useState<Record<string, Record<number, OutlineRecord>>>({});
  const [looking, setLooking] = useState<number | null>(null);
  // Reading tools.
  const [blink, setBlink] = useState(false); // the current well shows the prior scan while on
  const [latched, setLatched] = useState(false); // a short tap leaves the prior scan up until the next tap
  const press = useRef<{ at: number; was: boolean } | null>(null);
  const latch = useRef(false);
  // Hold to look and let go to return, as on a workstation; a quick tap (or a click) flips it and leaves it.
  // The times are the events' own, not the clock's when the handler runs: redrawing the scan
  // can hold the page for a moment, and a quick tap must still count as a tap.
  const blinkDown = useCallback((at: number) => {
    if (press.current) return;
    press.current = { at, was: latch.current };
    setBlink(true);
  }, []);
  const blinkUp = useCallback((at: number) => {
    const h = press.current;
    if (!h) return;
    press.current = null;
    latch.current = at - h.at < 300 ? !h.was : false;
    setLatched(latch.current);
    setBlink(latch.current);
  }, []);
  const [planes, setPlanes] = useState(false); // axial, coronal and sagittal together
  // The 3D model is two megabytes: it is fetched after the two scans are on screen, not in competition with them.
  const [scansUp, setScansUp] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setScansUp(true), 10_000); return () => window.clearTimeout(t); }, []);
  const [reading, setReading] = useState(false); // the two scans take the whole height, on neutral grey
  const [drag, setDrag] = useState<"window" | "measure">("window");
  const [preset, setPreset] = useState<"default" | "narrow" | "wide">("default");
  const [wins, setWins] = useState<{ prior?: [number, number]; current?: [number, number] }>({});
  const [help, setHelp] = useState(false);
  // Two views of one read: the scans, and the report built from them. Both use the same state.
  const [view, setView] = useState<"read" | "report" | "trace">("read");
  const [traceId, setTraceId] = useState<number | null>(null);
  // What the address asked for, applied once the saved read is restored (the address wins).
  const fromAddress = useRef<{ pair?: Pair; lesion?: number; arm?: Arm }>({});
  // The study arm of each read (study.ts), set by the study list's link and kept with the read.
  const [arms, setArms] = useState<Record<string, Arm>>({});
  const viewRef = useRef(view);
  useEffect(() => { viewRef.current = view; }, [view]);
  /* eslint-disable react-hooks/set-state-in-effect -- the address is read after hydration, once. */
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const v = q.get("view"), lesion = Number(q.get("lesion"));
    // A link from elsewhere (a CDS Hooks card, a colleague): "?scans=01-02&lesion=17" opens those two scans on that lesion.
    const scans = /^(\d\d)-(\d\d)$/.exec(q.get("scans") ?? "");
    if (scans) fromAddress.current.pair = { prior: scans[1], current: scans[2] };
    if (v !== "trace" && Number.isInteger(lesion) && lesion > 0) fromAddress.current.lesion = lesion;
    const arm = q.get("arm");
    if (arm === "hidden" || arm === "shown") fromAddress.current.arm = arm;
    if (v === "trace" && Number.isInteger(lesion) && lesion > 0) { setTraceId(lesion); setView("trace"); }
    else if (v === "report") setView("report");
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    const u = new URL(location.href);
    if (view === "read") u.searchParams.delete("view"); else u.searchParams.set("view", view);
    if (view === "trace" && traceId != null) u.searchParams.set("lesion", String(traceId)); else u.searchParams.delete("lesion");
    u.searchParams.delete("scans");
    history.replaceState(history.state, "", u);
  }, [view, traceId]);
  const [exporting, setExporting] = useState(false);
  // The imaging archive panel: query, retrieve, send and verify over DICOMweb.
  const [archiving, setArchiving] = useState(false);
  const closeArchive = useCallback(() => setArchiving(false), []);
  const closeExport = useCallback(() => setExporting(false), []);

  // The read survives a refresh: kept in this browser only, per case. Restored once, after
  // the first render, and saved only after that, so an empty start never overwrites it.
  const store = `lesionledger.read.v1.${c.id}`;
  const [restored, setRestored] = useState(false);
  /* eslint-disable react-hooks/set-state-in-effect -- browser storage exists only after hydration, so the saved read is restored here, once. */
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(store) ?? "null");
      if (s?.v === 1) {
        if (s.pair && c.scans.some((x) => x.tp === s.pair.prior) && c.scans.some((x) => x.tp === s.pair.current)) setPair(s.pair);
        setDrafts(s.drafts ?? {}); setDecisions(s.decisions ?? {}); setLookbacks(s.lookbacks ?? {}); setInserted(s.inserted ?? {});
        setLinks(s.links ?? {}); setRings(s.rings ?? {}); setModelCalls(s.modelCalls ?? {}); setMatchCalls(s.matchCalls ?? {}); setMade(s.made ?? {}); setOutlines(s.outlines ?? {}); setArms(s.arms ?? {}); setReaderLabel(typeof s.reader === "string" ? s.reader : "");
      }
    } catch { /* storage off or unreadable: start fresh */ }
    const ask = fromAddress.current;
    const order = c.scans.map((x) => x.tp);
    if (ask.pair && order.indexOf(ask.pair.prior) >= 0 && order.indexOf(ask.pair.prior) < order.indexOf(ask.pair.current)) setPair(ask.pair);
    if (ask.lesion && c.tracks.some((t) => t.id === ask.lesion)) { setSelected(ask.lesion); setZoom(true); }
    // A study link fixes the arm for that pair of scans; once a read has its arm, it keeps it.
    if (ask.arm) { const pr = ask.pair ?? null; if (pr) setArms((all) => (all[keyOf(pr)] ? all : { ...all, [keyOf(pr)]: ask.arm! })); }
    setRestored(true);
  }, [store, c.scans, c.tracks]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!restored) return;
    try { localStorage.setItem(store, JSON.stringify({ v: 1, pair, drafts, decisions, lookbacks, inserted, links, rings, modelCalls, matchCalls, made, outlines, arms, reader: readerLabel })); } catch { /* storage full or off */ }
  }, [restored, store, pair, drafts, decisions, lookbacks, inserted, links, rings, modelCalls, matchCalls, made, outlines, arms, readerLabel]);

  const k = keyOf(pair);
  const start = draftFor(c.id, pair.prior, pair.current);
  const text = drafts[k] ?? start;
  const dec = useMemo(() => decisions[k] ?? {}, [decisions, k]);
  const rows = useMemo(() => compare(c, priorTp, currentTp), [c, priorTp, currentTp]);
  const ctx = useMemo(() => context(c, priorTp, currentTp), [c, priorTp, currentTp]);
  const myLinks = useMemo(() => live(links[k], text), [links, k, text]);
  const checks = useMemo(() => check(text, rows, dec, myLinks), [text, rows, dec, myLinks]);
  const openItems = open(checks);
  const lbs = useMemo(() => lookbacks[k] ?? {}, [lookbacks, k]);
  const mine = useMemo(() => inserted[k] ?? {}, [inserted, k]);
  const earlier = useMemo(() => earlierScans(c, currentTp).length, [c, currentTp]);
  // The sentences the reader's decisions have made ready and the draft does not hold yet.
  const ready = useMemo(() => {
    const r = revise(text, rows, dec, ctx, { lookbacks: lbs, inserted: mine, earlier, links: myLinks });
    if (r.text === text) return [];
    return r.added.filter((id) => !text.includes(r.inserted[id])).map((id) => ({ row: rows.find((x) => x.id === id)!, sentence: r.inserted[id] }));
  }, [text, rows, dec, ctx, lbs, mine, earlier, myLinks]);
  const myOutlines = useMemo(() => outlines[k] ?? {}, [outlines, k]);
  const guide = useMemo(() => nextStep(checks, selected, ready, myOutlines), [checks, selected, ready, myOutlines]);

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

  useEffect(() => { watch.current = { k, lesion: selected, lookingBack: looking != null }; }, [k, selected, looking]);
  useEffect(() => {
    let lastInput = performance.now();
    const touch = () => { lastInput = performance.now(); };
    const events = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
    const id = window.setInterval(() => {
      const w = watch.current;
      if (!w.k) return;
      clock.current[w.k] = accrue(clock.current[w.k] ?? emptyReading(), { visible: document.visibilityState === "visible", idleMs: performance.now() - lastInput, lesion: w.lesion, lookingBack: w.lookingBack });
    }, 1000);
    return () => { window.clearInterval(id); for (const e of events) window.removeEventListener(e, touch, { capture: true }); };
  }, []);
  const readingNow = useCallback(() => clock.current[watch.current.k] ?? emptyReading(), []);
  const toView = (v: "read" | "report") => setView(v);

  const model = c.models?.[currentTp] ?? null;
  // Every model that ran on this scan, the first one first. Each is one more second reader.
  const readers = useMemo(() => (model ? [model, ...(c.moreModels?.[currentTp] ?? [])] : []), [model, c.moreModels, currentTp]);
  // The model stays hidden until every change that needs a line has the reader's own decision.
  // Both calls, on every flagged change, before any model is shown.
  const undecided = rows.filter((r) => r.needsAccount && !isReviewed(r, dec[r.id], myOutlines[r.id]?.call)).length;
  // In the study arm "shown", the models are unlocked from the start and their outlines are on.
  const myArm = arms[k] ?? null;
  const lockCount = myArm === "shown" ? 0 : undecided;
  const myRings = useMemo(() => (lockCount ? {} : rings[k] ?? (myArm === "shown" ? Object.fromEntries(readers.map((m) => [m.key ?? "", true])) : {})), [rings, k, lockCount, myArm, readers]);
  const ringList = useMemo(() => readers.map((m, i) => ({ url: `/data/ucsd/${c.id}/${currentTp}_model${m.key ? `_${m.key}` : ""}_edges.nii.gz`, rgb: MODEL_RINGS[i % MODEL_RINGS.length].rgb, on: Boolean(myRings[m.key ?? ""]) })), [readers, c.id, currentTp, myRings]);
  const setRing = (key: string, on: boolean) => setRings((all) => ({ ...all, [k]: { ...(all[k] ?? {}), [key]: on } }));
  // Opening the second readers after the read draws their outlines on the image, once: what a
  // model outlined is seen on the scan, and a reader who then hides a ring keeps it hidden.
  const openSecond = () => {
    setSecond(true);
    if (!lockCount) setRings((all) => (all[k] ? all : { ...all, [k]: Object.fromEntries(readers.map((m) => [m.key ?? "", true])) }));
  };
  const myCalls = useMemo(() => modelCalls[k] ?? {}, [modelCalls, k]);
  const matchList = useMemo(() => matchChecks(c, priorTp, currentTp), [c, priorTp, currentTp]);
  const myMatches = useMemo(() => matchCalls[k] ?? {}, [matchCalls, k]);
  const setMatch = (id: number, call: MatchCall | null) => setMatchCalls((all) => { const mine = { ...(all[k] ?? {}) }; if (call) mine[id] = call; else delete mine[id]; return { ...all, [k]: mine }; });

  const selRow = rows.find((r) => r.id === selected) ?? null;
  const priorRef = useRef<ScanHandle>(null), currentRef = useRef<ScanHandle>(null);
  const nvs = useRef<{ prior?: Niivue; current?: Niivue }>({});
  const link = () => {
    const { prior, current } = nvs.current;
    if (!prior || !current) return;
    prior.broadcastTo(current, { "2d": true, "3d": false });
    current.broadcastTo(prior, { "2d": true, "3d": false });
  };

  const focus = useCallback((id: number | null, z = zoom, three = planes) => {
    const row = rows.find((r) => r.id === id);
    const e = row ? row.current ?? row.prior : null;
    if (!e) return;
    // The slice where the lesion is largest, which is also the image number the ledger gives.
    for (const ref of [priorRef, currentRef]) ref.current?.focus([e.centroid_vox[0], e.centroid_vox[1], e.axial_slice], z && !three ? 2.2 : 1);
  }, [rows, zoom, planes]);

  const select = (id: number) => { setSelected(id); focus(id); };
  /** Bring a lesion up close on both scans, whatever the view was. Used where the reader asks to be shown one. */
  const show = (id: number) => { setLooking(null); setPlanes(false); setZoom(true); setSelected(id); focus(id, true, false); };
  // Close in on the lesion, or back out to the whole slice. With no lesion chosen it goes to
  // the first one that needs a line, so the button always does something you can see.
  const zoomedIn = zoom && selected != null && !planes;
  const toggleZoom = () => {
    if (selected == null || planes) {
      const first = selected ?? (openItems[0]?.row ?? rows.find((r) => r.needsAccount) ?? rows.find((r) => r.current) ?? rows[0])?.id;
      if (first != null) show(first);
      return;
    }
    setZoom(!zoom);
    focus(selected, !zoom, false);
  };
  const choose = (p: Pair) => { setPair(p); setSelected(null); setEditing(false); setLooking(null); latch.current = false; setLatched(false); setBlink(false); };

  const review = () => {
    if (!openItems.length) return;
    const at = openItems.findIndex((x) => x.row.id === selected);
    select(openItems[(at + 1) % openItems.length].row.id);
  };

  /** Bring the draft in line with the decisions; sentences this tool wrote are rewritten. */
  const write = (nextDec: Record<number, Decision>, nextLbs: Record<number, Lookback>) => {
    const r = revise(text, rows, nextDec, ctx, { lookbacks: nextLbs, inserted: mine, earlier, links: myLinks });
    setDrafts((all) => ({ ...all, [k]: r.text }));
    setInserted((all) => ({ ...all, [k]: r.inserted }));
  };
  const note = (id: number, d: Decision | null, via: CallRecord["via"], lb?: Lookback | null) => {
    const row = rows.find((r) => r.id === id);
    setMade((all) => {
      const mineNow = { ...(all[k] ?? {}) };
      if (d && row) mineNow[id] = recordCall(c, row, ctx, d, via, lb, undefined, myArm === "shown"); else delete mineNow[id];
      return { ...all, [k]: mineNow };
    });
  };
  const decide = (id: number, d: Decision | null, via: CallRecord["via"] = "ledger") => {
    note(id, d, via, lbs[id] ?? null);
    const nextDec = { ...dec };
    if (d) nextDec[id] = d; else delete nextDec[id];
    // A decision made in the ledger replaces any look-back reading for that lesion (its marks are kept).
    const nextLbs = lbs[id] ? { ...lbs, [id]: { ...lbs[id], verdict: null } } : lbs;
    setDecisions((all) => ({ ...all, [k]: nextDec }));
    setLookbacks((all) => ({ ...all, [k]: nextLbs }));
    if (mine[id] !== undefined) write(nextDec, nextLbs); // already in the draft: the draft follows
  };
  const setOutline = (id: number, call: OutlineCall | null, via: OutlineRecord["via"] = "ledger") => {
    const was = myOutlines[id]?.call;
    setOutlines((all) => {
      const mineNow = { ...(all[k] ?? {}) };
      if (call) mineNow[id] = { call, at: new Date().toISOString(), via }; else delete mineNow[id];
      return { ...all, [k]: mineNow };
    });
    if (call === "rejected") decide(id, "not_a_lesion", via);
    else if (was === "rejected" && dec[id] === "not_a_lesion") decide(id, null, via);
    if (call === "edited") window.open(`/trainer/${c.id}?scan=${currentTp}&start=expert&lesion=${id}`, "_blank", "noopener");
  };
  const FROM_VERDICT: Record<Verdict, Decision> = { prior_correlate: "seen_before", no_correlate: "confirmed", limited: "limited" };
  const setLookback = (id: number, lb: Lookback) => {
    const nextLbs = { ...lbs, [id]: lb };
    const nextDec = { ...dec };
    if (lb.verdict) nextDec[id] = FROM_VERDICT[lb.verdict]; else delete nextDec[id];
    if (lb.verdict !== lbs[id]?.verdict || lb.revealed !== lbs[id]?.revealed || JSON.stringify(lb.marks) !== JSON.stringify(lbs[id]?.marks)) note(id, nextDec[id] ?? null, "look back", lb);
    setLookbacks((all) => ({ ...all, [k]: nextLbs }));
    setDecisions((all) => ({ ...all, [k]: nextDec }));
    if (mine[id] !== undefined) write(nextDec, nextLbs);
  };
  const add = () => write(dec, lbs);
  const reset = () => {
    const without = <T,>(all: Record<string, T>) => { const n = { ...all }; delete n[k]; return n; };
    setDrafts(without); setDecisions(without); setLookbacks(without); setInserted(without); setLinks(without); setRings(without); setModelCalls(without); setMatchCalls(without); setMade(without); setOutlines(without); setArms(without);
    setEditing(false);
    setLooking(null);
  };
  /** A sentence in the draft reopens the evidence behind it: the look back if there was one. */
  const jump = (id: number) => { if (lbs[id]?.verdict && rows.some((r) => r.id === id && r.current)) { setSelected(id); setLooking(id); } else { setLooking(null); select(id); } };
  /** From the report back to the evidence: the reader's marks if they made any, otherwise the lesion up close. */
  const openEvidence = (id: number) => {
    setView("read");
    const lb = lbs[id];
    if (lb && (lb.verdict || Object.keys(lb.marks).length) && rows.some((r) => r.id === id && r.current)) { setSelected(id); setLooking(id); }
    else show(id);
  };
  const lookRow = looking != null ? rows.find((r) => r.id === looking && r.current) ?? null : null;
  const lookLb = lookRow ? lbs[lookRow.id] ?? emptyLookback() : null;
  const lookSentence = lookRow && lookLb?.verdict ? sentenceFor(lookRow, FROM_VERDICT[lookLb.verdict], ctx, lookLb, earlier) : null;

  const lesions3d = useMemo<Lesion3D[]>(() => rows.map((r) => {
    const e = r.current ?? r.prior!;
    return { id: r.id, mesh: `t${r.id}_${r.current ? currentTp : priorTp}`, color: CHANGE[r.change].hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
  }), [rows, priorTp, currentTp]);
  const slab = selRow ? (selRow.current ?? selRow.prior!).centroid_mm[2] : null;

  // The time-lapse: every scan in turn, each lesion coloured by what it did since the scan before.
  // Only the scans up to the current one: a read at month 7 does not know month 11.
  const frames = useMemo<Frame3D[]>(() => c.scans.slice(0, c.scans.findIndex((s) => s.tp === currentTp) + 1).map((s, i) => {
    const before = i ? c.scans[i - 1].tp : s.tp;
    const lesions = compare(c, before, s.tp).map((r): Lesion3D => {
      const e = r.current ?? r.prior!;
      return { id: r.id, mesh: `t${r.id}_${r.current ? s.tp : before}`, color: i ? CHANGE[r.change].hex : CHANGE.stable.hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
    });
    return { label: `Scan ${scanNo(s.tp)}${s.months_from_first ? `, month ${s.months_from_first}` : ", first scan"}${s.field_strength_t ? `, ${s.field_strength_t} T` : ""}`, lesions };
  }), [c, currentTp]);

  const base = `/data/ucsd/${c.id}`;
  // T1 before contrast is offered only when both scans on screen have it.
  const hasPre = !!ctx.prior.window_t1n && !!ctx.current.window_t1n;
  const seqNow: Seq = seq === "t1n" && !hasPre ? "t1c" : seq;
  const baseWindow = (role: "prior" | "current"): [number, number] => { const m = role === "prior" ? ctx.prior : ctx.current; return windowOf(m, seqNow); };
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
      "1": () => setSeq("t1c"), "2": () => setSeq("t2f"), "3": () => { if (hasPre) setSeq("t1n"); },
      o: () => setOverlay(overlay === "outline" ? "fill" : overlay === "fill" ? "off" : "outline"),
      z: toggleZoom,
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
      if (viewRef.current !== "read") { if (e.key === "Escape") setView(viewRef.current === "trace" ? "report" : "read"); return; }
      const key = e.key.toLowerCase();
      if (key === "b") { if (!e.repeat) blinkDown(e.timeStamp); return; }
      const run = keys.current[key];
      if (!run || e.repeat) return;
      e.preventDefault();
      run();
    };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "b") blinkUp(e.timeStamp); };
    // If the window loses the keyboard mid-hold, the key-up never arrives: treat it as a release.
    const lost = () => { if (press.current) { press.current = null; latch.current = false; setLatched(false); setBlink(false); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", lost);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", lost); };
  }, [blinkDown, blinkUp]);

  const at = rows.findIndex((r) => r.id === selected);
  // While a scan is arriving, its pane shows a small picture of the slice the viewer will open on:
  // the middle one, or the one being read when the comparison changes. Drawn by the server from
  // the same display volume, in the same orientation and window (lib/server/slice), over the
  // whole slice; not offered when the view is closed in on a lesion or split into three planes.
  const previewOf = (tp: string) => {
    if (seqNow === "t1n" || zoomedIn || planes) return null;
    const [nx, ny, nz] = c.shape, across = nx * c.voxel_mm[0], down = ny * c.voxel_mm[1], fov = Math.ceil(Math.max(across, down));
    const image = slice?.i ?? Math.round(nz / 2 - 0.5) + 1;
    return { src: `/api/slice?case=${c.id}&scan=${tp}&x=${Math.round((nx - 1) / 2)}&y=${Math.round((ny - 1) / 2)}&image=${image}&fov=${fov}&size=320&seq=${seqNow}`, w: fov / across, h: fov / down };
  };
  const well = (role: "prior" | "current") => {
    const tp = pair[role], meta = role === "prior" ? ctx.prior : ctx.current;
    const flipped = role === "current" && blink; // the prior scan, shown in the current well
    const shown = flipped ? ctx.prior : meta;
    const w = wins[role];
    const entry = selRow ? (role === "prior" || flipped ? selRow.prior : selRow.current) : null;
    // On the prior image, its label is the control that changes which earlier scan it is (when there is a choice).
    const pickPrior = role === "prior" && c.scans.findIndex((s) => s.tp === pair.current) >= 2
      ? <PriorPicker c={c} prior={pair.prior} current={pair.current} onPick={(prior) => choose({ prior, current: pair.current })} /> : null;
    return (
      <div className={`well relative h-[220px] sm:h-[300px] lg:h-auto lg:min-h-0 ${flipped ? "ring-2 ring-larger" : ""}`}>
        <ScanView
          ref={role === "prior" ? priorRef : currentRef}
          image={`${base}/${tp}_${seqNow}.nii.gz`}
          labels={`${base}/${tp}_lesions.nii.gz`}
          edges={`${base}/${tp}_edges.nii.gz`}
          window={windowOf(meta, seqNow)}
          lut={lut}
          overlay={overlay}
          view={planes ? "multiplanar" : "axial"}
          alt={role === "current" ? { image: `${base}/${priorTp}_${seqNow}.nii.gz`, window: baseWindow("prior") } : null}
          rings={role === "current" ? ringList : undefined}
          showAlt={flipped}
          preview={previewOf(tp)}
          drag={drag}
          onWindow={(lo, hi) => setWins((all) => ({ ...all, [role]: [Math.round(lo), Math.round(hi)] }))}
          onReady={(nv) => { nvs.current[role] = nv; link(); if (selected != null) focus(selected); if (role === "current") setScansUp(true); }}
          onSlice={role === "current" ? (i, n) => setSlice({ i, n }) : undefined}
        />
        {/* Top left: which scan this is. Top right: how it was acquired and how it is displayed. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2 text-[12px]">
          {role === "prior" && pickPrior ? pickPrior : (
          <p className={`whitespace-nowrap rounded-md px-1.5 py-0.5 backdrop-blur ${flipped ? "bg-larger text-[#1a1203]" : "bg-black/55"}`}>
            <span className="font-semibold">{flipped || role === "prior" ? "Prior" : "Current"}</span>{" "}
            <span className={`tnum ${flipped ? "" : "text-ink-2"}`}>scan {scanNo(flipped ? priorTp : tp)}<span className="max-sm:hidden"> · {shown.months_from_first ? `month ${shown.months_from_first}` : "first scan"}</span>{flipped ? (latched ? " · blink on, press B to return" : ", shown while you hold B") : ""}</span>
          </p>
          )}
          <p className="tnum whitespace-nowrap rounded-md bg-black/55 px-1.5 py-0.5 text-right text-ink-2 backdrop-blur">
            {SEQ_WORD[seqNow]}{shown.field_strength_t ? ` · ${shown.field_strength_t} T` : ""}
            {role === "current" && !flipped && ctx.monthsBetween ? <span className="hidden min-[1400px]:inline"> · {ctx.monthsBetween} mo after prior</span> : null}
            {w && !flipped ? <span className="text-ink-3 max-sm:hidden"> · W {w[1] - w[0]} L {Math.round((w[0] + w[1]) / 2)}</span> : null}
          </p>
        </div>
        {/* Bottom left: the lesion in view, with a way to step to the next one without leaving the image. */}
        {selRow ? (
          <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-black/60 py-0.5 pl-1.5 pr-0.5 text-[12px] backdrop-blur">
            <span className="inline-block size-2 rounded-full" style={{ background: CHANGE[selRow.change].hex }} />
            <span className="tnum font-semibold">{selRow.label}</span>
            <span className="tnum text-ink-2">{entry ? fmtMm(entry.diameter_mm) : "not on this scan"}</span>
            {role === "current" && rows.length > 1 ? (
              <span className="ml-1 flex items-center border-l border-white/15 pl-0.5">
                <button className="grid size-6 place-items-center rounded text-ink-2 hover:bg-white/10 hover:text-ink" onClick={() => step(-1)} aria-label="Previous lesion" title="Previous lesion (↑)"><ChevronLeft size={15} aria-hidden /></button>
                <span className="tnum px-0.5 text-ink-3">{at + 1}/{rows.length}</span>
                <button className="grid size-6 place-items-center rounded text-ink-2 hover:bg-white/10 hover:text-ink" onClick={() => step(1)} aria-label="Next lesion" title="Next lesion (↓)"><ChevronRight size={15} aria-hidden /></button>
              </span>
            ) : null}
          </div>
        ) : role === "prior" ? (
          <p className="pointer-events-none absolute bottom-2 left-2 hidden rounded-md bg-black/55 px-1.5 py-0.5 text-[11.5px] text-ink-3 backdrop-blur lg:block">Scroll: images · right-drag: {drag === "measure" ? "measure" : "window"} · hold B: blink</p>
        ) : rows.length ? (
          <button className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[12px] text-ink-2 backdrop-blur hover:text-ink" onClick={() => select(rows[0].id)}>Go to the first lesion <span className="text-ink-3">(↓)</span></button>
        ) : null}
        {slice ? <p className={`tnum pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] text-ink-2 backdrop-blur max-sm:bottom-auto max-sm:top-8 ${role === "prior" ? "max-sm:hidden" : ""}`}>Image {slice.i}<span className="max-sm:hidden"> of {slice.n}</span></p> : null}
      </div>
    );
  };

  const guideProps = { step: guide, models: readers.length, onShow: show, onOutline: (id: number, o: OutlineCall) => setOutline(id, o, "guide"), onDecide: (id: number, d: Decision) => decide(id, d, "guide"), onAdd: add, onModels: openSecond, onExport: () => setExporting(true), onPacs: () => setArchiving(true) };

  return (
    <>
    <div className="relative isolate mx-auto flex min-h-dvh max-w-[1760px] flex-col gap-2 overflow-x-clip p-2 max-lg:pb-[190px] print:hidden lg:h-dvh lg:min-h-[620px]" aria-hidden={view !== "read" ? true : undefined}>
      {/* The room's light: warm while a change is missing from the draft, cool once none is. */}
      {reading
        ? <div aria-hidden className="fixed inset-0 -z-10 bg-[#0a0a0b]" /> /* neutral grey around the images while reading */
        : <div aria-hidden className="roomlight" style={{ background: openItems.length ? "rgb(255 107 87 / 0.5)" : "rgb(55 198 192 / 0.42)" }} />}
      {/* Two groups. What is on screen (the patient and the two scans being compared), then the views
          and actions. With room they share one line; without it the second group moves to the line
          below, so the choice of scans is always shown whole and never has to be scrolled to. */}
      <header className="glass flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3 py-1.5 max-lg:gap-y-2">
        <div className="flex min-w-0 max-w-full items-center gap-x-2.5 max-lg:contents">
        <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="LesionLedger, home"><Mark size={22} /><span className="display hidden text-[17px] 2xl:inline">LesionLedger</span></Link>
        <label className="flex shrink-0 items-center gap-2 text-[12.5px] text-ink-3">
          <span className="hidden min-[1500px]:inline">Case</span>
          <select value={c.id} onChange={(e) => router.push(`/case/${e.target.value}`)} aria-label="Case" className="h-8 max-w-[176px] rounded-lg bg-black/40 px-2 text-[13px] text-ink ring-1 ring-edge">
            {cases.map((x) => <option key={x.id} value={x.id}>{x.id} ({x.primary.toLowerCase()})</option>)}
          </select>
        </label>
        {/* Only a patient with more comparisons than a whole line holds makes this strip scroll. */}
        <div className="scroll min-w-0 overflow-x-auto"><Timeline c={c} prior={pair.prior} current={pair.current} onPick={(prior, current) => choose({ prior, current })} /></div>
        </div>
        <div className="flex min-w-0 grow items-center gap-x-2.5 max-lg:contents">
        <div className="shrink-0"><CaseNav id={c.id} at="" view={view === "trace" ? "report" : view} onView={toView} /></div>
        {myArm ? <Link href="/study" className="shrink-0 rounded-lg bg-back/12 px-2.5 py-1 text-[12.5px] font-semibold text-back ring-1 ring-back/40" title="This read is part of the reader study">Study read · {ARM_WORD[myArm]}</Link> : null}
        <div className="ml-auto flex shrink-0 items-center gap-2 max-lg:ml-0 max-lg:shrink max-lg:flex-wrap">
          <Link href="/tissue" className="btn btn-quiet h-8 px-2 text-[12.5px]" title="Resected lesions with their tissue slides"><Microscope size={14} aria-hidden /><span className="hidden min-[1600px]:inline">Tissue cases</span><span className="sr-only min-[1600px]:hidden">Tissue cases</span></Link>
          {model ? <button className="btn h-8 whitespace-nowrap px-2.5 text-[12.5px]" onClick={second ? closeSecond : openSecond} aria-pressed={second} aria-label="Second reader" title={lockCount ? `${readers.length > 1 ? `${readers.length} research models have` : "A research model has"} outlined this scan. Shown after your own read: ${lockCount} change${lockCount === 1 ? "" : "s"} still to decide.` : `What ${readers.length > 1 ? `${readers.length} research models` : "a research model"} outlined on this scan, beside your read.`}><ScanEye size={14} aria-hidden /><span className="min-[1700px]:hidden">AI read</span><span className="hidden min-[1700px]:inline">AI second read</span>{lockCount ? <Lock size={11} aria-hidden className="text-ink-3" /> : null}</button> : null}
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={() => setArchiving(true)} aria-label="PACS" title="The imaging archive: query, retrieve, send this scan's outlines and report, and verify the round trip"><Server size={14} aria-hidden /><span className="max-[1399px]:hidden">PACS</span></button>
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={() => setExporting(true)}><FileOutput size={14} aria-hidden />Export</button>
          <p role="status" className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[13px] font-semibold ring-1 ${openItems.length ? "bg-new/12 text-new ring-new/40" : "bg-smaller/10 text-smaller ring-smaller/35"}`}>
            {openItems.length ? `${openItems.length} change${openItems.length === 1 ? "" : "s"} not in the draft` : "Draft accounts for every change"}
          </p>
        </div>
        </div>
      </header>

      {lookRow && lookLb ? (
        <LookBack key={`${k}-${lookRow.id}`} c={c} row={lookRow} ctx={ctx} currentTp={currentTp} value={lookLb} onChange={(lb) => setLookback(lookRow.id, lb)}
          sentence={lookSentence} inDraft={Boolean(lookSentence && text.includes(lookSentence))} onUse={add} onClose={() => { setLooking(null); }} evidence={evidence} />
      ) : (
      <>
      {/* One row of reading tools, over the full width. Short names; each says more on hover.
          On a phone the row scrolls sideways instead of wrapping, so the scans are on the first screen. */}
      <div className="glass scroll flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2.5 py-1.5 max-lg:flex-nowrap max-lg:overflow-x-auto max-lg:[&>*]:shrink-0" role="toolbar" aria-label="Reading tools">
        <div className="seg" role="group" aria-label="Sequence">
          <button aria-pressed={seqNow === "t1c"} onClick={() => setSeq("t1c")} title="T1 with contrast (1)">T1 + contrast</button>
          {hasPre ? <button aria-pressed={seqNow === "t1n"} onClick={() => setSeq("t1n")} title="T1 before contrast (3). Bright here too means it is not enhancement.">T1 pre</button> : null}
          <button aria-pressed={seqNow === "t2f"} onClick={() => setSeq("t2f")} title="FLAIR (2)">FLAIR</button>
        </div>
        <div className="seg" role="group" aria-label="Lesion outlines">
          <button aria-pressed={overlay === "outline"} onClick={() => setOverlay("outline")} title="A thin ring just outside each lesion (O)">Outline</button>
          <button aria-pressed={overlay === "fill"} onClick={() => setOverlay("fill")}>Fill</button>
          <button aria-pressed={overlay === "off"} onClick={() => setOverlay("off")} title="Look at the lesion itself, with nothing drawn on it">Hide</button>
        </div>
        <div className="seg" role="group" aria-label="Window">
          <span className="flex items-center pl-2 pr-1 text-ink-3" aria-hidden><Contrast size={13} /></span>
          {(["default", "narrow", "wide"] as const).map((p) => <button key={p} aria-pressed={preset === p} onClick={() => applyPreset(p)}>{p === "default" ? "Default" : p === "narrow" ? "Narrow" : "Wide"}</button>)}
        </div>
        <span className="mx-0.5 hidden h-5 w-px bg-edge lg:block" aria-hidden />
        <button className={`btn h-[30px] px-2.5 text-[12.5px] ${blink ? "bg-larger text-[#1a1203]" : ""}`} aria-pressed={blink} title="Click, or tap B: the current scan flips to the prior at the same place, and back. Holding B shows it only while held."
          onPointerDown={(e) => blinkDown(e.timeStamp)} onPointerUp={(e) => blinkUp(e.timeStamp)} onPointerLeave={(e) => { if (press.current) blinkUp(e.timeStamp); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat) blinkDown(e.timeStamp); }} onKeyUp={(e) => { if (e.key === "Enter") blinkUp(e.timeStamp); }}>
          <Repeat size={14} aria-hidden />{blink ? "Showing prior" : "Blink prior"}
        </button>
        <button className={`btn h-[30px] px-2.5 text-[12.5px] ${zoomedIn ? "bg-glass-2 ring-1 ring-edge-strong" : ""}`} disabled={!rows.length} onClick={toggleZoom}
          title={zoomedIn ? "Back to the whole slice (Z)" : selected == null ? "Go to the first lesion that needs a line and close in on it (Z)" : "Close in on the chosen lesion on both scans (Z)"}>
          {zoomedIn ? <ZoomOut size={14} aria-hidden /> : <ZoomIn size={14} aria-hidden />}{zoomedIn ? "Whole slice" : "Zoom to lesion"}
        </button>
        <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={planes} onClick={() => setPlanes(!planes)} title="Axial, coronal and sagittal together (P)"><LayoutGrid size={14} aria-hidden />3 planes</button>
        <button className="btn h-[30px] px-2.5 text-[12.5px] max-lg:hidden" aria-pressed={drag === "measure"} onClick={() => setDrag(drag === "measure" ? "window" : "measure")} title="On: right-drag on a scan measures a distance. Off: right-drag changes the window (M)"><Ruler size={14} aria-hidden />Measure</button>
        <button className="btn h-[30px] px-2.5 text-[12.5px]" aria-pressed={reading} onClick={() => setReading(!reading)} title="The two scans take the whole height, on neutral grey (R)">{reading ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}{reading ? "Leave reading mode" : "Reading mode"}</button>
        <button className="btn btn-quiet h-[30px] px-2 text-[12.5px] max-lg:hidden" onClick={() => setHelp(true)} title="Keyboard shortcuts (?)"><Keyboard size={14} aria-hidden />Keys</button>
        <ul className="ml-auto hidden flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-2 min-[1500px]:flex" aria-label="Outline colours">
          {(["new", "reappeared", "larger", "stable", "smaller", "not_seen"] as const).map((ch) => <li key={ch} className="inline-flex items-center gap-1"><span className="inline-block size-2 rounded-full" style={{ background: CHANGE[ch].hex }} />{CHANGE[ch].word}</li>)}
        </ul>
      </div>

      {/* The images get the height. Beside them, over the full height: the ledger, where the
          reader decides. Under them: the whole brain and the draft the ledger is checked
          against, in a strip that always fits; reading mode hands that strip back to the images. */}
      <div className={`grid min-h-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_390px] ${reading ? "lg:grid-rows-[minmax(0,1fr)]" : "lg:grid-rows-[minmax(0,1fr)_clamp(216px,32dvh,330px)]"}`}>
        {/* On a phone the two scans stay at the top while the page scrolls under them: whatever
            is pressed further down, its effect on the images is in view. */}
        <div className="col-span-2 grid grid-cols-2 gap-2 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:-mx-2 max-lg:bg-room max-lg:px-2 max-lg:py-1.5 lg:contents">
          {well("prior")}
          {well("current")}
        </div>

        <aside className={`glass relative col-span-2 flex min-h-[360px] flex-col max-lg:order-2 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:min-h-0 ${reading ? "" : "lg:row-span-2"}`} aria-label="Lesion ledger">
          <Ledger c={c} rows={rows} ctx={ctx} prior={pair.prior} current={pair.current} selected={selected} decisions={dec} outlines={myOutlines} checks={matchList} matchCalls={myMatches} onMatch={setMatch} asking={guide.kind === "decide" || guide.kind === "outline" ? { id: guide.row.id, what: guide.kind } : null} onSelect={select} onDecide={(id, d) => decide(id, d, "ledger")} onOutline={(id, o) => setOutline(id, o, "ledger")}
            after={lockCount || !readers.length ? null : (id) => readers.map((m) => ({ model: m.model, outlined: m.lesions.find((l) => l.lesion === `L${id}`)?.status === "both" }))}
            onShowModels={(id) => { for (const m of readers) setRing(m.key ?? "", true); show(id); }} onLookBack={earlier ? (id) => { setSelected(id); setLooking(id); } : undefined} />
                {second && model ? <SecondReader trainer={`/trainer/${c.id}?scan=${currentTp}`} scan={currentTp} readers={readers} rows={rows} undecided={lockCount} rings={myRings} calls={myCalls} voxelMm={c.voxel_mm}
            onRing={setRing}
            onCall={(id, call) => setModelCalls((all) => { const mine = { ...(all[k] ?? {}) }; if (call) mine[id] = call; else delete mine[id]; return { ...all, [k]: mine }; })}
            onShowLesion={(id) => { for (const m of readers) setRing(m.key ?? "", true); select(id); }}
            onShowPlace={(vox, key) => { setRing(key, true); for (const ref of [priorRef, currentRef]) ref.current?.focus(vox, planes ? 1 : 2.2); }}
            onClose={closeSecond} /> : null}
        </aside>

        {reading ? null : (
          // The strip under the images. The draft gets the wider share: its buttons need the room.
          <div className="col-span-2 grid min-h-0 gap-2 max-lg:contents lg:col-start-1 lg:row-start-2 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)]">
            <section className="glass relative min-h-[260px] overflow-hidden max-lg:order-3 max-lg:col-span-2 lg:min-h-0" aria-label="3D view">
              {scansUp
                ? <Brain3D meshUrl={`${base}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={lesions3d} selected={selected} onSelect={select} slab={slab} distance={385} spin frames={frames} />
                : <div className="grid h-full min-h-[inherit] place-items-center text-[12.5px] text-ink-3">Building the 3D view</div>}
              <p className="pointer-events-none absolute left-3 top-2.5 text-[12.5px] text-ink-2"><span className="font-semibold text-ink">3D</span> current scan, true size</p>
              <p className="pointer-events-none absolute bottom-2.5 left-3 hidden text-[11.5px] text-ink-3 2xl:block">Drag to turn. Click a lesion to open it.</p>
            </section>
            <section className="glass flex flex-col overflow-hidden max-lg:order-1 max-lg:col-span-2 lg:min-h-0" aria-label="Draft impression">
              <Draft text={text} inserted={mine} illustrative={text === start && Boolean(start)} editing={editing} checks={checks} claude={ai.provider !== "none"} links={myLinks} onLink={() => setLinking(true)}
                onEdit={setEditing} onChange={(t) => setDrafts((all) => ({ ...all, [k]: t }))} onReset={reset} onJump={jump}>
                <NextStep variant="panel" {...guideProps} />
              </Draft>
            </section>
          </div>
        )}
      </div>
      </>
      )}
      {lookRow && lookLb ? null : <NextStep variant="bar" {...guideProps} />}
      {help ? <Shortcuts onClose={() => setHelp(false)} /> : null}
      {linking ? <LinkDialog caseId={c.id} prior={priorTp} current={currentTp} draft={text} rows={rows} onClose={closeLinking}
        onAccept={(a) => { setLinks((all) => ({ ...all, [k]: { ...myLinks, ...Object.fromEntries(a.links.map((l) => [l.lesion, l])) } })); setLinking(false); }} /> : null}
      {archiving ? (() => {
        const good = accepted(rows, dec);
        return <PacsPanel patient={c.id} tp={currentTp} undecided={lockCount} accepted={good.length} firstAccepted={good[0]?.label} onClose={closeArchive}
          bundle={standards && good.length ? () => fhirBundle({ c, standards, prior: priorTp, current: currentTp, rows, decisions: dec, outlines: myOutlines, lookbacks: lbs, outlineSource: sourceLabel(expert("UCSD")), at: new Date().toISOString(), draft: !openItems.length && text.trim() ? text : null }) : null} />;
      })() : null}
      {exporting ? <ExportDialog c={c} standards={standards} prior={priorTp} current={currentTp} rows={rows} decisions={dec} outlines={myOutlines} matchCalls={myMatches} lookbacks={lbs} draft={text} draftComplete={!openItems.length && Boolean(text.trim())}
        outlineSource={sourceLabel(expert("UCSD"))} second={readers.length ? { models: readers, calls: myCalls } : null} study={myArm ? { arm: myArm } : null} reader={readerLabel} onReader={setReaderLabel} reading={readingNow} onClose={closeExport} /> : null}
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[11.5px] text-ink-3">
        {lookRow && lookLb ? null : (
          <span className="flex flex-wrap items-center gap-1.5" aria-label="Where the outlines come from">
            <SourceTag source={expert("UCSD")} />
            <SourceTag source={aiSource(c.ai)} />
          </span>
        )}
        <span>Research prototype, not a medical device. Scans and outlines: UCSD-BMETS-Longitudinal (The Cancer Imaging Archive, CC BY 4.0).</span>
      </footer>
    </div>
    {view === "report" ? (
      <ReportView c={c} prior={priorTp} current={currentTp} rows={rows} ctx={ctx} decisions={dec} outlines={myOutlines} lookbacks={lbs} text={text} illustrative={text === start && Boolean(start)}
        inserted={mine} links={myLinks} checks={checks} models={readers} calls={myCalls} reader={readerLabel} modelsShown={myArm === "shown"}
        map={<Brain3D meshUrl={`${base}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={lesions3d} selected={null} distance={360} spin />}
        onOpen={openEvidence} onTrace={(id) => { setTraceId(id); setView("trace"); }} onBack={() => setView("read")} onModels={() => { setView("read"); openSecond(); }} />
    ) : null}
    {view === "trace" && traceId != null ? (
      <TraceView c={c} rows={rows} ctx={ctx} id={traceId} decisions={dec} outlines={myOutlines} lookbacks={lbs} made={made[k] ?? {}} text={text} inserted={mine} links={myLinks}
        standards={standards} models={readers} undecided={lockCount} outlineSource={sourceLabel(expert("UCSD"))}
        onOpen={openEvidence} onReport={() => setView("report")} />
    ) : null}
    </>
  );
}

type Seq = "t1c" | "t1n" | "t2f";
const SEQ_WORD: Record<Seq, string> = { t1c: "T1+C", t1n: "T1 pre", t2f: "FLAIR" };
const windowOf = (m: ScanMeta, seq: Seq): [number, number] => (seq === "t2f" ? m.window_t2f : seq === "t1n" ? m.window_t1n ?? m.window_t1c : m.window_t1c);

const SHORTCUTS: [string, string][] = [
  ["↓ / J", "Next lesion"], ["↑ / K", "Previous lesion"], ["Space / N", "Next change that is not in the draft"],
  ["B", "Blink: tap to flip the current well to the prior scan and back; hold to show it only while held"], ["P", "Three planes"], ["Z", "Close in on the lesion, or back to the whole slice"],
  ["1 / 2 / 3", "T1 with contrast / FLAIR / T1 before contrast"], ["O", "Outlines: outline, fill, hide"], ["M", "Right-drag measures or windows"],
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
