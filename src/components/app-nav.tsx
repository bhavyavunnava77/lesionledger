import Link from "next/link";
import { Mark } from "./mark";

// The one navigation bar of every page outside the reading screen: the same six places, in the
// same order, with the page you are on marked. (The reading screen has its own header, where the
// patient, the scans and the views of that patient come first.)

const PAGES = [
  ["/cases", "Cases"],
  ["/registry", "Registry"],
  ["/models", "Models"],
  ["/agreement", "Two readers"],
  ["/reader", "My summary"],
  ["/study", "Study"],
] as const;

export type AppPage = (typeof PAGES)[number][0];

export function AppNav({ at }: { at: AppPage }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <Link href="/" className="inline-flex items-center gap-2"><Mark size={24} /><span className="display text-[18px]">LesionLedger</span></Link>
      <nav className="flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-ink-2" aria-label="Pages">
        {PAGES.map(([href, label]) => (
          <Link key={href} href={href} aria-current={href === at ? "page" : undefined} className={href === at ? "font-semibold text-ink" : "hover:text-ink"}>{label}</Link>
        ))}
      </nav>
    </header>
  );
}
