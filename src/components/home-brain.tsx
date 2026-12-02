"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import heroBrain from "../../public/site/hero-brain.png";
import { useMemo } from "react";
import type { Case } from "@/lib/domain/types";
import { compare } from "@/lib/domain/ledger";
import { CHANGE } from "./status";

// The 3D view is two megabytes of surfaces and its own code. Until it is here, the same view is
// shown as a picture (scripts/hero_poster.mjs), at the size the live view will draw the brain:
// both are sized by the height of the box. Black adds nothing under "screen" blending, and the
// picture's edge is feathered, so no box shows around it.
const poster = (
  <Image data-hero src={heroBrain} alt="" priority sizes="(min-width: 1024px) 46vw, 100vw"
    className="pointer-events-none absolute left-1/2 top-0 h-full w-auto max-w-none -translate-x-1/2 select-none mix-blend-screen [mask-image:radial-gradient(ellipse_closest-side,#000_84%,transparent_100%)]" />
);
const Brain3D = dynamic(() => import("./brain3d"), { ssr: false, loading: () => poster });

/** The opening view: one real case, one pair of scans, every lesion where it is. */
export function HomeBrain({ c, prior, current }: { c: Case; prior: string; current: string }) {
  const rows = useMemo(() => compare(c, prior, current), [c, prior, current]);
  const lesions = rows.map((r) => {
    const e = r.current ?? r.prior!;
    return { id: r.id, mesh: `t${r.id}_${r.current ? current : prior}`, color: CHANGE[r.change].hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
  });
  const attention = rows.find((r) => r.needsAccount)?.id ?? null;
  return <Brain3D meshUrl={`/data/ucsd/${c.id}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={lesions} selected={attention} follow={false} spin placeholder={poster} />;
}
