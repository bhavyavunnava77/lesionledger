// Screenshots of the second readers (real model runs) on BMETS0232, scan 3 to scan 4: the lesion that came back.
//   node scripts/screen_second.mjs  ->  docs/second-reader.png, docs/second-reader-ring.png
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.goto("http://localhost:3130/case/BMETS0232", { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
await page.getByRole("button", { name: /Scan 4/ }).first().click();
await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
await page.getByRole("button", { name: "New", exact: true }).click();
await page.getByRole("button", { name: "Second reader" }).click();
const dialog = page.getByRole("dialog", { name: "Second reader" });
await dialog.getByRole("button", { name: /^Draw /}).first().waitFor();
while (await dialog.getByRole("button", { name: /^Draw / }).count()) await dialog.getByRole("button", { name: /^Draw / }).first().click();
await page.waitForTimeout(500);
await page.screenshot({ path: "docs/second-reader.png" });
console.log((await dialog.innerText()).replace(/\n+/g, " | ").slice(0, 1300));
await dialog.getByRole("button", { name: "Show" }).first().click();
await page.waitForTimeout(5000);
await page.screenshot({ path: "docs/second-reader-ring.png" });
await browser.close();
