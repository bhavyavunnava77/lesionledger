// Reading time, measured the plain way: one second counts when the page is on screen and
// the reader has moved, scrolled, clicked or typed in the last 30 seconds. A reader who
// walks away stops the clock. It is time at the screen with this pair of scans open, not a
// measure of thought, and it says so wherever it is shown.

export const IDLE_MS = 30_000;
export const TIME_RULE = "Seconds with the page on screen and input in the last 30 seconds.";

export type Reading = {
  /** Active seconds with this pair of scans open. */
  seconds: number;
  /** Of those, the seconds spent with each lesion selected. */
  lesions: Record<number, number>;
  /** Of those, the seconds spent in the blinded look back, by lesion. */
  lookBack: Record<number, number>;
};

export const emptyReading = (): Reading => ({ seconds: 0, lesions: {}, lookBack: {} });

/** One tick of a one-second clock. Returns the same object when the second does not count. */
export function accrue(r: Reading, s: { visible: boolean; idleMs: number; lesion: number | null; lookingBack: boolean }): Reading {
  if (!s.visible || s.idleMs >= IDLE_MS) return r;
  const next: Reading = { seconds: r.seconds + 1, lesions: r.lesions, lookBack: r.lookBack };
  if (s.lesion != null) {
    next.lesions = { ...r.lesions, [s.lesion]: (r.lesions[s.lesion] ?? 0) + 1 };
    if (s.lookingBack) next.lookBack = { ...r.lookBack, [s.lesion]: (r.lookBack[s.lesion] ?? 0) + 1 };
  }
  return next;
}

/** 95 -> "1 min 35 s"; 40 -> "40 s". */
export function fmtSeconds(s: number): string {
  const m = Math.floor(s / 60);
  return m ? `${m} min ${s % 60} s` : `${s} s`;
}
