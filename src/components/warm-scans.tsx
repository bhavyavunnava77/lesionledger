"use client";

import { useEffect } from "react";
import { warmScans } from "@/lib/client/scans";

/** Once this page has finished loading, fetch the scans the workstation opens on, so it opens at once. */
export function WarmScans({ urls }: { urls: string[] }) {
  const key = urls.join("|");
  useEffect(() => {
    let timer = 0;
    const go = () => { timer = window.setTimeout(() => warmScans(key.split("|")), 1500); };
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
    return () => { window.removeEventListener("load", go); window.clearTimeout(timer); };
  }, [key]);
  return null;
}
