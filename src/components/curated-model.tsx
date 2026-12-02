"use client";

import { useState } from "react";
import type { Dot, ReaderModelView } from "@/lib/domain/reader-model";

// A radiologist's own curated model: what their corrections changed, what the gate decided,
// when it trains next and what their mixture listens to. One bold element, the chart of the
// move from where the model started to where their corrections took it; everything else quiet.

const TONE: Record<ReaderModelView["status"]["tone"], string> = {
  held: "bg-larger/15 text-larger ring-larger/40",
  waiting: "bg-ice/15 text-ice-ink ring-ice/40",
  shadow: "bg-back/15 text-back ring-back/40",
  released: "bg-smaller/15 text-smaller ring-smaller/40",
  none: "bg-black/40 text-ink-2 ring-edge",
};
// One grid for the chart's heading, rows and axis, so every column lines up at every width.
const ROW = "grid grid-cols-[minmax(0,1fr)_40px_64px] gap-x-3 sm:grid-cols-[176px_minmax(0,1fr)_52px_92px]";
const VERDICT: Record<string, string> = { Passed: "text-smaller", "Held back": "text-larger", "Cannot tell yet": "text-ink-2" };

function Chart({ dots, of }: { dots: Dot[]; of: number }) {
  const pct = (v: number) => `${(100 * v) / of}%`;
  const start = dots.find((d) => d.role === "start");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * of));
  return (
    <figure className="m-0">
      <figcaption className="text-[13px] font-medium text-ink-3">Small new foci outlined, 2 to under 5 mm, on patients each version never saw</figcaption>
      <div className={`${ROW} mt-3 items-end text-[11.5px] leading-tight text-ink-3`} aria-hidden>
        <span className="hidden sm:block" />
        <span />
        <span className="text-right">Outlined</span>
        <span className="text-right">Extra marks per scan</span>
      </div>
      <ul className="mt-1.5 space-y-3 sm:space-y-2" aria-hidden>
        {dots.map((d) => {
          const yours = d.role === "yours";
          return (
            <li key={d.key} className={`${ROW} items-center gap-y-0.5`}>
              <span className={`col-span-3 text-[13px] leading-tight sm:col-span-1 ${yours ? "font-semibold text-ink" : "text-ink-2"}`}>{d.label}</span>
              <span className="relative h-7">
                <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-edge" />
                {d.low != null && d.high != null ? (
                  <span className={`absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full ${yours ? "bg-ice/40" : "bg-ink-3/40"}`} style={{ left: pct(d.low), width: pct(d.high - d.low) }} />
                ) : null}
                {yours && start ? (
                  <>
                    <span className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-ice" style={{ left: pct(Math.min(start.outlined, d.outlined)), width: pct(Math.abs(d.outlined - start.outlined)) }} />
                    <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-room ring-[1.5px] ring-ink-2" style={{ left: pct(start.outlined) }} />
                  </>
                ) : null}
                <span
                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${yours ? "h-4 w-4 bg-ice shadow-[0_0_0_3px_var(--color-room)]" : d.role === "vetted" ? "h-3 w-3 bg-ice/70" : d.role === "best" ? "h-3 w-3 bg-room ring-2 ring-ink-2" : "h-3 w-3 bg-ink-2"}`}
                  style={{ left: pct(d.outlined) }}
                />
              </span>
              <span className={`tnum text-right text-[13.5px] ${yours ? "font-semibold text-ice-ink" : "text-ink-2"}`}>{d.outlined}</span>
              <span className={`tnum text-right text-[13px] ${yours ? "text-ink" : "text-ink-2"}`}>{d.extraPerScan.toFixed(2)}</span>
            </li>
          );
        })}
      </ul>
      <div className={`${ROW} mt-1.5`} aria-hidden>
        <span className="hidden sm:block" />
        <span className="relative h-4 text-[11.5px] text-ink-3">
          {ticks.map((t, i) => <span key={t} className={`tnum absolute ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${(100 * t) / of}%` }}>{t}</span>)}
        </span>
        <span /><span />
      </div>
      <p className="mt-2 text-[12px] leading-snug text-ink-3">Of {of} small foci in your outlines with nothing of yours within 3 mm on the scan before. Bar: 95% range over patients. Ring: where it started. Extra mark: one you did not make.</p>
      <div className="sr-only"><table>
        <caption>Small new foci outlined, 2 to under 5 mm, of {of}, on patients each version never saw</caption>
        <thead><tr><th scope="col">Model</th><th scope="col">Outlined</th><th scope="col">95% range over patients</th><th scope="col">Marks you did not make, per scan</th></tr></thead>
        <tbody>{dots.map((d) => (
          <tr key={d.key}><th scope="row">{d.label}</th><td>{d.outlined} of {d.of}</td><td>{d.low != null && d.high != null ? `${Math.round(d.low)} to ${Math.round(d.high)}` : "not available"}</td><td>{d.extraPerScan.toFixed(2)}</td></tr>
        ))}</tbody>
      </table></div>
    </figure>
  );
}

function Meter({ label, have, need }: { label: string; have: number; need: number }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]"><span className="text-ink-2">{label}</span><span className="tnum text-ink">{have} <span className="text-ink-3">of {need}</span></span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/45 ring-1 ring-edge" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={need} aria-valuenow={have}>
        <div className="h-full rounded-full bg-ice/70" style={{ width: `${(100 * have) / need}%` }} />
      </div>
    </div>
  );
}

function Panel({ v }: { v: ReaderModelView }) {
  const maxLean = Math.max(0.01, ...v.leans.map((l) => Math.abs(l.weight)));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-md px-2 py-0.5 text-[12px] font-semibold ring-1 ${TONE[v.status.tone]}`}>{v.status.word}</span>
        {v.standIn ? <span className="rounded-md bg-black/40 px-2 py-0.5 text-[12px] text-larger ring-1 ring-larger/30">Stand-in reader: the collection&apos;s expert outlines</span> : null}
      </div>
      <p className="display mt-3 max-w-[30ch] text-[26px] leading-[1.15] sm:text-[30px]">{v.headline}</p>
      {v.detail.length ? <div className="mt-2.5 max-w-[72ch] space-y-1.5 text-[14.5px] leading-relaxed text-ink-2">{v.detail.map((d) => <p key={d}>{d}</p>)}</div> : null}

      <div className="mt-6 grid gap-7 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {v.trained ? <Chart dots={v.dots} of={v.of} /> : null}
          {v.verdicts.length ? (
            <div className="mt-5">
              <h3 className="text-[13px] font-medium text-ink-3">The gate</h3>
              <ul className="mt-2 divide-y divide-edge rounded-xl bg-black/25 ring-1 ring-edge">
                {v.verdicts.map((x) => (
                  <li key={`${x.what} ${x.against}`} className="grid gap-1 px-3.5 py-2.5 sm:grid-cols-[112px_1fr] sm:gap-3">
                    <span className={`text-[13.5px] font-semibold ${VERDICT[x.word] ?? "text-ink-2"}`}>{x.word}</span>
                    <span className="text-[13.5px] leading-snug text-ink-2"><span className="text-ink">{x.what}, against {x.against}.</span> {x.plain}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="grid content-start gap-6">
          <section aria-label="Your next training">
            <h3 className="text-[13px] font-medium text-ink-3">Your next training</h3>
            <div className="mt-2 space-y-2.5">{v.next.meters.map((m) => <Meter key={m.label} {...m} />)}</div>
            <p className="mt-2 text-[13px] leading-snug text-ink-2">
              {v.next.due ? "Due: it trains at the next pass." : v.next.earliest ? `It trains again once both are met, and not before ${v.next.earliest}, a month after its last run.` : v.next.why}
            </p>
          </section>

          {v.leans.length ? (
            <section aria-label="What your mixture listens to">
              <h3 className="text-[13px] font-medium text-ink-3">What your mixture listens to</h3>
              <ul className="mt-2 space-y-1.5">
                {v.leans.map((l) => (
                  <li key={l.expert} className="grid grid-cols-[minmax(0,1fr)_88px_40px] items-center gap-2 text-[13px]">
                    <span className={`truncate ${l.expert === "curated" ? "font-semibold text-ink" : "text-ink-2"}`}>{l.name}</span>
                    <span className="relative h-2" aria-hidden>
                      <span className="absolute inset-y-0 left-1/2 w-px bg-edge-strong" />
                      <span className={`absolute inset-y-0 rounded-full ${l.weight >= 0 ? (l.expert === "curated" ? "bg-ice" : "bg-ice/45") : "bg-ink-3/60"}`}
                        style={l.weight >= 0 ? { left: "50%", width: `${(50 * l.weight) / maxLean}%` } : { right: "50%", width: `${(50 * -l.weight) / maxLean}%` }} />
                    </span>
                    <span className="tnum text-right text-[12.5px] text-ink-3">{Math.abs(l.weight) < 0.05 ? "0" : `${l.weight > 0 ? "+" : "−"}${Math.abs(l.weight).toFixed(1)}`}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[12px] leading-snug text-ink-3">How strongly each model&apos;s mark sways your mixture, learned from the outlines you kept. Left of the line, it is discounted.</p>
            </section>
          ) : null}

          {v.secondLook ? (
            <section aria-label="Second look">
              <h3 className="text-[13px] font-medium text-ink-3">Second look: what it marks alone</h3>
              <p className="mt-1.5 text-[13.5px] leading-snug text-ink-2">
                <span className="tnum font-semibold text-ink">{v.secondLook.questions} spots</span> no other model marked. You had outlined <span className="tnum text-ink">{v.secondLook.outlined}</span> of them; <span className="tnum text-ink">{v.secondLook.not}</span> you had not.
              </p>
              <p className="mt-1 text-[12px] leading-snug text-ink-3">Held back from the vetted outline and listed as questions for you. A screen that asks them one by one is not built yet.</p>
            </section>
          ) : null}

          <section aria-label="Your time">
            <h3 className="text-[13px] font-medium text-ink-3">Your time</h3>
            <p className="mt-1.5 text-[13.5px] leading-snug text-ink-2">{v.time}</p>
          </section>
        </div>
      </div>

      {v.lineage.length ? (
        <details className="group mt-6 rounded-xl bg-black/25 ring-1 ring-edge">
          <summary className="cursor-pointer list-none px-3.5 py-2.5 text-[13.5px] text-ink-2 hover:text-ink">
            <span className="mr-1.5 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden>›</span>How your model was made
          </summary>
          <dl className="grid gap-x-6 gap-y-1.5 px-3.5 pb-3 text-[13px] sm:grid-cols-[150px_1fr]">
            {v.lineage.map((l) => <div key={l.label} className="contents"><dt className="text-ink-3">{l.label}</dt><dd className="break-words text-ink-2">{l.value}</dd></div>)}
          </dl>
        </details>
      ) : null}
      <p className="mt-4 max-w-[80ch] text-[12.5px] leading-relaxed text-ink-3">
        Trained on your corrections, it agrees with you by construction. It is never shown to you, or to anyone, as an independent second reader.
      </p>
    </>
  );
}

export function CuratedModels({ models, fileReaders }: { models: ReaderModelView[]; fileReaders: string[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  if (!models.length) return null;
  const active = models.find((m) => m.reader === picked) ?? models.find((m) => fileReaders.includes(m.reader)) ?? models[0];
  return (
    <section className="glass px-5 py-5 sm:px-6" aria-labelledby="curated-title">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="curated-title" className="text-[13px] font-medium text-ink-3">Your curated model{models.length > 1 ? "" : `, ${active.reader}`}</h2>
        {models.length > 1 ? (
          <div className="seg" role="group" aria-label="Reader">
            {models.map((m) => <button key={m.reader} type="button" aria-pressed={m.reader === active.reader} onClick={() => setPicked(m.reader)}>{m.reader}</button>)}
          </div>
        ) : null}
      </div>
      <div className="mt-3"><Panel v={active} /></div>
    </section>
  );
}
