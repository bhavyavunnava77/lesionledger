"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import type { Case } from "@/lib/domain/types";
import { compare } from "@/lib/domain/ledger";
import { CHANGE } from "./status";

const Brain3D = dynamic(() => import("./brain3d"), { ssr: false });

/** The opening view: one real case, one pair of scans, every lesion where it is. */
export function HomeBrain({ c, prior, current }: { c: Case; prior: string; current: string }) {
  const rows = useMemo(() => compare(c, prior, current), [c, prior, current]);
  const lesions = rows.map((r) => {
    const e = r.current ?? r.prior!;
    return { id: r.id, mesh: `t${r.id}_${r.current ? current : prior}`, color: CHANGE[r.change].hex, ghost: !r.current, centre: e.centroid_mm, radius: e.diameter_mm / 2 };
  });
  const attention = rows.find((r) => r.needsAccount)?.id ?? null;
  return <Brain3D meshUrl={`/data/ucsd/${c.id}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={lesions} selected={attention} follow={false} spin />;
}
