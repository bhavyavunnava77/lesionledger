// One download for each display file, shared by everything on the page.
//
// A reading screen asks for the same scan several times: the prior image is drawn in its own
// pane and is also loaded into the current pane for the blink; the scan that is "current" in one
// comparison is "prior" in the next; the look back opens every scan again. Each viewer used to
// fetch for itself, so on a slow connection the same three megabytes came down two or three
// times. Here a file is fetched once, kept in memory, and handed to every viewer as a local
// address. Moving between pages of the app keeps what was already fetched.

type Held = { ready: Promise<string>; got: number; total: number; done: boolean; watchers: Set<(fraction: number) => void> };

const held = new Map<string, Held>();
const KEEP = 60; // files; a case's four scans in three sequences with their outlines are about 40

/** The file's local address, once it is here. `onProgress` is told the fraction received so far. */
export function scanFile(url: string, onProgress?: (fraction: number) => void): Promise<string> {
  let h = held.get(url);
  if (h) { held.delete(url); held.set(url, h); } // most recently used last
  else {
    const mine: Held = { ready: Promise.resolve(""), got: 0, total: 0, done: false, watchers: new Set() };
    mine.ready = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      // Only a file sent as stored has a length that counts the same bytes we read.
      mine.total = res.headers.get("content-encoding") ? 0 : Number(res.headers.get("content-length")) || 0;
      let blob: Blob;
      if (res.body && mine.total) {
        const reader = res.body.getReader(), parts: BlobPart[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
          mine.got += value.byteLength;
          const f = Math.min(1, mine.got / mine.total);
          mine.watchers.forEach((w) => w(f));
        }
        blob = new Blob(parts, { type: "application/octet-stream" });
      } else blob = await res.blob();
      mine.done = true;
      mine.watchers.clear();
      return URL.createObjectURL(blob);
    })();
    mine.ready.catch(() => { if (held.get(url) === mine) held.delete(url); }); // a failed download is tried again next time
    held.set(url, mine);
    h = mine;
    // Let go of the files used longest ago. The address is withdrawn a little later, so a
    // viewer that was just handed it can still read it.
    for (const [old, x] of held) {
      if (held.size <= KEEP) break;
      if (!x.done) continue;
      held.delete(old);
      void x.ready.then((address) => setTimeout(() => URL.revokeObjectURL(address), 30_000));
    }
  }
  if (onProgress && !h.done) { if (h.total) onProgress(Math.min(1, h.got / h.total)); h.watchers.add(onProgress); }
  return h.ready;
}

/** Start fetching files that the next screen will need. Nothing is fetched when the device asks to save data. */
export function warmScans(urls: string[]) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  for (const url of urls) void scanFile(url).catch(() => undefined);
}
