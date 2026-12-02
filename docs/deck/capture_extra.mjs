// Extra captures for the stage deck, taken read-only from the running app (http://localhost:3130).
// Nothing is sent, put, exported or saved: the PACS panel and the Export dialog are never opened,
// the trainer's Save is never pressed. The read is made in a throw-away browser context.
// "Sign report" on the Standards page calls this app's own CDS Hooks service, which stores nothing.
//
//   cd lesionledger && node docs/deck/capture_extra.mjs [story] [trace] [trainer] [cds] [reader]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = "http://localhost:3130";
const OUT = "docs/deck/assets/raw";
const only = process.argv.slice(2);
const want = (g) => !only.length || only.includes(g);
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
const boxes = {};
const shot = async (page, name, wait = 1200) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name); };
const box = async (name, locator) => { try { boxes[name] = await locator.boundingBox(); } catch { boxes[name] = null; } };
const step = async (label, fn) => { try { await fn(); } catch (e) { console.log("FAILED", label, String(e).split("\n")[0]); } };

if (want("story")) {
  const page = await ctx.newPage();
  // The study arm in which the stored model outlines are on the scan from the start.
  await page.goto(`${BASE}/case/BMETS0232?scans=03-04&lesion=1&arm=shown`, { waitUntil: "networkidle" });
  await page.getByLabel(/^Scale bar:/).last().waitFor({ timeout: 60000 });
  await shot(page, "40-arrives", 5000);
  await step("show lesion", async () => { const b = page.getByRole("button", { name: /Show L\d+ on the scans/ }); if (await b.count()) await b.first().click({ timeout: 3000 }); });
  await shot(page, "41-models-on-lesion", 4500);
  await box("well-prior", page.locator(".well").first());
  await box("well-current", page.locator(".well").nth(1));
  await box("ledger", page.getByRole("complementary", { name: "Lesion ledger" }));
  await step("lookback", async () => {
    await page.getByRole("button", { name: /Look back/ }).click();
    await page.getByText("Outlines hidden").first().waitFor();
    await shot(page, "42-lookback-hidden", 7000);
    const wells = page.locator(".well");
    for (let i = 0; i < await wells.count(); i++) await box(`lb-well-${i}`, wells.nth(i));
    const well = wells.first();
    const b = await well.locator("canvas").boundingBox();
    await well.locator("canvas").click({ position: { x: b.width / 2, y: b.height / 2 } });
    await well.getByRole("button", { name: "Mark the focus here" }).click();
    await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
    await page.getByRole("button", { name: "Use in the draft" }).click();
    await page.getByRole("button", { name: "Reveal expert annotations" }).click();
    await shot(page, "43-lookback-revealed", 2500);
    await page.keyboard.press("Escape");
  });
  await shot(page, "44-after-lookback", 1500);
  await step("accept", async () => { await page.getByRole("button", { name: "Accept outline" }).click(); });
  await shot(page, "45-read-complete", 1800);
  await box("draft", page.getByRole("region", { name: /Draft/ }).first());
  await box("ledger-after", page.getByRole("complementary", { name: "Lesion ledger" }));
  if (want("trace")) {
    await step("report", async () => { await page.goto(`${BASE}/case/BMETS0232?scans=03-04&view=report`, { waitUntil: "networkidle" }); await shot(page, "46-report", 4000); });
    await step("trace", async () => { await page.goto(`${BASE}/case/BMETS0232?scans=03-04&view=trace&lesion=1`, { waitUntil: "networkidle" }); await shot(page, "47-trace", 4000); await page.evaluate(() => window.scrollBy(0, 700)); await shot(page, "48-trace-lower", 800); });
  }
  await page.close();
}

if (want("trainer")) {
  const page = await ctx.newPage();
  await step("trainer", async () => {
    await page.goto(`${BASE}/trainer/BMETS0232?scan=04&model=nnunet24`, { waitUntil: "networkidle" });
    await shot(page, "50-trainer", 7000);
    console.log("trainer text:", (await page.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 900));
  });
  await page.close();
}

if (want("cds")) {
  const page = await ctx.newPage();
  await step("cds", async () => {
    await page.goto(`${BASE}/case/BMETS0232/standards`, { waitUntil: "networkidle" });
    const sec = page.getByRole("region", { name: "Sign-off check for a reporting system" });
    await sec.scrollIntoViewIfNeeded();
    await step("pair", async () => { await sec.getByRole("button", { name: "Scan 4 vs 3" }).click({ timeout: 3000 }); });
    await sec.getByRole("button", { name: "Sign report" }).click();
    await sec.getByRole("list", { name: "Cards" }).locator("li").first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await sec.scrollIntoViewIfNeeded();
    await sec.screenshot({ path: `${OUT}/60-cds-cards.png` });
    console.log("shot 60-cds-cards");
    console.log("cds text:", (await sec.innerText()).replace(/\n+/g, " | ").slice(0, 1500));
    await step("request", async () => { await sec.getByRole("button", { name: "The request" }).click(); await page.waitForTimeout(500); await sec.screenshot({ path: `${OUT}/61-cds-request.png` }); console.log("shot 61-cds-request"); });
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "62-standards-0232", 1500);
  });
  await page.close();
}

if (want("reader")) {
  const page = await ctx.newPage();
  await step("reader", async () => { await page.goto(`${BASE}/reader`, { waitUntil: "networkidle" }); await shot(page, "70-reader", 3000); await page.evaluate(() => window.scrollBy(0, 760)); await shot(page, "71-reader-gate", 800); });
  await page.close();
}

console.log(JSON.stringify(boxes));
await browser.close();
