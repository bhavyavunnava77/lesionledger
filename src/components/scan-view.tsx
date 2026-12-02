"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { scanFile } from "@/lib/client/scans";
import type { Niivue } from "@niivue/niivue";
import type { Vec3 } from "@/lib/domain/types";

// One image well: a scan with its lesion map on top, shown in radiological convention
// (the patient's left on the viewer's right). Scroll to move through slices, click to
// place the crosshair, right-drag to window or measure. NiiVue does the drawing; the
// orientation letters and the scale bar are drawn over it here.

export type Lut = { R: number[]; G: number[]; B: number[]; A: number[]; I: number[]; labels: string[] };
export type Overlay = "outline" | "fill" | "off";
export type Ring = { url: string; rgb: [number, number, number]; on: boolean };
export type ScanHandle = {
  focus: (vox: Vec3, zoom?: number, instant?: boolean) => void;
  reset: () => void;
  where: () => Vec3 | null;
  setWindow: (lo: number, hi: number) => void;
  nv: () => Niivue | null;
};

type Props = {
  image: string;
  labels: string; // lesion map, for the filled view
  edges: string; // a ring just outside each lesion, for the outline view
  window: [number, number];
  lut: Lut | null;
  overlay: Overlay;
  view?: "axial" | "multiplanar";
  /** A second scan on the same grid, shown in place of this one while `showAlt` is on (blink compare). */
  alt?: { image: string; window: [number, number] } | null;
  /** Second readers' outlines (research models'), one ring each, in a colour no lesion status uses. */
  rings?: Ring[];
  showAlt?: boolean;
  /** What a right-drag does. */
  drag?: "window" | "measure";
  onReady?: (nv: Niivue) => void;
  onSlice?: (index: number, total: number) => void;
  onLocation?: (vox: Vec3) => void; // the crosshair's voxel, whenever it moves
  onWindow?: (lo: number, hi: number) => void; // the display window, whenever it changes
  className?: string;
  /** A small picture of the slice the viewer will open on, shown while the scan itself is still
   *  arriving. `w` and `h` are its width as a fraction of the pane's width and height when the slice
   *  fills each; the smaller of the two is the size the viewer will draw the slice at. */
  preview?: { src: string; w: number; h: number } | null;
};

const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const ScanView = forwardRef<ScanHandle, Props>(function ScanView({ image, labels, edges, window: win, lut, overlay, view = "axial", alt = null, rings, showAlt = false, drag = "window", onReady, onSlice, onLocation, onWindow, className, preview = null }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const modes = useRef<{ contrast: number; measurement: number; axial: number; multi: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [received, setReceived] = useState(0); // fraction of the image file that has arrived
  const [mmPerPx, setMmPerPx] = useState<number | null>(null);
  const measuring = useRef(0);
  const loaded = useRef("");
  const tween = useRef(0);
  const latest = useRef({ lut, overlay, showAlt, rings, view, drag, onReady, onSlice, onLocation, onWindow });
  latest.current = { lut, overlay, showAlt, rings, view, drag, onReady, onSlice, onLocation, onWindow };
  const altImage = alt?.image ?? "";
  const ringKey = (rings ?? []).map((r) => r.url).join(",");
  const ringsOn = (rings ?? []).map((r) => (r.on ? "1" : "0")).join("");
  // Layers, bottom to top: image, lesion map, lesion rings, the models' rings, the other scan.
  const layers = useRef<{ rings: number[]; alt: number }>({ rings: [], alt: -1 });

  const paint = () => {
    const nv = nvRef.current;
    if (!nv || nv.volumes.length < 3) return;
    const { lut, overlay, showAlt, rings } = latest.current;
    if (lut) { nv.volumes[1].setColormapLabel(lut); nv.volumes[2].setColormapLabel(lut); }
    // Opacities are set on the volumes and the layers rebuilt once: the viewer's own
    // setOpacity rebuilds them on every call, which made a short blink arrive late.
    nv.volumes[1].opacity = overlay === "fill" ? 0.55 : 0;
    nv.volumes[2].opacity = overlay === "outline" ? 1 : 0;
    // The other scan sits on top of everything, outlines included, while it is shown.
    const at = layers.current;
    at.rings.forEach((v, i) => { if (nv.volumes[v]) nv.volumes[v].opacity = rings?.[i]?.on ? 1 : 0; });
    if (at.alt > 0 && nv.volumes[at.alt]) nv.volumes[at.alt].opacity = showAlt ? 1 : 0;
    nv.updateGLVolume();
  };
  // How many millimetres one screen pixel covers, read back from the viewer itself.
  const measure = () => {
    const nv = nvRef.current, el = canvas.current;
    if (!nv || !el || !nv.volumes.length || latest.current.view === "multiplanar") { setMmPerPx(null); return; }
    const dpr = el.width / Math.max(1, el.clientWidth);
    const cx = el.width / 2, cy = el.height / 2, span = 80 * dpr;
    const a = nv.canvasPos2frac([cx - span / 2, cy]), b = nv.canvasPos2frac([cx + span / 2, cy]);
    if (a[0] < 0 || b[0] < 0) { setMmPerPx(null); return; }
    const ma = nv.frac2mm(a), mb = nv.frac2mm(b);
    const mm = Math.hypot(ma[0] - mb[0], ma[1] - mb[1], ma[2] - mb[2]);
    setMmPerPx(mm > 0 ? mm / 80 : null);
  };
  const remeasure = () => { cancelAnimationFrame(measuring.current); measuring.current = requestAnimationFrame(() => { measuring.current = requestAnimationFrame(measure); }); };
  const configure = () => {
    const nv = nvRef.current, m = modes.current;
    if (!nv || !m) return;
    nv.opts.dragMode = latest.current.drag === "measure" ? m.measurement : m.contrast;
    nv.setSliceType(latest.current.view === "multiplanar" ? m.multi : m.axial);
  };

  useImperativeHandle(ref, () => ({
    nv: () => nvRef.current,
    where: () => {
      const nv = nvRef.current;
      if (!nv || !nv.volumes.length) return null;
      const v = nv.frac2vox(nv.scene.crosshairPos);
      return [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
    },
    setWindow: (lo, hi) => {
      const nv = nvRef.current;
      if (!nv || !nv.volumes.length) return;
      nv.volumes[0].cal_min = lo;
      nv.volumes[0].cal_max = hi;
      nv.updateGLVolume();
      latest.current.onWindow?.(lo, hi);
    },
    focus: (vox, zoom = 1, instant = false) => {
      const nv = nvRef.current;
      if (!nv || !nv.volumes.length) return;
      nv.scene.crosshairPos = nv.vox2frac(vox);
      // Zoom about the lesion and bring it to the middle of the well.
      const mm = nv.frac2mm(nv.scene.crosshairPos);
      const mid = nv.frac2mm([0.5, 0.5, 0.5]);
      const to = zoom > 1 ? [mid[0] - zoom * mm[0], mid[1] - zoom * mm[1], mid[2] - zoom * mm[2], zoom] : [0, 0, 0, 1];
      const from = [...nv.scene.pan2Dxyzmm] as number[];
      cancelAnimationFrame(tween.current);
      const set = (p: number[]) => { nv.setPan2Dxyzmm(p as never); nv.drawScene(); };
      if (instant || still() || from.every((v, i) => Math.abs(v - to[i]) < 1e-3)) { set(to); remeasure(); }
      else {
        // A short glide, so the eye keeps its place between two lesions.
        const t0 = performance.now(), ms = 260;
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
          set(from.map((v, i) => v + (to[i] - v) * e));
          if (k < 1) tween.current = requestAnimationFrame(step);
          else remeasure();
        };
        tween.current = requestAnimationFrame(step);
      }
      nv.createOnLocationChange();
    },
    reset: () => {
      const nv = nvRef.current;
      if (!nv) return;
      cancelAnimationFrame(tween.current);
      nv.setPan2Dxyzmm([0, 0, 0, 1]);
      nv.drawScene();
      remeasure();
    },
  }));

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const nv = nvRef.current;
      const key = `${image}|${labels}|${edges}|${altImage}|${ringKey}`;
      if (!nv || loaded.current === key) return;
      loaded.current = key;
      setState("loading");
      setReceived(0);
      try {
        const keep = nv.volumes.length ? [...nv.scene.crosshairPos] : null;
        const list: Parameters<Niivue["loadVolumes"]>[0] = [
          { url: image, colormap: "gray", cal_min: win[0], cal_max: win[1], trustCalMinMax: true },
          { url: labels, opacity: 0 },
          { url: edges, opacity: 1 },
        ];
        const at: { rings: number[]; alt: number } = { rings: [], alt: -1 };
        const mine = latest.current.rings ?? [];
        for (const r of mine) { at.rings.push(list.length); list.push({ url: r.url, opacity: 0 }); }
        if (alt) { at.alt = list.length; list.push({ url: alt.image, colormap: "gray", cal_min: alt.window[0], cal_max: alt.window[1], trustCalMinMax: true, opacity: 0 }); }
        // Each file is fetched once for the whole page (lib/client/scans) and read from memory here;
        // the viewer tells the kind of file from its name.
        const local = await Promise.all(list.map(async (v, i) => {
          const url = String(v.url);
          return { ...v, name: url.split("/").pop() ?? "", url: await scanFile(url, i === 0 ? (f) => { if (!dead && loaded.current === key) setReceived(f); } : undefined) };
        }));
        if (dead || loaded.current !== key) return;
        await nv.loadVolumes(local);
        if (dead || loaded.current !== key) return;
        nv.volumes[0].cal_min = win[0];
        nv.volumes[0].cal_max = win[1];
        layers.current = at;
        if (alt && nv.volumes[at.alt]) { nv.volumes[at.alt].cal_min = alt.window[0]; nv.volumes[at.alt].cal_max = alt.window[1]; }
        // One value, one colour for each model's ring.
        at.rings.forEach((v, i) => { const [r, g, b] = mine[i].rgb; nv.volumes[v]?.setColormapLabel({ R: [0, r], G: [0, g], B: [0, b], A: [0, 255], I: [0, 1], labels: ["", "model"] }); });
        if (keep) nv.scene.crosshairPos = keep as unknown as typeof nv.scene.crosshairPos;
        configure();
        paint();
        nv.createOnLocationChange();
        setState("ready");
        remeasure();
        latest.current.onWindow?.(win[0], win[1]);
        latest.current.onReady?.(nv);
      } catch {
        if (!dead) setState("error");
      }
    };
    (async () => {
      const { Niivue, SLICE_TYPE, DRAG_MODE } = await import("@niivue/niivue");
      if (dead || !canvas.current) return;
      modes.current = { contrast: DRAG_MODE.contrast, measurement: DRAG_MODE.measurement, axial: SLICE_TYPE.AXIAL, multi: SLICE_TYPE.MULTIPLANAR };
      const nv = new Niivue({
        backColor: [0, 0, 0, 1],
        crosshairColor: [0.66, 0.78, 1, 0.5],
        crosshairWidth: 0.4,
        crosshairGap: 44,
        fontColor: [0.65, 0.68, 0.77, 1],
        textHeight: 0.035,
        isColorbar: false,
        isOrientCube: false,
        show3Dcrosshair: true,
        isRadiologicalConvention: true,
        isNearestInterpolation: false,
        dragMode: DRAG_MODE.contrast,
        multiplanarForceRender: false,
        loadingText: "",
        isResizeCanvas: true,
        isOrientationTextVisible: false, // drawn below in HTML, larger and on all four sides
        // A phone's screen has three device pixels to a point; two are enough for an image this
        // size and take less than half the graphics memory.
        forceDevicePixelRatio: window.matchMedia("(pointer: coarse) and (max-width: 1023px)").matches ? Math.min(2, window.devicePixelRatio || 1) : 0,
      });
      await nv.attachToCanvas(canvas.current);
      nv.onLocationChange = (data: unknown) => {
        const d = data as { vox?: number[] };
        const dims = nv.volumes[0]?.dims;
        if (d.vox && dims) latest.current.onSlice?.(Math.round(d.vox[2]) + 1, dims[3]);
        if (d.vox) latest.current.onLocation?.([Math.round(d.vox[0]), Math.round(d.vox[1]), Math.round(d.vox[2])]);
      };
      nv.onIntensityChange = (vol) => { if (vol === nv.volumes[0]) latest.current.onWindow?.(vol.cal_min ?? 0, vol.cal_max ?? 0); };
      nvRef.current = nv;
      loaded.current = "";
      setState((s) => (s === "error" ? s : "loading"));
      load();
    })();
    return () => {
      dead = true;
      cancelAnimationFrame(tween.current);
      cancelAnimationFrame(measuring.current);
      nvRef.current?.cleanup();
      nvRef.current = null;
    };
    // The viewer is rebuilt when the files change; everything else repaints in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, labels, edges, altImage, ringKey]);

  useEffect(paint, [lut, overlay, showAlt, ringsOn]);
  useEffect(() => { configure(); remeasure(); }, [view, drag]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(remeasure);
    ro.observe(el);
    el.addEventListener("wheel", remeasure, { passive: true });
    el.addEventListener("pointerup", remeasure);
    return () => { ro.disconnect(); el.removeEventListener("wheel", remeasure); el.removeEventListener("pointerup", remeasure); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A scale bar of a round length that fits between about 45 and 130 pixels.
  const bar = mmPerPx ? [5, 10, 20, 50, 100].map((mm) => ({ mm, px: mm / mmPerPx })).find((x) => x.px >= 45) ?? null : null;
  const axial = view === "axial";

  return (
    <div className={`relative h-full w-full ${preview ? "[container-type:size]" : ""} ${className ?? ""}`}>
      <canvas ref={canvas} className="block h-full w-full" aria-label="MRI viewer" />
      {/* While the scan is on its way: a picture of the same slice, at the size and place the
          viewer will draw it. A few kilobytes, so it is there almost at once on a slow connection. */}
      {state === "loading" && preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img data-preview alt="" src={preview.src} decoding="async" draggable={false}
          className="pointer-events-none absolute left-1/2 top-1/2 aspect-square max-w-none -translate-x-1/2 -translate-y-1/2 select-none"
          style={{ width: `min(${(100 * preview.w).toFixed(2)}cqw, ${(100 * preview.h).toFixed(2)}cqh)` }} />
      ) : null}
      {state === "ready" && axial ? (
        // Orientation, as on a workstation: the patient's right is on the viewer's left.
        <div aria-hidden className="pointer-events-none absolute inset-0 text-[11.5px] font-semibold leading-none text-white/75 [&>span]:rounded [&>span]:bg-black/55 [&>span]:px-1 [&>span]:py-0.5">
          <span className="absolute left-1 top-1/2 -translate-y-1/2">R</span>
          <span className="absolute right-1 top-1/2 -translate-y-1/2">L</span>
          <span className="absolute left-1/2 top-8 -translate-x-1/2">A</span>
          <span className="absolute bottom-9 left-1/2 -translate-x-1/2">P</span>
        </div>
      ) : null}
      {state === "ready" && bar && bar.px <= 160 ? (
        <div className="pointer-events-none absolute bottom-9 right-2 flex flex-col items-center gap-0.5 rounded bg-black/45 px-1.5 pb-1 pt-0.5" aria-label={`Scale bar: ${bar.mm >= 10 ? `${bar.mm / 10} cm` : `${bar.mm} mm`}`}>
          <span className="tnum text-[11px] leading-none text-white/75 [text-shadow:0_0_3px_#000]">{bar.mm >= 10 ? `${bar.mm / 10} cm` : `${bar.mm} mm`}</span>
          <span className="block h-[5px] border-x border-b border-white/80" style={{ width: Math.round(bar.px) }} />
        </div>
      ) : null}
      {state !== "ready" ? (
        <div className={`pointer-events-none absolute inset-0 grid text-[12.5px] text-ink-3 ${state === "loading" && preview ? "items-end justify-items-center pb-10" : "place-items-center"}`}>
          <span className={state === "loading" && preview ? "rounded-md bg-black/65 px-2 py-0.5 text-ink-2" : undefined}>
            {state === "loading" ? `Loading scan${received > 0.02 && received < 1 ? ` ${Math.round(received * 100)}%` : ""}` : "This scan could not be loaded. Check that webdata/ has been built."}
          </span>
        </div>
      ) : null}
    </div>
  );
});
