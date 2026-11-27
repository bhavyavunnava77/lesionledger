// Saves screenshots of the three screens to docs/ (dev server must be on :3130).
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const shot = async (name) => { await page.waitForTimeout(6000); await page.screenshot({ path: `docs/${name}.png` }); console.log("saved", name); };

await page.goto("http://localhost:3130/");
await shot("home");

await page.goto("http://localhost:3130/case/BMETS0232");
await page.waitForTimeout(5000);
await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
await shot("workstation-new-lesion");

await page.goto("http://localhost:3130/case/BMETS0105");
await page.waitForTimeout(5000);
await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
await page.getByRole("button", { name: "Confirm", exact: true }).click();
await page.getByRole("button", { name: "Add reviewed findings" }).click();
await shot("workstation-draft-complete");

await page.goto("http://localhost:3130/tissue/YG_VNUGR99FHDRB");
await shot("tissue");
await browser.close();
