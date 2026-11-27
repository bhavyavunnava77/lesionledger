import { sourceDetail, sourceLabel, type Source } from "@/lib/domain/sources";

// One small label beside a layer: who or what marked this spot. The glyph differs by
// source as well as the words: a solid ring for an expert annotation, a dashed ring
// for a model, a pin for the reader's own mark.

function SourceGlyph({ s }: { s: Source }) {
  const p = { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": true } as const;
  if (s.kind === "expert") return <svg {...p}><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
  if (s.kind === "ai") return <svg {...p}><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.2 1.9" /></svg>;
  return <svg {...p}><path d="M6 1.2a3.3 3.3 0 0 0-3.3 3.3C2.7 7 6 10.8 6 10.8S9.3 7 9.3 4.5A3.3 3.3 0 0 0 6 1.2Z" fill="none" stroke="currentColor" strokeWidth="1.4" /><circle cx="6" cy="4.5" r="1.1" fill="currentColor" /></svg>;
}

export function SourceTag({ source, onDark = false, className = "" }: { source: Source; onDark?: boolean; className?: string }) {
  const idle = source.kind === "ai" && !source.run;
  return (
    <span title={sourceDetail(source)} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[12px] ${onDark ? "bg-black/60 backdrop-blur" : "ring-1 ring-edge"} ${idle ? "text-ink-3" : "text-ink-2"} ${className}`}>
      <SourceGlyph s={source} />
      <span>{sourceLabel(source)}</span>
      <span className="sr-only">. {sourceDetail(source)}</span>
    </span>
  );
}
