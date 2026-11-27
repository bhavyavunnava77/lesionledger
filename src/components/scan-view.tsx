"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Niivue } from "@niivue/niivue";
import type { Vec3 } from "@/lib/domain/types";

// One image well: a scan with its lesion map on top, shown in radiological convention
// (the patient's left on the viewer's right). Scroll to move through slices, click to
// place the crosshair, right-drag to window or measure. NiiVue does the drawing.

export type Lut = { R: number[]; G: number[]; B: number[]; A: number[]; I: number[]; labels: string[] };
export type Overlay = "outline" | "fill" | "off";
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
  showAlt?: boolean;
  /** What a right-drag does. */
  drag?: "window" | "measure";
  onReady?: (nv: Niivue) => void;
  onSlice?: (index: number, total: number) => void;
  onLocation?: (vox: Vec3) => void; // the crosshair's voxel, whenever it moves
  onWindow?: (lo: number, hi: number) => void; // the display window, whenever it changes
  className?: string;
};

const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const ScanView = forwardRef<ScanHandle, Props>(function ScanView({ image, labels, edges, window: win, lut, overlay, view = "axial", alt = null, showAlt = false, drag = "window", onReady, onSlice, onLocation, onWindow, className }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const modes = useRef<{ contrast: number; measurement: number; axial: number; multi: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const loaded = useRef("");
  const tween = useRef(0);
  const latest = useRef({ lut, overlay, showAlt, view, drag, onReady, onSlice, onLocation, onWindow });
  latest.current = { lut, overlay, showAlt, view, drag, onReady, onSlice, onLocation, onWindow };
  const altImage = alt?.image ?? "";

  const paint = () => {
    const nv = nvRef.current;
    if (!nv || nv.volumes.length < 3) return;
    const { lut, overlay, showAlt } = latest.current;
    if (lut) { nv.volumes[1].setColormapLabel(lut); nv.volumes[2].setColormapLabel(lut); }
    nv.setOpacity(1, overlay === "fill" ? 0.55 : 0);
    nv.setOpacity(2, overlay === "outline" ? 1 : 0);
    // The other scan sits on top of everything, outlines included, while it is shown.
    if (nv.volumes.length > 3) nv.setOpacity(3, showAlt ? 1 : 0);
    nv.updateGLVolume();
  };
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
      if (instant || still() || from.every((v, i) => Math.abs(v - to[i]) < 1e-3)) set(to);
      else {
        // A short glide, so the eye keeps its place between two lesions.
        const t0 = performance.now(), ms = 260;
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
          set(from.map((v, i) => v + (to[i] - v) * e));
          if (k < 1) tween.current = requestAnimationFrame(step);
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
    },
  }));

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const nv = nvRef.current;
      const key = `${image}|${labels}|${edges}|${altImage}`;
      if (!nv || loaded.current === key) return;
      loaded.current = key;
      setState("loading");
      try {
        const keep = nv.volumes.length ? [...nv.scene.crosshairPos] : null;
        const list: Parameters<Niivue["loadVolumes"]>[0] = [
          { url: image, colormap: "gray", cal_min: win[0], cal_max: win[1], trustCalMinMax: true },
          { url: labels, opacity: 0 },
          { url: edges, opacity: 1 },
        ];
        if (alt) list.push({ url: alt.image, colormap: "gray", cal_min: alt.window[0], cal_max: alt.window[1], trustCalMinMax: true, opacity: 0 });
        await nv.loadVolumes(list);
        if (dead || loaded.current !== key) return;
        nv.volumes[0].cal_min = win[0];
        nv.volumes[0].cal_max = win[1];
        if (alt && nv.volumes[3]) { nv.volumes[3].cal_min = alt.window[0]; nv.volumes[3].cal_max = alt.window[1]; }
        if (keep) nv.scene.crosshairPos = keep as unknown as typeof nv.scene.crosshairPos;
        configure();
        paint();
        nv.createOnLocationChange();
        setState("ready");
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
      nvRef.current?.cleanup();
      nvRef.current = null;
    };
    // The viewer is rebuilt when the files change; everything else repaints in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, labels, edges, altImage]);

  useEffect(paint, [lut, overlay, showAlt]);
  useEffect(configure, [view, drag]);

  return (
    <div className={`relative h-full w-full ${className ?? ""}`}>
      <canvas ref={canvas} className="block h-full w-full" aria-label="MRI viewer" />
      {state !== "ready" ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-[12.5px] text-ink-3">
          {state === "loading" ? "Loading scan" : "This scan could not be loaded. Check that webdata/ has been built."}
        </div>
      ) : null}
    </div>
  );
});
