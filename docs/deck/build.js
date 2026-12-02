// Builds docs/deck/LesionLedger_RSNA2026.pptx: the stage deck for the RSNA 2026 Vibe Coding Hackathon.
//
//   cd lesionledger
//   python3 docs/deck/prepare_assets.py                                  # crops the pictures (needs Pillow)
//   node docs/deck/build.js                                             # needs pptxgenjs: npm install --no-save pptxgenjs
//
// Every figure on a slide is listed with its source file and line in docs/deck/SOURCES.md.
// Pictures are regions of real captures of the running app (docs/deck/prepare_assets.py); none is
// drawn or stretched: each is placed by one dimension and the other follows from its own shape.
// Look: the product's own dark room (#04060B) with ice blue for structure, coral for "new" and
// teal for "accounted for". Arial only, so a Windows podium PC shows what was checked here.
const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");

const HERE = __dirname;
const A = (name) => path.join(HERE, "assets", name);
const OUT = path.join(HERE, "LesionLedger_RSNA2026.pptx");

const C = {
  bg: "04060B", panel: "0A0F1C", panel2: "111A2E", edge: "26324D",
  ink: "F2F5FA", ink2: "C3CCDD", muted: "8E9AB3",
  ice: "A9C8FF", coral: "FF6B57", teal: "37C6C0",
};
const FONT = "Arial";
const W = 13.333, H = 7.5, M = 0.6, CW = W - 2 * M;
const LINK = "https://d11khx8d8sfhzd.cloudfront.net";

// ---- picture sizes, read from the files, so nothing is ever stretched -------------------------
function sizeOf(file) {
  const b = fs.readFileSync(file);
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error(`cannot read the size of ${file}`);
}
/** Place a picture by its width or its height; the other side follows from the picture. Returns its box. */
function picture(slide, name, { x, y, w, h, alt, center }) {
  const s = sizeOf(A(name));
  const ratio = s.w / s.h;
  if (w == null) w = h * ratio; else h = w / ratio;
  if (center != null) x = center - w / 2;
  slide.addImage({ path: A(name), x, y, w, h, altText: alt, objectName: `Picture ${name}` });
  return { x, y, w, h };
}

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in, 16:9
pres.title = "LesionLedger: Every lesion gets an identity";
pres.subject = "RSNA 2026 Vibe Coding Hackathon stage deck";
pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

// ---- layouts ----------------------------------------------------------------------------------
const number = (color) => ({ x: W - M - 0.9, y: 6.93, w: 0.9, h: 0.36, fontFace: FONT, fontSize: 16, color, align: "right" });
pres.defineSlideMaster({ title: "LL_OPEN", background: { color: C.bg } });
pres.defineSlideMaster({
  title: "LL_MAIN", background: { color: C.bg }, slideNumber: number(C.muted),
  objects: [{ placeholder: { options: { name: "title", type: "title", x: M, y: 0.86, w: CW, h: 0.86, fontFace: FONT, fontSize: 38, bold: true, color: C.ink, align: "left", valign: "top", margin: 0 }, text: "" } }],
});
pres.defineSlideMaster({
  title: "LL_BACKUP", background: { color: C.bg }, slideNumber: number(C.muted),
  objects: [{ placeholder: { options: { name: "title", type: "title", x: M, y: 0.72, w: CW, h: 0.62, fontFace: FONT, fontSize: 28, bold: true, color: C.ink, align: "left", valign: "top", margin: 0 }, text: "" } }],
});

// ---- small helpers ----------------------------------------------------------------------------
const text = (slide, t, o) => slide.addText(t, { fontFace: FONT, color: C.ink, margin: 0, valign: "top", isTextBox: true, ...o });
const kicker = (slide, t, color = C.ice) => text(slide, t.toUpperCase(), { x: M, y: 0.44, w: CW, h: 0.34, fontSize: 16, bold: true, color, charSpacing: 2, objectName: "Kicker" });
const caption = (slide, t, o = {}) => text(slide, t, { x: M, y: 6.48, w: CW - 1.1, h: 0.36, fontSize: 16, color: C.muted, objectName: "Caption", ...o });
const rule = (slide, x, y, w) => slide.addShape(pres.ShapeType.line, { x, y, w, h: 0, line: { color: C.edge, width: 0.75 } });
const panel = (slide, x, y, w, h, o = {}) => slide.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: C.panel }, line: { color: C.edge, width: 0.75 }, ...o });

let words = 0;
const spoken = (n) => n.split("If asked")[0].replace(/^TIME[^\n]*\n/, "").split(/\s+/).filter(Boolean).length;
function main(kick, title, notes) {
  const s = pres.addSlide({ masterName: "LL_MAIN", sectionTitle: "Main" });
  kicker(s, kick);
  s.addText(title, { placeholder: "title" });
  s.addNotes(notes);
  words += spoken(notes);
  return s;
}
function backup(code, title, notes) {
  const s = pres.addSlide({ masterName: "LL_BACKUP", sectionTitle: "Backup" });
  kicker(s, `Backup ${code}`, C.muted);
  s.addText(title, { placeholder: "title" });
  s.addNotes(notes);
  return s;
}
/** A list with a hairline above each row, as the product site sets its lists. */
function rows(slide, items, { x, y, w, rowH, fontSize = 18, color = C.ink }) {
  items.forEach((t, i) => {
    rule(slide, x, y + i * rowH, w);
    text(slide, t, { x, y: y + i * rowH + 0.1, w, h: rowH - 0.14, fontSize, color, valign: "top" });
  });
}
const cellHead = (t, o = {}) => ({ text: t, options: { bold: true, color: C.ice, fill: { color: C.panel2 }, ...o } });
function table(slide, head, body, { x, y, w, colW, fontSize = 12, rowH }) {
  const data = [head.map((t) => cellHead(t)), ...body.map((r) => r.map((c) => (typeof c === "string" ? { text: c } : c)))];
  slide.addTable(data, {
    x, y, w, colW, rowH, fontFace: FONT, fontSize, color: C.ink2, valign: "middle",
    border: { type: "solid", color: C.edge, pt: 0.75 }, fill: { color: C.panel }, margin: [0.05, 0.1, 0.05, 0.1],
  });
}

pres.addSection({ title: "Main" });

// ================================================================================================
// 1. Title
// ================================================================================================
{
  const s = pres.addSlide({ masterName: "LL_OPEN", sectionTitle: "Main" });
  const size = sizeOf(A("title_registry.jpg"));
  const w = H * (size.w / size.h);
  s.addImage({ path: A("title_registry.jpg"), x: W - w, y: 0, w, h: H, altText: "The registry page of LesionLedger: a wall of patient cards, each lesion drawn as one line across that patient's scans.", objectName: "Picture registry wall" });
  s.addShape(pres.ShapeType.rect, { x: W - w, y: 0, w, h: H, fill: { color: C.bg, transparency: 58 }, line: { color: C.bg, width: 0 }, objectName: "Dim" });
  s.addShape(pres.ShapeType.rect, { x: W - w, y: 6.72, w, h: 0.78, fill: { color: C.bg, transparency: 8 }, line: { color: C.bg, width: 0 }, objectName: "Caption strip" });
  text(s, "The registry: one line per lesion, one column per scan", { x: W - w + 0.3, y: 6.9, w: w - 0.6, h: 0.4, fontSize: 16, color: C.ink2 });

  text(s, "LesionLedger", { x: M, y: 0.62, w: 5.6, h: 0.45, fontSize: 22, bold: true, color: C.ice });
  text(s, "Every lesion\ngets an identity.", { x: M, y: 1.95, w: 5.9, h: 1.7, fontSize: 46, bold: true, color: C.ink });
  text(s, "From scan to signed report.\nThe radiologist decides at every step.", { x: M, y: 3.95, w: 5.9, h: 0.95, fontSize: 22, color: C.ink2 });
  text(s, "RSNA 2026 Vibe Coding Hackathon", { x: M, y: 5.85, w: 5.9, h: 0.36, fontSize: 16, bold: true, color: C.ink2 });
  text(s, "Research prototype on public, de-identified scans.\nNot a medical device.", { x: M, y: 6.25, w: 5.9, h: 0.66, fontSize: 16, color: C.muted });
  const n = "TIME 0:00 to 0:20\nThis is LesionLedger. It is for the radiologist reading a follow-up brain MRI of a patient with many metastases. Every lesion gets an identity, from the scan arriving to the signed report, and the radiologist decides at every step. Here is one patient.";
  s.addNotes(n); words += spoken(n);
}

// ================================================================================================
// 2. A scan arrives
// ================================================================================================
{
  const s = main("1 · A scan arrives", "Scan 4 arrives. This lesion looks new",
    "TIME 0:20 to 0:40\nA melanoma patient from a public collection, fourth scan. Today there is a six millimetre enhancing lesion. On the previous scan, at the same place, nothing is outlined. Follow-up is read two scans at a time, so the obvious word is new. Hold that word.\n\nIf asked: patient BMETS0232 of UCSD-BMETS-Longitudinal. The lesion is L1, 6.1 mm by the expert annotation (longest axial diameter). Same 1.5 T scanner on all four scans.");
  const p = picture(s, "opener_wells.jpg", { y: 1.95, w: 9.5, center: W / 2, alt: "The reading screen, zoomed on one place. Left: the previous scan (scan 3), nothing outlined. Right: today's scan (scan 4), a bright lesion outlined in pink, 6.1 mm." });
  const half = p.w / 2;
  text(s, "Scan 3: nothing outlined here", { x: p.x, y: p.y + p.h + 0.12, w: half - 0.1, h: 0.36, fontSize: 18, color: C.ink2, align: "center" });
  text(s, "Scan 4, today: 6.1 mm, enhancing", { x: p.x + half + 0.1, y: p.y + p.h + 0.12, w: half - 0.1, h: 0.36, fontSize: 18, bold: true, color: C.coral, align: "center" });
  caption(s, "Patient BMETS0232, melanoma. UCSD-BMETS-Longitudinal (TCIA, CC BY 4.0). Outline: expert annotation.", { y: 6.62 });
}

// ================================================================================================
// 3. Models have already run
// ================================================================================================
{
  const s = main("2 · Models have already run", "One model outlined it. One did not",
    "TIME 0:40 to 1:05\nBefore the radiologist opens the scan, segmentation models have already run on it: two published research models, run ahead of time on AWS. The app only shows their stored outlines, so nothing depends on a model or a network at reading time. On this lesion, one model outlined it and one did not. So the model is an input, not the answer.\n\nIf asked: across the five demo patients the two models differ on 18 of 58 lesions. The lime ring is the nnU-Net trained for BraTS 2024, overlap 0.90 with the expert annotation. AURORA did not outline this lesion. In the plain app and on the public link the models' outlines appear once the reader has made both calls on each flagged lesion; a study setting shows them from the start. This capture is the panel after the calls. Model figures are agreement with one expert team's annotation, not accuracy.");
  const p = picture(s, "models_panel.jpg", { x: M, y: 1.95, w: 7.9, alt: "Today's scan with a lime ring from the nnU-Net BraTS 2024 model on the lesion, beside the app's Second readers panel: AURORA has a dash for lesion L1, nnU-Net has a dot and 0.90. The panel says the models disagree on 1 of 2 lesions on this scan." });
  const x = p.x + p.w + 0.45, w = W - M - x;
  text(s, "Two research models, run ahead of time on AWS.", { x, y: 1.95, w, h: 1.15, fontSize: 22, bold: true, color: C.ink });
  rows(s, [
    [{ text: "nnU-Net BraTS 2024", options: { bold: true, color: C.ink } }, { text: "  outlined it", options: { color: C.ink2 } }],
    [{ text: "AURORA", options: { bold: true, color: C.ink } }, { text: "  did not", options: { color: C.ink2 } }],
  ], { x, y: 3.25, w, rowH: 0.62, fontSize: 18 });
  rule(s, x, 3.25 + 2 * 0.62, w);
  text(s, "The app shows stored outlines.\nNo model runs at reading time.", { x, y: 4.75, w, h: 1.2, fontSize: 18, color: C.ink2 });
  caption(s, "Lime ring: nnU-Net BraTS 2024. Research models: agreement with the expert annotation, not accuracy.", { y: p.y + p.h + 0.2 });
}

// ================================================================================================
// 4. The radiologist reviews: look back
// ================================================================================================
{
  const s = main("3 · The radiologist reviews", "Look back before you call it new",
    "TIME 1:05 to 1:40\nSo the radiologist reviews. For each outline: accept, correct or reject. Then a separate call: when did it first appear? Before calling it new, the tool opens every earlier scan at the same place. Scan one: outlined, 4.7 millimetres. Scan two: smaller. Scan three: not outlined. Scan four: back, at 6.1. Not a new site. A known one. Radiation is recorded in between, so recurrence and treatment effect are both possible; the tool says so and does not choose. Here the collection's expert annotations stand in for the radiologist's read.\n\nIf asked: the outline being accepted, edited or rejected on this screen is the collection's expert annotation; a model's outline is corrected in the trainer (slide 9). The earlier scans open with outlines hidden; the reader marks what they see and gives a verdict before the expert annotations are shown. The collection records that radiation was given between scans, not which lesions were treated. An absent outline does not establish that the lesion was absent.");
  const p = picture(s, "four_scans.jpg", { x: M, y: 1.95, h: 4.38, alt: "The same place on four scans of one patient. Scan 1: outlined, 4.7 mm. Scan 2: outlined, 2.5 mm. Scan 3: not outlined. Scan 4: outlined, 6.1 mm." });
  const x = p.x + p.w + 0.5, w = W - M - x;
  const c = picture(s, "calls.png", { x, y: 1.95, w: 4.05, alt: "The reader's two calls in the ledger. One: today's outline, is it right? Accept outline, Edit outline, Reject: not a lesion. Two: when did it first appear? Recurrent, Comparison limited, Uncertain, Not new." });
  text(s, "Accept, correct or reject each outline.\n\nThen a separate call: when did it first appear?", { x: c.x + c.w + 0.3, y: 1.98, w: W - M - (c.x + c.w + 0.3), h: c.h, fontSize: 18, color: C.ink2 });
  text(s, "Not a new site. A known one.", { x, y: c.y + c.h + 0.3, w, h: 0.55, fontSize: 30, bold: true, color: C.teal });
  text(s, "Radiation is recorded before scans 2 and 3. Recurrence and treatment effect are both possible. The app does not choose.", { x, y: c.y + c.h + 0.98, w, h: 1.0, fontSize: 18, color: C.ink2 });
  caption(s, "Outlines: expert annotation (UCSD-BMETS-Longitudinal). Not outlined is not the same as absent.", { y: 6.55 });
}

// ================================================================================================
// 5. The count
// ================================================================================================
{
  const s = main("Every lesion keeps one identity across scans", "This is not one patient",
    "TIME 1:40 to 2:10\nAnd this is not one patient. The same rule over the whole collection, 300 patients and 5,911 lesions, each with one identity: 153 of the 1,211 lesions with no outline on the previous scan had been outlined on an older one. This is a pattern in expert annotations, not a count of lesions anyone missed.\n\nIf asked: 1,065 scans; the 153 are in 36 of the 251 patients with three or more scans, and 58 of them measured 5 mm or more. Lesions are matched between scans by a 3 mm rule; the count barely moves from 1 to 5 mm (144 to 162). 90 of the 153 followed radiation. 114 of the 153 are under 5 mm by equivalent-sphere diameter; 58 are 5 mm or more by longest axial diameter, the app's measure. The rule has not been checked against a radiologist.");
  text(s, [
    { text: "153", options: { fontSize: 110, bold: true, color: C.teal } },
    { text: "  of 1,211", options: { fontSize: 60, bold: true, color: C.ink } },
  ], { x: M, y: 1.8, w: CW, h: 1.6, valign: "bottom" });
  text(s, "lesions with no outline on the previous scan had been outlined on an older one.", { x: M, y: 3.55, w: CW, h: 0.5, fontSize: 24, color: C.ink });
  // The proportion, drawn to scale: 153 of 1,211 is 12.6% of the bar.
  const by = 4.38, bh = 0.3;
  s.addShape(pres.ShapeType.rect, { x: M, y: by, w: CW, h: bh, fill: { color: C.coral, transparency: 72 }, line: { color: C.coral, width: 0.75 }, objectName: "Bar 1,211" });
  s.addShape(pres.ShapeType.rect, { x: M, y: by, w: CW * (153 / 1211), h: bh, fill: { color: C.teal }, line: { color: C.teal, width: 0.75 }, objectName: "Bar 153" });
  text(s, "153 outlined on an older scan", { x: M, y: by + bh + 0.1, w: 4.5, h: 0.34, fontSize: 16, color: C.teal });
  text(s, "1,211 with no outline on the previous scan", { x: W - M - 6, y: by + bh + 0.1, w: 6, h: 0.34, fontSize: 16, color: C.coral, align: "right" });
  const stats = [["36 of 251", "patients with three or more scans"], ["58", "measured 5 mm or more"], ["23", "came back larger than ever"]];
  stats.forEach(([n, l], i) => {
    const x = M + i * (CW / 3);
    text(s, n, { x, y: 5.3, w: CW / 3 - 0.3, h: 0.5, fontSize: 28, bold: true, color: C.ink });
    text(s, l, { x, y: 5.82, w: CW / 3 - 0.3, h: 0.36, fontSize: 16, color: C.ink2 });
  });
  caption(s, "300 public patients, 1,065 scans, 5,911 lesions. A pattern in expert annotations, not a count of missed lesions.", { y: 6.55 });
}

// ================================================================================================
// 6. Everything is recorded
// ================================================================================================
{
  const s = main("4 · Everything is recorded", "Every call and every mark has a source",
    "TIME 2:10 to 2:35\nEverything is recorded. The two calls, kept apart, each with its time. Every mark says who or what made it: the expert annotation, the reader, or a research model. When a reader corrects a model's outline, the time it took is kept. Any sentence in the report traces back to the lesion and its DICOM tracking UID. We made this read ourselves; no radiologist has read cases in the tool.\n\nIf asked: this is the app's Trace view of one finding. Reading time is time active on the page, not a measure of effort. The review record leaves as one file and changes no model by itself.");
  const p = picture(s, "trace_rests.png", { x: M, y: 1.95, h: 4.38, alt: "The app's trace of one finding: tracked lesion L1 with its DICOM tracking UID, the current scan and image, the outline's source (expert annotation, DICOM SEG segment 1), the prior scan marked by the reader, and the two image crops." });
  const x = p.x + p.w + 0.45, w = W - M - x;
  const c = picture(s, "trace_calls.png", { x, y: 1.95, w, alt: "The reader's two calls as recorded: today's outline, outline accepted, made in the ledger with its time; when it appeared, seen on an earlier scan, made in the blinded look back with its time." });
  const y0 = c.y + c.h + 0.3;
  const items = [["Each call, with its time", "The outline and the timing, kept apart"], ["Who or what made each mark", "Expert annotation, reader, or research model"], ["How long a correction took", "Active time in the trainer"]];
  items.forEach(([a, b], i) => {
    const y = y0 + i * 0.98;
    rule(s, x, y, w);
    text(s, a, { x, y: y + 0.12, w, h: 0.38, fontSize: 20, bold: true, color: C.ink });
    text(s, b, { x, y: y + 0.52, w, h: 0.36, fontSize: 16, color: C.ink2 });
  });
  caption(s, "A demonstration read made for this capture. No radiologist has read cases in LesionLedger.", { y: 6.55 });
}

// ================================================================================================
// 7. The draft is checked
// ================================================================================================
{
  const s = main("5 · Before sign-off", "The draft is checked against the ledger",
    "TIME 2:35 to 3:00\nBefore sign-off, the draft is checked against the ledger. This draft says: continued decrease of the treated left lesion, no new lesions. It never mentions the lesion that came back, so the header reads: one change not in the draft. After the radiologist's call, a sentence built by rules from the measured values is added, and the header turns. The draft is ours: the collection has no reports.\n\nIf asked: on reports with known content the check raised 88 of 111 planted problems and gave 8 false alerts in 112 quiet cases. It fails on free text with no lesion label, for example the wrong side in the reader's own words (0 of 15). That is a functional check on templates we wrote, not clinical validation.");
  const pw = 7.5, px = W - M - pw;
  const a = picture(s, "draft_before.png", { x: px, y: 1.95, w: pw, alt: "The draft impression before the check is answered: 'Continued decrease of the treated left lesion. No new lesions.' Below it: L1, not in the draft." });
  const b = picture(s, "draft_after.png", { x: px, y: a.y + a.h + 0.18, w: pw, alt: "The draft after the reader's call: a second sentence has been added, 'Recurrent 6.1 mm enhancing focus on the right (L1, image 121): present on scan 1, not seen on the prior examination. Radiation was given since it was first seen, so recurrence and treatment effect are both possible.' Below it: L1, in the draft." });
  const lw = px - M - 0.4;
  text(s, "Before", { x: M, y: a.y + 0.05, w: lw, h: 0.34, fontSize: 16, color: C.muted });
  text(s, "1 change not in the draft", { x: M, y: a.y + 0.42, w: lw, h: 0.45, fontSize: 24, bold: true, color: C.coral });
  text(s, "The draft never mentions the lesion that came back.", { x: M, y: a.y + 0.98, w: lw, h: 0.8, fontSize: 18, color: C.ink2 });
  text(s, "After the radiologist's call", { x: M, y: b.y + 0.05, w: lw, h: 0.34, fontSize: 16, color: C.muted });
  text(s, "Draft accounts for every change", { x: M, y: b.y + 0.42, w: lw, h: 0.85, fontSize: 24, bold: true, color: C.teal });
  text(s, "The added sentence is built by rules from measured values.", { x: M, y: b.y + 1.3, w: lw, h: 0.75, fontSize: 18, color: C.ink2 });
  caption(s, "Illustrative draft, written for the demonstration: the collection has no reports.", { y: 6.55 });
}

// ================================================================================================
// 8. Integration
// ================================================================================================
{
  const s = main("6 · Integration", "Standard files: sent, read back, verified",
    "TIME 3:00 to 3:35\nThen the identity leaves in standard form: a DICOM segmentation and a TID 1500 structured report, one tracking UID per lesion on every scan, and a FHIR R4 bundle. We stored one scan on the SIIM hackathon server over DICOMweb and read it back: 219 of 219 images byte-identical, both objects stored, five of five lesions with the same tracking UID, and the FHIR finding found again by that UID. The sign-off check also runs as a CDS Hooks service. One scan, one server: the path works.\n\nIf asked: the scan is BMETS0105 scan 2. QIDO-RS to query, WADO-RS to retrieve, STOW-RS to store. The panel shows two FHIR Observations because the scan was sent twice that evening and findings are created per send. The archive deletes uploads every night. No clinical PACS or viewer has loaded these objects. Backup slides 14 to 16 hold the object types, UID references, codes, FHIR resources and the CDS Hooks card.");
  const cells = [["219 of 219", "source images retrieved, byte-identical (WADO-RS)"], ["2 of 2", "objects stored: DICOM SEG and SR, TID 1500 (STOW-RS)"], ["5 of 5", "lesions keep their tracking UID in the SR"], ["1 of 1", "FHIR R4 finding found again by that tracking UID"]];
  const cw = 2.75, ch = 2.02, gx = 0.25, gy = 0.2;
  cells.forEach(([n, l], i) => {
    const x = M + (i % 2) * (cw + gx), y = 1.95 + Math.floor(i / 2) * (ch + gy);
    panel(s, x, y, cw, ch);
    text(s, n, { x: x + 0.2, y: y + 0.2, w: cw - 0.4, h: 0.55, fontSize: 32, bold: true, color: C.teal });
    text(s, l, { x: x + 0.2, y: y + 0.85, w: cw - 0.4, h: 1.05, fontSize: 16, color: C.ink2 });
  });
  const x = M + 2 * cw + gx + 0.45, w = W - M - x;
  const p = picture(s, "roundtrip.png", { x, y: 1.95, w, alt: "The round trip block of the app's archive panel: identifiers match; the outlines name 219 source images and 219 are on the archive; the segmentation came back byte-identical, 163,480 bytes, 5 segments in 34 frames; 5 of 5 lesions carry the same tracking identifier in the report; FHIR Observations found by the tracking identifier." });
  // The standards named, as the app names them: three rows that fit the column.
  const chipRows = [[["DICOM SEG + SR (TID 1500)", 3.4], ["FHIR R4 bundle", 2.05]], [["One tracking UID per lesion", 3.15], ["CDS Hooks 2.0 service", 2.6]], [["DICOMweb: QIDO-RS, WADO-RS, STOW-RS", 5.05]]];
  chipRows.forEach((row, r) => {
    let cx = x;
    row.forEach(([t, cwid]) => {
      s.addText(t, { shape: pres.ShapeType.roundRect, rectRadius: 0.08, x: cx, y: p.y + p.h + 0.3 + r * 0.58, w: cwid, h: 0.44, fontFace: FONT, fontSize: 16, color: C.ice, align: "center", valign: "middle", margin: 0, fill: { color: C.panel }, line: { color: C.edge, width: 0.75 }, objectName: `Standard ${t}` });
      cx += cwid + 0.15;
    });
  });
  caption(s, "SIIM hackathon server, 1 Dec 2026: one scan of one patient. No clinical PACS has loaded these objects.", { y: 6.55 });
}

// ================================================================================================
// 9. It learns
// ================================================================================================
{
  const s = main("7 · It learns", "Corrections train the reader's own model",
    "TIME 3:35 to 4:05\nAnd it learns. A correction made in the trainer becomes a training target for that reader's own model, and that model must pass a release gate. We ran the loop once, with expert annotations standing in for a reader's corrections. As trained, the gate held the model back for too many extra marks. A vetted version passed against the model it started from. Nothing was promoted, and no radiologist has corrected a case yet.\n\nIf asked: as trained it outlined 227 of 865 lesions under 5 mm against 163 for the model it started from, with 0.77 extra marks per scan against 0.18. Vetted: 211 against 163, a gain of 48, 95% interval over patients +17 to +88, with 0.39 extra marks per scan. The vetting rule was chosen after seeing these 20 patients, so this is a first cycle, not evidence that the curated model is better. Promotion needs a passed gate and a named person.");
  const p = picture(s, "trainer.jpg", { x: M, y: 1.95, w: 6.1, alt: "The trainer on patient BMETS0232, scan 4, started from the nnU-Net BraTS 2024 outline: the model's outline as an editable red layer on the lesion, tools to add and take out, and an active-time clock." });
  text(s, "The trainer: a model's outline, editable, with a clock", { x: M, y: p.y + p.h + 0.08, w: p.w, h: 0.3, fontSize: 16, color: C.muted });
  const x = p.x + p.w + 0.5, w = W - M - x;
  text(s, "The release gate, first cycle", { x, y: 1.95, w, h: 0.34, fontSize: 16, color: C.muted });
  const gate = [["Held back", C.ink, "As trained: too many extra marks"], ["Passes", C.teal, "Vetted, against the model it started from"], ["Held back", C.ink, "Vetted, against the best published model"]];
  gate.forEach(([a, col, b], i) => {
    const y = 2.4 + i * 0.86;
    rule(s, x, y, w);
    text(s, a, { x, y: y + 0.14, w: 1.6, h: 0.6, fontSize: 20, bold: true, color: col });
    text(s, b, { x: x + 1.7, y: y + 0.14, w: w - 1.7, h: 0.64, fontSize: 18, color: C.ink2 });
  });
  rule(s, x, 2.4 + 3 * 0.86, w);
  text(s, "Nothing has been promoted.", { x, y: 5.14, w, h: 0.4, fontSize: 20, bold: true, color: C.ink });
  panel(s, M, 6.2, CW - 1.1, 0.74);
  text(s, "Run once, on stand-in labels: the collection's expert annotations stood in for a reader's corrections. No radiologist has corrected a case.", { x: M + 0.25, y: 6.22, w: CW - 1.6, h: 0.7, fontSize: 16, color: C.ink, valign: "middle" });
}

// ================================================================================================
// 10. What is real
// ================================================================================================
{
  const s = main("Where it stands", "What is real, and what is a stand-in",
    "TIME 4:05 to 4:35\nTo be exact. Real: the public scans and expert annotations, the rules that compute every measurement and sentence, the research model runs, and the one round trip. Stand-ins: expert annotations for the radiologist's read, our own draft reports, and no clinical system connected. On generative AI: in the app, Claude handles text only and never sees an image, and the app was built with an AI coding assistant. Rules first, AI on top.\n\nIf asked: Claude proposes which draft sentence describes which lesion, and turns a registry question into a filter. Rules drop any proposal not backed by the sentence and do all the counting; the reader accepts each link. Without Claude the check still works by lesion label. Functional testing is not clinical validation. The full limits are on backup slide 20.");
  const colW = (CW - 0.5) / 2, x2 = M + colW + 0.5;
  text(s, "Real, and run", { x: M, y: 1.92, w: colW, h: 0.38, fontSize: 20, bold: true, color: C.teal });
  text(s, "Stand-in, and labelled so", { x: x2, y: 1.92, w: colW, h: 0.38, fontSize: 20, bold: true, color: C.ice });
  rows(s, [
    "Public scans and expert annotations: UCSD-BMETS-Longitudinal (TCIA, CC BY 4.0)",
    "Every measurement, flag and added sentence: computed by rules",
    "Research models run on AWS; their outlines are stored",
    "One scan stored on the SIIM hackathon server and read back",
  ], { x: M, y: 2.42, w: colW, rowH: 0.76, fontSize: 18 });
  rows(s, [
    "The radiologist's read: expert annotations stand in. No radiologist has read cases in LesionLedger",
    "The draft reports: written for the demonstration",
    "The learning loop: run once on stand-in labels; nothing promoted",
    "PACS and reporting system: none connected",
  ], { x: x2, y: 2.42, w: colW, rowH: 0.76, fontSize: 18 });
  panel(s, M, 5.62, CW - 1.1, 1.24);
  text(s, [
    { text: "Generative AI.  ", options: { bold: true, color: C.ice } },
    { text: "In the app, Claude handles text only: it proposes sentence-to-lesion links and registry filters; rules check them and the reader accepts. It never sees an image. The app was built with an AI coding assistant (Claude Code).", options: { color: C.ink } },
  ], { x: M + 0.25, y: 5.7, w: CW - 1.6, h: 1.08, fontSize: 16, valign: "middle" });
}

// ================================================================================================
// 11. Close
// ================================================================================================
{
  const s = pres.addSlide({ masterName: "LL_OPEN", sectionTitle: "Main" });
  const p = picture(s, "four_scans.jpg", { x: W - M - 4.5, y: 1.3, w: 4.5, alt: "The same place on four scans of one patient: outlined at 4.7 mm, outlined at 2.5 mm, not outlined, outlined again at 6.1 mm." });
  text(s, "One lesion, four scans, one identity", { x: p.x, y: p.y + p.h + 0.15, w: p.w, h: 0.36, fontSize: 16, color: C.muted, align: "center" });
  const w = p.x - M - 0.6;
  text(s, "LesionLedger", { x: M, y: 0.62, w, h: 0.45, fontSize: 22, bold: true, color: C.ice });
  text(s, "Before you call it new,\nknow its history.", { x: M, y: 1.3, w, h: 1.5, fontSize: 40, bold: true, color: C.ink });
  text(s, "AI in the loop. The radiologist in charge.", { x: M, y: 3.1, w, h: 0.5, fontSize: 24, bold: true, color: C.teal });
  rule(s, M, 4.02, w);
  text(s, "Open it now", { x: M, y: 4.2, w, h: 0.34, fontSize: 16, color: C.muted });
  text(s, [{ text: LINK, options: { hyperlink: { url: LINK, tooltip: "The public copy of LesionLedger" }, color: C.ice, bold: true } }], { x: M, y: 4.58, w, h: 0.5, fontSize: 24 });
  text(s, "The public copy holds no key and cannot send or save.", { x: M, y: 5.16, w, h: 0.4, fontSize: 18, color: C.ink2 });
  text(s, "Research prototype, not a medical device. Data: UCSD-BMETS-Longitudinal, The Cancer Imaging Archive, CC BY 4.0 (Correia de Verdier et al., doi 10.7937/5ejb-9g94).", { x: M, y: 6.2, w: w + 0.3, h: 0.7, fontSize: 16, color: C.muted });
  const n = "TIME 4:35 to 5:00\nBefore you call it new, know its history. AI in the loop, the radiologist in charge. It is live at this address; the public copy holds no key and cannot send or save, so please open it. The next step is the first real reads by radiologists.\n\nIf asked: the public copy runs on AWS with sending, saving and Claude switched off in code. It shows the same public, de-identified scans and the same recorded results as the local copy.";
  s.addNotes(n); words += spoken(n);
}

// ================================================================================================
// Backup
// ================================================================================================
pres.addSection({ title: "Backup" });
{
  const s = pres.addSlide({ masterName: "LL_OPEN", sectionTitle: "Backup" });
  kicker(s, "After the five minutes", C.muted);
  text(s, "Backup, for questions", { x: M, y: 0.86, w: CW, h: 0.8, fontSize: 38, bold: true });
  const list = [["13", "Architecture"], ["14", "DICOM objects, UIDs and tracking"], ["15", "FHIR resources and DICOMweb calls"], ["16", "CDS Hooks sign-off service"], ["17", "Evaluation numbers"], ["18", "Models and the release gate"], ["19", "Data, scale and subgroups"], ["20", "Limits"]];
  const colW = (CW - 0.6) / 2;
  list.forEach(([n, t], i) => {
    const x = M + Math.floor(i / 4) * (colW + 0.6), y = 2.3 + (i % 4) * 0.95;
    rule(s, x, y, colW);
    text(s, n, { x, y: y + 0.24, w: 0.8, h: 0.45, fontSize: 24, bold: true, color: C.ice });
    text(s, t, { x: x + 0.9, y: y + 0.27, w: colW - 0.9, h: 0.45, fontSize: 20, color: C.ink });
  });
  text(s, "In the slide show, type a slide number and press Enter to jump to it.", { x: M, y: 6.5, w: CW, h: 0.36, fontSize: 16, color: C.muted });
  s.addNotes("Backup slides for the two minutes of questions. In the slide show, type the slide number and press Enter to jump: 13 architecture, 14 DICOM, 15 FHIR and DICOMweb, 16 CDS Hooks, 17 evaluation, 18 models and gate, 19 data and subgroups, 20 limits.");
}

// ---- B1 Architecture ---------------------------------------------------------------------------
{
  const s = backup("B1", "Architecture: rules at reading time, models and AI around them",
    "The system architecture, every box mapped to code in docs/ARCHITECTURE.md. Data in and the research models are offline: their outputs are stored files. The application runs rules only; no imaging model runs at reading time. Claude is text only and off when no key is set. Outbound calls (the SIIM hackathon server, Claude, saved corrections) exist on the local copy only; the public copy holds no key. Not in the system: no lesion detection, no database or sign-in, no clinical PACS, viewer, worklist, HL7 v2 feed or reporting system, no hospital data.");
  const p = picture(s, "architecture.png", { x: M, y: 1.5, h: 5.35, alt: "LesionLedger system architecture: data in (UCSD-BMETS-Longitudinal, Python pipeline, precomputed files), research models (AWS SageMaker GPU jobs, stored second readers, scored model batch), application (browser, Next.js server, Claude text only), standards and interoperability (DICOM SEG and SR, FHIR R4 bundle, SIIM hackathon server, independent read-back, stand-in reporting system), learning loop (trainer corrections, training cycle, release gate, model registry) and hosting (local workstation copy, public copy on AWS with no key)." });
  const x = p.x + p.w + 0.35, w = W - M - x;
  rows(s, [
    [{ text: "Solid blue", options: { bold: true, color: C.ice } }, { text: "\na live call at run time", options: { color: C.ink2 } }],
    [{ text: "Dashed grey", options: { bold: true, color: C.ice } }, { text: "\noffline, or files made ahead of time", options: { color: C.ink2 } }],
    [{ text: "NO KEY", options: { bold: true, color: C.ice } }, { text: "\nthe public copy cannot send or save", options: { color: C.ink2 } }],
    [{ text: "Reading time", options: { bold: true, color: C.ice } }, { text: "\nrules only; no imaging model runs", options: { color: C.ink2 } }],
  ], { x, y: 1.5, w, rowH: 1.2, fontSize: 14 });
}

// ---- B2 DICOM ----------------------------------------------------------------------------------
{
  const s = backup("B2", "DICOM: object types, UID references, tracking",
    "Three object types per scan, written with highdicom. The SEG and SR carry the expert annotation; the reader's calls travel in the FHIR findings. The segment's Tracking UID (0062,0021) and the report's Tracking Unique Identifier (DCM 112040) are the same value and stay the same for a lesion on every scan, so any system can rebuild a lesion's history from the files alone; a second script and DCMTK did. Each measurement group is highdicom's VolumetricROIMeasurementsAndQualitativeEvaluations (TID 1411) inside TID 1500.\n\nIf asked about reversibility or Original Attributes: no source object is modified. The MR images are conversions of the collection's NIfTI files and are marked DERIVED\\SECONDARY; SEG and SR are new objects that reference them. Acquisition settings are not in the source and are left empty; there are no dates, and the scan's position is in Clinical Trial Time Point ID. A scan with no annotated lesion gets images only. No PACS or viewer has loaded these files.");
  const cw = (CW - 0.5) / 3, y = 1.5, h = 4.45;
  const cards = [
    ["Three object types per scan", [
      "MR Image Storage: contrast T1, one file per axial image. Marked DERIVED\\SECONDARY and \"converted from NIfTI\"; no dates.",
      "Segmentation Storage (1.2.840.10008.5.1.4.1.1.66.4): BINARY, one segment per tracked lesion. SNOMED CT category Morphologically Abnormal Structure, type Neoplasm, Secondary. Algorithm type SEMIAUTOMATIC, named as the collection describes its annotation.",
      "Comprehensive 3D SR (1.2.840.10008.5.1.4.1.1.88.34), TID 1500: one volumetric ROI measurement group per lesion. Written as not final and not verified.",
    ]],
    ["UID references", [
      "The SEG names every source image: 219 of 219 were on the archive.",
      "The SR names the SEG as its evidence. Each measurement group points to its segment number and to the source series.",
      "One Frame of Reference UID per patient: the collection's authors registered every scan to the first.",
      "UIDs are derived from the patient, scan and lesion, so a rebuild gives the same ones.",
    ]],
    ["One identity per lesion", [
      "Tracking UID (0062,0021) in the SEG and Tracking Unique Identifier (DCM 112040) in the SR hold the same value, on every scan the lesion appears on.",
      "Tracking Identifier (DCM 112039): the ledger's label, for example L17.",
      "Measurements: Long axis (SCT 103339001, mm) and Volume (cm3), UCUM units. Finding site: Brain, with laterality.",
      "Codes come from the pydicom and highdicom code dictionaries, not typed by hand.",
    ]],
  ];
  cards.forEach(([head, paras], i) => {
    const x = M + i * (cw + 0.25);
    panel(s, x, y, cw, h);
    text(s, head, { x: x + 0.2, y: y + 0.18, w: cw - 0.4, h: 0.34, fontSize: 16, bold: true, color: C.ice });
    text(s, paras.map((t, k) => ({ text: t, options: { breakLine: k < paras.length - 1, paraSpaceAfter: 7 } })), { x: x + 0.2, y: y + 0.62, w: cw - 0.4, h: h - 0.75, fontSize: 12.5, color: C.ink2 });
  });
  text(s, [
    { text: "Read back from the files alone, five patients:  ", options: { bold: true, color: C.ink } },
    { text: "116 of 116 measurements equal to the ledger · 58 of 58 lesion entries joined across scans by tracking UID alone · 58 of 58 again with DCMTK 3.7.1 dsrdump · 59,964 of 59,964 segmentation voxels.", options: { color: C.ink2 } },
  ], { x: M, y: 6.1, w: CW - 1.1, h: 0.7, fontSize: 13 });
}

// ---- B3 FHIR and DICOMweb ----------------------------------------------------------------------
{
  const s = backup("B3", "FHIR R4 resources and DICOMweb calls",
    "The FHIR bundle is an R4 transaction of five resource types, create-only. It carries the findings the reader accepted; each Observation is tied to the DICOM objects by the lesion's tracking UID, and Provenance keeps the outline's source, the software and the reader apart. Statuses are preliminary; nothing is final. The bundle was read back twice: by a separate Python program from the bundle alone, and from the hackathon's HAPI FHIR server by tracking UID, equal value by value (label, tracking identifier, status, long axis, volume, body site, patient, study).\n\nIf asked why the panel shows two Observations for L17: the scan was sent twice on 1 Dec (21:50 and 22:57) and findings are created per send; only the Patient uses a conditional create. A production system would make the finding's create conditional on the tracking UID. The DICOMweb table is the server's own answers on 1 Dec 2026 at 22:57 CT for BMETS0105 scan 2.");
  text(s, "FHIR R4 transaction bundle: the findings the reader accepted", { x: M, y: 1.45, w: 6.6, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  table(s, ["Resource", "What it carries"], [
    ["Patient", "The collection's own identifier. Conditional create (ifNoneExist), so a second send does not duplicate the patient."],
    ["ImagingStudy", "Study Instance UID as a urn:dicom:uid identifier. Three series: MR (219 instances), SEG and SR, each with its SOP class."],
    ["Observation", "One per accepted finding. Identifiers: the DICOM Tracking UID (DCM 112040) and the label (DCM 112039). Code SCT 14799000. Components: long axis (SCT 103339001, mm) and volume (SCT 118565006, mL), UCUM. Status preliminary. The reader's two calls are in its notes."],
    ["Provenance", "Three agents kept apart: author (the outline's source), assembler (LesionLedger), verifier (the reader). Entities: the SR and the SEG, by instance UID."],
    ["DiagnosticReport", "LOINC 24590-2, MR Brain. Preliminary. Written only when the draft accounts for every change."],
  ], { x: M, y: 1.8, w: 6.6, colW: [1.55, 5.05], fontSize: 11.5 });
  const x = M + 6.6 + 0.35, w = W - M - x;
  text(s, "DICOMweb, SIIM hackathon server, 1 Dec 2026", { x, y: 1.45, w, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  table(s, ["Service", "Request", "Answer"], [
    ["QIDO-RS", "Studies of the patient, then the series", "200. 1 study: MR 219, SEG 1, SR 1"],
    ["WADO-RS", "The MR series", "200. 219 files, 219 of 219 byte-identical"],
    ["STOW-RS", "POST /studies (SEG and SR)", "200. Stored 2, refused 0"],
    ["FHIR", "POST /fhir-r4 (transaction)", "200. Accepted"],
    ["QIDO-RS, WADO-RS", "Instances, metadata and files of the SEG and SR", "200. All four checks held"],
  ], { x, y: 1.8, w, colW: [1.25, 2.0, w - 3.25], fontSize: 11.5 });
  text(s, "An Orthanc archive and HAPI FHIR Server 8.12.0 behind an API key. At most four requests in flight; Retry-After honoured. Sent only when a person presses Send. Two sends that evening left two Observations for L17: findings are created per send. The archive deletes uploads every night.", { x: M, y: 5.75, w: CW - 1.1, h: 0.8, fontSize: 13, color: C.ink2 });
}

// ---- B4 CDS Hooks ------------------------------------------------------------------------------
{
  const s = backup("B4", "The sign-off check as a CDS Hooks 2.0 service",
    "The same rules as the reading screen, offered to a reporting system as an HL7 CDS Hooks 2.0 service. Discovery at /cds-services, the service at /cds-services/lesionledger-signoff, on a report-sign hook. There is no published HL7 hook for signing a radiology report, so this hook is our own definition; a vendor would agree the context with us, as the CDS Hooks process expects for a new hook. The reporting system sends the two Study Instance UIDs and the draft; it gets a card for each change the draft leaves out, critical when the draft says no new lesions, each with a link that opens LesionLedger on those scans and that lesion. Rules only: no model, no network, nothing stored, and it never calls a lesion new.\n\nIf asked about FHIRcast: it is not implemented; context arrives in the hook call. The caller on this screen is a stand-in page in the app. No real reporting system is connected.");
  const p = picture(s, "cds_card.png", { y: 1.5, w: 10.2, center: W / 2, alt: "The Standards page's stand-in for a reporting system. Left: the draft 'Continued decrease of the treated left lesion. No new lesions.' with the two Study Instance UIDs and a Sign report button. Right: the card returned by the service, marked Critical: 'Draft says no new lesions; L1 was outlined again after a gap (6.1 mm)', with the cautions and a link 'Open L1 in LesionLedger'." });
  const facts = [["The service", "HL7 CDS Hooks 2.0. Discovery at /cds-services; the service at /cds-services/lesionledger-signoff."], ["The hook", "report-sign, our own definition: no published HL7 hook covers signing a radiology report. In: two Study Instance UIDs and the draft."], ["The answer", "One card per change the draft leaves out, with a link to that lesion. Rules only. It stores nothing and never calls a lesion new."]];
  const cw = (CW - 0.5) / 3;
  facts.forEach(([a, b], i) => {
    const x = M + i * (cw + 0.25), y = p.y + p.h + 0.2;
    rule(s, x, y, cw);
    text(s, a, { x, y: y + 0.08, w: cw, h: 0.3, fontSize: 14, bold: true, color: C.ice });
    text(s, b, { x, y: y + 0.4, w: cw, h: 0.75, fontSize: 12.5, color: C.ink2 });
  });
  text(s, "The caller on screen is a stand-in page in the app. No real reporting system is connected. FHIRcast is not implemented.", { x: M, y: 6.72, w: CW - 1.2, h: 0.3, fontSize: 12, color: C.muted });
}

// ---- B5 Evaluation -----------------------------------------------------------------------------
{
  const s = backup("B5", "Evaluation: functional checks, not clinical validation",
    "Functional checks of the software on public, de-identified research data. None of this is clinical validation: no radiologist has read in LesionLedger. Left: the sign-off check alone, on reports written by fixed templates so the right answer is known; the templates were fixed before any result was seen. The failures are limits of the rule on free text with no lesion label; the app's answer is the sentence link, which this evaluation does not cover, so no figure is claimed for it. Right: the same matching rule at 1 to 5 mm over all 300 patients. The historical-match count hardly moves with the distance; ambiguous matches rise with it. These counts do not say which distance is right: that needs a radiologist's judgement of the matches, which has not been made. Every number is regenerated by a script: npm run evaluate, and scripts/match_sensitivity.py.");
  text(s, "The sign-off check, on reports with known content", { x: M, y: 1.45, w: 5.6, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  table(s, ["Case", "Cases", "Result"], [
    ["A problem was planted; the check should raise that lesion", "111", "raised 88, missed 23"],
    ["Nothing was wrong; the check should stay quiet", "112", "quiet 104, false alerts 8"],
    ["Pairs with no flagged lesion", "6", "false alerts 0"],
  ], { x: M, y: 1.8, w: 5.6, colW: [2.95, 0.75, 1.9], fontSize: 12 });
  text(s, [
    { text: "Where it fails: free text with no lesion label.", options: { bold: true, color: C.ink, breakLine: true, paraSpaceAfter: 5 } },
    { text: "The wrong side, in the reader's own words: 0 of 15 raised.", options: { breakLine: true, paraSpaceAfter: 5 } },
    { text: "One lesion left out while another of its kind is described, own words: 0 of 8 raised.", options: { breakLine: true, paraSpaceAfter: 5 } },
    { text: "An uncertain finding in the reader's own words: 8 false alerts in 16.", options: { breakLine: true, paraSpaceAfter: 5 } },
    { text: "One defect found and fixed by this evaluation: the first run raised 63 of 111, with 9 false alerts.", options: {} },
  ], { x: M, y: 3.95, w: 5.6, h: 1.95, fontSize: 13, color: C.ink2 });
  const x = M + 5.6 + 0.35, w = W - M - x;
  text(s, "Lesion matching at 1 to 5 mm, all 300 patients", { x, y: 1.45, w, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  const hi = { bold: true, color: C.ink };
  table(s, ["Link distance", "Lesions", "Historical", "Ambiguous"], [
    ["1 mm", "6,243", "162 of 1,284 (12.6%)", "528 of 4,839 (10.9%)"],
    ["2 mm", "6,047", "160 of 1,244 (12.9%)", "600 of 4,771 (12.6%)"],
    [{ text: "3 mm (the app)", options: hi }, { text: "5,911", options: hi }, { text: "153 of 1,211 (12.6%)", options: hi }, { text: "670 of 4,735 (14.1%)", options: hi }],
    ["4 mm", "5,787", "151 of 1,174 (12.9%)", "757 of 4,694 (16.1%)"],
    ["5 mm", "5,681", "144 of 1,147 (12.6%)", "810 of 4,633 (17.5%)"],
  ], { x, y: 1.8, w, colW: [1.5, 0.85, 1.9, w - 4.25], fontSize: 11.5 });
  text(s, "Historical match: outlined on a third or later scan, nothing joined on the scan just before, a joined outline on an older scan. Ambiguous match: a split, a merge, or several parts.", { x, y: 4.6, w, h: 1.0, fontSize: 13, color: C.ink2 });
  text(s, "Limits: five hand-picked patients, 16 flagged lesions, reports from templates we wrote. The matching rule has not been checked against a radiologist. No radiologist has read in LesionLedger.", { x: M, y: 6.1, w: CW - 1.1, h: 0.7, fontSize: 13, color: C.ink });
}

// ---- B6 Models and gate ------------------------------------------------------------------------
{
  const s = backup("B6", "Research models and the release gate",
    "All model figures are agreement with one expert team's annotation, not accuracy. Top left: the two models shown in the app, on the 20 scans of the five hand-picked demo patients; they differ on 18 of 58 lesions and neither outlined 17. Bottom left: the batch, five research models in six rows on 74 scans of 20 patients chosen by a written rule, on the hard calls: a focus of 2 to under 5 mm with no expert outline within 3 mm on the scan before. The best model outlined about half; the intervals of the top four overlap, so no ranking among them is supported. The BraTS 2025 winner was very likely trained on these patients and is labelled not independent. Right: the release gate re-run from stored outputs. The reader is a stand-in: the collection's expert annotation used as if it were one reader's corrections. The vetting rule was chosen after seeing these 20 patients, and one patient is frozen as a test, so this is a first cycle, not evidence that the curated model is better. Nothing has been promoted.\n\nIf asked whether the models have seen this data: AURORA was trained on pre-operative scans from Munich and Zurich; the nnU-Net's card says BraTS 2024, which had no UCSD data. The expert annotation began as an nnU-Net first pass, which may favour that family. Both were trained on untreated patients.");
  const lw = 5.75;
  text(s, "Shown in the app: 20 scans, five hand-picked patients", { x: M, y: 1.45, w: lw, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  table(s, ["Expert-annotated lesions the model outlined too", "AURORA", "nnU-Net BraTS 2024"], [
    ["10 mm or more", "15 of 16", "16 of 16"],
    ["5 to under 10 mm", "9 of 19", "14 of 19"],
    ["Under 5 mm", "0 of 23", "10 of 23"],
    ["Marks the expert did not make", "6", "4"],
  ], { x: M, y: 1.8, w: lw, colW: [3.05, 1.1, 1.6], fontSize: 11.5, rowH: 0.3 });
  text(s, "Batch of 74 scans: hard calls, 2 to under 5 mm", { x: M, y: 3.72, w: lw, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  table(s, ["Model", "Outlined", "Share (95% interval over patients)"], [
    ["QTIM Brain-Mets-Seg", "79 of 160", "49% (23 to 67)"],
    ["BraTS-METS 2023 winner", "61 of 160", "38% (17 to 58)"],
    ["BraTS-METS 2025 winner (not independent)", "55 of 160", "34% (19 to 55)"],
    ["nnU-Net BraTS 2024", "45 of 160", "28% (15 to 47)"],
    ["AURORA, three sequences", "6 of 160", "4% (0 to 6)"],
    ["AURORA, contrast T1 only", "2 of 160", "1% (0 to 3)"],
  ], { x: M, y: 4.07, w: lw, colW: [2.95, 1.0, 1.8], fontSize: 11.5, rowH: 0.3 });
  const x = M + lw + 0.4, w = W - M - x;
  text(s, "The release gate, first cycle: lesions under 5 mm", { x, y: 1.45, w, h: 0.3, fontSize: 14, bold: true, color: C.ice });
  const pass = { bold: true, color: C.teal }, held = { bold: true, color: C.ink };
  table(s, ["Candidate, against", "Gate", "Why"], [
    ["Curated, as trained, against nnU-Net BraTS 2024", { text: "Held back", options: held }, "227 of 865 against 163, but 0.77 extra marks per scan against 0.18"],
    ["Curated, as trained, against QTIM", { text: "Held back", options: held }, "Fewer small lesions: 227 of 865 against 285"],
    ["Curated, vetted, against nnU-Net BraTS 2024", { text: "Passes", options: pass }, "211 of 865 against 163: +48, interval +17 to +88; extra marks 0.39 per scan"],
    ["Curated, vetted, against QTIM", { text: "Held back", options: held }, "74 fewer, interval -158 to -8: worse, beyond chance"],
    ["Six-expert mixture, against QTIM", { text: "Held back", options: held }, "284 of 865 against 285: within chance"],
  ], { x, y: 1.8, w, colW: [2.15, 1.15, w - 3.3], fontSize: 11.5 });
  text(s, "Agreement with one expert team's annotation, not accuracy. The batch is 20 patients chosen by a written rule. The gate's reader is a stand-in: the collection's expert annotation. The vetting rule was chosen after seeing these 20 patients. Nothing has been promoted.", { x, y: 5.3, w, h: 1.2, fontSize: 13, color: C.ink });
}

// ---- B7 Data, scale, subgroups -----------------------------------------------------------------
{
  const s = backup("B7", "Data, scale and subgroups: what is and is not known",
    "The data is one public collection: UCSD-BMETS-Longitudinal on The Cancer Imaging Archive, CC BY 4.0, de-identified, citation Correia de Verdier et al. No patient data from any hospital is used. What we know about its make-up comes from its own tables. What we have not done: no result is broken down by primary cancer, sex, age or scanner, so nothing is claimed about performance across subgroups. The registry is skewed: a few patients hold most of the lesions, so we quote patient figures beside lesion figures, and the model batch quotes intervals that resample patients. On scale: the app reads precomputed files; the pipeline over all 300 patients ran in minutes on one computer; nothing has been tried at hospital scale or on a second collection.");
  const colW = (CW - 0.5) / 2, x2 = M + colW + 0.5;
  text(s, "Known, from the collection's tables and our scripts", { x: M, y: 1.45, w: colW, h: 0.32, fontSize: 15, bold: true, color: C.teal });
  text(s, "Not known, and not claimed", { x: x2, y: 1.45, w: colW, h: 0.32, fontSize: 15, bold: true, color: C.ice });
  rows(s, [
    "300 adults with brain metastases, 1,065 MRI scans, 2016 to 2023. Public, de-identified, CC BY 4.0.",
    "Primary: lung 113 (+1 GI and lung), breast 78, other 34, melanoma 27, GI 22, renal 17, prostate 7; not recorded for 1.",
    "Scanner: 3 T on 635 scans, 1.5 T on 430. 295 of 765 consecutive pairs change field strength; the ledger shows it as a caution.",
    "Annotation: an nnU-Net first pass corrected by hand, approved by a board-certified neuroradiologist.",
    "Skew: 27 patients with more than 50 lesions hold 3,523 of the 5,911; the median patient has 5. 3,485 never reach 5 mm.",
    "Scale so far: the registry of all 300 patients is built from the annotation files in 20 minutes; the app reads precomputed files.",
  ], { x: M, y: 1.9, w: colW, rowH: 0.76, fontSize: 13, color: C.ink2 });
  rows(s, [
    "No subgroup analysis: no result is broken down by primary cancer, sex, age or scanner.",
    "One collection from one group, adults only. The ledger has been built on no other collection.",
    "Model figures: agreement with one expert team's annotation, on 5 hand-picked and 20 rule-chosen patients.",
    "The two models in the app were trained on untreated patients; most of this collection is treated.",
    "The 3 mm matching rule has not been checked against a radiologist.",
    "No radiologist has read cases in LesionLedger, and no reader has taken the built-in study.",
  ], { x: x2, y: 1.9, w: colW, rowH: 0.76, fontSize: 13, color: C.ink2 });
}

// ---- B8 Limits ---------------------------------------------------------------------------------
{
  const s = backup("B8", "Limits",
    "The full list of limits from the README, in the same order. The short form: a research prototype, not a medical device; the lesion ledger is built from expert annotations and the software does not detect lesions; the models are research models; no radiologist has read or corrected a case in LesionLedger; functional testing is not clinical validation. What would come next: the first real corrections from radiologists in the trainer, the matching rule checked against two radiologists, and the files loaded into a PACS.");
  const colW = (CW - 0.5) / 2, x2 = M + colW + 0.5;
  const left = [
    "It does not find lesions. The ledger is built from the collection's expert annotations.",
    "The draft reports are written for demonstration. The collection has no reports.",
    "It is not a medical device. Nothing here is for diagnosis or treatment.",
    "The response summary is the imaging part of RANO-BM only.",
    "No hospital system has loaded its files. Two toolkits read them back; one scan made a verified round trip on the SIIM hackathon server.",
  ];
  const right = [
    "A small focus is not settled here: T1 before and after contrast and FLAIR, no diffusion or susceptibility images.",
    "It does not know which lesions were treated. Regrowth after radiation can be recurrence or treatment effect; the app does not choose.",
    "Claude translates words. It never measures, counts, reads images or writes report text.",
    "Lesion matching is a rule, overlap within a few millimetres, not checked against a radiologist.",
    "No radiologist has corrected a case yet. The learning loop ran once, on expert annotations standing in.",
  ];
  rows(s, left, { x: M, y: 1.5, w: colW, rowH: 0.97, fontSize: 15, color: C.ink });
  rows(s, right, { x: x2, y: 1.5, w: colW, rowH: 0.97, fontSize: 15, color: C.ink });
  text(s, "Research prototype on public, de-identified data. Functional testing is not clinical validation.", { x: M, y: 6.5, w: CW - 1.1, h: 0.36, fontSize: 15, bold: true, color: C.ice });
}

pres.writeFile({ fileName: OUT }).then(async () => {
  // The deck's own colours also go into the theme, so PowerPoint's palette offers them. Optional:
  // every colour on the slides is written as a value, so the deck is right without this step.
  try {
    const skill = process.env.PPTX_SKILL_DIR;
    if (skill) {
      const { applyTheme } = require(path.join(skill, "scripts", "apply_theme.js"));
      await applyTheme(OUT, { name: "LesionLedger", colors: { dk1: C.bg, lt1: C.ink, dk2: C.panel, lt2: C.ink2, accent1: C.ice, accent2: C.coral, accent3: C.teal, accent4: C.muted, accent5: C.edge, accent6: C.panel2, hlink: C.ice, folHlink: C.ice } });
      console.log("theme colours written");
    }
  } catch (e) { console.log("theme colours not written:", e.message); }
  console.log(`wrote ${OUT}`);
  console.log(`spoken words on the main slides: ${words} (about ${(words / 145).toFixed(1)} min at 145 words a minute)`);
});
