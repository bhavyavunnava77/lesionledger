"use client";

import { ArrowRight, Check, CornerDownRight, FileOutput, ScanEye, ZoomIn, Send } from "lucide-react";
import { fmtMm, type Row } from "@/lib/domain/ledger";
import type { Decision, OutlineCall } from "@/lib/domain/draft";
import { STEPS, stepNumber, type NextStep as Step } from "@/lib/domain/next-step";
import { CHANGE } from "./status";
import { choices, OUTLINE_CHOICES, OUTLINE_WORD } from "@/lib/domain/report";

// The guide: one sentence that says where the read stands and one button that moves it on.
// On a wide screen it sits under the draft. On a phone it is a bar fixed to the bottom, so
// the next action is always under the thumb while the scans stay in view at the top.

const what = (r: Row) => {
  const e = r.current ?? r.prior!;
  const size = r.change === "larger" && r.prior ? `${fmtMm(r.prior.diameter_mm)} to ${fmtMm(e.diameter_mm)}` : fmtMm(e.diameter_mm);
  return `${CHANGE[r.change].word.toLowerCase()}, ${size}, ${e.side === "midline" ? "midline" : e.side}`;
};

export function NextStep({ step, variant, models, onShow, onOutline, onDecide, onAdd, onModels, onExport, onPacs }: {
  step: Step; variant: "panel" | "bar"; models: number;
  onShow: (id: number) => void; onOutline: (id: number, o: OutlineCall) => void; onDecide: (id: number, d: Decision) => void; onAdd: () => void; onModels: () => void; onExport: () => void; onPacs?: () => void;
}) {
  const n = stepNumber(step);
  const bar = variant === "bar";
  const hot = step.kind !== "done";

  let message: React.ReactNode, detail: React.ReactNode = null, note: string | null = null, actions: React.ReactNode;
  if (step.kind === "look") {
    const r = step.row;
    message = step.why === "missing"
      ? step.waiting > 1
        ? <>{step.waiting} changes are not in your draft. Start with <b className="tnum font-semibold">{r.label}</b> ({what(r)}).</>
        : <><b className="tnum font-semibold">{r.label}</b> ({what(r)}) is not in your draft.</>
      : <>Your draft mentions <b className="tnum font-semibold">{r.label}</b> ({what(r)}), but you have not decided on it yet.</>;
    actions = <button className="btn btn-primary h-9 px-3 text-[13px]" onClick={() => onShow(r.id)}><ZoomIn size={15} aria-hidden />Show {r.label} on the scans</button>;
  } else if (step.kind === "outline") {
    const r = step.row;
    message = <><b className="tnum font-semibold">{r.label}</b> is on both scans now. First: is today&apos;s outline right?</>;
    detail = bar ? "Whether it is new comes next, as a separate call." : "Accept it, edit it in the trainer, or reject it as not a lesion. Whether it is new comes next, as a separate call.";
    actions = bar ? (
      <>{OUTLINE_CHOICES.map((x, i) => <button key={x.c} className={`btn h-9 px-3 text-[13px] ${i ? "" : "btn-primary"}`} onClick={() => onOutline(r.id, x.c)}>{x.label}</button>)}</>
    ) : (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ice-ink ring-1 ring-ice/40">Decide in the ledger<ArrowRight size={14} aria-hidden /></span>
    );
  } else if (step.kind === "decide") {
    const r = step.row, growth = r.change === "larger";
    message = <>{OUTLINE_WORD[step.outline]}. Now, a separate call: {growth ? <>has <b className="tnum font-semibold">{r.label}</b> really grown?</> : <>when did <b className="tnum font-semibold">{r.label}</b> first appear? Is it new?</>}</>;
    const words = choices(r).map((x) => x.label);
    detail = bar ? "Blink prior flips between the two scans." : `Compare the two scans (Blink prior flips between them), then make your call in the ledger: ${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}.`;
    actions = bar ? (
      <>{choices(r).map((x, i) => <button key={x.d} className={`btn h-9 px-3 text-[13px] ${i ? "" : "btn-primary"}`} onClick={() => onDecide(r.id, x.d)}>{x.label}</button>)}</>
    ) : (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ice-ink ring-1 ring-ice/40">Decide in the ledger<ArrowRight size={14} aria-hidden /></span>
    );
  } else if (step.kind === "add") {
    const first = step.items[0];
    message = step.items.length > 1
      ? <>{step.items.length} sentences are ready for the draft, one for each change you decided on.</>
      : <>Your decision on <b className="tnum font-semibold">{first.row.label}</b> is recorded. This sentence is ready for the draft:</>;
    detail = <span title={step.items.map((x) => x.sentence).join(" ")}>&ldquo;{first.sentence}&rdquo;{step.items.length > 1 ? ` and ${step.items.length - 1} more.` : ""}</span>;
    note = "Built from the ledger\u2019s measurements by a fixed template. No AI wrote it.";
    actions = <button className="btn btn-primary h-9 px-3 text-[13px]" onClick={onAdd}><CornerDownRight size={15} aria-hidden />Add to the draft</button>;
  } else {
    message = step.hadChanges ? <>Your read is complete. Every change is in the draft.</> : <>No lesion is new or larger between these two scans, so nothing needs a line.</>;
    detail = models ? `Now compare it with ${models === 1 ? "the research model" : `the ${models} research models`}. They stayed hidden until you finished.` : null;
    actions = (
      <>
        {models ? <button className="btn btn-primary h-9 px-3 text-[13px]" onClick={onModels}><ScanEye size={15} aria-hidden />See what the models outlined</button> : null}
        {/* Two ways out of the read, side by side so the draft above keeps its room. */}
        <span className="flex gap-1.5">
          <button className={`btn h-9 flex-1 whitespace-nowrap px-2.5 text-[13px] ${models ? "" : "btn-primary"}`} onClick={onExport}><FileOutput size={15} aria-hidden />Export the read</button>
          {onPacs ? <button className="btn h-9 flex-1 whitespace-nowrap px-2.5 text-[13px]" onClick={onPacs}><Send size={15} aria-hidden />Send to PACS</button> : null}
        </span>
      </>
    );
  }

  const stepper = (
    <ol className="flex items-center gap-x-1 whitespace-nowrap text-[11.5px]" aria-label={`Step ${n} of ${STEPS.length}: ${STEPS[n - 1]}`}>
      {STEPS.map((s, i) => {
        const at = i + 1, done = at < n || (step.kind === "done" && at < STEPS.length), now = at === n;
        return (
          <li key={s} aria-current={now ? "step" : undefined} className={`inline-flex items-center gap-1 rounded-full py-0.5 pl-0.5 pr-2 ${now ? "bg-ice/15 text-ice-ink ring-1 ring-ice/40" : done ? "text-smaller" : "text-ink-3"}`}>
            <span className={`tnum grid size-[17px] place-items-center rounded-full text-[10.5px] font-semibold ${now ? "bg-ice text-[#06101f]" : done ? "bg-smaller/15" : "bg-white/5"}`}>{done ? <Check size={11} aria-hidden /> : at}</span>
            {s}
          </li>
        );
      })}
    </ol>
  );

  if (bar) {
    return (
      <div role="region" aria-label="Next step" className="fixed inset-x-0 bottom-0 z-30 border-t border-edge-strong bg-[#0a0f1c]/96 px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-md lg:hidden">
        <p className="text-[11.5px] font-medium text-ice-ink">Step {n} of {STEPS.length}: {STEPS[n - 1]}</p>
        <p className="mt-0.5 text-[13.5px] leading-snug text-ink">{message}</p>
        {detail ? <p className="mt-0.5 line-clamp-3 text-[12px] leading-snug text-ink-2">{detail}</p> : null}
        {note ? <p className="mt-0.5 text-[11.5px] leading-snug text-ink-3">{note}</p> : null}
        <div className="mt-2 flex flex-wrap gap-1.5">{actions}</div>
      </div>
    );
  }
  return (
    <div role="region" aria-label="Next step" className={`hidden items-center gap-3 border-t px-4 py-2 lg:flex ${hot ? "border-ice/25 bg-ice/[0.06]" : "border-smaller/25 bg-smaller/[0.06]"}`}>
      <div className="min-w-0 flex-1">
        <div className="[@media(max-height:760px)]:hidden">{stepper}</div>
        <p className="mt-1 text-[13.5px] leading-snug text-ink">{message}</p>
        {detail ? <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-ink-2">{detail}</p> : null}
        {note ? <p className="mt-0.5 text-[11.5px] leading-snug text-ink-3">{note}</p> : null}
      </div>
      <div className="flex shrink-0 flex-col items-stretch gap-1.5">{actions}</div>
    </div>
  );
}
