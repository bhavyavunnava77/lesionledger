import type { Change } from "@/lib/domain/ledger";

// What the outlines show a lesion did between the two scans: one colour, one shape and one
// word each, so nothing depends on colour alone. These words describe the outlines only.
// Whether a lesion is new is the reader's conclusion (report.ts), never the outline's.

export const CHANGE: Record<Change, { word: string; hex: string; text: string }> = {
  new: { word: "First outlined", hex: "#ff6b57", text: "text-new" },
  reappeared: { word: "Outlined again", hex: "#f07fc4", text: "text-back" },
  larger: { word: "Larger", hex: "#f0b541", text: "text-larger" },
  stable: { word: "Stable", hex: "#8f99ae", text: "text-stable" },
  smaller: { word: "Smaller", hex: "#37c6c0", text: "text-smaller" },
  not_seen: { word: "Not seen", hex: "#5d6780", text: "text-ink-3" },
  resected: { word: "Resected", hex: "#5d6780", text: "text-ink-3" },
};

export const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

export function Glyph({ change, size = 14 }: { change: Change; size?: number }) {
  const c = CHANGE[change].hex;
  const p = { width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": true } as const;
  switch (change) {
    case "new": return <svg {...p}><path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill={c} /></svg>;
    case "reappeared": return <svg {...p}><path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="none" stroke={c} strokeWidth="1.8" /><circle cx="8" cy="8" r="1.8" fill={c} /></svg>;
    case "larger": return <svg {...p}><path d="M8 2.5 14.5 13.5h-13Z" fill={c} /></svg>;
    case "smaller": return <svg {...p}><path d="M8 13.5 1.5 2.5h13Z" fill={c} /></svg>;
    case "stable": return <svg {...p}><circle cx="8" cy="8" r="4.2" fill={c} /></svg>;
    case "not_seen": return <svg {...p}><circle cx="8" cy="8" r="5.2" fill="none" stroke={c} strokeWidth="1.6" strokeDasharray="2.4 2.2" /></svg>;
    case "resected": return <svg {...p}><circle cx="8" cy="8" r="5.6" fill="none" stroke={c} strokeWidth="1.5" /><path d="m5.6 5.6 4.8 4.8m0-4.8-4.8 4.8" stroke={c} strokeWidth="1.5" /></svg>;
  }
}
