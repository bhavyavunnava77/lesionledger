// Saves screenshots of the three screens to docs/ (dev server must be on :3130).
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const shot = async (name) => { await page.waitForTimeout(6000); await page.screenshot({ path: `docs/${name}.png` }); console.log("saved", name); };

await page.goto("http://localhost:3130/cases");
await shot("cases");

await page.goto("http://localhost:3130/case/BMETS0232");
await page.waitForTimeout(5000);
await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
await shot("workstation-new-lesion");

await page.goto("http://localhost:3130/case/BMETS0105");
await page.waitForTimeout(5000);
await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
await page.getByRole("button", { name: "New", exact: true }).click();
await page.getByRole("button", { name: "Add to the draft" }).click();
await shot("workstation-draft-complete");

await page.goto("http://localhost:3130/case/BMETS0232");
await page.waitForTimeout(4000);
await page.getByRole("button", { name: /Scan 4/ }).click();
await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
await page.getByRole("button", { name: /Look back/ }).click();
await page.waitForTimeout(7000);
const first = page.locator(".well").first();
// The wells open centred on the lesion's position, so the centre of the image is the spot.
const box = await first.locator("canvas").boundingBox();
await first.locator("canvas").click({ position: { x: box.width / 2, y: box.height / 2 } });
await first.getByRole("button", { name: "Mark the focus here" }).click();
await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
await page.getByRole("button", { name: "Use in the draft" }).click();
await page.getByRole("button", { name: "Reveal expert annotations" }).click();
await shot("look-back");

await page.goto("http://localhost:3130/tissue/YG_VNUGR99FHDRB");
await shot("tissue");
await browser.close();
