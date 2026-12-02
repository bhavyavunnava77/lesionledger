// Second pass of read-only captures for the deck: the trace's "two calls" card and the trainer zoomed
// on the lesion. Nothing is sent or saved (Save is never pressed).
import { chromium } from "playwright";
const BASE = "http://localhost:3130";
const OUT = "docs/deck/assets/raw";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
const step = async (label, fn) => { try { await fn(); } catch (e) { console.log("FAILED", label, String(e).split("\n")[0]); } };

// The read again in this throw-away context, then its trace.
const page = await ctx.newPage();
await page.goto(`${BASE}/case/BMETS0232?scans=03-04&lesion=1&arm=shown`, { waitUntil: "networkidle" });
await page.getByLabel(/^Scale bar:/).last().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
await step("read", async () => {
  await page.getByRole("button", { name: /Look back/ }).click();
  await page.getByText("Outlines hidden").first().waitFor();
  await page.waitForTimeout(6000);
  const well = page.locator(".well").first();
  const b = await well.locator("canvas").boundingBox();
  await well.locator("canvas").click({ position: { x: b.width / 2, y: b.height / 2 } });
  await well.getByRole("button", { name: "Mark the focus here" }).click();
  await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
  await page.getByRole("button", { name: "Use in the draft" }).click();
  await page.getByRole("button", { name: "Reveal expert annotations" }).click();
  await page.waitForTimeout(1500);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.waitForTimeout(1500);
});
await step("trace", async () => {
  await page.goto(`${BASE}/case/BMETS0232?scans=03-04&view=trace&lesion=1`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3500);
  const heads = ["The reader's two calls", "What it rests on", "The sentence in the report"];
  for (const [i, h] of heads.entries()) {
    const card = page.getByText(h, { exact: true }).first().locator("xpath=ancestor::*[self::section or self::div][1]");
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await card.screenshot({ path: `${OUT}/49-trace-card-${i}.png` });
    console.log("shot trace card", h, JSON.stringify(await card.boundingBox()));
  }
  console.log("trace text:", (await page.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 3500));
});
await page.close();

const t = await ctx.newPage();
await step("trainer", async () => {
  await t.goto(`${BASE}/trainer/BMETS0232?scan=04&model=nnunet24`, { waitUntil: "networkidle" });
  await t.waitForTimeout(6000);
  const plus = t.getByRole("button", { name: "+", exact: true });
  for (let i = 0; i < 3; i++) { await plus.click(); await t.waitForTimeout(500); }
  await t.waitForTimeout(2500);
  await t.screenshot({ path: `${OUT}/51-trainer-zoom.png` });
  console.log("shot 51-trainer-zoom");
});
await t.close();
await browser.close();
