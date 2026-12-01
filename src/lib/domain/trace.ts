import type { Case, ModelScan } from "./types";
import { cautions, fmtMl, fmtMm, scanNo, type Context, type Row } from "./ledger";
import type { Decision } from "./draft";
import { earliestMark, type Lookback } from "./lookback";
import { concluded, scansUpTo } from "./report";

// Trace one finding: why does the report say what it says about this lesion? Every link is
// an identifier the app already has (the lesion's tracking identifier, the scan and image,
// the source of the outline, the reader's call and mark). What the reader could see when
// they made the call is recorded at that moment, not reconstructed afterwards, and the
// models, which stay locked until every call is made, are kept in a section of their own.

/** What was in front of the reader when they made a call. Written at the moment of the call. */
export type CallRecord = {
  decision: Decision;
  /** When the call was made, ISO time. */
  at: string;
  /** Where the call was made: the ledger, the guide under the draft, or the blinded look back. */
  via: "ledger" | "guide" | "look back";
  available: {
    /** The scans of the read, up to the current one, oldest first. Never a later scan. */
    scans: string[];
    /** The two scans compared. */
    compared: [string, string];
    outlines: string;
    /** The cautions shown beside the lesion. */
    cautions: string[];
    /** The reader's marks from a look back, as scan and image. */
    marks: { scan: string; image: number }[];
    /** The research models: locked until every flagged finding has a call. */
    models: string;
  };
};

const MODELS_LOCKED = "Research model outputs: locked until every flagged finding had the reader's call";

/** The record to keep when a reader makes a call. */
/** `modelsShown`: the read is in the study arm where the models are on screen from the start. */
export function recordCall(c: Case, row: Row, ctx: Context, d: Decision, via: CallRecord["via"], lb?: Lookback | null, at = new Date().toISOString(), modelsShown = false): CallRecord {
  const marks = Object.entries(lb?.marks ?? {}).sort().map(([tp, m]) => ({ scan: tp, image: m[2] + 1 }));
  return {
    decision: d, at, via,
    available: {
      scans: scansUpTo(c, ctx.current.tp).map((s) => s.tp),
      compared: [ctx.prior.tp, ctx.current.tp],
      outlines: via === "look back"
        ? `Expert outline on the current scan; outlines on the earlier scans hidden until the reader's verdict${lb?.revealed ? " (revealed after it)" : ""}`
        : "Expert outlines on both scans compared",
      cautions: cautions(row, ctx),
      marks,
      models: modelsShown ? "Research model outputs: shown from the start (study arm: models shown)" : MODELS_LOCKED,
    },
  };
}

export type SentenceSource = "template" | "reader link" | "label";
export type Trace = {
  lesion: { label: string; trackingUid: string | null };
  sentences: { text: string; source: SentenceSource; why: string }[];
  call: { word: string; record: CallRecord | null } | null;
  current: { scan: string; image: number; field: number | null; outline: { source: string; diameter: string; volume: string; segment: number | null } };
  prior: { scan: string; image: number; field: number | null; mark: { scan: string; image: number } | null; label: string };
  after: { model: string; version: string; ranAt: string; result: string; outlined: boolean | null; dice: number | null }[];
  locked: boolean;
};

const WHY: Record<SentenceSource, string> = {
  template: "Written by a fixed template from the ledger's measurements and the reader's call. No AI wrote it.",
  "reader link": "The reader's own sentence. Claude proposed that it describes this lesion; the reader accepted the link.",
  label: "The sentence names the lesion by its label.",
};

export function traceFinding(x: {
  c: Case; row: Row; ctx: Context; decision: Decision | null | undefined; lookback?: Lookback | null; record?: CallRecord | null;
  parts: { text: string; lesion: number | null }[]; inserted: Record<number, string>; links: Record<number, { sentence: string }>;
  trackingUid: string | null; segment: number | null; models: ModelScan[]; undecided: number; outlineSource: string;
}): Trace {
  const { c, row, ctx } = x;
  const e = row.current!;
  const field = (tp: string) => c.scans.find((s) => s.tp === tp)?.field_strength_t ?? null;
  const sentences = x.parts.filter((p) => p.lesion === row.id).map((p) => {
    const source: SentenceSource = x.inserted[row.id] === p.text ? "template" : x.links[row.id]?.sentence === p.text ? "reader link" : "label";
    return { text: p.text, source, why: WHY[source] };
  });
  const lb = x.lookback;
  const markedTp = lb?.marks[ctx.prior.tp] ? ctx.prior.tp : lb ? earliestMark(lb) : null;
  const mark = markedTp && lb ? { scan: markedTp, image: lb.marks[markedTp][2] + 1 } : null;
  const priorImage = mark ? mark.image : row.prior ? row.prior.axial_slice + 1 : e.axial_slice + 1;
  const locked = x.undecided > 0;
  return {
    lesion: { label: row.label, trackingUid: x.trackingUid },
    sentences,
    call: x.decision ? { word: concluded(row, x.decision), record: x.record ?? null } : null,
    current: { scan: ctx.current.tp, image: e.axial_slice + 1, field: field(ctx.current.tp), outline: { source: x.outlineSource, diameter: fmtMm(e.diameter_mm), volume: fmtMl(e.volume_ml), segment: x.segment } },
    prior: {
      scan: mark?.scan ?? ctx.prior.tp, image: priorImage, field: field(mark?.scan ?? ctx.prior.tp), mark,
      label: mark ? `Marked by the reader on scan ${scanNo(mark.scan)}, image ${mark.image}` : row.prior ? `${row.label} outlined, ${fmtMm(row.prior.diameter_mm)}` : "No reader mark",
    },
    // Shown only once every call is made: a model's answer must never be part of the call.
    after: locked ? [] : x.models.map((m) => {
      const l = m.lesions.find((q) => q.lesion === row.label);
      const outlined = l ? l.status === "both" : null;
      return {
        model: m.model, version: m.version, ranAt: m.ran_at, outlined, dice: l?.dice ?? null,
        result: outlined === true ? `Outlined it too${l?.dice != null ? ` (overlap with the expert outline, Dice ${l.dice.toFixed(2)})` : ""}` : outlined === false ? "No matching outline" : "No record for this lesion",
      };
    }),
    locked,
  };
}
