import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";

// The stage flow, acted out on the real public cases. Needs webdata/ (see docs/DATA_CHECK.md).

test("the site opens on lesion identity, with figures read from the cohort count", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /every lesion gets an identity/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The identity outlives the read." })).toBeVisible();
  await expect(page.getByText(/[\d,]+ of [\d,]+ follow-up pairs/)).toBeVisible();
  await expect(page.getByText(/patterns in annotations, not counts of lesions a radiologist missed/)).toBeVisible();
  // The model is named on the site only when a real run is on record (docs/model_run.json).
  await expect(page.getByText(/^(AURORA · research model|QTIM Brain-Mets-Seg · not run)$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI in the loop. The radiologist in charge." })).toBeVisible();
  await expect(page.getByText("Research prototype on public, de-identified scans. Not a medical device.")).toBeVisible();
  // Keyboard shortcuts are a closed list at the foot; the limits are in the README, not on this page.
  await expect(page.getByText("Keyboard shortcuts")).toBeVisible();
  await expect(page.getByText(/What it does not do/)).toHaveCount(0);
  await expect(page.getByText(/You commit first/)).toHaveCount(0);
  await page.getByRole("link", { name: "Open the workstation" }).first().click();
  // The address changes once the workstation is ready; a development server compiling it cold can take longer than 5 s.
  await expect(page).toHaveURL(/\/case\/BMETS0105/, { timeout: 30_000 });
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

  // Held, B shows the prior scan in the current well and lets go of it on release.
  await page.keyboard.down("b");
  await expect(page.getByText(/shown while you hold B/)).toBeVisible();
  await page.waitForTimeout(400); // a hold, not a tap
  await page.keyboard.up("b");
  await expect(page.getByText(/shown while you hold B/)).toHaveCount(0);
  // Tapped, it stays until the next tap: one press is enough to see the prior scan.
  await page.keyboard.press("b");
  await expect(page.getByText(/blink on, press B to return/)).toBeVisible();
  await page.keyboard.press("b");
  await expect(page.getByText(/blink on, press B to return/)).toHaveCount(0);
  // A click on the button does the same.
  await page.getByRole("button", { name: "Blink prior" }).click();
  await expect(page.getByRole("button", { name: "Showing prior" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Showing prior" }).click();
  await expect(page.getByRole("button", { name: "Blink prior" })).toHaveAttribute("aria-pressed", "false");
  // On a laptop-sized window nothing is cut off: the page does not need to scroll.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
  await expect(page.getByRole("region", { name: "Next step" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Play the scans" })).toBeInViewport({ ratio: 1 });

  await page.keyboard.press("p");
  await expect(page.getByRole("button", { name: "3 planes" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("p");

  await page.keyboard.press("r");
  await expect(page.getByRole("button", { name: "Leave reading mode" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Draft impression" })).toHaveCount(0);
  await page.keyboard.press("r");
  await expect(page.getByRole("heading", { name: "Draft impression" })).toBeVisible();

  await page.getByRole("button", { name: "Play the scans" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Scan \d/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("a correct overall impression misses one new focus; the reader confirms it and the draft is complete", async ({ page, request }) => {
  const ran = await request.get("/data/ucsd/BMETS0105/02_model.json");
  const modelTag = ran.status() === 200 ? `${(await ran.json()).model} · research model` : "QTIM Brain-Mets-Seg · not run";
  await page.goto("/case/BMETS0105");
  const status = page.getByRole("status").filter({ hasText: /draft/i });
  await expect(status).toHaveText("1 change not in the draft");
  // Each layer names its source. A model is named as having run only when its record is on disk.
  await expect(page.getByText("Expert annotation · UCSD", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(modelTag, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await expect(page.getByText(/Scanner changed from 1\.5 T to 3 T\. A focus this small may be newly visible/)).toBeVisible();
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByText("Your call: new")).toBeVisible();
  await page.getByRole("button", { name: "Add to the draft" }).click();
  await expect(status).toHaveText("Draft accounts for every change");
  await expect(page.getByRole("button", { name: /New 3\.8 mm enhancing focus on the right \(L17, image \d+\)\./ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Next step" })).toContainText("Your read is complete. Every change is in the draft.");
});

test("the reader's own sentence is linked to its lesion only after they accept the proposal", async ({ page }) => {
  // Claude's answer is stubbed here, so this checks the screen and not the model. The live
  // call is checked by scripts/check_keys.mjs once a key is on the computer.
  const SENTENCE = "There is a 4 mm enhancing focus on the right at image 96.";
  let asked: Record<string, string> | null = null;
  await page.route("**/api/link", async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ json: { status: "ok", dropped: 0, model: "claude-opus-5-5", links: [{ lesion: 17, label: "L17", sentence: SENTENCE, quote: "4 mm enhancing focus on the right at image 96", sure: true, issues: [] }] } });
  });
  await page.goto("/case/BMETS0105");
  const status = page.getByRole("status").filter({ hasText: /draft/i });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Draft impression" }).fill(`Marked interval decrease in intracranial metastatic burden. ${SENTENCE}`);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(status).toHaveText("1 change not in the draft"); // the sentence names no lesion label
  await page.getByRole("button", { name: "Match my sentences" }).click();
  const dialog = page.getByRole("dialog", { name: "Link the draft to lesions" });
  await expect(dialog.getByText(/in the ledger: first outlined, 3\.8 mm, right, image 96/)).toBeVisible();
  expect(asked).toMatchObject({ case: "BMETS0105", prior: "01", current: "02" });
  // Nothing is linked until the reader ticks the proposal.
  await expect(dialog.getByRole("button", { name: "Tick a link to accept" })).toBeDisabled();
  await expect(status).toHaveText("1 change not in the draft");
  await dialog.getByRole("checkbox", { name: "Accept the link to L17" }).check();
  await dialog.getByRole("button", { name: "Accept 1 link" }).click();
  await expect(status).toHaveText("Draft accounts for every change");
  await expect(page.getByText("In the draft, your sentence")).toBeVisible();
  await expect(page.getByRole("button", { name: SENTENCE })).toBeVisible(); // the sentence now opens its lesion
  // Editing the sentence drops the link: the reader has to link it again.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Draft impression" }).fill(`Marked interval decrease in intracranial metastatic burden. ${SENTENCE.replace("4 mm", "5 mm")}`);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(status).toHaveText("1 change not in the draft");
});

test("without a Claude key the link step says so and the draft check still works", async ({ page, request }) => {
  const { ai } = await (await request.get("/api/status")).json();
  test.skip(ai.provider !== "none", "a Claude key is on this computer");
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: "Match my sentences" }).click();
  await expect(page.getByRole("dialog").getByText("Claude is not connected on this computer.")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("1 change not in the draft");
});

test("zoom to lesion always does something you can see, and the guide says what comes next", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  const guide = page.getByRole("region", { name: "Next step" });
  const bar = page.getByLabel(/^Scale bar:/).last();
  await expect(guide).toContainText("L17 (first outlined, 3.8 mm, right) is not in your draft.");
  await expect(bar).toBeVisible({ timeout: 30_000 }); // the scans have loaded
  const wide = await bar.getAttribute("aria-label");
  // No lesion is chosen yet: the button goes to the first change that needs a line and closes in on it.
  await page.getByRole("button", { name: "Zoom to lesion" }).click();
  await expect(page.getByRole("button", { name: "Whole slice" })).toBeVisible();
  await expect(bar).not.toHaveAttribute("aria-label", wide!);
  await expect(page.getByText(/Scanner changed from 1\.5 T to 3 T/)).toBeVisible();
  await expect(guide).toContainText("L17 is on both scans now. First: is today's outline right?");
  // The same button goes back out to the whole slice, with the lesion still chosen.
  await page.getByRole("button", { name: "Whole slice" }).click();
  await expect(page.getByRole("button", { name: "Zoom to lesion" })).toBeVisible();
  await expect(bar).toHaveAttribute("aria-label", wide!);
  // Two calls, apart: the outline, then when it appeared. The guide shows the sentence before anything is written.
  await page.getByRole("button", { name: "Accept outline" }).click();
  await expect(guide).toContainText("Outline accepted. Now, a separate call: when did L17 first appear? Is it new?");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(guide).toContainText(/New 3\.8 mm enhancing focus on the right \(L17, image \d+\)\./);
  await expect(guide).toContainText("No AI wrote it.");
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("1 change not in the draft");
  await guide.getByRole("button", { name: "Add to the draft" }).click();
  await expect(guide).toContainText("Your read is complete. Every change is in the draft.");
  await expect(guide.getByRole("button", { name: "See what the models outlined" })).toBeVisible();
});

test("report view: the reader's wording, the scans that explain it, and one click back to the evidence", async ({ page, isMobile }) => {
  await page.goto("/case/BMETS0105");
  // Before the reader's call the outline is "first outlined", never "new".
  await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
  await expect(page.getByRole("button", { name: /L17 First outlined absent to 3\.8 mm, right/ })).toBeVisible();
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.getByRole("button", { name: "Comparison limited", exact: true }).click();
  await expect(page.getByRole("button", { name: /L17 Outline accepted · comparison limited/ })).toBeVisible();
  await page.getByRole("region", { name: "Next step" }).filter({ visible: true }).getByRole("button", { name: "Add to the draft" }).click();
  await page.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();

  const report = page.getByRole("region", { name: "Report view" });
  await expect(report.getByRole("status")).toHaveText("Ledger review complete · 1 of 1 flagged findings reviewed · 1 finding with comparison limited");
  await expect(report.getByText("Illustrative research read", { exact: true })).toBeVisible();
  await expect(report.getByText(/\bs active\b|Not named/)).toHaveCount(0); // no demo reading time, no empty reader line
  await expect(report.getByRole("region", { name: "Impression" })).toContainText("Comparison with the earlier examination is limited by the change from 1.5 T to 3 T, so whether it is new cannot be determined.");
  await expect(report.getByText("1 first outlined · 4 smaller · 11 without a scan-2 outline · 1 resected")).toBeVisible();
  await expect(report.getByText("1 outline accepted · 1 comparison limited", { exact: true })).toBeVisible();
  const finding = report.getByRole("article", { name: "Finding L17" });
  await expect(finding.getByRole("heading")).toHaveText("L17 · 3.8 mm · comparison limited; prior 1.5 T, current 3 T");
  // The two pictures under it: the current slice, and the prior one at the same place, unmarked.
  await expect(finding.getByText("Corresponding location · no reader mark", { exact: true })).toBeVisible();
  await expect(finding.getByText("Small focus (3.8 mm); comparison is limited by the difference in technique.")).toBeVisible();
  for (const alt of ["Current, scan 2, image 96. L17 outlined.", "Prior, scan 1, image 96. Corresponding location · no reader mark."]) {
    const img = finding.getByRole("img", { name: alt });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(420);
  }
  // The table holds the 17 lesions on scans 1 and 2, and no later scan: a read at month 7 does not know month 11.
  const history = report.getByRole("region", { name: "Lesion history" });
  await expect(history.getByRole("row")).toHaveCount(18);
  await expect(history.getByRole("columnheader", { name: /Scan 3/ })).toHaveCount(0);
  await expect(history.getByRole("row", { name: /^L17 .*Comparison limited$/ })).toBeVisible();
  await expect(history.getByRole("row", { name: /^L17 / })).not.toContainText("6.1 mm"); // its size on scan 3
  // Later scans only on request, in a separately labelled appendix.
  await expect(report.getByRole("region", { name: "Retrospective trajectory" })).toHaveCount(0);
  await report.getByRole("button", { name: /Show the retrospective trajectory/ }).click();
  const appendix = report.getByRole("region", { name: "Retrospective trajectory" });
  await expect(appendix.getByRole("heading", { name: "Appendix · retrospective trajectory" })).toBeVisible();
  await expect(appendix.getByRole("columnheader", { name: /Scan 4/ })).toBeVisible();
  await report.getByRole("button", { name: /Hide the retrospective trajectory/ }).click();
  // The model's extra mark is counted apart, as a candidate the reader has not answered.
  await expect(report.getByText(/post-review model candidate · unreviewed/).first()).toBeVisible();
  // Nowhere does the report call it new.
  await expect(report.getByText(/· new\b/)).toHaveCount(0);

  // The read survives a refresh, and the report reopens where it was.
  await page.reload();
  await expect(report.getByRole("status")).toHaveText("Ledger review complete · 1 of 1 flagged findings reviewed · 1 finding with comparison limited");

  // One click on the sentence goes back to that lesion, on that image, close up.
  await report.getByRole("region", { name: "Impression" }).getByRole("link", { name: /whether it is new cannot be determined/ }).click();
  await expect(report).toHaveCount(0);
  await expect(page.getByText(/^Image 96/).last()).toBeVisible();
  await expect(page.getByRole("button", { name: "Whole slice" })).toBeVisible();

  if (isMobile) return;
  // Saved as a PDF, the report is the same page: the scans are left out, the report is not.
  await page.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("toolbar", { name: "Reading tools" })).toBeHidden();
  await expect(report.getByRole("article", { name: "Finding L17" })).toBeVisible();
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.length).toBeGreaterThan(50_000);
  await page.emulateMedia({ media: "screen" });
});

test("trace this finding: BMETS0105 L17, from 'comparison limited' back to everything it rests on, and the models only after", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.getByRole("button", { name: "Comparison limited", exact: true }).click();
  await page.getByRole("region", { name: "Next step" }).filter({ visible: true }).getByRole("button", { name: "Add to the draft" }).click();
  await page.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();
  await page.getByRole("article", { name: "Finding L17" }).getByRole("button", { name: "L17 · 3.8 mm · comparison limited; prior 1.5 T, current 3 T" }).click();

  const trace = page.getByRole("region", { name: "Trace this finding" });
  const check = async () => {
    await expect(trace.getByRole("heading", { level: 1 })).toHaveText("L17· comparison limited");
    const rests = trace.getByRole("region", { name: "What it rests on" });
    await expect(rests).toContainText("Scan 2, image 96, 3 T");
    await expect(rests).toContainText("3.8 mm, 0.019 mL. Expert annotation · UCSD");
    await expect(rests).toContainText("Scan 1, image 96, 1.5 T. Corresponding location. No reader mark.");
    await expect(rests.getByRole("img", { name: "Current, scan 2, image 96. L17 outlined." })).toBeVisible();
    await expect(rests.getByRole("img", { name: "Prior, scan 1, image 96. Corresponding location · no reader mark." })).toBeVisible();
    await expect(trace.getByRole("region", { name: "The reader's call" })).toContainText(/Comparison limited · made in the (ledger|guide under the draft) at \d\d:\d\d/);
    // What the reader had at the moment of the call: scans 1 and 2 only, the models locked.
    const had = trace.getByRole("region", { name: "Evidence available when the call was made" });
    await expect(had).toContainText("Scans 1 (first scan, 1.5 T) and 2 (month 7, 3 T); scan 2 compared with scan 1.");
    await expect(had).toContainText("No reader mark on an earlier scan.");
    await expect(had).toContainText("Not shown: research model outputs, locked until every flagged finding had the reader's call.");
    for (const part of ["The sentence in the report", "What it rests on", "The reader's call", "Evidence available when the call was made"]) {
      await expect(trace.getByRole("region", { name: part })).not.toContainText(/\bscans? [34]\b|month 1[12]/i);
    }
    // After the review, apart: AURORA made no matching outline; nnU-Net did.
    const after = trace.getByRole("region", { name: "AI comparison after review" });
    await expect(after.getByRole("listitem", { name: "AURORA after review" })).toContainText("L17: No matching outline");
    await expect(after.getByRole("listitem", { name: "nnU-Net BraTS 2024 after review" })).toContainText(/L17: Outlined it too/);
    // Where trained candidates came from; a smoke test is never mistaken for training on radiologists' corrections.
    const prov = trace.getByRole("region", { name: "Training provenance" });
    const smoke = prov.getByRole("listitem", { name: /^Candidate smoke-/ });
    await expect(smoke).toContainText("Expert annotation (smoke test), not radiologist corrections");
    await expect(smoke).toContainText("Not verified");
    await expect(smoke).toContainText("4e3453355615");
    // A model made for one reader is that reader's own: it is never listed here, for anyone.
    await expect(prov.getByRole("listitem", { name: /^Candidate (personal|curated)-/ })).toHaveCount(0);
  };
  await check();
  // The saved finding reopens as it was: same patient, lesion, images and call.
  await expect(page).toHaveURL(/\/case\/BMETS0105\?view=trace&lesion=17$/);
  await page.reload();
  await check();
  // And the sentence still goes back to the scans.
  await trace.getByRole("region", { name: "The sentence in the report" }).getByRole("button", { name: /whether it is new cannot be determined/ }).click();
  await expect(trace).toHaveCount(0);
  await expect(page.getByText(/^Image 96/).last()).toBeVisible();
});

test("one read, two calls: the reader accepts L17's outline and, separately, is uncertain when it appeared; the models' saved outputs come after", async ({ page, isMobile }) => {
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
  // Before either call, the models are locked.
  if (!isMobile) {
    await page.getByRole("button", { name: "Second reader" }).click();
    await expect(page.getByRole("dialog", { name: "Second reader" }).getByRole("status")).toContainText("Finish your own read first: 1 change still to decide.");
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Accept outline" }).click();
  // The outline is accepted; the read is not done, and the models stay locked: when it appeared is still open.
  await expect(page.getByRole("button", { name: /L17 Outline accepted/ })).toBeVisible();
  await expect(page.getByRole("group", { name: "The models, after your calls" })).toHaveCount(0);
  await page.getByRole("button", { name: "Uncertain", exact: true }).click();
  await expect(page.getByRole("button", { name: /L17 Outline accepted · uncertain/ })).toBeVisible();
  // In the same read, the two models' saved outputs, now that both calls are made.
  const after = page.getByRole("group", { name: "The models, after your calls" });
  await expect(after).toContainText("AURORA: no matching outline");
  await expect(after).toContainText("nnU-Net BraTS 2024: outlined L17");
  await page.getByRole("region", { name: "Next step" }).filter({ visible: true }).getByRole("button", { name: "Add to the draft" }).click();
  await expect(page.getByRole("region", { name: "Next step" }).filter({ visible: true })).toContainText("Your read is complete.");

  // The report keeps the two calls apart.
  await page.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();
  const report = page.getByRole("region", { name: "Report view" });
  await expect(report.getByRole("status")).toHaveText("Ledger review complete · 1 of 1 flagged findings reviewed · 1 finding remains uncertain");
  const calls = report.getByRole("article", { name: "Finding L17" }).getByRole("definition");
  await expect(calls.nth(0)).toHaveText("Outline accepted");
  await expect(calls.nth(1)).toHaveText("Uncertain");
  await expect(report.getByText("1 outline accepted · 1 uncertain", { exact: true })).toBeVisible();
  await expect(report.getByRole("region", { name: "Impression" })).toContainText("Indeterminate 3.8 mm enhancing focus on the right, not clearly present on the prior examination");

  // So does the trace, with the models after.
  await report.getByRole("article", { name: "Finding L17" }).getByRole("button", { name: /^L17 · 3\.8 mm · uncertain$/ }).click();
  const trace = page.getByRole("region", { name: "Trace this finding" });
  await expect(trace.getByRole("region", { name: "The reader's call" })).toContainText(/Today's outline: Outline accepted · made in the (ledger|guide under the draft)/);
  await expect(trace.getByRole("region", { name: "The reader's call" })).toContainText(/When it appeared: Uncertain · made in the/);
  await expect(trace.getByRole("listitem", { name: "AURORA after review" })).toContainText("L17: No matching outline");
  await expect(trace.getByRole("listitem", { name: "nnU-Net BraTS 2024 after review" })).toContainText("L17: Outlined it too");
  if (isMobile) return;

  // And the review record: the outline agreed with, the timing call kept as its own field.
  await trace.getByRole("button", { name: "Back to the report" }).click();
  await report.getByRole("button", { name: "Back to the scans" }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  const [record] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download review record" }).click()]);
  const review = JSON.parse(readFileSync(await record.path(), "utf8"));
  expect(review.items).toHaveLength(1);
  expect(review.items[0]).toMatchObject({ lesion: "L17", outline_call: { call: "accepted" }, decision: "uncertain", agreement: "agree" });
});

test("edit outline opens the trainer on the expert's outline of that lesion, and the call is recorded as edited", async ({ page, context, isMobile }) => {
  test.skip(Boolean(isMobile), "outlining is done with a mouse at a reading station");
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
  const [trainer] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Edit outline" }).click()]);
  await expect(page.getByRole("button", { name: /L17 Outline edited/ })).toBeVisible();
  await trainer.waitForLoadState();
  expect(trainer.url()).toContain("/trainer/BMETS0105?scan=02&start=expert&lesion=17");
  await expect(trainer.getByText(/started from Expert annotation \(UCSD\)/)).toBeVisible();
  await expect(trainer.getByText(/^Image 96/).first()).toBeVisible({ timeout: 30_000 });
});

test("the sign-off check as a CDS Hooks service: discovery, a card for L17 by study UID, and its link opens that lesion", async ({ page, request, context, isMobile }) => {
  // Discovery, as any CDS client would call it, from any origin.
  const disco = await request.get("/cds-services");
  expect(disco.headers()["access-control-allow-origin"]).toBe("*");
  expect((await disco.json()).services).toEqual([expect.objectContaining({ hook: "report-sign", id: "lesionledger-signoff" })]);
  // A malformed call is refused with a reason.
  const bad = await request.post("/cds-services/lesionledger-signoff", { data: { hook: "order-sign", hookInstance: "x", context: {} } });
  expect(bad.status()).toBe(400);
  // A study this prototype does not hold gets no advice, as the specification asks.
  const unknown = await request.post("/cds-services/lesionledger-signoff", { data: { hook: "report-sign", hookInstance: "x", context: { studyInstanceUid: "1.2.3.4", draftImpression: "Stable." } } });
  expect(await unknown.json()).toEqual({ cards: [] });

  // The reporting system's side: the draft that leaves L17 out, signed.
  await page.goto("/case/BMETS0105/standards");
  const panel = page.getByRole("region", { name: "Sign-off check for a reporting system" });
  await panel.getByRole("button", { name: "Sign report" }).click();
  const card = panel.getByRole("listitem", { name: "Warning card" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("L17 (first outlined on this scan, 3.8 mm, right, image 96) is not in the draft");
  await expect(card).toContainText("Whether it is new is the radiologist's call.");
  // Naming it in the draft clears the warning.
  await panel.getByRole("textbox", { name: "Draft impression, as dictated" }).fill("Marked interval decrease in intracranial metastatic burden. 3.8 mm enhancing focus on the right (L17), comparison limited.");
  await panel.getByRole("button", { name: "Sign report" }).click();
  await expect(panel.getByRole("listitem", { name: "Info card" })).toContainText("The draft accounts for every flagged change (1)");
  if (isMobile) return;
  // And denying new lesions while one was first outlined is critical.
  await panel.getByRole("textbox", { name: "Draft impression, as dictated" }).fill("Marked interval decrease in intracranial metastatic burden. No new lesions.");
  await panel.getByRole("button", { name: "Sign report" }).click();
  const critical = panel.getByRole("listitem", { name: "Critical card" });
  await expect(critical).toContainText("Draft says no new lesions; L17 was first outlined on this scan (3.8 mm)");
  // The card's link opens LesionLedger on those two scans and that lesion.
  const [opened] = await Promise.all([context.waitForEvent("page"), critical.getByRole("link", { name: "Open L17 in LesionLedger" }).click()]);
  await opened.waitForLoadState();
  await expect(opened.getByRole("button", { name: /L17 First outlined absent to 3\.8 mm, right/ })).toHaveAttribute("aria-expanded", "true");
  await expect(opened.getByText(/^Image 96/).last()).toBeVisible({ timeout: 30_000 });
  await expect(opened.getByRole("button", { name: "Whole slice" })).toBeVisible();
});

test("study mode: a reader's list fixes each read's arm; 'shown' opens with the models unlocked, 'hidden' keeps them locked, and the arm is recorded", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "the study is read at a reading station");
  await page.goto("/study");
  await page.getByRole("textbox", { name: "Your reader label (not your name)" }).fill("R1");
  const list = page.getByRole("region", { name: "Your reading list" });
  await expect(list.getByRole("listitem")).toHaveCount(9);
  const shownTask = list.getByRole("listitem").filter({ hasText: "BMETS0105, scan 2 vs 1" });
  const arm = (await shownTask.textContent())!.includes("Models shown from the start") ? "shown" : "hidden";
  // Whatever R1's arm for this task, open it both ways by address, as the list's link does.
  for (const a of ["shown", "hidden"] as const) {
    await page.goto(`/case/BMETS0105?scans=01-02&arm=${a}`);
    await page.evaluate(() => localStorage.clear()); // each arm starts from an empty read
    await page.goto(`/case/BMETS0105?scans=01-02&arm=${a}`);
    await expect(page.getByRole("link", { name: a === "shown" ? "Study read · Models shown from the start" : "Study read · Models hidden until your calls" })).toBeVisible({ timeout: 30_000 }); // the reading screen has just been opened: a busy machine can take longer than 5 s
    await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
    const models = page.getByRole("group", { name: "The models, after your calls" });
    if (a === "shown") {
      // The models' results are on screen before either call.
      await expect(models).toContainText("nnU-Net BraTS 2024: outlined L17");
    } else {
      await expect(models).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Accept outline" }).click();
    await page.getByRole("button", { name: "Comparison limited", exact: true }).click();
    await expect(models).toContainText("AURORA: no matching outline");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const [record] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog", { name: "Export" }).getByRole("button", { name: "Download review record" }).click()]);
    const review = JSON.parse(readFileSync(await record.path(), "utf8"));
    expect(review.study).toMatchObject({ arm: a, models_on_screen_before_the_calls: a === "shown" });
    expect(review.items[0]).toMatchObject({ lesion: "L17", flagged: true, outline_call: { call: "accepted" }, decision: "limited" });
    await page.keyboard.press("Escape");
    // The trace says what was on screen at the call.
    await page.goto("/case/BMETS0105?view=trace&lesion=17");
    const had = page.getByRole("region", { name: "Evidence available when the call was made" });
    await expect(had).toContainText(a === "shown" ? "Research model outputs: shown from the start (study arm: models shown)." : "Not shown: research model outputs, locked until every flagged finding had the reader's call.");
  }
  expect(["shown", "hidden"]).toContain(arm);
});

test("marking a lesion as not new sets it aside without changing the draft", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await page.getByRole("button", { name: "Not new" }).click();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("Draft accounts for every change");
  await expect(page.getByText("Set aside by the reader")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to the draft" })).toHaveCount(0);
});

test("T1 before contrast is one key away, and FLAIR and contrast T1 come back", async ({ page }) => {
  await page.goto("/case/BMETS0105");
  const pre = page.getByRole("button", { name: "T1 pre", exact: true });
  await expect(pre).toBeVisible();
  const before = page.waitForResponse((r) => /_t1n\.nii\.gz$/.test(r.url()) && r.status() === 200);
  await pre.click();
  await before;
  await expect(pre).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/^T1 pre · /).first()).toBeVisible();
  await page.keyboard.press("1");
  await expect(page.getByText(/^T1\+C · /).first()).toBeVisible();
});

test("an 11 mm lesion outlined for the first time is flagged on the melanoma case", async ({ page }) => {
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await expect(page.getByText(/absent to 11 mm, left/)).toBeVisible();
  await expect(page.getByText(/Radiation was given between these scans/)).toBeVisible();
});

test("look back: the reader marks an earlier scan, changes their mind, and the draft follows", async ({ page }) => {
  test.setTimeout(150_000); // the longest flow here (two scans loaded twice, marks, a change of mind): about 45 s on a quiet machine
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: "Read scan 4 against scan 3" }).click();
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await page.getByRole("button", { name: /Look back/ }).click();
  await expect(page.getByRole("heading", { name: "When did L1 first show?" })).toBeVisible();
  await expect(page.getByText("Outlines hidden").first()).toBeVisible();
  await expect(page.getByText(/[\d,]+ of [\d,]+ lesions that looked new against the previous scan alone/)).toBeVisible();
  await expect(page.getByText(/a pattern in the annotations, not a count of missed lesions/)).toBeVisible();
  // The only annotation on screen is on the current scan, and it says whose it is.
  await expect(page.getByText("Expert annotation · UCSD", { exact: true })).toHaveCount(1);
  // Nothing can be revealed, and no earlier scan chosen, before the reader has given a reading.
  await expect(page.getByRole("button", { name: "Reveal expert annotations" })).toBeDisabled();
  await expect(page.getByRole("radio", { name: /Visible on an earlier scan/ })).toBeDisabled();

  // Mark the spot on scan 1 (the wells open centred on the lesion's position).
  await page.waitForTimeout(6000);
  const first = page.locator(".well").first();
  await first.locator("canvas").click({ position: { x: 120, y: 120 } });
  await first.getByRole("button", { name: "Mark the focus here" }).click();
  await expect(first.getByRole("button", { name: /Your mark · scan 1, image \d+/ })).toBeVisible();

  await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
  // Marked on scan 1 only: the lesion went away and came back, after radiation.
  await expect(page.getByText(/Not marked on scan 3, the one just before/)).toBeVisible();
  await expect(page.getByText(/^Recurrent 6\.1 mm enhancing focus on the right \(L1, image \d+\): present on scan 1 \(image \d+\), not seen on the prior examination\. Radiation was given since it was first seen/)).toBeVisible();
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

  // In the report, the prior picture is the slice the reader marked, and says so.
  await page.getByRole("button", { name: "Back to the ledger" }).click();
  await page.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();
  const finding = page.getByRole("region", { name: "Report view" }).getByRole("article", { name: "Finding L1" });
  await expect(finding.getByRole("heading")).toHaveText(/^L1 · 6\.1 mm · comparison limited/);
  await expect(finding.getByRole("img", { name: /^Scan 1, image \d+\. Marked by the reader\.$/ })).toBeVisible();
  // And the click lands back on the mark.
  await finding.getByRole("button", { name: /whether it is new cannot be determined/ }).click();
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
  test.setTimeout(150_000); // ten pages, and the models page asks AWS when it opens
  for (const url of ["/", "/cases", "/case/BMETS0105", "/case/BMETS0105/response", "/case/BMETS0105/standards", "/registry", "/tissue/YG_VNUGR99FHDRB", "/models", "/reader", "/agreement"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), url).toBe(true);
  }
});

test("a confirmed finding leaves as FHIR with its tracking identifier, and the files as DICOM", async ({ page, request, isMobile }) => {
  test.skip(Boolean(isMobile), "exporting is for a reading station");
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog.getByText("No finding is accepted yet.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Download bundle" })).toBeDisabled();
  await expect(dialog.getByText(/Sending is off|hackathon server key is on this computer/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New", exact: true }).click();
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
  await dialog.getByRole("textbox", { name: "Reader label" }).fill("Reader A");
  const [record] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download review record" }).click()]);
  expect(record.suggestedFilename()).toBe("BMETS0232_scan2_review_Reader-A.json");
  const review = JSON.parse(await (await import("node:fs/promises")).readFile(await record.path(), "utf8"));
  expect(review.counts).toEqual({ agree: 1, disagree: 0, unsure: 0 });
  // The record says who read, how long it took, and which model drew the outlines (none has run).
  expect(review).toMatchObject({ reader: "Reader A", reader_label_given: true, outline_model: null });
  expect(review.reading_time.active_seconds).toBeGreaterThan(0);
  expect(review.items[0].active_seconds).toBeGreaterThanOrEqual(0);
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

test("two readers' records for the same scans are compared, and nothing is uploaded", async ({ page }) => {
  const item = (lesion: string, decision: string, agreement: string, seconds: number) => ({ lesion, tracking_uid: null, change: "new", decision, agreement, diameter_mm: 3.8, volume_ml: 0.02, image: 96, centre_voxel: [1, 1, 1], look_back: null, active_seconds: seconds, look_back_seconds: 0 });
  const record = (reader: string, seconds: number, items: unknown[], scan = 2) => ({
    record: "outline review", record_version: 2, app: { name: "LesionLedger", version: "0.3" }, recorded_at: "2026-11-30T00:00:00Z", patient: "BMETS0105", prior_scan: 1, current_scan: scan,
    study_uid: null, outline_source: "Expert annotation · UCSD", outline_model: null, reader, reader_label_given: true, reading_time: { active_seconds: seconds, rule: "Seconds with the page on screen and input in the last 30 seconds." },
    counts: { agree: 0, disagree: 0, unsure: 0 }, items, note: "",
  });
  const file = (name: string, data: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") sent.push(r.url()); });
  await page.goto("/agreement");
  await expect(page.getByRole("heading", { name: "Two readers, the same scans" })).toBeVisible();
  await page.getByLabel("Review record of reader A").setInputFiles(file("a.json", record("Reader A", 95, [item("L17", "confirmed", "agree", 40), item("L3", "not_a_lesion", "disagree", 12)])));
  await expect(page.getByText("Load both records to compare them.")).toBeVisible();
  await page.getByLabel("Review record of reader B").setInputFiles(file("b.json", record("Reader B", 210, [item("L17", "uncertain", "unsure", 150), item("L3", "not_a_lesion", "disagree", 20)])));
  await expect(page.getByText("The same answer on 1 of 2 lesions that both readers decided.")).toBeVisible();
  await expect(page.getByText(/Reading time: reader A 1 min 35 s, reader B 3 min 30 s/)).toBeVisible();
  await expect(page.getByText(/Kappa is not shown under 20 lesions/)).toBeVisible();
  const rows = page.getByRole("row");
  await expect(rows.nth(1)).toContainText("L17"); // the difference comes first
  await expect(rows.nth(1)).toContainText("Unsure");
  // A file that is not a review record, and a record for other scans, are refused in words.
  await page.getByLabel("Review record of reader B").setInputFiles(file("x.json", { resourceType: "Bundle" }));
  await expect(page.getByText("x.json: This is not a review record from the Export screen.")).toBeVisible();
  await page.getByLabel("Review record of reader B").setInputFiles(file("c.json", record("Reader B", 60, [item("L17", "confirmed", "agree", 5)], 3)));
  await expect(page.getByText("These two records are for different scans, so nothing is compared.")).toBeVisible();
  expect(sent).toEqual([]);
});

test("research models are second readers: hidden until the reader has decided, then compared lesion by lesion", async ({ page, request, isMobile }) => {
  test.skip(Boolean(isMobile), "the second reader is opened from the reading station's toolbar");
  // Needs real model runs on disk (scripts/aws/fetch_aurora.py, fetch_nnunet.py). Nothing here is stubbed.
  const record = await request.get("/data/ucsd/BMETS0232/04_model.json");
  test.skip(record.status() !== 200, "no model has run on this computer's copy of the case");
  const first = await record.json();
  const more = await request.get("/data/ucsd/BMETS0232/04_model_nnunet24.json");
  const second = more.status() === 200 ? await more.json() : null;
  const line = (m: { counts: { both: number; expert_only: number; model_only: number } }) => `${m.counts.both} outlined by both, ${m.counts.expert_only} by the expert only, ${m.counts.model_only} by the model only.`;
  await page.goto("/case/BMETS0232");
  // The source tag names the model only because a run is on record.
  await expect(page.getByText(`${first.model} · research model`, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Read scan 4 against scan 3" }).first().click(); // the lesion that came back
  await page.getByRole("button", { name: "Second reader" }).click();
  const dialog = page.getByRole("dialog", { name: "Second reader" });
  await expect(dialog.getByRole("status")).toContainText("Finish your own read first: 1 change still to decide.");
  await expect(dialog.getByText(/outlined by both/)).toHaveCount(0); // nothing of a model's is shown yet
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  // L1 was outlined on scan 1, gone on scan 3, outlined again on scan 4: the reader calls it recurrent.
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.getByRole("button", { name: "Recurrent", exact: true }).click();
  await page.getByRole("button", { name: "Second reader" }).click();
  await expect(dialog.getByText(line(first))).toBeVisible();
  await expect(dialog.getByText(/Agreement with the expert outline is agreement, not accuracy/)).toBeVisible();
  if (second) {
    // Two models: each has its own line, and the lesions they disagree on are counted and come first.
    await expect(dialog.getByText(line(second))).toBeVisible();
    const hit = (m: { lesions: { lesion: string; status: string }[] }, l: string) => m.lesions.find((x) => x.lesion === l)?.status === "both";
    const labels: string[] = first.lesions.filter((x: { status: string }) => x.status !== "model_only").map((x: { lesion: string }) => x.lesion);
    const split = labels.filter((l) => hit(first, l) !== hit(second, l));
    await expect(dialog.getByText(new RegExp(`The models disagree on ${split.length} of ${labels.length} lesions?`))).toBeVisible();
    if (split.length) await expect(dialog.getByRole("listitem").filter({ hasText: /^L\d+/ }).first()).toContainText(split[0]);
    // Opened after the read, every model's outline is already on the image; each can be hidden and drawn again.
    await dialog.getByRole("button", { name: `Hide ${second.model}'s outline` }).click();
    await expect(dialog.getByRole("button", { name: `Draw ${second.model}'s outline on the current scan` })).toHaveAttribute("aria-pressed", "false");
    await dialog.getByRole("button", { name: `Draw ${second.model}'s outline on the current scan` }).click();
  }
  await expect(dialog.getByRole("button", { name: second ? `Hide ${first.model}'s outline` : /Hide the model's outline/ })).toHaveAttribute("aria-pressed", "true");
  // The panel sits in the ledger's place: both images stay in view beside it.
  await expect(page.locator(".well").nth(1).locator("canvas").first()).toBeInViewport();
  // A call on one of the first model's extra marks, if it made any.
  const extra = first.lesions.find((x: { status: string }) => x.status === "model_only");
  if (extra) await dialog.getByRole("group", { name: new RegExp(`Your call on ${extra.lesion}`) }).getByRole("button", { name: "Not a lesion" }).click();
  await page.keyboard.press("Escape");
  // The ledger is untouched: it still reads from the expert's outlines.
  await expect(page.getByText("Expert annotation · UCSD", { exact: true }).first()).toBeVisible();
  // The review record says the models were second readers, shown after the decisions.
  await page.getByRole("button", { name: "Export" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog", { name: "Export" }).getByRole("button", { name: "Download review record" }).click()]);
  const review = JSON.parse(await (await import("node:fs/promises")).readFile(await file.path(), "utf8"));
  expect(review.outline_source).toBe("Expert annotation · UCSD");
  expect(review.outline_model).toBeNull();
  expect(review.second_reader).toMatchObject({ model: first.model, shown_only_after_the_readers_decisions: true, counts: first.counts });
  expect(review.second_readers).toHaveLength(second ? 2 : 1);
  if (extra) expect(review.second_reader.model_only.find((x: { id: string }) => x.id === extra.lesion).reader_call).toBe("not_a_lesion");
  expect(Object.keys(review.items[0].model_statuses)).toContain(first.model);
});

test("the trainer: a reader corrects the model's outline, and the change and the time are measured", async ({ page, request, isMobile }) => {
  test.skip(Boolean(isMobile), "outlining is done with a mouse at a reading station");
  const record = await request.get("/data/ucsd/BMETS0232/02_model.json");
  test.skip(record.status() !== 200, "no model has run on this computer's copy of the case");
  const stores = (await (await request.get("/api/corrections")).json()).enabled;
  const fs = await import("node:fs/promises");
  const { gunzipSync } = await import("node:zlib");
  await page.goto("/trainer/BMETS0232?scan=02");
  await expect(page.getByRole("heading", { name: /^1 region in your outline/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/The expert's outline is not shown here/)).toBeVisible();
  await page.getByRole("textbox", { name: "Reader label" }).fill("e2e trainer check");
  // Saved untouched, the correction is the model's own outline: nothing added, nothing removed.
  await page.getByRole("button", { name: "Save my correction" }).click();
  const result = page.getByRole("status").filter({ hasText: "You added" });
  await expect(result).toContainText("You added 0 mL and removed 0 mL");
  await expect(result).toContainText("overlap 1.00");
  await expect(result).toContainText("1 kept, 0 removed. New regions you drew: 0.");
  if (stores) {
    // The file kept on this computer is the model's mask, voxel for voxel, on the scan's own grid.
    const where = (await result.innerText()).match(/results\/corrections\/[\w-]+\/[\w]+\.nii\.gz/)![0];
    const saved = gunzipSync(await fs.readFile(where)), model = gunzipSync(await fs.readFile("webdata/ucsd/BMETS0232/02_model_marks.nii.gz"));
    expect(saved.readInt16LE(70)).toBe(2); // one byte per voxel
    const a = saved.subarray(352), b = model.subarray(Math.round(model.readFloatLE(108)));
    expect(a.length).toBe(b.length);
    let differ = 0;
    for (let i = 0; i < a.length; i++) if (Boolean(a[i]) !== Boolean(b[i])) differ++;
    expect(differ).toBe(0);
  }
  // The tools. The region list follows every change.
  const regions = page.getByRole("heading", { name: /in your outline|outline is empty/ });
  await expect(regions).toContainText("1 region in your outline");
  const box = (await page.locator("canvas").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const add = page.getByRole("group", { name: "Add to the outline" }), takeOut = page.getByRole("group", { name: "Take out of the outline" });
  await page.getByRole("button", { name: /^Region 1/ }).click(); // zooms in and puts the model's mark in the middle
  // One click takes a whole region out; Undo brings it back.
  await takeOut.getByRole("button", { name: "Whole region" }).click();
  await page.mouse.click(cx, cy);
  await expect(regions).toHaveText("Your outline is empty");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(regions).toContainText("1 region in your outline");
  // Grow from one click on the lesion, after taking the model's mark out.
  await page.mouse.click(cx, cy);
  await expect(regions).toHaveText("Your outline is empty");
  await add.getByRole("button", { name: "Grow" }).click();
  await page.mouse.move(cx, cy);
  await page.mouse.click(cx, cy);
  await expect(regions).toContainText("1 region in your outline");
  // A brush stroke somewhere else is a second region, marked as the reader's own.
  await add.getByRole("button", { name: "Brush" }).click();
  await page.getByRole("button", { name: "Wide" }).click();
  await page.mouse.move(cx - 220, cy - 150);
  await page.mouse.down();
  await page.mouse.move(cx - 180, cy - 150, { steps: 8 });
  await page.mouse.up();
  await expect(regions).toContainText("2 regions in your outline");
  await expect(page.getByText(/added by you/)).toBeVisible();
  await page.getByRole("button", { name: "Save my correction" }).click();
  await expect(result).not.toContainText("You added 0 mL");
  await expect(result).toContainText("New regions you drew: 1.");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Feedback record" }).click()]);
  const fb = JSON.parse(await fs.readFile(await file.path(), "utf8"));
  expect(fb).toMatchObject({ record: "outline correction", patient: "BMETS0232", scan: 2, reader: "e2e trainer check", expert_outline_shown: false, started_from: { model: "AURORA" } });
  expect(fb.change.added_ml).toBeGreaterThan(0);
  expect(fb.change.removed_ml).toBeGreaterThan(0);
  expect(fb.change.dice).toBeLessThan(1);
  expect(fb.reading_time.active_seconds).toBeGreaterThan(0);
  expect(fb.tools_used).toMatchObject({ remove: 2, grow: 1, brush: 1 });
  // "Back to the model's outline" undoes everything.
  await page.getByRole("button", { name: "Back to the model's outline" }).click();
  await page.getByRole("button", { name: "Save my correction" }).click();
  await expect(result).toContainText("You added 0 mL and removed 0 mL");
  await fs.rm("results/corrections/e2e-trainer-check", { recursive: true, force: true });
});

test("the models page shows every model's record, the monthly review and what the gate says", async ({ page }) => {
  await page.goto("/models");
  await expect(page.getByRole("heading", { name: "A model earns its place, with its record on show" })).toBeVisible();
  // Nothing has been trained for use, and the page says so in words.
  await expect(page.getByText(/No such version exists yet: no radiologist has corrected a case/)).toBeVisible();
  const review = page.getByRole("region", { name: "The monthly review" });
  await expect(review.getByRole("status")).toContainText(/No training run is due\. .*a run needs 50/);
  await expect(review.getByText(/The day of the check is fixed: the first Monday of each month\. The day of a release is not\./)).toBeVisible();
  // Each published model has a card that says we did not train it.
  for (const name of ["AURORA", "nnU-Net BraTS 2024"]) {
    const card = page.getByRole("listitem", { name: `${name}, Published model` });
    await expect(card.getByText("Run as its authors published it. Shown as a second reader. Not trained or changed here.")).toBeVisible();
    await expect(card.getByText(/\d+ of \d+/).first()).toBeVisible();
  }
  // No card may claim to be released or in shadow.
  await expect(page.getByText(/^(Released|In shadow)$/)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "The gate, today" }).getByText("not enough test data")).toBeVisible();
});

test("the models page says what is on AWS now, and says so plainly when it cannot ask", async ({ page }) => {
  // AWS's answer is stubbed, so this checks the screen. The live read is checked by hand
  // (curl /api/aws) on the computer that is signed in.
  const answer = {
    connected: true, checked: "2026-12-01T01:23:00.000Z", region: "us-east-2", bucket: "example-bucket", running: 0, others: { Stopped: 11, Failed: 3 }, sendsCorrections: true,
    jobs: [{ name: "lesionledger-nnunet-met-1", what: "nnU-Net BraTS 2024 on the demo scans", status: "Completed", started: "2026-11-30T19:51:00.000Z", ended: "2026-11-30T20:08:00.000Z", machine: "ml.g6.xlarge", billableSeconds: 911, output: "nnunet_met/output/x/output/model.tar.gz" }],
    store: [{ prefix: "aurora", objects: 84, bytes: 329_974_018 }, { prefix: "retrain", objects: 21, bytes: 116_986_866 }],
    corrections: { records: 0, readers: 0 },
  };
  await page.route("**/api/aws", (r) => r.fulfill({ json: answer }));
  await page.goto("/models");
  const aws = page.getByRole("region", { name: "On AWS now" });
  await expect(aws.getByRole("status")).toContainText("Read from SageMaker and S3 at");
  await expect(aws.getByText("nnU-Net BraTS 2024 on the demo scans")).toBeVisible();
  await expect(aws.getByText(/one ml\.g6\.xlarge, 15 billed minutes/)).toBeVisible();
  await expect(aws.getByText("84 files, 330 MB")).toBeVisible();
  await expect(aws.getByText(/Nothing is running now\. 11 stopped and 3 failed/)).toBeVisible();
  // No reader has saved a correction, and the page does not pretend one has.
  await expect(aws.getByText(/No reader's correction is in the bucket yet: no radiologist has saved one\./)).toBeVisible();
  await expect(aws.getByText("corrections/")).toBeVisible();

  await page.route("**/api/aws", (r) => r.fulfill({ json: { connected: false, why: "Not signed in to AWS on this computer." } }));
  await page.reload();
  await expect(aws.getByRole("status")).toHaveText("Not connected");
  await expect(aws.getByText(/Not signed in to AWS on this computer\. The cards below are the records written when the jobs ran/)).toBeVisible();
  await expect(page.getByRole("listitem", { name: "AURORA, Published model" })).toBeVisible();
});

test("a reader's own summary adds up their records in the browser", async ({ page }) => {
  const file = (name: string, data: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") sent.push(r.url()); });
  await page.goto("/reader");
  await expect(page.getByRole("heading", { name: "What your reading added up to" })).toBeVisible();
  await page.getByLabel("Your records").setInputFiles([
    file("review.json", { record: "outline review", reader: "Reader A", patient: "BMETS0232", reading_time: { active_seconds: 95 }, items: [{ agreement: "agree", active_seconds: 40, look_back: { verdict: "prior_correlate" } }, { agreement: "disagree", active_seconds: 20 }],
      second_readers: [{ model: "AURORA", model_only: [{ id: "M1", reader_call: "not_a_lesion" }] }] }),
    file("fix.json", { record: "outline correction", reader: "Reader A", patient: "BMETS0232", scan: 2, reading_time: { active_seconds: 30 }, started_from: { model: "AURORA" }, change: { added_ml: 0.05, removed_ml: 0.02, dice: 0.86, marks_removed: 0, regions_added: 1 }, tools_used: { grow: 1, brush: 2 } }),
    file("other.json", { resourceType: "Bundle" }),
  ]);
  await expect(page.getByRole("status")).toContainText("2 records read. 1 file was not a record from this app and was left out.");
  const mine = page.getByRole("region", { name: "Summary for Reader A" });
  await expect(mine.getByText("1 of 2")).toBeVisible(); // outlines agreed with
  await expect(mine.getByText("1 min 35 s")).toBeVisible();
  await expect(mine.getByText("0.05 mL")).toBeVisible();
  await expect(mine.getByText("grow from a click 1, brush 2")).toBeVisible();
  await expect(page.getByText(/A mirror, not a score/)).toBeVisible();
  expect(sent).toEqual([]);
});

test("every demo patient opens with both scans on screen and a draft to check", async ({ page }) => {
  test.setTimeout(150_000);
  for (const id of ["BMETS0099", "BMETS0105", "BMETS0224", "BMETS0232", "BMETS0245"]) {
    await page.goto(`/case/${id}`);
    // Both images loaded: each well shows its scale bar. One patient's volumes are 10 MB each;
    // they once failed to open in a browser that could not cache a file that size.
    await expect(page.getByLabel(/^Scale bar:/), id).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByText("This scan could not be loaded"), id).toHaveCount(0);
    await expect(page.getByText("No draft yet"), id).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: /draft/i }), id).toHaveText(/change(s)? not in the draft/);
  }
});

test("a large volume is never offered to the browser's cache, and a small file still is", async ({ request }) => {
  const big = await request.get("/data/ucsd/BMETS0224/04_t1c.nii.gz");
  expect(big.status()).toBe(200);
  expect(big.headers()["cache-control"]).toBe("no-store");
  expect(big.headers().etag).toBeUndefined();
  const small = await request.get("/data/ucsd/BMETS0105/case.json");
  expect(small.headers()["cache-control"]).toBe("no-cache");
  expect(small.headers().etag).toBeTruthy();
});

test("lesion matches the rule cannot settle go to the reader: a split and a weak match are asked, answered and recorded", async ({ page, request }) => {
  // Needs scripts/match_quality.py to have run on this computer's copy of the case.
  const quality = await request.get("/data/ucsd/BMETS0105/matches.json");
  test.skip(quality.status() !== 200, "no match-quality record on this computer's copy of the case");
  const listed: { lesion: number; kind: string }[] = (await quality.json()).pairs["01-02"];
  expect(listed.map((x) => x.kind)).toContain("split");
  await page.goto("/case/BMETS0105");
  const ledger = page.getByRole("complementary", { name: "Lesion ledger" });
  // The ledger says how many matches are waiting, and one click opens the first.
  await ledger.getByRole("button", { name: `${listed.length} lesion matches to check` }).click();
  const split = listed.find((x) => x.kind === "split")!;
  const ask = ledger.getByRole("group", { name: `Check the match of L${split.lesion}` });
  await expect(ask).toContainText("Outlined as one lesion on scan 1 and as 2 separate parts on scan 2.");
  await expect(ask).toContainText("The matching rule keeps them as one lesion. Is it one lesion?");
  await ask.getByRole("button", { name: "Separate lesions" }).click();
  await expect(ask).toContainText("Your answer: separate lesions");
  await expect(ledger.getByRole("button", { name: new RegExp(`^L${split.lesion} .*match checked`) })).toBeVisible();
  // The answer does not renumber the ledger: the lesion keeps its line and its label.
  await expect(ledger.getByRole("button", { name: `${listed.length - 1} lesion match${listed.length - 1 === 1 ? "" : "es"} to check` })).toBeVisible();
  // It leaves in the review record, with the facts the question was asked on.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [record] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog", { name: "Export" }).getByRole("button", { name: "Download review record" }).click()]);
  const review = JSON.parse(readFileSync(await record.path(), "utf8"));
  expect(review.match_checks).toHaveLength(listed.length);
  expect(review.match_checks.find((m: { lesion: string }) => m.lesion === `L${split.lesion}`)).toMatchObject({ kind: "split", prior_parts: 1, current_parts: 2, rule_joined_them: true, reader_call: "separate" });
  expect(review.match_checks.filter((m: { reader_call: string | null }) => m.reader_call === null)).toHaveLength(listed.length - 1);
  await page.keyboard.press("Escape");
  // An undone answer is a question again.
  await ask.getByRole("button", { name: "Undo" }).click();
  await expect(ask.getByRole("button", { name: "One lesion" })).toBeVisible();
});

test("the archive panel: Send to PACS waits for the review, and every line is what the archive answered, failures included", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "the archive panel is opened from the reading station's toolbar");
  // This app's own server is answered here, so the shared archive is not touched by the test. The
  // server side of the panel is tested over real HTTP in tests/integration/pacs.test.ts.
  const asked: string[] = [];
  let holdsSource = false, stored = false, sendStatus = 200;
  const call = (service: string, request: string, status = 200) => ({ service, request, status, ms: 12, note: "" });
  await page.route("**/api/pacs", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { archive: "archive.test", connected: true, why: null } });
    const { action } = route.request().postDataJSON() as { action: string };
    asked.push(action);
    if (action === "status") return route.fulfill({ json: { ok: true, detail: "The archive answered the query.", calls: [call("QIDO-RS", "GET /studies?limit=1")] } });
    if (action === "look") return route.fulfill({ json: { ok: true, detail: `${holdsSource ? 1 : 0} studies for BMETS0105 on the archive.`, studies: holdsSource ? [{ uid: "1.2.3.44556677", modalities: stored ? ["MR", "SEG", "SR"] : ["MR"], series: stored ? 3 : 1, instances: stored ? 221 : 219, isThisScan: true }] : [], series: [], source: holdsSource, outlines: stored, report: stored, expectedImages: 219, calls: [call("QIDO-RS", "GET /studies?PatientID=BMETS0105")] } });
    if (action === "send-source") { holdsSource = true; return route.fulfill({ json: { ok: true, detail: "The archive stored 219 of 219 objects.", calls: [call("STOW-RS", "POST /studies (219 source images)")] } }); }
    if (action === "send") {
      if (sendStatus !== 200) return route.fulfill({ json: { ok: false, detail: "The archive answered 503. Nothing is known to be stored.", calls: [call("STOW-RS", "POST /studies (SEG and SR)", 503)] } });
      stored = true;
      return route.fulfill({ json: { ok: true, detail: "The archive stored 2 of 2 objects.", calls: [call("STOW-RS", "POST /studies (SEG and SR)")] } });
    }
    if (action === "verify") return route.fulfill({ json: stored
      ? { ok: true, detail: "Round trip verified: what the archive returns is what was sent, and it points at images the archive holds.", checks: [{ name: "Identifiers", ok: true, detail: "Study …44556677." }, { name: "Segmentation data", ok: true, detail: "Retrieved 163,480 bytes, byte-identical to the file that was sent." }], calls: [call("WADO-RS", "GET /studies/…/instances/…")] }
      : { ok: false, detail: "The archive does not hold the outlines and the report of this scan.", checks: [{ name: "Objects on the archive", ok: false, detail: "Outlines: not found (answer 404)." }], calls: [call("WADO-RS", "GET /studies/…/metadata", 404)] } });
    return route.fulfill({ json: { ok: false, detail: "Unknown action.", calls: [] } });
  });

  await page.goto("/case/BMETS0105");
  await page.getByRole("button", { name: "PACS", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "PACS" });
  const row = (name: string) => panel.getByRole("listitem", { name, exact: true });
  // On opening it asks the archive twice (is it there, what does it hold) and nothing else.
  await expect(row("Connection").getByRole("status")).toHaveText("The archive answered the query.");
  await expect(row("Query").getByRole("status")).toHaveText("0 studies for BMETS0105 on the archive.");
  expect(asked).toEqual(["status", "look"]);
  // Before the review, and before the archive holds the examination, nothing can be sent.
  const send = row("Send to PACS").getByRole("button", { name: "Send to PACS" });
  await expect(send).toBeDisabled();
  await expect(row("Send to PACS")).toContainText("Finish the review first: 1 change still to decide.");
  await expect(row("Source examination")).toContainText("The archive does not hold this examination yet.");
  // A verification with nothing on the archive fails in words, with the status the archive gave.
  await row("Round trip").getByRole("button", { name: "Verify" }).click();
  await expect(row("Round trip").getByRole("status")).toHaveText("The archive does not hold the outlines and the report of this scan.");
  await expect(panel.getByRole("list", { name: "Server responses" })).toContainText("404");
  await row("Source examination").getByRole("button", { name: "Put it on the archive" }).click();
  await expect(row("Source examination").getByRole("status")).toHaveText("The archive stored 219 of 219 objects.");
  await expect(send).toBeDisabled(); // the examination is there now; the review is still open
  await page.keyboard.press("Escape");

  // The review, then the guide offers the send.
  await page.getByRole("button", { name: /Show L17 on the scans/ }).click();
  await page.getByRole("button", { name: "Accept outline" }).click();
  await page.getByRole("button", { name: "Uncertain", exact: true }).click(); // decided, and not an accepted finding: no FHIR finding follows
  const guide = page.getByRole("region", { name: "Next step" }).filter({ visible: true });
  await guide.getByRole("button", { name: "Add to the draft" }).click();
  await guide.getByRole("button", { name: "Send to PACS" }).click();
  await expect(send).toBeEnabled();
  // A refusal by the archive is shown as a refusal, and nothing is verified after it.
  sendStatus = 503;
  asked.length = 0;
  await send.click();
  await expect(row("Send to PACS").getByRole("status")).toHaveText("The archive answered 503. Nothing is known to be stored.");
  expect(asked).toEqual(["send"]);
  // Sent again and stored: the panel asks the archive what it holds and verifies by retrieving.
  sendStatus = 200;
  await send.click();
  await expect(row("Send to PACS").getByRole("status")).toHaveText("The archive stored 2 of 2 objects.");
  await expect(row("Round trip").getByRole("status")).toHaveText(/^Round trip verified/);
  await expect(row("Round trip")).toContainText("Segmentation data. Retrieved 163,480 bytes, byte-identical to the file that was sent.");
  await expect(row("Query")).toContainText("MR, SEG, SR · 3 series, 221 objects · this scan");
  expect(asked).toEqual(["send", "send", "look", "verify"]);
  // No FHIR server is behind this archive, so no FHIR line is claimed.
  await expect(panel.getByText(/FHIR/)).toHaveCount(0);
});

test("the scan picker: a choice of comparisons, the one on screen lit, and the prior can be any earlier scan", async ({ page }) => {
  await page.goto("/case/BMETS0232");
  const rail = page.getByRole("group", { name: "Scans to compare" });
  const pick = (current: number, prior: number) => rail.getByRole("button", { name: `Read scan ${current} against scan ${prior}` });
  // As the case opens: each scan against the one before it, and scan 2 against scan 1 is on screen.
  await expect(rail.getByRole("button")).toHaveCount(3);
  await expect(pick(2, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(pick(2, 1)).toHaveText(/Scan 1\s*2\s*first to 4 mo/);
  await expect(pick(4, 3)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".well").first()).toContainText("Prior scan 1");
  await expect(page.locator(".well").nth(1)).toContainText("Current scan 2");
  // With one earlier scan there is nothing to choose: the prior image carries plain text.
  await expect(page.getByLabel("Prior scan to compare with")).toHaveCount(0);
  // One click picks a comparison.
  await pick(4, 3).click();
  await expect(pick(4, 3)).toHaveAttribute("aria-pressed", "true");
  await expect(pick(2, 1)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".well").nth(1)).toContainText("Current scan 4");
  // Now there is a choice of prior, and it sits on the prior image itself.
  const prior = page.getByLabel("Prior scan to compare with");
  await expect(prior).toHaveValue("03");
  await expect(prior.getByRole("option")).toHaveText(["scan 1 · first scan", "scan 2 · month 4", "scan 3 · month 6"]);
  // Any other prior becomes one more choice in the picker, so it always says what the two images are.
  await prior.selectOption("01");
  await expect(rail.getByRole("button")).toHaveCount(4);
  await expect(pick(4, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(pick(4, 1)).toHaveText(/Scan 1\s*4\s*first to 10 mo/);
  await expect(pick(4, 3)).toHaveAttribute("aria-pressed", "false");
  // Back to a scan against the one before it: the extra choice is gone.
  await pick(3, 2).click();
  await expect(rail.getByRole("button")).toHaveCount(3);
  await expect(pick(3, 2)).toHaveAttribute("aria-pressed", "true");
});

test("a radiologist's own curated model: what their corrections changed, the gate's answer, the next training, and never on the shared models page", async ({ page }) => {
  await page.goto("/reader");
  const panel = page.getByRole("region", { name: /^Your curated model/ });
  test.skip(!(await panel.count()), "no reader's model on this computer (the retraining loop's records are not here)");
  await expect(panel.getByText(/^Your corrections moved it from \d+ to \d+ of \d+ small new foci\.$/)).toBeVisible();
  await expect(panel.getByText(/^Candidate · (held back by the gate|passed, waiting for a signature|passes vetted, waiting for a signature)$/)).toBeVisible();
  // the gate's answers, each from its numbers, against where it started and against the best published model
  await expect(panel.getByText(/^As trained, against nnU-Net BraTS 2024\.$/)).toBeVisible();
  await expect(panel.getByText(/^As trained, against QTIM Brain-Mets-Seg\.$/)).toBeVisible();
  // Vetted: the marks it makes alone are held back and counted as questions for the reader.
  await expect(panel.getByText(/^Vetted, against nnU-Net BraTS 2024\.$/)).toBeVisible();
  await expect(panel.getByRole("region", { name: "Second look" })).toContainText(/\d+ spots no other model marked\. You had outlined \d+ of them; \d+ you had not\./);
  await expect(panel.getByRole("progressbar")).toHaveCount(2);
  await expect(panel.getByText(/agrees with you by construction/)).toBeVisible();
  await expect(panel.getByText(/never shown to you, or to anyone, as an independent second reader/)).toBeVisible();
  // the chart's numbers are there for a screen reader too
  await expect(panel.getByRole("table")).toContainText("Your curated model");
  await panel.getByText("How your model was made").click();
  await expect(panel.getByText(/each trained without a quarter of your patients/)).toBeVisible();
  // a reader's model is that reader's: the shared models page lists none
  await page.goto("/models");
  await expect(page.getByText(/^curated-/)).toHaveCount(0);
});

test("stage rehearsal: the reader's calls, then the models, in the order the five minutes are told", async ({ page, request, context, isMobile }) => {
  test.skip(Boolean(isMobile), "the stage demo runs on a laptop");
  const ran = await request.get("/data/ucsd/BMETS0232/04_model.json");
  test.skip(ran.status() !== 200, "no model has run on this computer's copy of the case");
  const first = await ran.json();
  const more = await request.get("/data/ucsd/BMETS0232/04_model_nnunet24.json");
  const second = more.status() === 200 ? await more.json() : null;

  // 0:00  The case is open on scan 4. The lesion reads as new against the last scan.
  await page.goto("/case/BMETS0232");
  await page.getByRole("button", { name: "Read scan 4 against scan 3" }).click();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("1 change not in the draft");

  // Before the reader's call, nothing is given away: no model, no earlier outline.
  await page.getByRole("button", { name: "Second reader" }).click();
  const models = page.getByRole("dialog", { name: "Second reader" });
  await expect(models.getByRole("status")).toContainText("Finish your own read first");
  await expect(models.getByText(/outlined by both|did not outline it|outlined it too/)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 0:20  Look back, blinded. Reveal is locked until there is a verdict.
  await page.getByRole("button", { name: /Show L\d+ on the scans/ }).click();
  await page.getByRole("button", { name: /Look back/ }).click();
  await expect(page.getByText("Outlines hidden").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Reveal expert annotations" })).toBeDisabled();
  await page.waitForTimeout(6000);
  const well = page.locator(".well").first();
  await well.locator("canvas").click({ position: { x: 120, y: 120 } });
  await well.getByRole("button", { name: "Mark the focus here" }).click();
  await page.getByRole("radio", { name: /Visible on an earlier scan/ }).click();
  await expect(page.getByText(/^Recurrent 6\.1 mm enhancing focus on the right .* not seen on the prior examination\. Radiation was given since it was first seen/)).toBeVisible();
  await page.getByRole("button", { name: "Use in the draft" }).click();
  // The reader's call is in. Now the tool shows what the expert outlined.
  await page.getByRole("button", { name: "Reveal expert annotations" }).click();
  await expect(page.getByRole("status").filter({ hasText: /draft/i })).toHaveText("Draft accounts for every change");
  await page.keyboard.press("Escape");

  // Today's outline is a call of its own: the reader accepts it.
  await page.getByRole("button", { name: "Accept outline" }).click();
  // 1:10  The second readers unlock, and on this lesion the two models give different answers.
  await page.getByRole("button", { name: "Second reader" }).click();
  await expect(models.getByText(/Finish your own read first/)).toHaveCount(0);
  await expect(models.getByText(`${first.counts.both} outlined by both, ${first.counts.expert_only} by the expert only, ${first.counts.model_only} by the model only.`)).toBeVisible();
  if (second) {
    const row = models.getByRole("listitem").filter({ hasText: /^L1/ });
    await expect(row).toContainText(`${first.model}: did not outline it`);
    await expect(row).toContainText(`${second.model}: outlined it too`);
    await expect(models.getByText(/The models disagree on 1 of 2 lesions/)).toBeVisible();
  }

  // 1:50  The trainer opens from there, in its own window, on the same scan.
  const link = models.getByRole("link", { name: /in the trainer/ }).first();
  await expect(link).toHaveAttribute("href", "/trainer/BMETS0232?scan=04");
  const [trainer] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await expect(trainer.getByRole("heading", { name: "Trainer: correct the model's outline" })).toBeVisible({ timeout: 60_000 });
  await expect(trainer.getByRole("heading", { name: /in your outline|outline is empty/ })).toBeVisible({ timeout: 60_000 });
  await expect(trainer.getByRole("timer")).toContainText("Active time");
  await trainer.close();
});

test("ask the registry: an example needs no model, and the filter is written back in plain words", async ({ page }) => {
  await page.goto("/registry");
  const box = page.getByRole("region", { name: "Ask the registry" });
  await box.getByRole("button", { name: "Lesions that came back after a scan without them" }).click();
  const answer = box.getByRole("status");
  await expect(answer).toContainText("153 lesions in 36 patients");
  await expect(answer).toContainText("Out of 5,911 lesions in 300 patients.");
  await expect(answer).toContainText("Lesions that were outlined, then not outlined on a later scan, then outlined again.");
  await expect(answer).toContainText("no model was used");
  await expect(answer).toContainText("A pattern in annotations, not a count of lesions anyone missed.");
  // A patient with scans loaded in the app opens from the answer.
  await box.getByRole("button", { name: "New lesions of 5 mm or more in melanoma patients" }).click();
  await expect(answer).toContainText("in patients with melanoma primary");
});

test("ask the registry in your own words: Claude writes the filter, rules count, and what does not fit is said", async ({ page, request }) => {
  const { ai } = await (await request.get("/api/status")).json();
  test.skip(ai.provider === "none", "no Claude key on this computer");
  await page.goto("/registry");
  const box = page.getByRole("region", { name: "Ask the registry" });
  const answer = box.getByRole("status");
  await box.getByRole("textbox", { name: "Your question" }).fill("lesions over 1 cm in the cerebellum that came back, in breast cancer patients");
  await box.getByRole("button", { name: "Ask" }).click();
  await expect(answer).toContainText(/\d+ lesions? in \d+ patients?/, { timeout: 60_000 });
  await expect(answer).toContainText("outlined again");
  await expect(answer).toContainText("10 mm or more");
  await expect(answer).toContainText("breast primary");
  await expect(answer).toContainText(/cerebellum.*\(the registry does not hold this\)/); // the brain region is not in the data, and it says so
  await expect(answer).toContainText("wrote the filter from your words");
  // A question the registry cannot answer gets no number at all.
  await box.getByRole("textbox", { name: "Your question" }).fill("which patients survived longer than a year?");
  await box.getByRole("button", { name: "Ask" }).click();
  await expect(answer).toContainText("The registry cannot answer this question.", { timeout: 60_000 });
  await expect(answer).not.toContainText(/\d+ lesions? in/);
});

test("personalisation end to end, with explicitly synthetic reader edits: save, reader set, real optimizer steps on AWS, a new checkpoint, reload, inference, base untouched", async ({ request, isMobile }) => {
  test.skip(Boolean(isMobile), "one run is enough");
  test.setTimeout(120_000);
  // The first half runs here, live: a synthetic edit saved through the app, and the reader's own
  // training set. The second half (optimizer steps, checkpoint, reload, inference) ran as a
  // SageMaker GPU job on that same set (retrain/launch_personalize.sh), and its record is
  // checked here: the set must be byte for byte the one this test makes.
  const py = (args: string[]) => JSON.parse(execFileSync(".venv/bin/python", args, { encoding: "utf8" }).trim().replace(/^[^{]*/, ""));
  const reader = "test-synthetic-reader-A";
  rmSync(`results/corrections/${reader}`, { recursive: true, force: true });
  try {
    // 1. A synthetic edit: L17 on scan 2, drawn one voxel wider in every direction, saved through the app.
    const lesions = gunzipSync(await (await request.get("/data/ucsd/BMETS0105/02_lesions.nii.gz")).body());
    const [nx, ny, nz] = [lesions.readInt16LE(42), lesions.readInt16LE(44), lesions.readInt16LE(46)];
    const at = Math.round(lesions.readFloatLE(108));
    const src = lesions.subarray(at, at + nx * ny * nz);
    const edit = new Uint8Array(nx * ny * nz);
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      if (src[x + nx * (y + ny * z)] !== 17) continue;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, Z = z + dz;
        if (X >= 0 && Y >= 0 && Z >= 0 && X < nx && Y < ny && Z < nz) edit[X + nx * (Y + ny * Z)] = 1;
      }
    }
    expect(edit.reduce((n, v) => n + v, 0)).toBeGreaterThan(src.reduce((n, v) => n + (v === 17 ? 1 : 0), 0));
    const record = { record: "outline correction", record_version: 1, synthetic: true, note: "SYNTHETIC edit made by the integration test, not by a reader.", patient: "BMETS0105", scan: "02", reader,
      started_from: null, expert_outline_shown: false, reading_time: { active_seconds: 0, rule: "synthetic" }, recorded_at: "2026-12-01T00:00:00Z" };
    const saved = await request.post("/api/corrections", { headers: { origin: "http://localhost:3130", "sec-fetch-site": "same-origin" },
      multipart: { mask: { name: "mask.nii.gz", mimeType: "application/gzip", buffer: gzipSync(Buffer.from(edit)) }, record: JSON.stringify(record) } });
    const answer = await saved.json();
    expect(answer.ok, answer.detail).toBe(true);
    expect(answer.s3 ?? false).toBe(false); // a test's save never leaves this computer

    // 2. The reader's own training set; the shared consensus set refuses it.
    const set = py(["-m", "retrain.curate", "--reader", reader, "--synthetic", "--out", "results/curated"]);
    expect(set.labels).toBe(1);
    const manifest = JSON.parse(readFileSync(`${set.folder}/manifest.json`, "utf8"));
    expect(manifest).toMatchObject({ scope: "reader", reader, synthetic: true });
    expect(manifest.kind).toMatch(/^SYNTHETIC/);

    // 3 to 6, as the GPU job ran them on this same set, and as checked on its return.
    const kept = "retrain/reviews/personalize-latest.json";
    expect(existsSync(kept), "run: bash retrain/launch_personalize.sh <set>, then python -m retrain.collect_personalize").toBe(true);
    const r = JSON.parse(readFileSync(kept, "utf8"));
    expect(r.label_set).toBe(set.snapshot); // trained on exactly this set
    expect(r.synthetic).toBe(true);
    expect(r.scans).toEqual(["BMETS0105_02"]);
    expect(r.training.optimizer_steps).toBe(3);
    expect(r.training.device).not.toBe("cpu");
    expect(r.training.shared_tensors_changed).toBeGreaterThan(0); // the steps moved the published weights, not only the new head
    expect(r.checkpoint.differs_from_base_file).toBe(true);
    expect(r.reload.strict).toBe(true);
    expect(r.reload.max_difference_from_trained).toBeLessThan(1e-4);
    expect(r.inference.output_differs_from_base).toBe(true);
    expect(r.base.unchanged).toBe(true);
    expect(r.base.md5).toBe("0b7381b30af21b16fd801be2dd8ad1ad"); // the published file, as recorded before
    expect(r.base.new_head.every((k: string) => k.includes(".seg_layers."))).toBe(true);
    expect(r.checked_here).toEqual({ checkpoint_came_back_intact: true, checkpoint_is_not_the_published_file: true, optimizer_moved_the_published_weights: true,
      base_unchanged: true, strict_reload_gives_the_same_answer: true, inference_differs_from_the_base: true });
  } finally {
    rmSync(`results/corrections/${reader}`, { recursive: true, force: true });
  }
});

test("on a phone the two scans keep their size: switching the comparison does not grow them, and they are on the first screen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the reading station sizes the scans from the window");
  await page.goto("/case/BMETS0232");
  const heights = () => page.locator(".well").evaluateAll((ws) => ws.map((w) => Math.round(w.getBoundingClientRect().height)));
  const ready = () => expect(page.getByText("Loading scan")).toHaveCount(0, { timeout: 30_000 });
  await ready();
  const first = await heights();
  expect(first).toHaveLength(2);
  // The viewer sizes its canvas in device pixels; a pane without a height of its own took that
  // size as its height, and so grew by the screen's pixel density at every change of scans.
  for (const [current, prior] of [[4, 3], [2, 1], [3, 2]]) {
    await page.getByRole("button", { name: `Read scan ${current} against scan ${prior}` }).click();
    await page.waitForTimeout(600);
    await ready();
    expect(await heights()).toEqual(first);
  }
  for (const h of first) expect(h).toBeLessThanOrEqual(320);
  // Above the step bar at the bottom of the screen, without scrolling.
  await page.evaluate(() => scrollTo(0, 0));
  const top = await page.locator(".well").first().evaluate((w) => w.getBoundingClientRect().top);
  expect(top).toBeLessThan((page.viewportSize()?.height ?? 800) * 0.6);
  // And the page never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the choice of scans is shown whole in a narrow window: the views move to the line below, and nothing has to be scrolled to", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "a phone wraps the header item by item");
  for (const width of [1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto("/case/BMETS0105");
    const rail = page.getByRole("group", { name: "Scans to compare" });
    await expect(rail.getByRole("button")).toHaveCount(3);
    // Every comparison is inside the strip's visible width, and inside the window.
    const fit = await rail.evaluate((el) => { const box = el.parentElement!; const last = el.querySelector("button:last-of-type")!.getBoundingClientRect(); return { scrolls: box.scrollWidth > box.clientWidth + 1, right: last.right, window: innerWidth }; });
    expect(fit.scrolls).toBe(false);
    expect(fit.right).toBeLessThanOrEqual(fit.window);
    await expect(page.getByRole("navigation", { name: "Views of this patient" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("a slow connection: each pane shows a picture of its slice at once, the scan takes its place, and the mark goes home", async ({ page }) => {
  // Hold the two image volumes back, as a slow connection would.
  await page.route(/_t1c\.nii\.gz$/, async (route) => { await new Promise((ok) => setTimeout(ok, 3000)); await route.continue(); });
  await page.goto("/case/BMETS0232");
  const previews = page.locator(".well img[data-preview]");
  await expect(previews).toHaveCount(2);
  // The pictures are real images of the slice (not broken), drawn inside their panes.
  await expect.poll(() => previews.evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  for (const src of await previews.evaluateAll((imgs) => imgs.map((i) => i.getAttribute("src") ?? ""))) expect(src).toMatch(/^\/api\/slice\?case=BMETS0232&scan=0[12]&/);
  await expect(page.getByText(/Loading scan/).first()).toBeVisible();
  // Once the scans are in, the pictures are gone and the viewer is what is on screen.
  await expect(page.getByText(/Loading scan/)).toHaveCount(0, { timeout: 30_000 });
  await expect(previews).toHaveCount(0);
  // The mark at the top left is the way home.
  await page.getByRole("link", { name: "LesionLedger, home" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /every lesion gets an identity/i })).toBeVisible();
});
