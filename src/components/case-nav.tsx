import Link from "next/link";

// The views of one patient, plus the way out to everyone else's lesions. On the reading
// screen, Read and Report are two views of the same read (same state, no page load).
const TABS = [["", "Read"], ["?view=report", "Report"], ["/response", "Response"], ["/standards", "Standards"]] as const;

export function CaseNav({ id, at, view, onView }: { id: string; at: "" | "/response" | "/standards"; view?: "read" | "report"; onView?: (v: "read" | "report") => void }) {
  const cls = (on: boolean) => `rounded-lg px-2.5 py-1 ${on ? "bg-glass-2 font-semibold text-ink" : "text-ink-2 hover:text-ink"}`;
  return (
    <nav aria-label="Views of this patient" className="seg text-[12.5px]">
      {TABS.map(([path, word]) => {
        const local = onView && (path === "" || path === "?view=report");
        const mine = path === "" ? "read" : "report";
        if (local) return <button key={path} onClick={() => onView!(mine)} aria-current={view === mine ? "page" : undefined} className={cls(view === mine)}>{word}</button>;
        const on = path === at && !(path === "" && view === "report");
        return <Link key={path} href={path.startsWith("?") ? `/case/${id}${path}` : `/case/${id}${path}`} aria-current={on ? "page" : undefined} className={cls(on)}>{word}</Link>;
      })}
      <Link href="/registry" className="rounded-lg px-2.5 py-1 text-ink-2 hover:text-ink">Registry</Link>
    </nav>
  );
}
