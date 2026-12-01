// Records the 90-second walkthrough of LesionLedger as a WebM, with the narration shown
// as captions on screen. The app is driven for real: nothing in the video is mocked.
// Needs the dev server on :3130 and webdata/ built.
//
//   node scripts/record_video.mjs            -> results/video/lesionledger-90s.webm
//
// The same lines, with their times, are in docs/VIDEO_SCRIPT.md for a voice-over.
import { chromium } from "@playwright/test";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";

const BASE = "http://localhost:3130";
const OUT = "results/video";
const W = 1600, H = 900;

// [start, end, caption] in seconds from the first frame.
export const LINES = [
  [0.5, 6.4, "A patient with brain metastases is scanned every few months. The report describes only the main lesions."],
  [6.6, 10.4, "Nothing gives a lesion an identity that lasts from scan to scan."],
  [11.5, 19.9, "This patient has had 23 lesions. Between these two scans, total volume fell from 23.6 to under 0.1 millilitres."],
  [20, 24.3, "The draft says improved, and that is true. But one change is not in the draft."],
  [24.5, 29.9, "One click takes both scans to it: a 3.8 millimetre focus, never outlined before."],
  [30, 34.6, "The scanner also changed from 1.5 to 3 tesla, and the tool says so."],
  [34.8, 40.2, "The reader confirms it. The sentence uses measured values only, and the banner clears."],
  [41, 48.4, "Another patient. This lesion looks new against the previous scan. Before saying new, the reader looks back, outlines hidden."],
  [48.5, 57.6, "They mark it on the first scan and give their verdict. Only then are the annotations shown: it was outlined there. The sentence follows the reader."],
  [58.6, 65.2, "The same rule across 300 public patients gives 5,911 annotated lesions a line through time."],
  [65.4, 75.3, "153 of 1,211 lesions that looked new against the previous scan had been outlined on an older one. A pattern in annotations, not missed lesions."],
  [75.6, 81.5, "Each lesion keeps one identifier in standard DICOM files, read back identically by two toolkits."],
  [81.7, 89.4, "LesionLedger does not find lesions yet: every outline is an expert annotation. A research prototype, not a medical device."],
];

// Runs in every page: the caption bar and a pointer that shows where the clicks land.
const overlay = () => {
  const make = () => {
    if (document.getElementById("__cap")) return;
    const cap = document.createElement("div");
    cap.id = "__cap";
    cap.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);max-width:1180px;padding:12px 22px;border-radius:14px;background:rgba(6,9,16,.9);color:#f2f5fb;font:600 23px/1.35 system-ui,-apple-system,sans-serif;text-align:center;z-index:2147483647;box-shadow:0 12px 40px rgba(0,0,0,.6),0 0 0 1px rgba(190,208,255,.22);opacity:0;transition:opacity .25s;pointer-events:none;letter-spacing:-.005em";
    const dot = document.createElement("div");
    dot.id = "__dot";
    dot.style.cssText = "position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(255,255,255,.28);box-shadow:0 0 0 2px rgba(255,255,255,.9),0 2px 10px rgba(0,0,0,.6);z-index:2147483646;pointer-events:none;transition:transform .12s,background .12s;opacity:0";
    document.documentElement.append(cap, dot);
    addEventListener("mousemove", (e) => { dot.style.opacity = "1"; dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => { dot.style.transform = "scale(.7)"; dot.style.background = "rgba(168,196,255,.75)"; }, true);
    addEventListener("mouseup", () => { dot.style.transform = "scale(1)"; dot.style.background = "rgba(255,255,255,.28)"; }, true);
    const saved = sessionStorage.getItem("__capText");
    if (saved) { cap.textContent = saved; cap.style.opacity = "1"; }
  };
  window.__say = (t) => {
    make();
    const cap = document.getElementById("__cap");
    if (t) { cap.textContent = t; cap.style.opacity = "1"; sessionStorage.setItem("__capText", t); }
    else { cap.style.opacity = "0"; sessionStorage.removeItem("__capText"); }
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", make); else make();
};

const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

// Open every page once first, so nothing in the recording waits on a first compile.
{
  const warm = await browser.newPage({ viewport: { width: W, height: H } });
  for (const p of ["/", "/case/BMETS0105", "/case/BMETS0232", "/registry", "/case/BMETS0105/standards"]) {
    await warm.goto(BASE + p, { waitUntil: "networkidle" }).catch(() => {});
    await warm.waitForTimeout(2500);
  }
  await warm.close();
}

mkdirSync(OUT, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: W, height: H } } });
await ctx.addInitScript(overlay);
const page = await ctx.newPage();
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const until = async (t) => { const ms = t * 1000 - (Date.now() - t0); if (ms > 0) await page.waitForTimeout(ms); };
const log = [];

// Captions run on their own clock, whatever the page is doing.
let stop = false;
const captions = (async () => {
  for (let i = 0; i < LINES.length; i++) {
    const [a, b, text] = LINES[i];
    while (!stop && now() < a) await new Promise((r) => setTimeout(r, 40));
    if (stop) return;
    log.push(`${now().toFixed(1)}s  ${text}`);
    // A page change clears the bar; the line is put back until its time is up.
    const keep = () => page.evaluate((t) => { const c = document.getElementById("__cap"); if (!c || c.textContent !== t || c.style.opacity !== "1") window.__say?.(t); }, text).catch(() => {});
    await keep();
    while (!stop && now() < b) { await new Promise((r) => setTimeout(r, 250)); await keep(); }
    const next = LINES[i + 1];
    if (!next || next[0] - b > 0.3) await page.evaluate(() => window.__say?.("")).catch(() => {});
  }
})();

// Move the pointer to a control, then click it, so the eye can follow.
const tap = async (loc, at) => {
  await until(at - 0.7);
  const box = await loc.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 22 });
  // Read the name before the click: afterwards the control may be gone.
  const name = await loc.evaluate((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 50), undefined, { timeout: 2000 }).catch(() => "");
  await until(at);
  await loc.click();
  log.push(`${now().toFixed(1)}s  [click] ${name}`);
};
const go = async (path, at) => { await until(at); await page.goto(BASE + path); log.push(`${now().toFixed(1)}s  [open] ${path}`); };
const btn = (name, exact = false) => page.getByRole("button", { name, exact }).first();

// 0:00  The site.
await page.goto(BASE + "/");
await page.mouse.move(W * 0.62, H * 0.5);

// 0:10  A correct overall impression that leaves one change out.
await go("/case/BMETS0105", 10.5);
await tap(btn(/Show L\d+ on the scans/), 23.5);
await tap(btn("New", true), 34);
await tap(btn("Add to the draft"), 36.3);

// 0:40  A lesion that reads as new, and a blinded look back.
await go("/case/BMETS0232", 40);
await tap(btn(/Scan 4/), 42.2);
await tap(btn(/Show L\d+ on the scans/), 43.8);
await tap(btn(/Look back/), 45.4);
const first = page.locator(".well").first();
await until(48);
const cv = await first.locator("canvas").boundingBox();
await page.mouse.move(cv.x + cv.width / 2, cv.y + cv.height / 2, { steps: 22 });
await until(48.8);
await page.mouse.click(cv.x + cv.width / 2, cv.y + cv.height / 2);
await tap(first.getByRole("button", { name: "Mark the focus here" }), 50.4);
await tap(page.getByRole("radio", { name: /Visible on an earlier scan/ }), 52.2);
await tap(btn("Use in the draft"), 54);
await tap(btn("Reveal expert annotations"), 56);

// 0:59  The same rule over the whole public collection.
await go("/registry", 58);
await until(65.8);
for (let i = 0; i < 28; i++) { await page.mouse.wheel(0, 14); await page.waitForTimeout(55); }

// 1:15  The identity in standard files.
await go("/case/BMETS0105/standards", 75.3);
await until(82.2);
for (let i = 0; i < 16; i++) { await page.mouse.wheel(0, 12); await page.waitForTimeout(55); }

await until(90);
stop = true;
await captions;
const video = page.video();
await ctx.close();
const path = await video.path();
renameSync(path, `${OUT}/lesionledger-90s.webm`);
writeFileSync(`${OUT}/timeline.txt`, log.join("\n") + "\n");
console.log(`saved ${OUT}/lesionledger-90s.webm, ${now().toFixed(1)} s of driving`);
await browser.close();
