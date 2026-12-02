// Retakes every image on the product site (public/site/*.webp) from the running app, so the
// site always shows the app as it is. Each is the real screen after the real clicks; every scan
// is shown on T1 with contrast, the sequence the reading starts on.
//
//   node scripts/screens_site.mjs            every image (the app must be running on :3130)
//   node scripts/screens_site.mjs lookback   only the ones named
//
// Needs `vips` (brew install vips) to write the WebP files.
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

const BASE = process.env.LESIONLEDGER_URL || "http://localhost:3130";
const TMP = "results/site-shots";
const only = process.argv.slice(2);
const want = (name) => !only.length || only.includes(name);
mkdirSync(TMP, { recursive: true });

const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const fresh = async () => (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();

async function save(page, name, wait = 2500) {
  await page.waitForTimeout(wait);
  const png = `${TMP}/${name}.png`;
  await page.screenshot({ path: png });
  execFileSync("vips", ["thumbnail", png, `public/site/${name}.webp[Q=82]`, "1920"]);
  console.log("saved", `public/site/${name}.webp`);
}

/** The reading screen with its two scans loaded. */
async function open(page, patient) {
  await page.goto(`${BASE}/case/${patient}`, { waitUntil: "networkidle" });
  await page.getByLabel(/^Scale bar:/).last().waitFor({ timeout: 60000 });
}

// 1 and 2. One patient, scan 1 to scan 2: the focus the draft leaves out, then the read complete.
if (want("compare") || want("complete")) {
  const page = await fresh();
  await open(page, "BMETS0105");
  if (want("compare")) {
    await save(page, "compare", 4000); // as the case opens: both scans whole, every lesion in the ledger
  }
  if (want("complete")) {
    await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
    await page.getByRole("button", { name: "Accept outline" }).click();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("button", { name: "Add to the draft" }).click();
    await save(page, "complete");
  }
  await page.context().close();
}

// 3. The look back on a patient with four scans: scans 1, 2, 3 and 4 at the same place, the
//    reader's mark on scan 1, the reading chosen, the annotations revealed after.
// 5. Then, the reader's calls being in, the second readers.
if (want("lookback") || want("second-reader")) {
  const page = await fresh();
  await open(page, "BMETS0232");
  await page.getByRole("button", { name: "Read scan 4 against scan 3" }).click();
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await page.getByRole("button", { name: /Look back/ }).click();
  await page.getByText("Outlines hidden").first().waitFor();
  await page.waitForTimeout(7000);
  const well = page.locator(".well").first();
  const box = await well.locator("canvas").boundingBox();
  await well.locator("canvas").click({ position: { x: box.width / 2, y: box.height / 2 } }); // the wells open centred on the lesion's place
  await well.getByRole("button", { name: "Mark the focus here" }).click();
  await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
  await page.getByRole("button", { name: "Use in the draft" }).click();
  await page.getByRole("button", { name: "Reveal expert annotations" }).click();
  if (want("lookback")) await save(page, "lookback");
  if (want("second-reader")) {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Accept outline" }).click();
    await page.getByRole("button", { name: "Second reader" }).click();
    const dialog = page.getByRole("dialog", { name: "Second reader" });
    await dialog.getByText(/outlined by both/).first().waitFor();
    await save(page, "second-reader", 1500);
  }
  await page.context().close();
}

// 4. A resected lesion beside its tissue.
if (want("tissue")) {
  const page = await fresh();
  await page.goto(`${BASE}/tissue/YG_VNUGR99FHDRB`, { waitUntil: "networkidle" });
  await save(page, "tissue", 7000);
  await page.context().close();
}

// 6. The trainer as it opens on a model's outline.
if (want("trainer")) {
  const page = await fresh();
  await page.goto(`${BASE}/trainer/BMETS0232?scan=02`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /in your outline/ }).waitFor({ timeout: 60000 });
  await page.getByRole("textbox", { name: "Reader label" }).fill("Reader A");
  await page.getByRole("button", { name: /^Region 1/ }).click(); // close in on the model's mark
  await page.getByRole("button", { name: "Grow" }).click();
  await save(page, "trainer");
  await page.context().close();
}

// 7. A reader's own curated model (shown only where the retraining loop's records are).
if (want("reader-model")) {
  const page = await fresh();
  await page.goto(`${BASE}/reader`, { waitUntil: "networkidle" });
  const panel = page.getByRole("region", { name: /^Your curated model/ });
  if (await panel.count()) {
    await panel.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24));
    await save(page, "reader-model", 800);
  } else console.log("skipped reader-model: no reader's model on this computer");
  await page.context().close();
}

// 8 to 10. What the identity gives beyond one read.
for (const [name, path, wait] of [["response", "/case/BMETS0105/response", 2500], ["registry", "/registry", 3500], ["standards", "/case/BMETS0105/standards", 2500]]) {
  if (!want(name)) continue;
  const page = await fresh();
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await save(page, name, wait);
  await page.context().close();
}

await browser.close();
rmSync(TMP, { recursive: true, force: true });
