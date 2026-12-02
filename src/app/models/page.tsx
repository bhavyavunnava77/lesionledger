import Link from "next/link";
import { Mark } from "@/components/mark";
import { modelRegistry, type Gate, type Outlined, type Version } from "@/lib/server/models";
import { AwsLive } from "@/components/aws-live";

export const dynamic = "force-dynamic";

// Model versions. Every model the app may show has a card here that says where it came
// from and what it took to be shown. A version trained from readers' corrections needs
// agreed labels, a pass at the gate and a person's signature. None exists yet, and this
// page says so.

const STATUS: Record<Version["status"], { word: string; cls: string; meaning: string }> = {
  published: { word: "Published model", cls: "bg-ice/15 text-ice-ink ring-ice/40", meaning: "Run as its authors published it. Shown as a second reader. Not trained or changed here." },
  "smoke test": { word: "Smoke test, not for use", cls: "bg-larger/15 text-larger ring-larger/40", meaning: "Trained for a few minutes only to prove the training job runs. It is never shown as a second reader and must not be used." },
  candidate: { word: "Candidate", cls: "bg-black/40 text-ink-2 ring-edge", meaning: "Trained, waiting for the gate and a person's decision. Not shown in the app." },
  shadow: { word: "In shadow", cls: "bg-back/15 text-back ring-back/40", meaning: "Passed the gate. Runs beside the current model so the two can be compared before it replaces it." },
  released: { word: "Released", cls: "bg-smaller/15 text-smaller ring-smaller/40", meaning: "Passed the gate, ran in shadow, and a named person released it." },
  rejected: { word: "Rejected", cls: "bg-new/15 text-new ring-new/40", meaning: "Failed the gate or was turned down. Kept on record." },
};
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function Bars({ o }: { o: Outlined }) {
  return (
    <div>
      <ul className="space-y-1.5">
        {o.bySize.map((b) => (
          <li key={b.name} className="grid grid-cols-[118px_1fr_64px] items-center gap-2 text-[13px]">
            <span className="text-ink-2">{b.name}</span>
            <span className="h-2 overflow-hidden rounded-full bg-black/45 ring-1 ring-edge" aria-hidden><span className="block h-full rounded-full bg-ice/70" style={{ width: `${b.expert ? (100 * b.both) / b.expert : 0}%` }} /></span>
            <span className="tnum text-right text-ink">{b.both} of {b.expert}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[12.5px] text-ink-3">Expert-outlined lesions the model outlined too, on {o.scans} scans. Marks the expert did not make: <span className="tnum text-ink-2">{o.modelOnly}</span>.</p>
    </div>
  );
}

function GateBox({ g }: { g: Gate }) {
  return (
    <div className="rounded-xl bg-black/30 p-3 ring-1 ring-edge">
      <p className="text-[14px]"><span className="text-ink-3">Gate: </span><span className={`font-semibold ${g.passed ? "text-smaller" : "text-larger"}`}>{g.decision}</span></p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] leading-snug text-ink-2">{g.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
    </div>
  );
}

function Card({ v, outlined }: { v: Version; outlined: Outlined | undefined }) {
  const s = STATUS[v.status];
  const trained = v.status !== "published";
  return (
    <li className="glass px-5 py-4" aria-label={`${v.model}, ${s.word}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="display text-[21px] leading-tight">{v.model}</h3>
        <span className={`rounded-md px-2 py-0.5 text-[12px] font-semibold ring-1 ${s.cls}`}>{s.word}</span>
        <span className="tnum ml-auto text-[12px] text-ink-3">{v.id}</span>
      </div>
      <p className="mt-1 text-[13px] leading-snug text-ink-2">{s.meaning}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-[13.5px] sm:grid-cols-[150px_1fr]">
        <dt className="text-ink-3">{trained ? "Started from" : "Version"}</dt><dd className="break-words">{trained ? v.base : v.version}</dd>
        {trained ? <><dt className="text-ink-3">Trained on</dt><dd>{v.trained_on_scans?.length ?? 0} scans, label set <span className="tnum">{v.data_snapshot}</span>{v.label_kind ? <span className="block text-[12.5px] text-larger">{v.label_kind}</span> : null}</dd></> : null}
        {trained && v.settings ? <><dt className="text-ink-3">Settings</dt><dd className="text-ink-2">{Object.entries(v.settings).map(([k, x]) => `${k.replace(/_/g, " ")} ${x}`).join(" · ")}</dd></> : null}
        {trained ? <><dt className="text-ink-3">Training job</dt><dd className="break-words text-ink-2">{v.job}{v.training_seconds ? `, ${Math.round(v.training_seconds / 60)} minutes of training` : ""}{v.device ? ` on ${v.device}` : ""}</dd></> : <><dt className="text-ink-3">Run on the demo scans</dt><dd className="text-ink-2">{v.ran_at}</dd></>}
        {trained && v.weights_md5 ? <><dt className="text-ink-3">Weights checksum</dt><dd className="tnum break-all text-ink-2">{v.weights_md5}</dd></> : null}
        <dt className="text-ink-3">Signed by</dt><dd className="text-ink-2">{v.promoted_by ? `${v.promoted_by}, ${v.promoted}` : trained ? "Nobody. It has not been promoted." : "Not applicable: we did not release this model, its authors did."}</dd>
      </dl>
      {outlined ? <div className="mt-3"><Bars o={outlined} /></div> : null}
      {v.gate ? <div className="mt-3"><GateBox g={v.gate} /></div> : null}
    </li>
  );
}

export default async function ModelsPage() {
  const { versions, review, gate, outlined } = await modelRegistry();
  const ours = versions.filter((v) => v.status === "released" || v.status === "shadow");
  return (
    <main className="mx-auto grid max-w-[1180px] gap-7 px-4 py-5 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
        <nav className="flex flex-wrap gap-4 text-[13.5px] text-ink-2"><Link href="/cases" className="hover:text-ink">Cases</Link><Link href="/registry" className="hover:text-ink">Registry</Link><Link href="/models" aria-current="page" className="font-semibold text-ink">Models</Link><Link href="/agreement" className="hover:text-ink">Two readers</Link><Link href="/reader" className="hover:text-ink">My summary</Link><Link href="/study" className="hover:text-ink">Study</Link></nav>
      </header>

      <section>
        <h1 className="display max-w-[20ch] text-[38px] leading-[1.05] sm:text-[48px]">A model earns its place, with its record on show</h1>
        <p className="mt-4 max-w-[70ch] text-[15.5px] leading-relaxed text-ink-2">
          Every model the app can show has a card below: where it came from, what it outlined, and what it took to be here. A new version, trained from readers&apos; corrections, needs labels two readers agree on, a pass at the gate, and a person&apos;s signature.
          {ours.length ? ` ${ours.length} such version${ours.length === 1 ? " is" : "s are"} in use.` : " No such version exists yet: no radiologist has corrected a case, so nothing has been trained for use."}
        </p>
      </section>

      <section className="glass px-5 py-4" aria-label="The monthly review">
        <h2 className="text-[13px] font-medium text-ink-3">The monthly review</h2>
        {review ? (
          <>
            <p className="mt-1.5 text-[20px] leading-snug" role="status">{review.run_due ? "A training run is due." : "No training run is due."} <span className="text-ink-2">{review.why[0].toUpperCase() + review.why.slice(1)}.</span></p>
            <dl className="mt-3 grid gap-x-8 gap-y-1.5 text-[13.5px] sm:grid-cols-2 lg:grid-cols-4">
              <div><dt className="text-ink-3">Last checked</dt><dd>{day(review.date)}</dd></div>
              <div><dt className="text-ink-3">Next scheduled check</dt><dd>{day(review.next_review_day)}</dd></div>
              <div><dt className="text-ink-3">Corrections on file</dt><dd className="tnum">{review.corrections_on_file} from {Object.keys(review.readers).length} reader{Object.keys(review.readers).length === 1 ? "" : "s"}</dd></div>
              <div><dt className="text-ink-3">Agreed labels</dt><dd className="tnum">{review.labels}, with {review.waiting_for_a_second_reader} waiting for a second reader</dd></div>
            </dl>
          </>
        ) : <p className="mt-1.5 text-[14px] text-ink-2">No review has been run yet (python -m retrain.review).</p>}
        <p className="mt-3 max-w-[80ch] text-[12.5px] leading-snug text-ink-3">The day of the check is fixed: the first Monday of each month. The day of a release is not. A model is released only when enough agreed corrections exist, the candidate passes the gate, and a person signs.</p>
      </section>

      <AwsLive />

      <section aria-label="Versions">
        <h2 className="text-[13px] font-medium text-ink-3">Versions</h2>
        {versions.length ? <ul className="mt-2 grid gap-4 lg:grid-cols-2">{versions.map((v) => <Card key={v.id} v={v} outlined={v.app_key != null ? outlined[v.app_key] : undefined} />)}</ul>
          : <p className="glass mt-2 px-4 py-3 text-[14px] text-ink-2">The registry is empty.</p>}
      </section>

      {gate ? (
        <section className="glass px-5 py-4" aria-label="The gate, today">
          <h2 className="text-[13px] font-medium text-ink-3">The gate, asked to choose between the two published models</h2>
          <p className="mt-1.5 text-[20px] leading-snug">Its answer: <span className="font-semibold text-larger">{gate.decision}</span>.</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[13.5px] leading-snug text-ink-2">{gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <p className="mt-3 max-w-[80ch] text-[12.5px] leading-snug text-ink-3">The gate scores a candidate against the current model by lesion size, on the same reference outlines. On a small set of lesions a difference between two models can be chance, so it declines to choose. {gate.scans ? `Scored on: ${gate.scans}.` : ""}</p>
        </section>
      ) : null}

      <p className="max-w-[80ch] text-[12.5px] leading-relaxed text-ink-3">
        Figures are agreement with one neuroradiologist&apos;s outlines on five hand-picked patients, not accuracy. Research models on public, de-identified data; nothing here is for diagnosis or treatment. The code behind this page is in the retrain folder of the repository.
      </p>
    </main>
  );
}
