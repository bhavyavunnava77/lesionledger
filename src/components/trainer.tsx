"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Niivue } from "@niivue/niivue";
import { Brush, Download, Eraser, Eye, Grid2x2, Lasso, RotateCcw, Save, Sparkles, Trash2, Undo2 } from "lucide-react";
import type { Case, Vec3 } from "@/lib/domain/types";
import { correctionRecord, correctionStats, regionsOf, removeRegionAt, type CorrectionRecord, type Region } from "@/lib/domain/correction";
import { APP } from "@/lib/domain/exports";
import { accrue, emptyReading, fmtSeconds, type Reading } from "@/lib/domain/timing";
import { Mark } from "./mark";

// The trainer. One scan, in its own window. The model's outline is loaded as a layer the
// reader can change, with the tools a radiologist expects for outlining small lesions:
// a loop that fills, a brush, a fill that grows from one click on the lesion, and the
// reverse of each, down to taking a whole mark out with one click. The clock counts
// active time. On Save the app measures what the reader changed, and keeps the corrected
// outline: the training target for a later version of the model. The expert's outline is
// never shown here.

type Tool = "loop" | "brush" | "grow" | "erase_loop" | "erase_brush" | "remove" | "look";
const TOOLS: { key: Tool; word: string; hint: string; keyboard: string }[] = [
  { key: "loop", word: "Loop", hint: "draw a loop around the lesion", keyboard: "O" },
  { key: "brush", word: "Brush", hint: "paint over the lesion", keyboard: "B" },
  { key: "grow", word: "Grow", hint: "click on the lesion; the wheel makes it tighter or looser", keyboard: "G" },
  { key: "erase_loop", word: "Loop", hint: "loop around what is not a lesion", keyboard: "E" },
  { key: "erase_brush", word: "Brush", hint: "rub out", keyboard: "R" },
  { key: "remove", word: "Whole region", hint: "click a region to take all of it out", keyboard: "X" },
  { key: "look", word: "Look only", hint: "nothing is drawn; scroll and click freely", keyboard: "V" },
];
const ICON = { loop: Lasso, brush: Brush, grow: Sparkles, erase_loop: Lasso, erase_brush: Eraser, remove: Trash2, look: Eye };
const SIZES = [1, 3, 5]; // brush width in voxels
const REACHES = [5, 8, 12]; // how far a grown region may spread from the click, in mm
type Seq = { key: "t1c" | "t1n" | "t2f"; word: string; window: [number, number] };

export function Trainer({ c, tp, modelKey = "", expert = false, focus = null }: {
  c: Case; tp: string; /** Which model's outline to start from; empty for the first model run. */ modelKey?: string;
  /** Start from the expert's outline instead of a model's: "Edit outline" on the reading screen. */ expert?: boolean;
  /** The lesion to open on. */ focus?: number | null;
}) {
  const meta = c.scans.find((s) => s.tp === tp)!;
  const run = (modelKey ? c.moreModels?.[tp]?.find((m) => m.key === modelKey) : c.models?.[tp]) ?? null;
  // What the editable layer starts from, named the same way in the record either way.
  const model = useMemo(() => (expert ? { model: "Expert annotation (UCSD)", version: "dataset outline", ran_at: "" } : run), [expert, run]);
  const base = `/data/ucsd/${c.id}`;
  const seqs: Seq[] = [
    { key: "t1c", word: "T1 + contrast", window: meta.window_t1c },
    ...(meta.window_t1n ? [{ key: "t1n" as const, word: "T1 pre", window: meta.window_t1n }] : []),
    { key: "t2f", word: "FLAIR", window: meta.window_t2f },
  ];
  const voxelMl = (c.voxel_mm[0] * c.voxel_mm[1] * c.voxel_mm[2]) / 1000;
  const canvas = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const modes = useRef<{ axial: number; multi: number; contrast: number; pan: number } | null>(null);
  const labels = useRef<Uint8Array | null>(null); // the model's marks, numbered, as loaded
  const clock = useRef<Reading>(emptyReading());
  const strokes = useRef<Record<string, number>>({});
  const toolNow = useRef<Tool>("loop");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [tool, setTool] = useState<Tool>("loop");
  const [size, setSize] = useState(1);
  const [reach, setReach] = useState(1);
  const [seq, setSeq] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [planes, setPlanes] = useState(false);
  const [panning, setPanning] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [regions, setRegions] = useState<Region[]>([]);
  const [image, setImage] = useState<{ i: number; n: number } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [reader, setReader] = useState("");
  const [canStore, setCanStore] = useState(false);
  const [saved, setSaved] = useState<{ record: CorrectionRecord; where: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const dims = (): [number, number, number] => { const d = nvRef.current!.volumes[0].dims!; return [d[1], d[2], d[3]]; };
  /** The regions of the outline as it is now. */
  const recount = useCallback(() => {
    const nv = nvRef.current, from = labels.current;
    if (nv?.drawBitmap && from) setRegions(regionsOf(from, nv.drawBitmap, dims()));
  }, []);
  /** Put a voxel in the middle of the image, at a zoom. */
  const centre = useCallback((vox: Vec3, z: number) => {
    const nv = nvRef.current;
    if (!nv) return;
    nv.scene.crosshairPos = nv.vox2frac(vox);
    const mm = nv.frac2mm(nv.scene.crosshairPos), mid = nv.frac2mm([0.5, 0.5, 0.5]);
    nv.setPan2Dxyzmm((z > 1 ? [mid[0] - z * mm[0], mid[1] - z * mm[1], mid[2] - z * mm[2], z] : [0, 0, 0, 1]) as never);
    nv.drawScene();
    const d = nv.volumes[0]?.dims;
    if (d) setImage({ i: Math.round(vox[2]) + 1, n: d[3] }); // a jump made here does not come back through the viewer's own callback
  }, []);

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const { Niivue, SLICE_TYPE, DRAG_MODE } = await import("@niivue/niivue");
        if (dead || !canvas.current) return;
        modes.current = { axial: SLICE_TYPE.AXIAL, multi: SLICE_TYPE.MULTIPLANAR, contrast: DRAG_MODE.contrast, pan: DRAG_MODE.pan };
        const nv = new Niivue({
          backColor: [0, 0, 0, 1], crosshairColor: [0.66, 0.78, 1, 0.45], crosshairWidth: 0.15, crosshairGap: 30, isColorbar: false, isOrientCube: false,
          isRadiologicalConvention: true, isNearestInterpolation: false, dragMode: DRAG_MODE.contrast, loadingText: "", isResizeCanvas: true, textHeight: 0.03, fontColor: [0.65, 0.68, 0.77, 1],
        });
        await nv.attachToCanvas(canvas.current);
        await nv.loadVolumes(seqs.map((s, i) => ({ url: `${base}/${tp}_${s.key}.nii.gz`, colormap: "gray", cal_min: s.window[0], cal_max: s.window[1], trustCalMinMax: true, opacity: i === 0 ? 1 : 0 })));
        if (dead) return;
        nv.setSliceType(SLICE_TYPE.AXIAL);
        const loaded = model ? await nv.loadDrawingFromUrl(expert ? `${base}/${tp}_lesions.nii.gz` : `${base}/${tp}_model${modelKey ? `_${modelKey}` : ""}_marks.nii.gz`, false) : false;
        if (!loaded) nv.createEmptyDrawing();
        const bmp = nv.drawBitmap!;
        labels.current = Uint8Array.from(bmp);
        for (let i = 0; i < bmp.length; i++) if (bmp[i]) bmp[i] = 1; // one colour for the whole layer
        nv.refreshDrawing(true);
        nv.setDrawOpacity(0.45);
        nv.setPenValue(1, true);
        nv.setDrawingEnabled(true);
        const d = nv.volumes[0].dims!;
        nv.onLocationChange = (data: unknown) => {
          const v = (data as { vox?: number[] }).vox;
          if (!v) return;
          setImage({ i: Math.round(v[2]) + 1, n: d[3] });
          // "Whole region": the click that moved the crosshair takes out the region under it.
          if (toolNow.current === "remove" && nv.drawBitmap) {
            const at: [number, number, number] = [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
            if (nv.drawBitmap[at[0] + at[1] * d[1] + at[2] * d[1] * d[2]]) {
              nv.drawAddUndoBitmap();
              if (removeRegionAt(nv.drawBitmap, [d[1], d[2], d[3]], at)) { strokes.current.remove = (strokes.current.remove ?? 0) + 1; nv.refreshDrawing(true); recount(); }
            }
          }
        };
        nv.createOnLocationChange();
        nvRef.current = nv;
        const found = regionsOf(labels.current, bmp, [d[1], d[2], d[3]]);
        setRegions(found);
        const own = focus ? c.tracks.find((t) => t.id === focus)?.scans[tp] : null;
        if (own) centre([own.centroid_vox[0], own.centroid_vox[1], own.axial_slice], 3);
        else if (found[0]) centre(found[0].centre, 1);
        setState("ready");
      } catch {
        if (!dead) setState("error");
      }
    })();
    fetch("/api/corrections").then((r) => r.json()).then((d) => { if (!dead) setCanStore(Boolean(d.enabled)); }).catch(() => {});
    return () => { dead = true; };
    // One scan per window: the page is keyed by case and scan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The clock: a second counts while the window is on screen and the reader is active.
  useEffect(() => {
    let last = performance.now();
    const touch = () => { last = performance.now(); };
    const events = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
    const id = window.setInterval(() => {
      clock.current = accrue(clock.current, { visible: document.visibilityState === "visible", idleMs: performance.now() - last, lesion: null, lookingBack: false });
      setSeconds(clock.current.seconds);
    }, 1000);
    return () => { window.clearInterval(id); for (const e of events) window.removeEventListener(e, touch, { capture: true }); };
  }, []);

  const apply = useCallback((t: Tool, s = size, r = reach) => {
    const nv = nvRef.current;
    toolNow.current = t;
    setTool(t);
    if (!nv) return;
    const adding = t === "loop" || t === "brush" || t === "grow";
    nv.opts.clickToSegment = t === "grow";
    if (t === "grow") {
      // Grows through voxels about as bright as the one clicked, on the contrast T1, and no further than the reach.
      nv.opts.clickToSegmentAutoIntensity = true;
      nv.opts.clickToSegmentPercent = 0.25;
      nv.opts.clickToSegmentMaxDistanceMM = REACHES[r];
      nv.opts.clickToSegmentIs2D = false;
      // The hover preview draws into its own copy of the layer; give it one to start from.
      if (!nv.clickToSegmentGrowingBitmap && nv.drawBitmap) nv.clickToSegmentGrowingBitmap = nv.drawBitmap.slice();
    }
    nv.opts.penSize = SIZES[s];
    nv.setDrawingEnabled(t !== "look" && t !== "remove");
    if (t !== "look" && t !== "remove") nv.setPenValue(adding ? 1 : 0, t === "loop" || t === "erase_loop");
  }, [size, reach]);

  const show = (i: number) => {
    const nv = nvRef.current;
    setSeq(i);
    if (!nv) return;
    nv.volumes.forEach((v, k) => { v.opacity = k === i ? 1 : 0; });
    nv.updateGLVolume();
  };
  const hide = useCallback((on: boolean) => { setHidden(on); nvRef.current?.setDrawOpacity(on ? 0 : 0.45); }, []);
  const zoomTo = useCallback((z: number) => {
    const nv = nvRef.current;
    if (!nv) return;
    const next = Math.min(6, Math.max(1, z));
    setZoom(next);
    const v = nv.frac2vox(nv.scene.crosshairPos);
    centre([v[0], v[1], v[2]], next);
  }, [centre]);
  const goTo = (vox: Vec3) => { const z = Math.max(zoom, 3); setZoom(z); centre(vox, z); };
  const threePlanes = useCallback((on: boolean) => { const nv = nvRef.current, m = modes.current; setPlanes(on); if (nv && m) nv.setSliceType(on ? m.multi : m.axial); }, []);
  const pan = (on: boolean) => { const nv = nvRef.current, m = modes.current; setPanning(on); if (nv && m) nv.opts.dragMode = on ? m.pan : m.contrast; };
  const undo = useCallback(() => { nvRef.current?.drawUndo(); recount(); }, [recount]);
  const startOver = () => {
    const nv = nvRef.current, from = labels.current;
    if (!nv || !from || !nv.drawBitmap) return;
    nv.drawAddUndoBitmap();
    for (let i = 0; i < from.length; i++) nv.drawBitmap[i] = from[i] ? 1 : 0;
    nv.refreshDrawing(true);
    recount();
    setSaved(null);
  };

  // Keys, as at a reading station. Ignored while typing the reader label.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === "INPUT" || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const t = TOOLS.find((x) => x.keyboard.toLowerCase() === k);
      if (t) apply(t.key);
      else if (k === "z") undo();
      else if (k === "h") hide(!hidden);
      else if (k === "p") threePlanes(!planes);
      else if (k === "+" || k === "=") zoomTo(zoom + 1);
      else if (k === "-") zoomTo(zoom - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply, undo, hide, hidden, threePlanes, planes, zoomTo, zoom]);

  // A stroke or a click with a drawing tool ends on pointer-up: count it, and recount the regions.
  const strokeEnd = () => {
    const t = toolNow.current;
    if (t === "look" || t === "remove") return;
    strokes.current[t] = (strokes.current[t] ?? 0) + 1;
    window.setTimeout(recount, 60);
  };

  const build = useCallback(() => {
    const nv = nvRef.current, from = labels.current;
    if (!nv || !from || !nv.drawBitmap) return null;
    const stats = correctionStats(from, nv.drawBitmap, dims(), voxelMl);
    const record = correctionRecord({ patient: c.id, scan: tp, reader, at: new Date().toISOString(), activeSeconds: clock.current.seconds, stats, app: APP, strokes: { ...strokes.current },
      model: model ? { model: model.model, version: model.version, ran_at: model.ran_at } : null });
    return { record, mask: nv.drawBitmap };
  }, [c, tp, reader, model, voxelMl]);

  const save = async () => {
    const made = build();
    if (!made) return;
    setBusy(true);
    let where = "Not stored on a server. Use the two download buttons to keep it.";
    if (canStore) {
      try {
        const gz = await new Response(new Blob([made.mask.slice()]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
        const form = new FormData();
        form.set("record", JSON.stringify(made.record));
        form.set("mask", gz, "mask.gz");
        const r = await fetch("/api/corrections", { method: "POST", body: form }).then((x) => x.json());
        where = r.ok ? r.detail : `Not stored: ${r.detail}`;
      } catch { where = "Not stored: the request did not go through."; }
    }
    setSaved({ record: made.record, where });
    setBusy(false);
  };
  const name = `${c.id}_scan${Number(tp)}_corrected${reader.trim() ? `_${reader.trim().replace(/[^A-Za-z0-9]+/g, "-")}` : ""}`;
  const downloadRecord = () => {
    if (!saved) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(saved.record, null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `${name}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const downloadMask = () => { void nvRef.current?.saveImage({ filename: `${name}.nii.gz`, isSaveDrawing: true, volumeByIndex: 0 }); };

  const ch = saved?.record.change;
  const now = TOOLS.find((t) => t.key === tool)!;
  const toolButton = (t: (typeof TOOLS)[number]) => {
    const Icon = ICON[t.key];
    return <button key={t.key} className="btn h-9 px-2.5 text-[13px]" aria-pressed={tool === t.key} onClick={() => apply(t.key)} title={`${t.hint} (${t.keyboard})`}><Icon size={14} aria-hidden />{t.word}</button>;
  };
  const totalMl = regions.reduce((s, r) => s + r.voxels, 0) * voxelMl;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[1760px] flex-col gap-2 p-2 lg:h-dvh">
      <header className="glass flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2">
        <Link href="/cases" className="flex items-center gap-2" aria-label="LesionLedger, all cases"><Mark size={22} /><span className="display text-[17px]">LesionLedger</span></Link>
        <h1 className="text-[15px] font-semibold">Trainer: correct the model&apos;s outline</h1>
        <p className="text-[13px] text-ink-2">{c.id}, scan {Number(tp)}{model ? ` · started from ${model.model}` : " · no model has run on this scan"}</p>
        <p className="tnum ml-auto text-[13.5px] text-ink-2" role="timer" aria-label="Active time">Active time <span className="font-semibold text-ink">{fmtSeconds(seconds)}</span></p>
      </header>

      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[minmax(0,1fr)_372px]">
        <section className="glass relative min-h-[420px] overflow-hidden" aria-label="Scan">
          <canvas ref={canvas} onPointerUp={strokeEnd} className="h-full w-full" aria-label={`Scan ${Number(tp)}, ${seqs[seq].word}, with the outline you are correcting`} />
          {state !== "ready" ? <p className="absolute inset-0 grid place-items-center text-[13px] text-ink-3" role="status">{state === "loading" ? "Loading the scan and the model's outline" : "The scan could not be loaded."}</p> : null}
          {image ? <p className="tnum pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] text-ink-2">Image {image.i} of {image.n}{zoom > 1 ? ` · ${zoom}×` : ""}</p> : null}
          <p className="pointer-events-none absolute bottom-2 left-2 max-w-[70%] rounded-md bg-black/55 px-1.5 py-0.5 text-[11.5px] text-ink-3">{now.hint[0].toUpperCase() + now.hint.slice(1)}{tool === "grow" ? "" : " · scroll: images"} · right-drag: {panning ? "move the image" : "window"}</p>
        </section>

        <aside className="glass scroll flex min-h-0 flex-col gap-3 overflow-y-auto p-3.5" aria-label="Tools">
          <p className="text-[13px] leading-snug text-ink-2">The red layer is {model ? `what ${model.model} outlined` : "empty"}. Add what it missed and take out what is not a lesion. The expert&apos;s outline is not shown here.</p>

          <div role="group" aria-label="Add to the outline">
            <h2 className="text-[12.5px] font-medium text-ink-3">Add</h2>
            <div className="mt-1 flex flex-wrap gap-1.5">{TOOLS.slice(0, 3).map(toolButton)}</div>
          </div>
          <div role="group" aria-label="Take out of the outline">
            <h2 className="text-[12.5px] font-medium text-ink-3">Take out</h2>
            <div className="mt-1 flex flex-wrap gap-1.5">{TOOLS.slice(3, 6).map(toolButton)}</div>
          </div>
          {tool === "brush" || tool === "erase_brush" ? (
            <div className="flex items-center gap-1.5 text-[12.5px] text-ink-2" role="group" aria-label="Brush width">Brush width
              {SIZES.map((v, i) => <button key={v} className="btn btn-quiet h-7 px-2 text-[12px]" aria-pressed={size === i} onClick={() => { setSize(i); apply(tool, i, reach); }}>{v === 1 ? "Fine" : v === 3 ? "Medium" : "Wide"}</button>)}
            </div>
          ) : null}
          {tool === "grow" ? (
            <div className="space-y-1 text-[12.5px] text-ink-2">
              <div className="flex items-center gap-1.5" role="group" aria-label="Reach">Reach
                {REACHES.map((v, i) => <button key={v} className="btn btn-quiet h-7 px-2 text-[12px]" aria-pressed={reach === i} onClick={() => { setReach(i); apply("grow", size, i); }}>{v} mm</button>)}
              </div>
              <p className="text-[12px] leading-snug text-ink-3">Grows through voxels about as bright as the one you click, on the contrast T1, no further than the reach. Hover to preview. Check it on the next images before you save.</p>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-1.5">
            {toolButton(TOOLS[6])}
            <button className="btn btn-quiet h-9 px-2.5 text-[12.5px]" onClick={undo} title="Undo (Z)"><Undo2 size={13} aria-hidden />Undo</button>
            <button className="btn btn-quiet h-9 px-2.5 text-[12.5px]" onClick={startOver}><RotateCcw size={13} aria-hidden />Back to the model&apos;s outline</button>
          </div>

          <div role="group" aria-label="View" className="space-y-1.5">
            <h2 className="text-[12.5px] font-medium text-ink-3">View</h2>
            <div className="flex flex-wrap gap-1.5">
              {seqs.map((s, i) => <button key={s.key} className="btn btn-quiet h-8 px-2.5 text-[12.5px]" aria-pressed={seq === i} onClick={() => show(i)}>{s.word}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button className="btn h-8 w-8 p-0" onClick={() => zoomTo(zoom - 1)} aria-label="Zoom out" disabled={zoom <= 1}><span aria-hidden className="text-[18px] leading-none">−</span></button>
              <span className="tnum w-8 text-center text-[12.5px] text-ink-2" aria-label="Zoom">{zoom}×</span>
              <button className="btn h-8 w-8 p-0" onClick={() => zoomTo(zoom + 1)} aria-label="Zoom in" disabled={zoom >= 6}><span aria-hidden className="text-[18px] leading-none">+</span></button>
              <button className="btn btn-quiet h-8 px-2.5 text-[12.5px]" aria-pressed={planes} onClick={() => threePlanes(!planes)} title="Axial, coronal and sagittal (P)"><Grid2x2 size={13} aria-hidden />3 planes</button>
              <button className="btn btn-quiet h-8 px-2.5 text-[12.5px]" aria-pressed={panning} onClick={() => pan(!panning)} title="What a right-drag does">Right-drag moves</button>
              <button className="btn btn-quiet h-8 px-2.5 text-[12.5px]" aria-pressed={hidden} onClick={() => hide(!hidden)} title="Hide or show the layer (H)">{hidden ? "Show the layer" : "Hide the layer"}</button>
            </div>
          </div>

          <section aria-label="Regions in your outline">
            <h2 className="text-[12.5px] font-medium text-ink-3">{regions.length ? `${regions.length} region${regions.length === 1 ? "" : "s"} in your outline, ${totalMl.toFixed(totalMl < 0.1 ? 3 : 2)} mL` : "Your outline is empty"}</h2>
            {regions.length ? (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {regions.map((r, i) => (
                  <li key={`${r.centre.join("-")}-${r.voxels}`}>
                    <button className="rounded-lg bg-black/30 px-2.5 py-1.5 text-left text-[12.5px] leading-tight ring-1 ring-edge hover:bg-glass" onClick={() => goTo(r.centre)} aria-label={`Region ${i + 1}, image ${r.centre[2] + 1}`}>
                      <span className="block">Region {i + 1} <span className="tnum text-ink-3">image {r.centre[2] + 1}</span></span>
                      <span className={`tnum mt-0.5 block text-[11.5px] ${r.fromModel ? "text-ink-3" : "text-smaller"}`}>{(r.voxels * voxelMl).toFixed(r.voxels * voxelMl < 0.1 ? 3 : 2)} mL · {r.fromModel ? "from the model" : "added by you"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-[13px] text-ink-2">{model ? "Scroll through the scan and outline what you find." : "Outline what you find."}</p>}
          </section>

          <div className="mt-auto space-y-2 border-t border-edge pt-3">
            <label className="flex items-center gap-2 text-[13px] text-ink-2">Reader label
              <input value={reader} onChange={(e) => setReader(e.target.value)} maxLength={60} placeholder="for example Reader A" className="h-9 min-w-0 flex-1 rounded-lg bg-black/40 px-2.5 text-[13.5px] text-ink ring-1 ring-edge placeholder:text-ink-3 focus:ring-ice" />
            </label>
            <button className="btn btn-primary h-10 w-full text-[14px]" disabled={state !== "ready" || busy} onClick={save}><Save size={15} aria-hidden />{busy ? "Measuring" : "Save my correction"}</button>
            {saved && ch ? (
              <div className="rounded-xl bg-black/35 p-3 ring-1 ring-edge" role="status">
                <p className="text-[14px] text-ink">You added <span className="tnum font-semibold">{ch.added_ml} mL</span> and removed <span className="tnum font-semibold">{ch.removed_ml} mL</span> in {fmtSeconds(saved.record.reading_time.active_seconds)}.</p>
                <ul className="mt-1.5 space-y-0.5 text-[13px] text-ink-2">
                  <li>Model&apos;s outline {ch.model_ml} mL, yours {ch.corrected_ml} mL{ch.dice != null ? `, overlap ${ch.dice.toFixed(2)}` : ""}.</li>
                  <li>Model&apos;s marks: {ch.marks_kept} kept, {ch.marks_removed} removed. New regions you drew: {ch.regions_added}.</li>
                  <li className="break-words [overflow-wrap:anywhere]">{saved.where}</li>
                </ul>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button className="btn h-8 px-2.5 text-[12.5px]" onClick={downloadMask}><Download size={13} aria-hidden />Corrected outline (.nii.gz)</button>
                  <button className="btn h-8 px-2.5 text-[12.5px]" onClick={downloadRecord}><Download size={13} aria-hidden />Feedback record</button>
                </div>
              </div>
            ) : null}
            <p className="text-[11.5px] leading-snug text-ink-3">Keys: O B G add · E R X take out · V look · Z undo · H hide · P planes · + − zoom. A corrected outline is a training target only after curation; saving it changes no model. Research prototype; not a medical device.</p>
          </div>
        </aside>
      </div>
    </main>
  );
}
