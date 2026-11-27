"use client";

import { useEffect, useRef, useState } from "react";

// The H&E slide as a deep-zoom image (tiles cut from the tissue image only; the slide's
// label and overview photos are never read). OpenSeadragon does the panning and zooming.

export function SlideView({ dzi, mpp, power }: { dzi: string; mpp: number; power: number }) {
  const el = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<{ mag: number; barUm: number; barPx: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let dead = false;
    let viewer: { destroy: () => void } | null = null;
    (async () => {
      const OSD = (await import("openseadragon")).default;
      if (dead || !el.current) return;
      const v = OSD({
        element: el.current,
        tileSources: dzi,
        showNavigationControl: false,
        showNavigator: true,
        navigatorPosition: "BOTTOM_RIGHT",
        navigatorSizeRatio: 0.16,
        maxZoomPixelRatio: 1.5,
        visibilityRatio: 0.6,
        animationTime: 0.6,
        gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true },
      });
      viewer = v;
      const update = () => {
        const z = v.viewport.viewportToImageZoom(v.viewport.getZoom(true));
        if (!z) return;
        const umPerPx = mpp / z;
        const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
        const barUm = nice.find((n) => n / umPerPx >= 70) ?? 5000;
        setInfo({ mag: power * z, barUm, barPx: barUm / umPerPx });
      };
      v.addHandler("open", update);
      v.addHandler("animation", update);
      v.addHandler("open-failed", () => setFailed(true));
    })();
    return () => { dead = true; viewer?.destroy(); };
  }, [dzi, mpp, power]);
  return (
    <div className="relative h-full w-full bg-[#f6f6f6]">
      <div ref={el} className="h-full w-full" aria-label="Pathology slide viewer" />
      {failed ? <p className="absolute inset-0 grid place-items-center text-[13px] text-neutral-600">The slide tiles could not be loaded. Check that webdata/ has been built.</p> : null}
      {info ? (
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-end gap-3 rounded-lg bg-black/70 px-2.5 py-1.5 text-[12px] text-white backdrop-blur">
          <span className="tnum font-semibold">{info.mag < 1 ? info.mag.toFixed(1) : Math.round(info.mag)}×</span>
          <span className="flex flex-col items-start"><span className="tnum leading-none">{info.barUm >= 1000 ? `${info.barUm / 1000} mm` : `${info.barUm} µm`}</span><span className="mt-1 block h-[3px] rounded bg-white" style={{ width: info.barPx }} /></span>
        </div>
      ) : null}
    </div>
  );
}
