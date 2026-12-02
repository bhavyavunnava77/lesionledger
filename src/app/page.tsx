import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { HomeBrain } from "@/components/home-brain";
import { WarmScans } from "@/components/warm-scans";
import { Mark } from "@/components/mark";
import { SourceTag } from "@/components/source-tag";
import { Glyph } from "@/components/status";
import { compare } from "@/lib/domain/ledger";
import { ai, expert, reader } from "@/lib/domain/sources";
import { archiveRoundTrip, caseIndex, followUpCase, standardsFor } from "@/lib/server/cases";
import { registry } from "@/lib/server/registry";
import { lookbackEvidence, modelRun } from "@/lib/server/evidence";
import { readerModels } from "@/lib/server/reader-models";
import shotCompare from "../../public/site/compare.webp";
import shotComplete from "../../public/site/complete.webp";
import shotLookback from "../../public/site/lookback.webp";
import shotTissue from "../../public/site/tissue.webp";
import shotSecondReader from "../../public/site/second-reader.webp";
import shotTrainer from "../../public/site/trainer.webp";
import shotReaderModel from "../../public/site/reader-model.webp";
import shotResponse from "../../public/site/response.webp";
import shotRegistry from "../../public/site/registry.webp";
import shotStandards from "../../public/site/standards.webp";
import "./site.css";

export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-US");
const COUNT: Record<number, string> = { 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six" };

// Screens are captured from the running app by scripts/screens_site.mjs (public/site/). They are
// imported, not addressed by path, so each file's address carries a hash of its content: a retaken
// image can never be served from a stale cache.
function Shot({ src, alt, priority = false }: { src: StaticImageData; alt: string; priority?: boolean }) {
  return <div className="shot"><Image src={src} alt={alt} priority={priority} sizes="(min-width: 1100px) 62vw, 100vw" /></div>;
}

const TOOLS: { keys: string[]; title: string; text: string }[] = [
  { keys: ["B"], title: "Blink", text: "The current scan flips to the prior at the same place." },
  { keys: ["P"], title: "Three planes", text: "Axial, coronal and sagittal, centred on the lesion." },
  { keys: ["↑", "↓"], title: "Lesion by lesion", text: "Step through the ledger. Space jumps to the next change the draft leaves out." },
  { keys: ["M"], title: "Window and measure", text: "Right-drag to window, or to check a size yourself." },
  { keys: ["R"], title: "Reading mode", text: "The two scans take the full height, on neutral grey." },
  { keys: ["L"], title: "Look back", text: "Every earlier scan at the same place, outlines hidden." },
];

// The whole flow, in the order it happens. Each step is something the app does today.
const FLOW: { title: string; text: string }[] = [
  { title: "The scan arrives", text: "Research models have already run on it." },
  { title: "You review", text: "Accept, correct or reject each outline. Every call is recorded with who made it." },
  { title: "Each lesion keeps its identity", text: "Named on its first scan and followed on every scan after, so new is checked against the whole history." },
  { title: "The draft is checked", text: "Any change your report leaves out is shown before you sign." },
  { title: "It leaves in standard files", text: "DICOM and FHIR, sent to the archive and read back." },
];

export default async function Site() {
  const [index, evidence, lead, std, run, readers, trip] = await Promise.all([caseIndex(), lookbackEvidence(), followUpCase("BMETS0105"), standardsFor("BMETS0105"), modelRun(), readerModels(), archiveRoundTrip()]);
  const curated = readers.some((r) => r.version && r.report); // a reader's own model has been trained and scored on this computer
  const reg = await registry(index.ucsd.map((x) => x.id));
  const pair = lead ? { prior: lead.scans[0].tp, current: lead.scans[1].tp } : null;
  const rows = lead && pair ? compare(lead, pair.prior, pair.current) : [];
  const gone = rows.filter((r) => ["smaller", "not_seen", "resected"].includes(r.change)).length;
  const fresh = rows.filter((r) => r.change === "new").length;
  const open = index.ucsd.some((x) => x.id === "BMETS0105") ? "/case/BMETS0105" : "/cases";
  return (
    <div className="relative isolate overflow-x-clip">
      {lead && pair && open !== "/cases" ? <WarmScans urls={[pair.prior, pair.current].flatMap((tp) => [`/data/ucsd/${lead.id}/${tp}_t1c.nii.gz`, `/data/ucsd/${lead.id}/${tp}_lesions.nii.gz`, `/data/ucsd/${lead.id}/${tp}_edges.nii.gz`])} /> : null}
      <header className="site-nav">
        <nav className="mx-auto flex h-14 max-w-[1400px] items-center gap-6 px-5 lg:px-10" aria-label="Main">
          <Link href="/" className="flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
          <div className="ml-auto hidden items-center gap-6 text-[14px] text-ink-2 md:flex">
            <a href="#evidence" className="hover:text-ink">Why it matters</a>
            <a href="#how" className="hover:text-ink">How it works</a>
            {run ? <a href="#ai" className="hover:text-ink">AI in the loop</a> : null}
            <a href="#identity" className="hover:text-ink">Lesion identity</a>
            <a href="#sources" className="hover:text-ink">Sources</a>
          </div>
          <Link href={open} className="btn btn-primary ml-auto h-9 md:ml-0">Open the workstation</Link>
        </nav>
      </header>

      <main>
        {/* Hero: the question, and one real brain with the lesion that answers it. */}
        <section className="relative mx-auto grid max-w-[1400px] items-center gap-6 px-5 pb-10 pt-12 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-4 lg:px-10 lg:pb-16 lg:pt-16">
          <div aria-hidden className="hero-light" />
          <div>
            <h1 className="hero-title">Every lesion gets an identity.</h1>
            <p className="lede mt-7">
              Each brain metastasis is named on its first scan and followed on every scan after. Before you sign, you see what appeared, what came back, and what your report leaves out.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href={open} className="btn btn-primary h-11 px-5 text-[15px]">Open the workstation</Link>
              <Link href="/registry" className="btn h-11 px-5 text-[15px]">See the registry</Link>
            </div>
            <p className="mt-6 max-w-[60ch] text-[13px] leading-snug text-ink-3">Research prototype on public, de-identified scans. Not a medical device.</p>
          </div>
          {lead && pair ? (
            <div className="relative h-[380px] sm:h-[480px] lg:h-[min(72dvh,700px)]">
              <HomeBrain c={lead} prior={pair.prior} current={pair.current} />
              <div className="glass pointer-events-none absolute bottom-3 left-3 max-w-[340px] px-3.5 py-2.5 text-[13px] leading-snug">
                <p className="font-semibold">One patient, scan 1 to scan 2</p>
                <p className="mt-0.5 text-ink-2">{gone} lesions smaller or gone. <span className="font-semibold text-new">{fresh} first outlined</span>, ringed in red.</p>
              </div>
            </div>
          ) : null}
        </section>

        <div className="rule mx-auto max-w-[1400px]" />

        {/* Evidence, as sentences. Figures come from docs/cohort_pattern.json. */}
        {evidence ? (
          <section id="evidence" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 py-16 lg:px-10 lg:py-24">
            <h2 className="text-[14px] font-medium text-ink-3">Why it matters, counted on {n(evidence.patients)} patients{reg ? ` and ${n(reg.totals.lesions)} lesions` : ""}</h2>
            <div className="mt-6 grid gap-10 lg:grid-cols-2 lg:gap-16">
              <p className="finding">In <b><span className="fig">{n(evidence.fellWithNew)} of {n(evidence.fellPairs)}</span> follow-up pairs</b> where total lesion volume fell, a lesion appeared that had never been outlined.{evidence.sizes ? <span className="mt-2 block text-[15px] font-normal leading-relaxed text-ink-2">In {evidence.sizes.fellAtLeastSmall} of them it was {evidence.sizes.smallMm} mm or more.</span> : null}</p>
              <p className="finding"><b><span className="fig-b">{n(evidence.hits)} of {n(evidence.eligible)}</span> lesions</b> that looked new against the previous scan had been outlined on an older one.{evidence.sizes ? <span className="mt-2 block text-[15px] font-normal leading-relaxed text-ink-2">{evidence.sizes.backAtLeastSmall} were {evidence.sizes.smallMm} mm or more; {evidence.sizes.backLarger} came back larger than ever.</span> : null}</p>
            </div>
            <p className="mt-8 max-w-[80ch] text-[13.5px] leading-relaxed text-ink-3">
              Counted from the expert annotations of UCSD-BMETS-Longitudinal, lesions matched between scans within {evidence.linkMm} mm. These are patterns in annotations, not counts of lesions a radiologist missed.
            </p>
          </section>
        ) : null}

        {/* How it works: the whole flow as five steps (a real sequence, so it is numbered), then the read itself on screen. */}
        <section id="how" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 pb-8 lg:px-10">
          <h2 className="section-title max-w-[22ch]">From scan to signed report. The radiologist decides at every step.</h2>
          <ol className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-5">
            {FLOW.map((f, i) => (
              <li key={f.title} className="border-t border-edge pt-4">
                <p className="step-no">{i + 1}</p>
                <h3 className="mt-2 text-[19px] leading-tight">{f.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{f.text}</p>
              </li>
            ))}
          </ol>
          {curated ? <p className="mt-8 max-w-[70ch] text-[15px] leading-relaxed text-ink-2"><span className="font-semibold text-ink">And it learns.</span> Your corrections train a model of your own, which has to pass a release gate.</p> : null}
          <ul className="mt-16 space-y-20 lg:mt-24 lg:space-y-28">
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-14">
              <div>
                <h3 className="text-[26px] leading-tight">Compare, with every lesion kept in step</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">Prior and current scroll together. Every lesion is marked by what it did, with its size on each scan.</p>
                <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[13.5px] text-ink-2">
                  {(["new", "reappeared", "larger", "stable", "smaller", "not_seen"] as const).map((c) => <li key={c} className="inline-flex items-center gap-1.5"><Glyph change={c} size={13} />{{ new: "First outlined", reappeared: "Outlined again", larger: "Larger", stable: "Stable", smaller: "Smaller", not_seen: "Not seen" }[c]}</li>)}
                </ul>
              </div>
              <Shot src={shotCompare} alt="The workstation: prior and current scans side by side with each lesion outlined, the lesion ledger and the draft impression." priority />
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)] lg:gap-14">
              <Shot src={shotComplete} alt="The draft impression after the reader confirmed a finding: a sentence naming the lesion has been added and the status reads that the draft accounts for every change." />
              <div className="lg:order-none">
                <h3 className="text-[26px] leading-tight">Account for every change in the draft</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">Your draft is checked against the ledger. One click takes both scans to the lesion it leaves out.</p>
              </div>
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-14">
              <div>
                <h3 className="text-[26px] leading-tight">Look back before calling it new</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">Earlier scans open at the same place, outlines hidden. You mark what you see; only then are the annotations revealed.</p>
              </div>
              <Shot src={shotLookback} alt="The look back: scans 1, 2, 3 and 4 side by side at the same place, the reader's mark on scan 1, the reading chosen and the sentence it produced." />
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)] lg:gap-14">
              <Shot src={shotTissue} alt="A resected lesion: the MRI before surgery with the lesion outlined, the lesion in 3D, and the H&E slide of the tissue with its recorded diagnosis." />
              <div>
                <h3 className="text-[26px] leading-tight">When a lesion is resected, see the tissue</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">The MRI beside the H&amp;E slide of the same lesion, with its recorded diagnosis.</p>
              </div>
            </li>
          </ul>
        </section>

        {/* The models: what they outlined, a way to correct them, and what the corrections train. Shown only when a model has really run. */}
        {run ? (
          <section id="ai" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 pt-20 lg:px-10 lg:pt-28">
            <h2 className="section-title max-w-[20ch]">AI in the loop. The radiologist in charge.</h2>
            <p className="lede mt-6 max-w-[60ch]">Research models have run on every scan shown here. You see their outlines beside your own read, correct them where they are wrong, and your corrections train a model of your own.</p>
            <div className={`mt-12 grid gap-12 lg:gap-8 ${curated ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
              <div>
                <Shot src={shotSecondReader} alt="The second readers panel: two research models, a lesion that came back which one model outlined and the other did not, and the places only a model marked with the reader's call on each." />
                <h3 className="mt-5 text-[21px] leading-tight">{run.more.length ? `${COUNT[run.more.length + 1] ?? run.more.length + 1} models, and where they disagree` : "A model as a second reader"}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{run.between ? `On the ${run.patients} demo patients they differ on ${run.between.disagree} of ${run.between.lesions} lesions, so you see both.` : "Its outline is drawn as a ring of its own colour."}</p>
                <Link href="/models" className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See what each model outlined</Link>
              </div>
              <div>
                <Shot src={shotTrainer} alt="The trainer: one scan with a model's outline as an editable red layer, tools to add by loop, brush or a click that grows, tools to take out, a clock, and the list of regions in the outline." />
                <h3 className="mt-5 text-[21px] leading-tight">Correct the model, and your time counts</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">A loop, a brush, or one click to fix an outline. Each correction is timed and kept.</p>
              </div>
              {curated ? (
                <div>
                  <Shot src={shotReaderModel} alt="A reader's own curated model: a chart of small new foci outlined by the model it started from, the reader's curated model, their mixture and the best published model, with the gate's answers beside it." />
                  <h3 className="mt-5 text-[21px] leading-tight">A model that learns from you</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Your corrections train a curated model of your own, scored on patients it never saw. It has to pass a gate. No radiologist has used it yet: the first run used the collection&apos;s expert outlines.</p>
                  <Link href="/reader" className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See a reader&apos;s own model</Link>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* The identity: what following every lesion gives beyond one read. */}
        <section id="identity" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 py-20 lg:px-10 lg:py-28">
          <h2 className="section-title max-w-[20ch]">The identity outlives the read.</h2>
          <p className="lede mt-6 max-w-[60ch]">The patient&apos;s whole course, a registry of every lesion, and files another system can read.</p>
          <div className="mt-12 grid gap-12 lg:grid-cols-3 lg:gap-8">
            <div>
              <Shot src={shotResponse} alt="The response page: the call on each scan, the sum of target diameters, and every lesion drawn as a line across the scans." />
              <h3 className="mt-5 text-[21px] leading-tight">The whole course, on one page</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Every lesion as a line across every scan, with the imaging part of RANO-BM for each visit.</p>
              <Link href={`${open === "/cases" ? "/cases" : `${open}/response`}`} className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">Open a patient&apos;s course</Link>
            </div>
            <div>
              <Shot src={shotRegistry} alt="The registry: a wall of patient cards, each showing its lesions as lines across scans." />
              <h3 className="mt-5 text-[21px] leading-tight">{reg ? `${n(reg.totals.lesions)} lesions in one registry` : "Every lesion in one registry"}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{reg ? `All ${n(reg.totals.patients)} patients, ${n(reg.totals.scans)} scans, each lesion followed from its first scan to its last.` : "Each lesion followed from its first scan to its last."}</p>
              <Link href="/registry" className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See the registry</Link>
            </div>
            <div>
              <Shot src={shotStandards} alt="The standards page: read-back checks, each lesion's tracking identifier with its size on every scan, and the content of one measurement report." />
              <h3 className="mt-5 text-[21px] leading-tight">It leaves in standard files</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">DICOM and FHIR, with one tracking identifier per lesion on every scan.{std?.ok ? ` Read back from the files alone: ${n(std.checks.measurements_matched)} of ${n(std.checks.measurements_expected)} measurements identical.` : ""}</p>
              {trip?.verified ? <p className="mt-2 text-[14px] leading-relaxed text-ink-2"><span className="font-semibold text-ink">Verified on the SIIM hackathon server.</span> One scan&apos;s outlines and report were stored in the archive over DICOMweb, retrieved again and checked against the source; its findings were stored and read back as FHIR.</p> : null}
              <Link href={`${open === "/cases" ? "/cases" : `${open}/standards`}`} className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See what is inside the files</Link>
            </div>
          </div>
        </section>

        {/* Sources. */}
        <section id="sources" className="mx-auto grid max-w-[1400px] scroll-mt-20 items-start gap-10 px-5 pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] lg:gap-16 lg:px-10 lg:pb-16">
          <div>
            <h2 className="section-title max-w-[16ch]">Every mark says who or what made it.</h2>
            <p className="lede mt-6">An expert, you, or a model. Never mixed, never unlabelled.</p>
          </div>
          <ul className="glass divide-y divide-edge">
            {[
              { tag: expert("UCSD"), text: "Supplied with the scans, approved by a neuroradiologist. Every size is measured on it." },
              { tag: reader("01", 120), text: "Your own mark, placed before any annotation is shown." },
              run
                ? { tag: ai({ model: run.model, version: run.version, ran_at: run.ranAt }), text: `${run.more.length ? `One of ${run.more.length + 1} research models` : "A research model"}. A second reader beside your own read. It never changes the ledger.` }
                : { tag: ai(), text: "The model layer. Nothing is drawn until a model has really run on that scan." },
            ].map((x, i) => (
              <li key={i} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:gap-5">
                <span className="shrink-0 sm:w-[270px]"><SourceTag source={x.tag} /></span>
                <span className="text-[14.5px] leading-snug text-ink-2">{x.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Keyboard shortcuts for the reading station: closed until asked for. (The limits are in the README, not on this page.) */}
        <section className="mx-auto max-w-[1400px] px-5 pb-24 lg:px-10">
          <details className="glass group px-5 py-3.5">
            <summary className="flex cursor-pointer list-none items-center gap-3 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
              <kbd className="kbd">?</kbd>Keyboard shortcuts
              <span aria-hidden className="ml-auto text-ink-3 transition-transform group-open:rotate-90">›</span>
            </summary>
            <ul className="mt-4 grid gap-x-10 gap-y-3 border-t border-edge pt-4 sm:grid-cols-2 lg:grid-cols-3">
              {TOOLS.map((t) => (
                <li key={t.title} className="flex items-baseline gap-3 text-[14px] leading-snug">
                  <span className="flex shrink-0 gap-1">{t.keys.map((k) => <kbd key={k} className="kbd">{k}</kbd>)}</span>
                  <span className="text-ink-2"><span className="font-semibold text-ink">{t.title}.</span> {t.text}</span>
                </li>
              ))}
            </ul>
          </details>
        </section>

      </main>

      <footer className="border-t border-edge">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-5 px-5 py-10 text-[13px] leading-relaxed text-ink-3 lg:flex-row lg:items-start lg:gap-16 lg:px-10">
          <p className="flex shrink-0 items-center gap-2 text-ink-2"><Mark size={20} /><span className="display text-[16px]">LesionLedger</span></p>
          <p className="max-w-[90ch]">
            Scans, annotations and clinical tables: UCSD-BMETS-Longitudinal (Correia de Verdier et al., The Cancer Imaging Archive, doi 10.7937/5ejb-9g94). MRI, annotations, slides and diagnoses for resected lesions: Brain-Mets-Lung-MRI-Path-Segs (Chadha et al., The Cancer Imaging Archive, doi 10.7937/k0sm-y874). Both are shared under CC BY 4.0. Viewer: NiiVue. Slides: OpenSeadragon.
          </p>
          <Link href="/cases" className="btn h-9 shrink-0 self-start">Browse the cases</Link>
        </div>
      </footer>
    </div>
  );
}
