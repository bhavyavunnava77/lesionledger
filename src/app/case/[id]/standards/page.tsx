import Link from "next/link";
import { notFound } from "next/navigation";
import { SignoffHook } from "@/components/signoff-hook";
import { CaseNav } from "@/components/case-nav";
import { Mark } from "@/components/mark";
import { fmtMm } from "@/lib/domain/ledger";
import { archiveRoundTrip, fhirReadback, followUpCase, standardsFor } from "@/lib/server/cases";

export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-US");
const size = (b: number) => (b > 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);

export default async function StandardsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, s, fhir, tripAny] = await Promise.all([followUpCase(id), standardsFor(id), fhirReadback(id), archiveRoundTrip()]);
  const trip = tripAny?.patient === id ? tripAny : null;
  if (!c) notFound();
  const withReport = s ? [...s.scans].reverse().find((x) => x.tree.length) : null;
  const checks = s ? [
    ["Measurements", s.checks.measurements_matched, s.checks.measurements_expected, "read from the reports, equal to the ledger"],
    ["Lesion entries", s.checks.lesion_scans_found, s.checks.lesion_scans_expected, "joined across scans by tracking identifier alone"],
    ["Outline voxels", s.checks.seg_voxels_equal, s.checks.seg_voxels_compared, "read from the segmentations, equal to the annotation"],
    ["Image voxels", s.checks.image_voxels_equal, s.checks.image_voxels_compared, "read from the DICOM images, equal to the source"],
  ] as const : [];
  return (
    <main className="mx-auto grid max-w-[1240px] gap-5 px-4 py-4 lg:px-8">
      <header className="glass flex flex-wrap items-center gap-x-5 gap-y-2 px-3.5 py-2">
        <Link href="/" className="flex items-center gap-2" aria-label="LesionLedger, home"><Mark size={22} /><span className="display text-[17px]">LesionLedger</span></Link>
        <span className="tnum text-[13.5px] font-semibold">{c.id}</span>
        <CaseNav id={c.id} at="/standards" />
      </header>

      <section className="px-1">
        <h1 className="display max-w-[22ch] text-[34px] leading-[1.08] sm:text-[42px]">One identifier per lesion, in files any system can read</h1>
        <p className="mt-3 max-w-[70ch] text-[15px] leading-relaxed text-ink-2">
          Each scan is written as DICOM: the images, a segmentation, and a measurement report (TID 1500). A lesion keeps one Tracking Unique Identifier on every scan. A second program reads only those files and rebuilds the history below.
        </p>
      </section>

      {!s ? (
        <p className="glass px-4 py-3 text-[14px] text-ink-2">The standard files for this patient are not built yet. Run scripts/export_standards.py, then scripts/read_standards.py.</p>
      ) : (
        <>
          <section aria-label="Read-back check" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {checks.map(([name, got, want, what]) => (
              <div key={name} className={`glass px-4 py-3 ${got === want ? "" : "ring-1 ring-new/50"}`}>
                <p className="text-[12.5px] text-ink-3">{name}</p>
                <p className="tnum mt-0.5 text-[22px] font-semibold leading-tight">{n(got)} <span className="text-[14px] font-normal text-ink-2">of {n(want)}</span></p>
                <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{got === want ? "All " : "Not all "}{what}.</p>
              </div>
            ))}
          </section>
          {s.second_reader ? (
            <p className={`glass px-4 py-2.5 text-[13.5px] ${s.second_reader.entries_matched === s.second_reader.entries_expected ? "text-ink-2" : "text-new"}`}>
              <span className="font-semibold text-ink">Read again by an independent toolkit.</span> {s.second_reader.tool}, which shares no code with the one that wrote the files, opened {s.second_reader.reports} report{s.second_reader.reports === 1 ? "" : "s"} and found <span className="tnum font-semibold text-ink">{s.second_reader.entries_matched} of {s.second_reader.entries_expected}</span> lesion entries with the same label, tracking identifier and diameter.
            </p>
          ) : null}
          {trip ? (() => {
            const got = trip.steps.find((x) => x.step === "retrieve"), checked = trip.steps.find((x) => x.step === "verify");
            const day = new Date(trip.ran_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Chicago" });
            return (
              <section className={`glass px-4 py-3 text-[13.5px] ${trip.verified ? "text-ink-2" : "text-new"}`} aria-label="Archive round trip">
                <p><span className="font-semibold text-ink">{trip.verified ? "Round trip through an imaging archive, verified." : "Round trip through an imaging archive: not verified."}</span> Scan {trip.scan}, on {trip.archive} over DICOMweb, {day}.{got ? <> Retrieved (WADO-RS): <span className="tnum font-semibold text-ink">{got.identical} of {got.expected}</span> source images byte-identical to the files they came from.</> : null} The outlines (SEG) and the measurement report (SR){trip.stored_in_this_run ? " were stored (STOW-RS), then" : ", stored on the archive earlier (STOW-RS), were"} fetched back and checked:</p>
                {checked?.checks?.length ? (
                  <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
                    {checked.checks.map((k) => <li key={k.name} className="flex gap-1.5 text-[12.5px] leading-snug"><span aria-hidden className={k.ok ? "text-smaller" : "text-new"}>{k.ok ? "✓" : "✕"}</span><span><span className="font-semibold text-ink">{k.name}.</span> {k.detail}</span></li>)}
                  </ul>
                ) : null}
                <p className="mt-1.5 text-[12px] text-ink-3">The record of that run (docs/pacs_roundtrip.json). The shared archive deletes uploads every night, so it is repeated from the PACS panel on the reading screen. One scan of one patient: it shows the path works.</p>
              </section>
            );
          })() : null}
          {fhir ? (() => {
            const equal = (rows: Record<string, unknown>[]) => rows.filter((r) => Object.values(r).every((v) => v !== false)).length;
            const total = fhir.bundle_alone.findings.length, day = new Date(fhir.checked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Chicago" });
            return (
              <p className={`glass px-4 py-2.5 text-[13.5px] ${fhir.ok ? "text-ink-2" : "text-new"}`} aria-label="FHIR read-back">
                <span className="font-semibold text-ink">The FHIR findings, read back twice.</span> A separate program rebuilt <span className="tnum font-semibold text-ink">{total} of {total}</span> accepted finding{total === 1 ? "" : "s"} from the bundle alone, and <span className="tnum font-semibold text-ink">{equal(fhir.against_the_dicom_record.findings)} of {total}</span> carried the same tracking identifier and sizes as the DICOM report.
                {fhir.from_the_server ? <> Fetched back from the hackathon&apos;s FHIR server ({fhir.from_the_server.software.name} {fhir.from_the_server.software.version}) by tracking identifier: <span className="tnum font-semibold text-ink">{equal(fhir.from_the_server.findings)} of {total}</span> equal, value by value.</> : null} Checked {day}; the server deletes uploads every night.
              </p>
            );
          })() : null}
          {s.problems.length ? <ul className="glass list-disc px-8 py-3 text-[13.5px] text-new">{s.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}

          <SignoffHook caseId={c.id} scans={s.scans.map((x) => ({ tp: x.tp, uid: x.study_uid }))} />

          <section className="glass overflow-hidden" aria-label="Lesion histories rebuilt from the reports">
            <div className="px-4 pb-2 pt-3.5">
              <h2 className="text-[16px] font-semibold">Each lesion&apos;s history, rebuilt from the reports</h2>
              <p className="mt-0.5 text-[13px] text-ink-2">Longest axial diameter on each scan. A dash means the lesion has no entry in that scan&apos;s report.</p>
            </div>
            <div className="scroll overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[13.5px]">
                <thead className="text-[12px] text-ink-3">
                  <tr className="border-y border-edge">
                    <th className="px-4 py-2 font-medium">Lesion</th>
                    <th className="px-2 py-2 font-medium">Tracking Unique Identifier</th>
                    {s.scans.map((x) => <th key={x.tp} className="px-3 py-2 text-right font-medium">Scan {Number(x.tp)}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {s.lesions.map((l) => (
                    <tr key={l.label}>
                      <td className="tnum px-4 py-1.5 font-semibold">{l.label}</td>
                      <td className="px-2 py-1.5 font-mono text-[11.5px] text-ink-2">{l.tracking_uid}</td>
                      {s.scans.map((x) => <td key={x.tp} className="tnum px-3 py-1.5 text-right">{l.scans[x.tp] ? fmtMm(l.scans[x.tp].diameter_mm) : <span className="text-ink-3">–</span>}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
            <section className="glass overflow-hidden" aria-label="Files">
              <div className="px-4 pb-2 pt-3.5">
                <h2 className="text-[16px] font-semibold">The files</h2>
                <p className="mt-0.5 text-[13px] text-ink-2">All scans share one frame of reference, because the dataset&apos;s authors registered every scan to the first.</p>
              </div>
              <table className="w-full text-left text-[13.5px]">
                <thead className="text-[12px] text-ink-3"><tr className="border-y border-edge"><th className="px-4 py-2 font-medium">Scan</th><th className="px-2 py-2 font-medium">Images</th><th className="px-2 py-2 font-medium">Outlines</th><th className="px-2 py-2 font-medium">Measurement report</th></tr></thead>
                <tbody className="divide-y divide-edge">
                  {s.scans.map((x) => (
                    <tr key={x.tp}>
                      <td className="tnum px-4 py-2 font-semibold">{Number(x.tp)}</td>
                      <td className="tnum px-2 py-2 text-ink-2">{x.mr.images} ({size(x.mr.bytes)})</td>
                      <td className="px-2 py-2">{x.seg ? <a className="text-ice underline-offset-2 hover:underline" href={`/data/${x.seg.file}`} download={`${c.id}_scan${Number(x.tp)}_seg.dcm`}>{x.seg.segments} segment{x.seg.segments === 1 ? "" : "s"}</a> : <span className="text-ink-3">No lesion annotated</span>}</td>
                      <td className="px-2 py-2">{x.sr ? <a className="text-ice underline-offset-2 hover:underline" href={`/data/${x.sr.file}`} download={`${c.id}_scan${Number(x.tp)}_sr.dcm`}>{x.sr.groups} lesion{x.sr.groups === 1 ? "" : "s"}, {size(x.sr.bytes)}</a> : <span className="text-ink-3">None</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="list-disc space-y-1 px-8 py-3 text-[12.5px] leading-snug text-ink-3">
                <li>The images are converted from the dataset&apos;s NIfTI files and say so in the file. Acquisition settings are not in the source, so those fields are empty.</li>
                <li>Reports are marked complete but not verified: nobody has signed them.</li>
                <li>Written and read back with {s.written_with}. Checked {s.checked_at}. No PACS or viewer has loaded these files yet.</li>
              </ul>
            </section>

            {withReport ? (
              <section className="glass overflow-hidden" aria-label="Inside one report">
                <div className="px-4 pb-2 pt-3.5">
                  <h2 className="text-[16px] font-semibold">Inside the report for scan {Number(withReport.tp)}</h2>
                  <p className="mt-0.5 text-[13px] text-ink-2">The tracking rows are what let another system follow a lesion from scan to scan.</p>
                </div>
                <ol className="scroll max-h-[460px] overflow-y-auto border-t border-edge py-2 font-mono text-[11.5px] leading-[1.55]">
                  {withReport.tree.map(([depth, name, value], i) => {
                    const hot = name.startsWith("Tracking");
                    return (
                      <li key={i} className={`flex gap-2 px-4 ${hot ? "bg-ice/10 text-ice-ink" : "text-ink-2"}`} style={{ paddingLeft: 16 + depth * 14 }}>
                        <span className={hot ? "font-semibold" : "text-ink-3"}>{name || "Item"}</span>
                        {value ? <span className="min-w-0 break-all">{value}</span> : null}
                      </li>
                    );
                  })}
                </ol>
              </section>
            ) : null}
          </div>
        </>
      )}
      <p className="px-1 text-[11.5px] text-ink-3">Research prototype, not a medical device. Scans and outlines: UCSD-BMETS-Longitudinal (The Cancer Imaging Archive, CC BY 4.0).</p>
    </main>
  );
}
