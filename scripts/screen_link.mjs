// Screenshot of the live link step on BMETS0232, scan 3 to scan 4 (needs the app on :3130
// and a Claude key in .env.local; the proposal on screen is Claude's real answer).
//   node scripts/screen_link.mjs  ->  docs/link-step.png
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.goto("http://localhost:3130/case/BMETS0232", { waitUntil: "networkidle" });
await page.getByRole("button", { name: /Scan 4/ }).first().click();
await page.getByRole("button", { name: "Edit", exact: true }).click();
await page.getByRole("textbox", { name: "Draft impression" }).fill("Continued decrease of the treated left lesion. New 6 mm enhancing lesion in the right cerebral hemisphere.");
await page.getByRole("button", { name: "Done", exact: true }).click();
await page.getByRole("button", { name: "Match my sentences" }).click();
const dialog = page.getByRole("dialog", { name: "Link the draft to lesions" });
await dialog.getByRole("checkbox").first().waitFor({ timeout: 60000 });
await page.waitForTimeout(600);
await page.screenshot({ path: "docs/link-step.png" });
console.log((await dialog.innerText()).replace(/\n+/g, " | "));
await browser.close();
