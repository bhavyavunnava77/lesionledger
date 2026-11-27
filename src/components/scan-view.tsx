"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Niivue } from "@niivue/niivue";
import type { Vec3 } from "@/lib/domain/types";

// One image well: a scan with its lesion map on top, shown in radiological convention
// (the patient's left on the viewer's right). Scroll to move through slices, click to
// place the crosshair, right-drag to window. NiiVue does the drawing.

export type Lut = { R: number[]; G: number[]; B: number[]; A: number[]; I: number[]; labels: string[] };
export type Overlay = "outline" | "fill" | "off";
export type ScanHandle = { focus: (vox: Vec3, zoom?: number) => void; reset: () => void; where: () => Vec3 | null; nv: () => Niivue | null };

type Props = {
  image: string;
  labels: string; // lesion map, for the filled view
  edges: string; // a ring just outside each lesion, for the outline view
  window: [number, number];
  lut: Lut | null;
  overlay: Overlay;
  view?: "axial" | "multiplanar";
  onReady?: (nv: Niivue) => void;
  onSlice?: (index: number, total: number) => void;
  onLocation?: (vox: Vec3) => void; // the crosshair's voxel, whenever it moves
  className?: string;
};

export const ScanView = forwardRef<ScanHandle, Props>(function ScanView({ image, labels, edges, window: win, lut, overlay, view = "axial", onReady, onSlice, onLocation, className }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const loaded = useRef("");
  const latest = useRef({ lut, overlay, onReady, onSlice, onLocation });
  latest.current = { lut, overlay, onReady, onSlice, onLocation };

  const paint = () => {
    const nv = nvRef.current;
    if (!nv || nv.volumes.length < 3) return;
    const { lut, overlay } = latest.current;
    if (lut) { nv.volumes[1].setColormapLabel(lut); nv.volumes[2].setColormapLabel(lut); }
    nv.setOpacity(1, overlay === "fill" ? 0.55 : 0);
    nv.setOpacity(2, overlay === "outline" ? 1 : 0);
    nv.updateGLVolume();
  };

  useImperativeHandle(ref, () => ({
    nv: () => nvRef.current,
    where: () => {
      const nv = nvRef.current;
      if (!nv || !nv.volumes.length) return null;
      const v = nv.frac2vox(nv.scene.crosshairPos);
      return [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
    },
    focus: (vox, zoom = 1) => {
      const nv = nvRef.current;
      if (!nv || !nv.volumes.length) return;
      nv.scene.crosshairPos = nv.vox2frac(vox);
      // Zoom about the lesion and bring it to the middle of the well.
      const mm = nv.frac2mm(nv.scene.crosshairPos);
      const mid = nv.frac2mm([0.5, 0.5, 0.5]);
      if (zoom > 1) nv.setPan2Dxyzmm([mid[0] - zoom * mm[0], mid[1] - zoom * mm[1], mid[2] - zoom * mm[2], zoom]);
      else nv.setPan2Dxyzmm([0, 0, 0, 1]);
      nv.drawScene();
      nv.createOnLocationChange();
    },
    reset: () => {
      const nv = nvRef.current;
      if (!nv) return;
      nv.setPan2Dxyzmm([0, 0, 0, 1]);
      nv.drawScene();
    },
  }));

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const nv = nvRef.current;
      const key = `${image}|${labels}|${edges}`;
      if (!nv || loaded.current === key) return;
      loaded.current = key;
      setState("loading");
      try {
        const keep = nv.volumes.length ? [...nv.scene.crosshairPos] : null;
        await nv.loadVolumes([
          { url: image, colormap: "gray", cal_min: win[0], cal_max: win[1], trustCalMinMax: true },
          { url: labels, opacity: 0 },
          { url: edges, opacity: 1 },
        ]);
        if (dead || loaded.current !== key) return;
        nv.volumes[0].cal_min = win[0];
        nv.volumes[0].cal_max = win[1];
        if (keep) nv.scene.crosshairPos = keep as unknown as typeof nv.scene.crosshairPos;
        paint();
        nv.createOnLocationChange();
        setState("ready");
        latest.current.onReady?.(nv);
      } catch {
        if (!dead) setState("error");
      }
    };
    (async () => {
      const { Niivue, SLICE_TYPE, DRAG_MODE } = await import("@niivue/niivue");
      if (dead || !canvas.current) return;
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
      nv.setSliceType(view === "multiplanar" ? SLICE_TYPE.MULTIPLANAR : SLICE_TYPE.AXIAL);
      nv.onLocationChange = (data: unknown) => {
        const d = data as { vox?: number[] };
        const dims = nv.volumes[0]?.dims;
        if (d.vox && dims) latest.current.onSlice?.(Math.round(d.vox[2]) + 1, dims[3]);
        if (d.vox) latest.current.onLocation?.([Math.round(d.vox[0]), Math.round(d.vox[1]), Math.round(d.vox[2])]);
      };
      nvRef.current = nv;
      loaded.current = "";
      setState((s) => (s === "error" ? s : "loading"));
      load();
    })();
    return () => {
      dead = true;
      nvRef.current?.cleanup();
      nvRef.current = null;
    };
    // The viewer is rebuilt when the files change; lut and overlay repaint in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, labels, edges, view]);

  useEffect(paint, [lut, overlay]);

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
