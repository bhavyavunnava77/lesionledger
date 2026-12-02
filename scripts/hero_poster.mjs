// The picture shown in the home page's hero while the 3D brain is on its way: the 3D view itself,
// captured from the running app on black (public/site/hero-brain.png).
//   node scripts/hero_poster.mjs            (the app must be running on :3130)
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3130";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })).newPage();
await page.goto(BASE + "/", { waitUntil: "load" });
const canvas = page.locator("main section").first().locator("canvas");
await canvas.waitFor({ timeout: 60_000 });
// The 3D view alone, on black. The page shows the picture with "screen" blending, where black adds
// nothing: the brain then sits on the page's own light exactly as the live view does.
await page.addStyleTag({ content: "html, body, body * { background: #000 !important; box-shadow: none !important; } .hero-light, .glass, header, h1, p, a, img[data-hero] { visibility: hidden !important; }" });
await page.waitForTimeout(400);
await canvas.screenshot({ path: "public/site/hero-brain.png" });
const box = await canvas.boundingBox();
console.log(`wrote public/site/hero-brain.png (${Math.round(box.width)} x ${Math.round(box.height)} points at 2x)`);
await browser.close();
