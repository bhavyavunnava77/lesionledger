// Saves screenshots of the response, standards, registry and export screens to docs/
// (dev server must be on :3130). Run after scripts/screens.mjs.
import { chromium } from "@playwright/test";

const only = process.argv.slice(2);
const want = (name) => !only.length || only.includes(name);
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const shot = async (name, wait = 1500) => { await page.waitForTimeout(wait); await page.screenshot({ path: `docs/${name}.png` }); console.log("saved", name); };

if (want("response")) { await page.goto("http://localhost:3130/case/BMETS0105/response"); await shot("response"); }
if (want("standards")) { await page.goto("http://localhost:3130/case/BMETS0105/standards"); await shot("standards"); }
if (want("registry")) { await page.goto("http://localhost:3130/registry"); await shot("registry", 2500); }
if (want("export")) {
  await page.goto("http://localhost:3130/case/BMETS0232");
  await page.waitForTimeout(5000);
  await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("button", { name: "Export" }).click();
  await shot("export");
}
await browser.close();
