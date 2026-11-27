import Link from "next/link";

// The three views of one patient, plus the way out to everyone else's lesions.
const TABS = [["", "Read"], ["/response", "Response"], ["/standards", "Standards"]] as const;

export function CaseNav({ id, at }: { id: string; at: "" | "/response" | "/standards" }) {
  return (
    <nav aria-label="Views of this patient" className="seg text-[12.5px]">
      {TABS.map(([path, word]) => (
        <Link key={path} href={`/case/${id}${path}`} aria-current={at === path ? "page" : undefined}
          className={`rounded-lg px-2.5 py-1 ${at === path ? "bg-glass-2 font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}>{word}</Link>
      ))}
      <Link href="/registry" className="rounded-lg px-2.5 py-1 text-ink-2 hover:text-ink">Registry</Link>
    </nav>
  );
}
