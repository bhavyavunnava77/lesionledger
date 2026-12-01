import { chromium, devices } from "playwright";
const b = await chromium.launch();
async function walk(ctxOpts, tag) {
  const p = await (await b.newContext(ctxOpts)).newPage();
  await p.goto("http://localhost:3130/case/BMETS0105");
  await p.getByLabel(/^Scale bar:/).last().waitFor({ timeout: 40000 });
  await p.getByRole("button", { name: /Show L17 on the scans/ }).first().click();
  await p.waitForTimeout(900);
  if (tag === "desk") await p.screenshot({ path: "docs/report-0-ledger.png" });
  await p.getByRole("button", { name: "Comparison limited", exact: true }).click();
  await p.getByRole("region", { name: "Next step" }).filter({ visible: true }).getByRole("button", { name: "Add to the draft" }).click();
  await p.getByRole("navigation", { name: "Views of this patient" }).getByRole("button", { name: "Report" }).click();
  const r = p.getByRole("region", { name: "Report view" });
  await r.getByRole("img").first().waitFor();
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `docs/report-1-${tag}.png` });
  await r.getByRole("article", { name: "Finding L17" }).scrollIntoViewIfNeeded();
  await p.waitForTimeout(800);
  await p.screenshot({ path: `docs/report-2-${tag}.png` });
  if (tag === "desk") {
    await p.emulateMedia({ media: "print" });
    await p.pdf({ path: "docs/report-sample.pdf", format: "A4", printBackground: true });
  }
}
await walk({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, "desk");
await walk({ ...devices["Pixel 7"] }, "phone");
await b.close();
