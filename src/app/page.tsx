import Image from "next/image";
import Link from "next/link";
import { HomeBrain } from "@/components/home-brain";
import { Mark } from "@/components/mark";
import { SourceTag } from "@/components/source-tag";
import { Glyph } from "@/components/status";
import { compare } from "@/lib/domain/ledger";
import { ai, expert, reader } from "@/lib/domain/sources";
import { caseIndex, followUpCase, standardsFor } from "@/lib/server/cases";
import { registry } from "@/lib/server/registry";
import { lookbackEvidence, modelRun } from "@/lib/server/evidence";
import "./site.css";

export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-US");

// Screens are captured from the running app by scripts/screens.mjs (public/site/).
function Shot({ src, alt, priority = false }: { src: string; alt: string; priority?: boolean }) {
  return <div className="shot"><Image src={src} alt={alt} width={1920} height={1200} priority={priority} sizes="(min-width: 1100px) 62vw, 100vw" /></div>;
}

const TOOLS: { keys: string[]; title: string; text: string }[] = [
  { keys: ["B"], title: "Blink", text: "Hold one key and the current scan flips to the prior at the same place. A lesion that is new appears and disappears under your finger." },
  { keys: ["P"], title: "Three planes", text: "Axial, coronal and sagittal together, centred on the lesion, before you believe a 3 mm focus." },
  { keys: ["↑", "↓"], title: "Lesion by lesion", text: "Step through the ledger from the keyboard. Space jumps to the next change the draft leaves out." },
  { keys: ["M"], title: "Window and measure", text: "Right-drag to window, or switch it to a ruler and check a size yourself. The window is always on screen." },
  { keys: ["R"], title: "Reading mode", text: "The two scans take the full height and the room goes neutral grey, so colour never sits beside the image." },
  { keys: ["L"], title: "Look back", text: "Open every earlier scan at the same place, outlines hidden, and decide when the lesion first showed." },
];

export default async function Site() {
  const [index, evidence, lead, std, run] = await Promise.all([caseIndex(), lookbackEvidence(), followUpCase("BMETS0105"), standardsFor("BMETS0105"), modelRun()]);
  const size = (name: string) => run?.bySize.find((b) => b.name === name);
  const reg = await registry(index.ucsd.map((x) => x.id));
  const pair = lead ? { prior: lead.scans[0].tp, current: lead.scans[1].tp } : null;
  const rows = lead && pair ? compare(lead, pair.prior, pair.current) : [];
  const gone = rows.filter((r) => ["smaller", "not_seen", "resected"].includes(r.change)).length;
  const fresh = rows.filter((r) => r.change === "new").length;
  const open = index.ucsd.some((x) => x.id === "BMETS0105") ? "/case/BMETS0105" : "/cases";
  return (
    <div className="relative isolate overflow-x-clip">
      <header className="site-nav">
        <nav className="mx-auto flex h-14 max-w-[1400px] items-center gap-6 px-5 lg:px-10" aria-label="Main">
          <Link href="/" className="flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
          <div className="ml-auto hidden items-center gap-6 text-[14px] text-ink-2 md:flex">
            <a href="#how" className="hover:text-ink">How it reads</a>
            {run ? <a href="#second" className="hover:text-ink">Second readers</a> : null}
            <a href="#identity" className="hover:text-ink">Lesion identity</a>
            <a href="#evidence" className="hover:text-ink">Why it matters</a>
            <a href="#sources" className="hover:text-ink">Sources</a>
            <a href="#limits" className="hover:text-ink">Limits</a>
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
              Follow-up brain MRI is read two scans at a time, and a report names the largest lesions. LesionLedger names every brain metastasis on its first scan and follows it on every scan after. You see which one is new, which one came back, and whether the report accounts for each before you sign.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href={open} className="btn btn-primary h-11 px-5 text-[15px]">Open the workstation</Link>
              <Link href="/registry" className="btn h-11 px-5 text-[15px]">See the registry</Link>
            </div>
            <p className="mt-6 max-w-[60ch] text-[13px] leading-snug text-ink-3">A research prototype, not a medical device. It runs on public, de-identified research scans.</p>
          </div>
          {lead && pair ? (
            <div className="relative h-[380px] sm:h-[480px] lg:h-[min(72dvh,700px)]">
              <HomeBrain c={lead} prior={pair.prior} current={pair.current} />
              <div className="glass pointer-events-none absolute bottom-3 left-3 max-w-[340px] px-3.5 py-2.5 text-[13px] leading-snug">
                <p className="font-semibold">One patient, scan 1 to scan 2</p>
                <p className="mt-0.5 text-ink-2">{gone} lesions smaller or gone. <span className="font-semibold text-new">{fresh} new</span>, ringed in red. A report can say the first and leave out the second.</p>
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
              <p className="finding">In <b><span className="fig">{n(evidence.fellWithNew)} of {n(evidence.fellPairs)}</span> follow-up pairs</b> where the total lesion volume fell, a lesion appeared that had never been outlined before.{evidence.sizes ? <span className="mt-2 block text-[15px] font-normal leading-relaxed text-ink-2">In {evidence.sizes.fellAtLeastSmall} of them the new lesion was {evidence.sizes.smallMm} mm or more; in {evidence.sizes.fellSolid}, with no stronger scanner and no surgery in between. In the other {evidence.sizes.fellAllSmall} every new lesion was under {evidence.sizes.smallMm} mm, which the response criteria treat as equivocal until a later scan confirms it.</span> : null}</p>
              <p className="finding"><b><span className="fig-b">{n(evidence.hits)} of {n(evidence.eligible)}</span> lesions</b> that looked new against the previous scan alone had been outlined on an older one, in {evidence.patientsHit} of {evidence.patientsWithThree} patients with three or more scans.{evidence.sizes ? <span className="mt-2 block text-[15px] font-normal leading-relaxed text-ink-2">{evidence.sizes.backAtLeastSmall} of them measured {evidence.sizes.smallMm} mm or more, and {evidence.sizes.backLarger} came back larger than they had ever been ({evidence.sizes.backLargerPatients} patients). {evidence.sizes.backAfterRadiation} followed radiation, where regrowth can be recurrence or treatment effect.</span> : null}</p>
            </div>
            <p className="mt-8 max-w-[92ch] text-[13.5px] leading-relaxed text-ink-3">
              Counted from the expert annotations of the whole UCSD-BMETS-Longitudinal collection, with lesions matched between scans by overlap within {evidence.linkMm} mm (the second figure stays between {evidence.range[0].toFixed(1)}% and {evidence.range[1].toFixed(1)}% from 2 to 5 mm). These are patterns in annotations, not counts of lesions a radiologist missed: a lesion can respond to treatment, stop being outlined and recur, and falling volume includes surgery.
            </p>
          </section>
        ) : null}

        {/* How it reads: a real sequence, so it is numbered. */}
        <section id="how" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 pb-8 lg:px-10">
          <h2 className="section-title max-w-[18ch]">Four moves, from two scans to a signed report.</h2>
          <ol className="mt-12 space-y-20 lg:space-y-28">
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-14">
              <div>
                <p className="step-no">1</p>
                <h3 className="mt-2 text-[26px] leading-tight">Compare, with every lesion kept in step</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">Prior and current scans scroll together. Each lesion is followed across all scans and marked by what it did: new, back, larger, stable, smaller, gone. The ledger gives its size on every scan and the cautions to weigh, such as a change from 1.5 T to 3 T or radiation in between.</p>
                <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[13.5px] text-ink-2">
                  {(["new", "reappeared", "larger", "stable", "smaller", "not_seen"] as const).map((c) => <li key={c} className="inline-flex items-center gap-1.5"><Glyph change={c} size={13} />{{ new: "New", reappeared: "Back", larger: "Larger", stable: "Stable", smaller: "Smaller", not_seen: "Not seen" }[c]}</li>)}
                </ul>
              </div>
              <Shot src="/site/compare.webp" alt="The workstation: prior and current scans side by side, a new 11 mm lesion ringed on the current scan, the lesion ledger and the draft impression." priority />
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)] lg:gap-14">
              <Shot src="/site/complete.webp" alt="The draft impression after the reader confirmed a finding: a sentence naming the lesion has been added and the status reads that the draft accounts for every change." />
              <div className="lg:order-none">
                <p className="step-no">2</p>
                <h3 className="mt-2 text-[26px] leading-tight">Account for every change in the draft</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">The draft impression is checked against the ledger. One click jumps both scans to the lesion it leaves out. Confirm it, mark it uncertain, or say it is not new. A confirmed finding becomes a sentence that links back to its images, built only from measured values. If you write the sentence yourself, Claude proposes which lesion it describes, rules show where your words and the measurements differ, and the link counts only when you accept it.</p>
              </div>
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-14">
              <div>
                <p className="step-no">3</p>
                <h3 className="mt-2 text-[26px] leading-tight">Look back before calling it new</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">Every earlier scan opens at the same place with its outlines hidden. Mark the earliest convincing evidence, or say there is none, or that the comparison is limited. Only then can the expert annotations be revealed. Change your reading and the sentence in the report changes with you.</p>
              </div>
              <Shot src="/site/lookback.webp" alt="The look back: three earlier scans and the current one at the same place, the reader's mark on scan 1, the reading chosen and the sentence it produced." />
            </li>
            <li className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)] lg:gap-14">
              <Shot src="/site/tissue.webp" alt="A resected lesion: the MRI before surgery with the lesion outlined, the lesion in 3D, and the H&E slide of the tissue with its recorded diagnosis." />
              <div>
                <p className="step-no">4</p>
                <h3 className="mt-2 text-[26px] leading-tight">When a lesion is resected, see the tissue</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-2">For lesions that went to surgery, the MRI sits beside the real H&amp;E slide and the recorded diagnosis and markers, linked by the resection, with a scale bar down to single cells.</p>
              </div>
            </li>
          </ol>
        </section>

        {/* After the reader has committed: the models, and a way to correct them. Shown only when a model has really run. */}
        {run ? (
          <section id="second" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 pt-20 lg:px-10 lg:pt-28">
            <h2 className="section-title max-w-[20ch]">You commit first. Then the models speak.</h2>
            <p className="lede mt-6 max-w-[66ch]">A second opinion is only worth having if it cannot steer the first. So the research models stay hidden until you have decided on every change. Then you see what each one outlined, with the lesions they disagree on first.</p>
            <div className="mt-12 grid gap-12 lg:grid-cols-2 lg:gap-10">
              <div>
                <Shot src="/site/second-reader.webp" alt="The second readers panel: two research models, a lesion that came back which one model outlined and the other did not, and the places only a model marked with the reader's call on each." />
                <h3 className="mt-5 text-[21px] leading-tight">{run.more.length ? "Two models, and where they disagree" : "A model as a second reader"}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">
                  {run.between ? <>On the {run.patients} demo patients the models differ on {run.between.disagree} of {run.between.lesions} lesions. Which answer you get depends on which model you ask, so the app shows both and asks you. </> : null}
                  Each model draws its outline as a ring of its own colour, and your call on every extra mark is kept.
                </p>
              </div>
              <div>
                <Shot src="/site/trainer.webp" alt="The trainer: one scan with a model's outline as an editable red layer, tools to add by loop, brush or a click that grows, tools to take out, a clock, and the list of regions in the outline." />
                <h3 className="mt-5 text-[21px] leading-tight">Correct the model, and your time counts</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">A model&apos;s outline opens in its own window as a layer you can change: a loop, a brush, a click that grows through the lesion, one click to take a false mark out. The correction is timed and kept. Two readers must agree before it becomes a training label.</p>
                <Link href="/models" className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See every model and what it took to be shown</Link>
              </div>
            </div>
          </section>
        ) : null}

        {/* The identity: what following every lesion gives beyond one read. */}
        <section id="identity" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 py-20 lg:px-10 lg:py-28">
          <h2 className="section-title max-w-[20ch]">The identity outlives the read.</h2>
          <p className="lede mt-6 max-w-[64ch]">Once a lesion has an identity, three things follow that a pair of scans cannot give: the patient&apos;s whole course, a registry of every lesion, and files another system can read.</p>
          <div className="mt-12 grid gap-12 lg:grid-cols-3 lg:gap-8">
            <div>
              <Shot src="/site/response.webp" alt="The response page: the call on each scan, the sum of target diameters, and every lesion drawn as a line across the scans." />
              <h3 className="mt-5 text-[21px] leading-tight">The whole course, on one page</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Every lesion as a line across every scan, with the imaging part of RANO-BM worked out for each visit and the reason given. A summary for a reader, not a response category.</p>
              <Link href={`${open === "/cases" ? "/cases" : `${open}/response`}`} className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">Open a patient&apos;s course</Link>
            </div>
            <div>
              <Shot src="/site/registry.webp" alt="The registry: a wall of patient cards, each showing its lesions as lines across scans." />
              <h3 className="mt-5 text-[21px] leading-tight">{reg ? `${n(reg.totals.lesions)} lesions in one registry` : "Every lesion in one registry"}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{reg ? `All ${n(reg.totals.patients)} patients of the collection, ${n(reg.totals.scans)} scans, each lesion followed from its first scan to its last. ` : ""}The question changes from what a report said to what a lesion did.</p>
              <Link href="/registry" className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See the registry</Link>
            </div>
            <div>
              <Shot src="/site/standards.webp" alt="The standards page: read-back checks, each lesion's tracking identifier with its size on every scan, and the content of one measurement report." />
              <h3 className="mt-5 text-[21px] leading-tight">It leaves in standard files</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Each scan is written as DICOM: a segmentation and a measurement report in which a lesion keeps one tracking identifier on every scan. Accepted findings go out as FHIR, naming the outline&apos;s source and the reader separately.{std?.ok ? ` Read back from the files alone: ${n(std.checks.measurements_matched)} of ${n(std.checks.measurements_expected)} measurements identical for this patient.` : ""}</p>
              <Link href={`${open === "/cases" ? "/cases" : `${open}/standards`}`} className="mt-3 inline-block text-[14px] text-ice underline-offset-4 hover:underline">See what is inside the files</Link>
            </div>
          </div>
        </section>

        {/* Reading tools. */}
        <section className="mx-auto max-w-[1400px] px-5 pb-20 lg:px-10 lg:pb-28">
          <h2 className="section-title max-w-[20ch]">Built to be read at, from the keyboard.</h2>
          <ul className="mt-10 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.map((t) => (
              <li key={t.title} className="border-t border-edge pt-4">
                <p className="flex items-center gap-1.5">{t.keys.map((k) => <kbd key={k} className="kbd">{k}</kbd>)}</p>
                <h3 className="mt-3 text-[19px]">{t.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{t.text}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* Sources. */}
        <section id="sources" className="mx-auto grid max-w-[1400px] scroll-mt-20 items-start gap-10 px-5 pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] lg:gap-16 lg:px-10 lg:pb-28">
          <div>
            <h2 className="section-title max-w-[16ch]">Every mark says who or what made it.</h2>
            <p className="lede mt-6">An outline can come from an expert, from the reader, or from a model. They are never mixed and never unlabelled. A model is named as having run only when a run is on record, with its version.</p>
          </div>
          <ul className="glass divide-y divide-edge">
            {[
              { tag: expert("UCSD"), text: "An outline supplied with the scans and approved by a neuroradiologist. Every size in the ledger is measured on it." },
              { tag: reader("01", 120), text: "Your own mark, placed during a look back, before any annotation is shown." },
              run
                ? { tag: ai({ model: run.model, version: run.version, ran_at: run.ranAt }), text: `${run.more.length ? `One of ${run.more.length + 1} research models` : "A research model"} run on the ${run.patients} demo patients as second readers. They stay hidden until the reader has made their own decisions, and they never change the ledger.` }
                : { tag: ai(), text: "The model layer. Nothing is drawn for it until it has really run on that scan." },
            ].map((x, i) => (
              <li key={i} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:gap-5">
                <span className="shrink-0 sm:w-[270px]"><SourceTag source={x.tag} /></span>
                <span className="text-[14.5px] leading-snug text-ink-2">{x.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Limits, stated plainly. */}
        <section id="limits" className="mx-auto max-w-[1400px] scroll-mt-20 px-5 pb-24 lg:px-10">
          <div className="glass grid gap-8 p-6 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] lg:gap-14 lg:p-10">
            <h2 className="section-title">What it does not do, yet.</h2>
            <ul className="space-y-4 text-[15.5px] leading-relaxed text-ink-2">
              {run ? (
                <li><span className="font-semibold text-ink">It does not find lesions, and the models we ran as second readers disagree.</span> The ledger is built from the expert annotations. On the {run.patients} demo patients, {run.model} outlined {size("10 mm or more")?.both} of the {size("10 mm or more")?.expert} expert lesions of 10 mm or more, {size("5 to under 10 mm")?.both} of {size("5 to under 10 mm")?.expert} from 5 to under 10 mm, and {size("under 5 mm")?.both === 0 ? "none" : size("under 5 mm")?.both} of the {size("under 5 mm")?.expert} under 5 mm.
                  {run.more.map((m) => { const g = (n: string) => m.bySize.find((b) => b.name === n); return <span key={m.model}> {m.model} outlined {g("10 mm or more")?.both} of {g("10 mm or more")?.expert}, {g("5 to under 10 mm")?.both} of {g("5 to under 10 mm")?.expert} and {g("under 5 mm")?.both} of {g("under 5 mm")?.expert}.</span>; })}
                  {run.between ? <span> The models differ on {run.between.disagree} of the {run.between.lesions} lesions, and neither outlined {run.between.none}.</span> : null} This is agreement with one expert&apos;s outlines on hand-picked cases, not accuracy. Those outlines began as a neural network&apos;s first pass, so a network of the same family may agree with them more than an unrelated one.</li>
              ) : (
                <li><span className="font-semibold text-ink">It does not find lesions.</span> Today every lesion comes from the expert annotations supplied with the data. A published research model is planned for the model layer and is shown as not run.</li>
              )}
              <li><span className="font-semibold text-ink">The draft reports are written for demonstration.</span> The public collection has scans and outlines but no reports, and the app says so on each draft.</li>
              <li><span className="font-semibold text-ink">It is not a medical device.</span> It is a research prototype on public, de-identified data, and nothing here is for diagnosis or treatment.</li>
              <li><span className="font-semibold text-ink">The response summary is the imaging part only.</span> RANO-BM also needs the steroid dose, the clinical status and a confirming scan, which are not in the data.</li>
              <li><span className="font-semibold text-ink">The standard files have been read by toolkits, not by a hospital system.</span> Our own reader and an independent toolkit both rebuild the same lesion histories from them. No PACS or viewer has loaded them yet, and sending to the hackathon server has not been tried.</li>
              <li><span className="font-semibold text-ink">A small focus is not settled here.</span> The app shows T1 before and after contrast, and FLAIR. A reader would also want diffusion and susceptibility images, which the collection has and the app does not load yet. Slice thickness is not in the source files, so the app cannot show it.</li>
              <li><span className="font-semibold text-ink">It does not know which lesions were treated.</span> The collection records that radiation was given between two scans, not where. A lesion that grows back after radiation can be recurrence or treatment effect, and the app says so without choosing.</li>
              <li><span className="font-semibold text-ink">Claude translates words; it never measures or counts.</span> It proposes which of the reader&apos;s sentences describes which lesion, and it turns a plain-language question about the registry into a filter. Rules do every measurement and every count, and the filter is shown back in plain words. It does not look at images or write report text. Both uses have been tried on our own sentences and questions, not on real reports.</li>
              <li><span className="font-semibold text-ink">Lesion matching is a rule, not a reader.</span> Lesions are matched across scans by overlap within a few millimetres; that rule has not been checked against a radiologist.</li>
            </ul>
          </div>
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
