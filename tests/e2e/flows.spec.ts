import { expect, test } from "@playwright/test";

// The stage flow, acted out on the real public cases. Needs webdata/ (see docs/DATA_CHECK.md).

test("the site opens on lesion identity, with figures read from the cohort count", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /every brain metastasis gets an identity/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The identity outlives the read." })).toBeVisible();
  await expect(page.getByText(/[\d,]+ of [\d,]+ follow-up pairs/)).toBeVisible();
  await expect(page.getByText(/patterns in annotations, not counts of lesions a radiologist missed/)).toBeVisible();
  await expect(page.getByText("QTIM Brain-Mets-Seg · not run", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open the workstation" }).first().click();
  await expect(page).toHaveURL(/\/case\/BMETS0105/);
});

test("the cases page lists the follow-up cases and the resected lesions", async ({ page }) => {
  await page.goto("/cases");
  await expect(page.getByRole("heading", { name: "Cases", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /BMETS0105/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /right frontal/i }).first()).toBeVisible();
});

test("reading tools: blink, three planes, reading mode, time-lapse and the key list", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "keyboard tools are for a reading station");
  await page.goto("/case/BMETS0232");
  await page.waitForTimeout(5000);
  await page.keyboard.press("Space"); // the next change missing from the draft
  await expect(page.getByText(/absent to 11 mm, left/)).toBeVisible();
  await expect(page.getByText("Longest diameter on each scan")).toBeVisible();

  await page.keyboard.down("b");
  await expect(page.getByText(/shown while you hold B/)).toBeVisible();
  await page.keyboard.up("b");
  await expect(page.getByText(/shown while you hold B/)).toHaveCount(0);

  await page.keyboard.press("p");
  await expect(page.getByRole("button", { name: "3 planes" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("p");

  await page.keyboard.press("r");
  await expect(page.getByRole("button", { name: "Leave reading mode" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Draft impression" })).toHaveCount(0);
  await page.keyboard.press("r");
  await expect(page.getByRole("heading", { name: "Draft impression" })).toBeVisible();

  await page.getByRole("button", { name: "Play all scans" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Scan \d/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("a correct overall impression misses one new focus; the reader confirms it and the draft is complete", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  const status = page.getByRole("status").filter({ hasText: /draft/i });
  await expect(status).toHaveText("1 change not in the draft");
  // Each layer names its source; the model is shown as not run, because it has not been.
  await expect(page.getByText("Expert annotation · UCSD", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("QTIM Brain-Mets-Seg · not run", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Review unaddressed changes \(1\)/ }).click();
  await expect(page.getByText(/Scanner changed from 1\.5 T to 3 T\. A focus this small may be newly visible/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Confirmed by reader")).toBeVisible();
  await page.getByRole("button", { name: "Add reviewed findings" }).click();
  await expect(status).toHaveText("Draft accounts for every change");
  await expect(page.getByRole("button", { name: /New 3\.8 mm enhancing focus on the right \(L17, image \d+\)\./ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Every change is in the draft" })).toBeDisabled();
});

test("marking a lesion as not new sets it aside without changing the draft", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
  await page.getByRole("button", { name: "Not new" }).click();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("Draft accounts for every change");
  await expect(page.getByText("Set aside by the reader")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add reviewed findings" })).toBeDisabled();
});

test("a clearly new 11 mm lesion is found on the melanoma case", async ({ page }) => {
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
  await expect(page.getByText(/absent to 11 mm, left/)).toBeVisible();
  await expect(page.getByText(/Radiation was given between these scans/)).toBeVisible();
});

test("look back: the reader marks an earlier scan, changes their mind, and the draft follows", async ({ page }) => {
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: /Scan 4/ }).click();
  await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
  await page.getByRole("button", { name: /Look back/ }).click();
  await expect(page.getByRole("heading", { name: "When did L1 first show?" })).toBeVisible();
  await expect(page.getByText("Outlines hidden").first()).toBeVisible();
  await expect(page.getByText(/[\d,]+ of [\d,]+ lesions that looked new against the previous scan alone/)).toBeVisible();
  await expect(page.getByText(/a pattern in the annotations, not a count of missed lesions/)).toBeVisible();
  // The only annotation on screen is on the current scan, and it says whose it is.
  await expect(page.getByText("Expert annotation · UCSD", { exact: true })).toHaveCount(1);
  // Nothing can be revealed, and no earlier scan chosen, before the reader commits.
  await expect(page.getByRole("button", { name: "Reveal expert annotations" })).toBeDisabled();
  await expect(page.getByRole("radio", { name: /Visible on an earlier scan/ })).toBeDisabled();

  // Mark the spot on scan 1 (the wells open centred on the lesion's position).
  await page.waitForTimeout(6000);
  const first = page.locator(".well").first();
  await first.locator("canvas").click({ position: { x: 120, y: 120 } });
  await first.getByRole("button", { name: "Mark the focus here" }).click();
  await expect(first.getByRole("button", { name: /Your mark · scan 1, image \d+/ })).toBeVisible();

  await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
  await expect(page.getByText(/visible in retrospect on scan 1 \(image \d+\)\./)).toBeVisible();
  await page.getByRole("button", { name: "Use in the draft" }).click();
  await expect(page.getByText("The draft now says")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("Draft accounts for every change");

  // Change of mind: the sentence in the draft changes with it.
  await page.getByRole("radio", { name: /Comparison limited/ }).click();
  await expect(page.getByText(/whether it is new cannot be determined\./)).toBeVisible();
  await expect(page.getByText("The draft now says")).toBeVisible();

  // Only now the expert outlines.
  await page.getByRole("button", { name: "Reveal expert annotations" }).click();
  await expect(page.getByText(/Scan 1\. The experts outlined this lesion here/)).toBeVisible();
  await expect(page.getByText("Expert annotation · UCSD", { exact: true })).toHaveCount(4); // every scan, once revealed
  await expect(page.getByText(/Your mark is [\d.]+ mm from where the lesion sits/)).toBeVisible();
  await expect(page.getByText("An absent outline does not establish that the lesion was absent.")).toBeVisible();

  // Back in the ledger, the sentence reopens the evidence behind it.
  await page.getByRole("button", { name: "Back to the ledger" }).click();
  await page.getByRole("button", { name: /whether it is new cannot be determined/ }).click();
  await expect(page.getByRole("heading", { name: "When did L1 first show?" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Your mark · scan 1, image \d+/ })).toBeVisible();
});

test("the tissue page shows the resected lesion with its own slide and records", async ({ page }) => {
  await page.goto("/tissue/YG_VNUGR99FHDRB");
  await expect(page.getByRole("heading", { name: "Adenocarcinoma" })).toBeVisible();
  await expect(page.getByText(/A different patient from the follow-up cases/)).toBeVisible();
  await expect(page.getByText("Expert annotation · Yale", { exact: true })).toBeVisible();
  await expect(page.locator(".openseadragon-canvas").first()).toBeVisible();
});

test("the data route serves only display files from inside webdata", async ({ request }) => {
  expect((await request.get("/data/yale/YG_VNUGR99FHDRB/slide.dzi")).status()).toBe(200);
  expect((await request.get("/data/ucsd/BMETS0105/case.json")).status()).toBe(200);
  expect((await request.get("/data/yale/YG_VNUGR99FHDRB/slide_w.txt")).status()).toBe(404); // type not served
  expect([400, 404]).toContain((await request.get("/data/..%2F..%2Fpackage.json")).status()); // refused before or by the route
  expect((await request.get("/data/ucsd/BMETS0105/.hidden.json")).status()).toBe(404);
});

test("no page scrolls sideways", async ({ page }) => {
  for (const url of ["/", "/cases", "/case/BMETS0105", "/case/BMETS0105/response", "/case/BMETS0105/standards", "/registry", "/tissue/YG_VNUGR99FHDRB"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), url).toBe(true);
  }
});

test("a confirmed finding leaves as FHIR with its tracking identifier, and the files as DICOM", async ({ page, request, isMobile }) => {
  test.skip(Boolean(isMobile), "exporting is for a reading station");
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: /Review unaddressed changes/ }).click();
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog.getByText("No finding is accepted yet.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Download bundle" })).toBeDisabled();
  await expect(dialog.getByText(/Sending is off|hackathon server key is on this computer/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("button", { name: "Export" }).click();
  await expect(dialog.getByText(/1 finding you accepted \(L2\)/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download bundle" }).click()]);
  const bundle = JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(), "utf8"));
  const types = bundle.entry.map((e: { resource: { resourceType: string } }) => e.resource.resourceType);
  expect(types).toEqual(["Patient", "ImagingStudy", "Observation", "Provenance"]);
  const text = JSON.stringify(bundle);
  expect(text).toContain("DICOM Tracking Unique Identifier (DCM 112040)");
  expect(text).toContain("Outline: Expert annotation · UCSD");
  expect(text).not.toContain('"final"');
  const [record] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download review record" }).click()]);
  const review = JSON.parse(await (await import("node:fs/promises")).readFile(await record.path(), "utf8"));
  expect(review.counts).toEqual({ agree: 1, disagree: 0, unsure: 0 });
  const sr = await request.get("/data/dicom/BMETS0232/02/sr.dcm");
  expect(sr.status()).toBe(200);
  expect((await sr.body()).subarray(128, 132).toString()).toBe("DICM");
});

test("the standards page shows each lesion's identifier and that the files read back exactly", async ({ page }) => {
  await page.goto("/case/BMETS0105/standards");
  await expect(page.getByRole("heading", { name: /One identifier per lesion/ })).toBeVisible();
  await expect(page.getByText("All read from the reports, equal to the ledger.")).toBeVisible();
  await expect(page.getByText("68 of 68")).toBeVisible();
  await expect(page.getByText(/^1\.2\.826\.0\.1\.3680043\.8\.498\./).first()).toBeVisible();
  await expect(page.getByText("Tracking Unique Identifier").first()).toBeVisible();
  await expect(page.getByText(/not verified: nobody has signed them/)).toBeVisible();
});

test("the response page gives a call for every scan and says what it is not", async ({ page }) => {
  await page.goto("/case/BMETS0105/response");
  await expect(page.getByText("It is not a response category", { exact: false })).toBeVisible();
  await expect(page.getByText("Targets sum to").first()).toBeVisible();
  await expect(page.getByText("Partial response").first()).toBeVisible();
  await expect(page.getByText(/First annotated here, under 5 mm: L17/)).toBeVisible();
  await page.getByRole("link", { name: "Standards" }).click();
  await expect(page).toHaveURL(/\/standards$/);
});

test("the registry shows every patient's lesions and opens the ones with scans", async ({ page }) => {
  await page.goto("/registry");
  await expect(page.getByRole("heading", { name: /lesions, each with one line through time/ })).toBeVisible();
  await expect(page.getByText(/is a pattern in annotations, not a missed lesion/)).toBeVisible();
  await page.getByRole("button", { name: "Scans on this computer" }).click();
  await expect(page.getByRole("status")).toContainText("5 patients");
  await page.getByRole("link", { name: /BMETS0105/ }).click();
  await expect(page).toHaveURL(/\/case\/BMETS0105$/);
});
