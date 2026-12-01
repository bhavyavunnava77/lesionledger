// Screenshot of the trainer on BMETS0232, scan 2, as it opens (the model's real outline, untouched).
//   node scripts/screen_trainer.mjs  ->  docs/trainer.png
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.goto("http://localhost:3130/trainer/BMETS0232?scan=02", { waitUntil: "networkidle" });
await page.getByRole("heading", { name: /in your outline/ }).waitFor({ timeout: 60000 });
await page.getByRole("textbox", { name: "Reader label" }).fill("Reader A");
await page.getByRole("button", { name: /^Region 1/ }).click(); // zoom to the model's mark
await page.getByRole("button", { name: "Grow" }).click(); // shows the reach setting
await page.waitForTimeout(2500);
await page.screenshot({ path: "docs/trainer.png" });
await browser.close();
