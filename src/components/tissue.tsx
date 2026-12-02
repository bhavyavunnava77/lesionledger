"use client";

import { useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { CaseIndex, TissueCase } from "@/lib/domain/types";
import { fmtMl, fmtMm } from "@/lib/domain/ledger";
import { ScanView, type Lut, type ScanHandle } from "./scan-view";
import { SlideView } from "./slide-view";
import { Mark } from "./mark";
import { SourceTag } from "./source-tag";
import { expert } from "@/lib/domain/sources";

const Brain3D = dynamic(() => import("./brain3d"), { ssr: false });
const TEAL = "#37c6c0";

const marker = (v: boolean | null) => (v == null ? "not recorded" : v ? "mutation" : "wild type");

export function Tissue({ c, cases, slide }: { c: TissueCase; cases: CaseIndex["yale"]; slide: { mpp: number; power: number } }) {
  const router = useRouter();
  const scan = useRef<ScanHandle>(null);
  const lut = useMemo<Lut>(() => ({ R: [0, 55], G: [0, 198], B: [0, 192], A: [0, 255], I: [0, 1], labels: ["", "Resected lesion"] }), []);
  const base = `/data/yale/${c.id}`;
  const sibling = cases.find((x) => x.patient === c.patient && x.id !== c.id);
  const facts: [string, string][] = [
    ["Histology", c.histology],
    ["Site (from the biopsy label)", c.location],
    ["Patient", `${c.sex.toLowerCase()}, ${c.age_at_resection} at resection`],
    ["Lesions at diagnosis", c.lesions_at_diagnosis],
    ["EGFR", marker(c.egfr)],
    ["ALK", marker(c.alk)],
    ["PD-L1", c.pdl1 == null ? "not recorded" : c.pdl1 ? "positive" : "negative"],
  ];
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1760px] flex-col gap-2.5 p-2.5 lg:h-dvh">
      <header className="glass flex flex-wrap items-center gap-x-5 gap-y-2 px-3.5 py-2">
        <Link href="/" className="flex items-center gap-2" aria-label="LesionLedger, home"><Mark size={22} /><span className="display text-[17px]">LesionLedger</span></Link>
        <label className="flex items-center gap-2 text-[12.5px] text-ink-3">
          Resection
          <select value={c.id} onChange={(e) => router.push(`/tissue/${e.target.value}`)} className="h-8 rounded-lg bg-black/40 px-2 text-[13px] text-ink ring-1 ring-edge">
            {cases.map((x) => <option key={x.id} value={x.id}>{x.id.slice(3, 9)} ({x.location})</option>)}
          </select>
        </label>
        <p className="text-[12.5px] text-ink-2">A different patient from the follow-up cases. Here each resected lesion comes with its own slide.</p>
        <Link href="/cases" className="btn btn-quiet ml-auto h-8 px-2 text-[12.5px]"><ArrowLeft size={14} aria-hidden />Follow-up cases</Link>
      </header>

      <div className="grid min-h-0 flex-1 gap-2.5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)_330px] lg:grid-rows-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="well relative min-h-[260px] max-lg:h-[260px]">
          <ScanView ref={scan} image={`${base}/t1c.nii.gz`} labels={`${base}/lesions.nii.gz`} edges={`${base}/edges.nii.gz`} window={c.window_t1c} lut={lut} overlay="outline" onReady={() => scan.current?.focus([c.lesion.centroid_vox[0], c.lesion.centroid_vox[1], c.lesion.axial_slice], 1)} />
          <p className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] backdrop-blur"><span className="font-semibold">MRI before surgery</span> <span className="text-ink-2">T1 with contrast{c.field_strength_t ? `, ${c.field_strength_t} T` : ""}</span></p>
          <SourceTag source={expert("Yale")} onDark className="pointer-events-none absolute bottom-2.5 left-2.5" />
        </div>

        <div className="well relative min-h-[320px] lg:row-span-2">
          <SlideView dzi={`${base}/slide.dzi`} mpp={slide.mpp} power={slide.power} />
          <p className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[12px] text-white backdrop-blur"><span className="font-semibold">Tissue from this lesion</span> H&amp;E, scanned at {slide.power}×</p>
        </div>

        <aside className="glass scroll flex flex-col overflow-y-auto p-4 lg:row-span-2" aria-label="Tissue diagnosis">
          <h1 className="display text-[26px] leading-tight">{c.histology}</h1>
          <p className="mt-1 text-[13px] text-ink-2">Brain metastasis from lung cancer, {c.location}.</p>
          <dl className="mt-4 divide-y divide-edge text-[13px]">
            {facts.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 py-2"><dt className="text-ink-3">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
            ))}
            <div className="flex items-baseline justify-between gap-3 py-2"><dt className="text-ink-3">Measured on the outline</dt><dd className="tnum text-right font-medium">{fmtMm(c.lesion.diameter_mm)}, {fmtMl(c.lesion.volume_ml)}</dd></div>
            <div className="flex items-baseline justify-between gap-3 py-2"><dt className="text-ink-3">Size in the clinical sheet</dt><dd className="tnum text-right font-medium">{c.size_cm_sheet} cm</dd></div>
          </dl>
          {sibling ? <Link href={`/tissue/${sibling.id}`} className="btn mt-4 h-auto justify-start whitespace-normal py-2 text-left">The same patient had another resection ({sibling.location}, at {sibling.age_at_resection}). Open it</Link> : null}
          <p className="mt-auto pt-4 text-[11.5px] leading-snug text-ink-3">
            The diagnosis and markers are the dataset&apos;s own records, not a reading by this software. One representative slide per resection; it is linked to the MRI by the resection identifier, not by position within the lesion. Brain-Mets-Lung-MRI-Path-Segs, The Cancer Imaging Archive, CC BY 4.0.
          </p>
        </aside>

        <section className="glass relative min-h-[240px] overflow-hidden" aria-label="3D view">
          <Brain3D meshUrl={`${base}/meshes.bin`} meshes={c.meshes} centre={c.centre_mm} lesions={[{ id: 1, mesh: "t1_01", color: TEAL, ghost: false, centre: c.lesion.centroid_mm, radius: c.lesion.diameter_mm / 2 }]} selected={null} slab={c.lesion.centroid_mm[2]} distance={380} spin />
          <p className="pointer-events-none absolute left-3.5 top-3 text-[12.5px] text-ink-2"><span className="font-semibold text-ink">3D</span> the resected lesion, at true size</p>
        </section>
      </div>
    </div>
  );
}
