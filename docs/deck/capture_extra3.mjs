// Third pass: the trainer zoomed on the lesion (keyboard + only; Save is never pressed).
import { chromium } from "playwright";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
const t = await ctx.newPage();
await t.goto("http://localhost:3130/trainer/BMETS0232?scan=04&model=nnunet24", { waitUntil: "networkidle" });
await t.waitForTimeout(6000);
// Step to the model's mark so the view centres on it, then zoom.
try { await t.getByText(/^Region 1/).first().click({ timeout: 4000 }); } catch (e) { console.log("no region click", String(e).split("\n")[0]); }
await t.waitForTimeout(2500);
await t.screenshot({ path: "docs/deck/assets/raw/51-trainer-zoom.png" });
console.log("shot 51", (await t.locator("body").innerText()).match(/Image \d+ of \d+[^|\n]*/)?.[0]);
await t.keyboard.press("+"); await t.waitForTimeout(1500);
await t.screenshot({ path: "docs/deck/assets/raw/52-trainer-zoom4.png" });
console.log("shot 52", (await t.locator("body").innerText()).match(/Image \d+ of \d+[^|\n]*/)?.[0]);
await browser.close();
