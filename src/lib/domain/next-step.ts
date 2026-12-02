import type { Row } from "./ledger";
import type { Check, OutlineCall } from "./draft";

// The one thing the reader should do next. A read goes in a fixed order for each change
// that needs a line in the report: look at it, make the call on today's outline, make the
// call on when it first appeared, put it in the draft. The two calls are separate: a reader
// may accept the outline and still be unsure when the focus appeared. When every change is
// done, the read is committed and the models may be compared with it.
//
// Rules only: this reads the same checks the sign-off uses and never changes them.

export type NextStep =
  /** A change is waiting and is not on screen. `why`: the draft does not mention it, or it does but the reader has not made both calls. */
  | { kind: "look"; row: Row; waiting: number; why: "missing" | "undecided" }
  /** The change is on screen and today's outline has no call yet. */
  | { kind: "outline"; row: Row; waiting: number }
  /** The outline has its call; when the focus first appeared has not. */
  | { kind: "decide"; row: Row; waiting: number; outline: OutlineCall }
  /** The reader decided; these sentences are ready and not yet in the draft. */
  | { kind: "add"; items: { row: Row; sentence: string }[] }
  /** Nothing is waiting. `hadChanges` is false when no lesion was new or larger at all. */
  | { kind: "done"; hadChanges: boolean };

// One word each, so the five always fit on one line under the draft: look at the lesion, judge
// today's outline, say when it appeared, put the sentence in the draft, then see the models.
export const STEPS = ["Look", "Outline", "When", "Draft", "Models"] as const;
export const stepNumber = (s: NextStep) => (s.kind === "look" ? 1 : s.kind === "outline" ? 2 : s.kind === "decide" ? 3 : s.kind === "add" ? 4 : 5);

export function nextStep(checks: Check[], selected: number | null, ready: { row: Row; sentence: string }[], outlines: Record<number, { call: OutlineCall }> = {}): NextStep {
  if (ready.length) return { kind: "add", items: ready };
  const missing = (k: Check) => k.coverage === "unaddressed" || k.coverage === "contradicts";
  const incomplete = (k: Check) => !outlines[k.row.id] || (outlines[k.row.id].call !== "rejected" && !k.decision);
  // Changes the draft leaves out come first, then those still short of a call.
  const waiting = [...checks.filter((k) => missing(k)), ...checks.filter((k) => !missing(k) && incomplete(k))];
  if (!waiting.length) return { kind: "done", hadChanges: checks.length > 0 };
  const onScreen = waiting.find((k) => k.row.id === selected && incomplete(k));
  if (onScreen) {
    const o = outlines[onScreen.row.id];
    if (!o) return { kind: "outline", row: onScreen.row, waiting: waiting.length };
    return { kind: "decide", row: onScreen.row, waiting: waiting.length, outline: o.call };
  }
  const next = waiting.find((k) => incomplete(k)) ?? waiting[0];
  return { kind: "look", row: next.row, waiting: waiting.length, why: missing(next) ? "missing" : "undecided" };
}
