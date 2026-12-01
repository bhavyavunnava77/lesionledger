"""Draws the one-page architecture overview: docs/architecture.svg and docs/architecture.png.

The companion drawing with the design rules is scripts/architecture.py (architecture-detail).
Solid = built and tested. Dashed = planned, has not run. The screenshot inside it is a real
screen of the app. Icons are simple drawings of our own, not any vendor's logo.

  python3 scripts/architecture_overview.py
"""
import base64
import subprocess
import tempfile
from html import escape
from pathlib import Path

VIPS = "/opt/homebrew/bin/vips"
W, H = 1840, 1074
INK, MUTED, LINE = "#172033", "#55607a", "#cfd6e4"
FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif"
DATA = ("#f1f5fb", "#bccbe6", "#2d5aa8")
BUILD = ("#f1effc", "#c3bdf0", "#4a3fb8")
AWS = ("#fff8ec", "#f0a04a", "#a85a00")
APP = ("#eaf7f3", "#9fd6c8", "#0d6b57")
OUT = ("#fdf1ea", "#f0bfa2", "#b0481a")
GREEN, ORANGE, PURPLE, TEAL = "#3f8f2f", "#e8730c", "#7b4be0", "#0e9384"

out = []
add = out.append


def text(x, y, s, size=13, weight=400, fill=INK, anchor="start"):
    add(f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{escape(s)}</text>')


def wrap(s, size, width):
    per = max(6, int(width / (size * 0.47)))
    lines, cur = [], ""
    for word in s.split():
        if len(cur) + len(word) + (1 if cur else 0) > per:
            lines.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}" if cur else word
    return lines + ([cur] if cur else [])


def para(x, y, s, width, size=12.5, fill=MUTED, lead=1.34, weight=400, anchor="start"):
    lines = wrap(s, size, width)
    for i, line in enumerate(lines):
        text(x, y + i * size * lead, line, size, weight, fill, anchor)
    return y + len(lines) * size * lead


def box(x, y, w, h, fill="#ffffff", stroke=LINE, dashed=False, r=12, sw=1.4):
    dash = ' stroke-dasharray="7 5"' if dashed else ""
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash}/>')


def panel(x, y, w, h, c, n, title, sub=None, dashed=False):
    box(x, y, w, h, c[0], c[1], dashed, r=16, sw=1.8)
    add(f'<circle cx="{x + 26}" cy="{y + 28}" r="13" fill="{c[2]}"/>')
    text(x + 26, y + 33, str(n), 14, 700, "#ffffff", "middle")
    text(x + 48, y + 33, title, 16, 700, c[2])
    if sub:
        text(x + 48, y + 51, sub, 12.5, 400, c[2])


# Simple glyphs on a 24 grid, drawn with strokes.
GLYPH = {
    "bucket": "M5 7c0-1.4 3.1-2.5 7-2.5s7 1.1 7 2.5-3.1 2.5-7 2.5S5 8.4 5 7zM5 7l1.8 11c.2 1.2 2.4 2 5.2 2s5-.8 5.2-2L19 7",
    "cube": "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
    "net": "M6 7l6 4 6-4M12 11v6M6 7a1.6 1.6 0 1 0 .01 0M18 7a1.6 1.6 0 1 0 .01 0M12 17a1.6 1.6 0 1 0 .01 0M12 11a1.6 1.6 0 1 0 .01 0",
    "chip": "M8 8h8v8H8zM10 5v3M14 5v3M10 16v3M14 16v3M5 10h3M5 14h3M16 10h3M16 14h3",
    "hex": "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 8l4 2.2v4.4L12 17l-4-2.4v-4.4z",
    "stack": "M12 4l7 3.5-7 3.5-7-3.5zM5 12l7 3.5 7-3.5M5 16l7 3.5 7-3.5",
    "globe": "M12 3a9 9 0 1 0 .01 0M3 12h18M12 3c3 2.5 3 15.5 0 18M12 3c-3 2.5-3 15.5 0 18",
    "lock": "M7 11h10v9H7zM9 11V8a3 3 0 0 1 6 0v3",
    "db": "M5 6c0-1.4 3.1-2.5 7-2.5s7 1.1 7 2.5-3.1 2.5-7 2.5S5 7.4 5 6zM5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5",
    "doc": "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
    "gear": "M12 8.5a3.5 3.5 0 1 0 .01 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1",
    "check": "M12 3a9 9 0 1 0 .01 0M8 12.5l3 3 5-6",
    "id": "M4 6h16v12H4zM8 10.5a1.6 1.6 0 1 0 .01 0M6.5 15c.6-1.6 3.4-1.6 4 0M13 10h5M13 14h5",
    "list": "M5 4h14v16H5zM8 9h8M8 12.5h8M8 16h5",
    "code": "M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12",
    "braces": "M9 4c-2 0-2 1.5-2 3v2c0 1.5-1 2-2 3 1 1 2 1.500 2 3v2c0 1.500 0 3 2 3M15 4c2 0 2 1.500 2 3v2c0 1.500 1 2 2 3-1 1-2 1.500-2 3v2c0 1.500 0 3-2 3",
    "grid": "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    "archive": "M4 5h16v4H4zM5.500 9v10h13V9M10 13h4",
}


def glyph(name, x, y, size, colour, sw=1.7):
    k = size / 24
    add(f'<path d="{GLYPH[name]}" transform="translate({x} {y}) scale({k})" fill="none" stroke="{colour}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"/>')


def tile(name, x, y, size, colour):
    add(f'<rect x="{x}" y="{y}" width="{size}" height="{size}" rx="{size * 0.16}" fill="{colour}"/>')
    glyph(name, x + size * 0.17, y + size * 0.17, size * 0.66, "#ffffff", 1.6)


def arrow(x1, y1, x2, y2, colour=MUTED, dashed=False, both=False):
    dash = ' stroke-dasharray="6 5"' if dashed else ""
    start = ' marker-start="url(#head)"' if both else ""
    add(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{colour}" stroke-width="2"{dash}{start} marker-end="url(#head)"/>')


def item(x, y, icon, c, title, body, width, title_size=13.5):
    glyph(icon, x, y - 4, 30, c[2])
    text(x + 42, y + 8, title, title_size, 700)
    return para(x + 42, y + 26, body, width)


def ticks(x, y, lines, width, size=12.5, gap=8, colour=GREEN):
    for line in lines:
        add(f'<path d="M{x} {y - 5}l4 4 7-8" fill="none" stroke="{colour}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>')
        y = para(x + 20, y, line, width - 20, size, INK) + gap
    return y


add(f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 {W} {H}" width="{W}" height="{H}">')
add(f'<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{MUTED}"/></marker></defs>')
add(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')

# ---- Header: the app's own mark (two scans, and the one dot that does not line up)
add('<g transform="translate(22 18) scale(2.9)"><circle cx="9.5" cy="12" r="6.8" fill="none" stroke="#3b63c4" stroke-width="1.6" opacity="0.5"/><circle cx="14.5" cy="12" r="6.8" fill="none" stroke="#3b63c4" stroke-width="1.6"/><circle cx="17.4" cy="9.2" r="2" fill="#ff6b57"/></g>')
text(106, 54, "LesionLedger: technical architecture", 34, 700)
text(107, 84, "Every brain metastasis gets an identity that follows the patient, from scan to scan and into standard files.", 17, 400, MUTED)
box(1250, 34, 44, 24, "#ffffff", MUTED, r=7)
text(1304, 51, "Built and tested", 14.5, 400, MUTED)
box(1470, 34, 44, 24, "#ffffff", AWS[1], True, r=7)
text(1524, 51, "Planned, has not run yet", 14.5, 400, MUTED)

Y0, PH = 134, 560

# ---- 1 Data sources
panel(18, Y0, 206, PH, DATA, 1, "Data sources")
box(30, Y0 + 56, 182, 152)
glyph("archive", 42, Y0 + 70, 30, DATA[2])
text(82, Y0 + 92, "TCIA", 19, 700)
para(44, Y0 + 124, "UCSD-BMETS-Longitudinal: 300 patients, 1,065 MRI scans, expert outlines, clinical table.", 156)
item(34, Y0 + 268, "db", DATA, "Brain-Mets-Lung-", "MRI-Path-Segs: resected lesions with their H&E slides.", 128, 12.5)
item(34, Y0 + 392, "doc", DATA, "MRI series used", "T1 before contrast, T1 with contrast, FLAIR.", 128, 12.5)
para(34, Y0 + 500, "Public, CC BY 4.0, de-identified. No hospital data.", 176, 12)

# ---- 2 Build pipeline
panel(238, Y0, 232, PH, BUILD, 2, "Build pipeline", "(Python, offline)")
rows = [
    ("id", "Lesion identity", "Split, measure, match across scans (3 mm rule)."),
    ("list", "Cohort registry", "5,911 lesions, 10,799 measurements."),
    ("gear", "Standards export", "DICOM MR, SEG, SR. One tracking UID per lesion."),
    ("check", "Read-back check", "Two toolkits rebuild the histories: 116 of 116."),
    ("cube", "Model slot", "Model mask against expert outline, per lesion."),
]
for i, (icon, title, body) in enumerate(rows):
    y = Y0 + 84 + i * 94
    item(252, y, icon, BUILD, title, body, 158)
    if i < len(rows) - 1:
        add(f'<line x1="252" y1="{y + 70}" x2="456" y2="{y + 70}" stroke="{BUILD[1]}" stroke-width="1"/>')

# ---- 3 Model platform on AWS (planned)
panel(484, Y0, 546, PH, AWS, 3, "Model platform on AWS")
text(726, Y0 + 33, "two models have run; the app reads it live", 13, 700, AWS[2])
box(498, Y0 + 12, 0, 0)
tiles = [
    ("bucket", GREEN, "Amazon S3", "Scans in, outlines out, readers' corrections kept", True),
    ("net", TEAL, "Amazon SageMaker AI", "GPU jobs ran two published models, and one smoke test of the training job.", True),
    ("cube", ORANGE, "Amazon ECR", "Planned: for models that ship as a container", False),
    ("chip", ORANGE, "Amazon EC2", "Planned: needs a GPU allowance the account lacks", False),
]
for i, (icon, colour, name, body, ran) in enumerate(tiles):
    cx = 484 + 74 + i * 133
    if not ran:
        add('<g opacity="0.42">')
    tile(icon, cx - 38, Y0 + 84, 76, colour)
    if not ran:
        add("</g>")
    if i < 3:
        arrow(cx + 46, Y0 + 122, cx + 87, Y0 + 122, AWS[1] if i == 0 else LINE, dashed=i > 0)
    for j, line in enumerate(wrap(name, 13.5, 150)):
        text(cx, Y0 + 184 + j * 17, line, 13.5, 700, INK, "middle")
    nl = len(wrap(name, 13.5, 150))
    para(cx, Y0 + 186 + nl * 17, body, 116, 12, MUTED, anchor="middle")
box(508, Y0 + 278, 498, 124, "#ffffff", AWS[1], False)
glyph("cube", 524, Y0 + 290, 28, AWS[2])
text(562, Y0 + 310, "Models, each in its own container", 14.5, 700)
for cx, cw, label, dashed in [(524, 112, "AURORA: ran", False), (646, 186, "nnU-Net BraTS 2024: ran", False), (842, 148, "QTIM: not run", True)]:
    box(cx, Y0 + 328, cw, 38, "#f3effd", "#c3bdf0", dashed, r=10)
    text(cx + cw / 2, Y0 + 352, label, 13, 700, INK if not dashed else MUTED, "middle")
text(524, Y0 + 390, "Published research models, each recorded by name, version and run date.", 12, 400, MUTED)
# The feedback loop: the reader's record is built; curation and the next version are not.
FY = Y0 + 424
text(508, FY - 6, "Feedback loop", 13, 700, AWS[2])
# Four stages, right to left: what a reader corrects becomes a label only through curation,
# and a trained candidate reaches the app only through the gate.
stages = [(508, 116, "Gate", "tested; cannot tell yet", False), (632, 118, "Training job", "one smoke test run", False), (758, 118, "Curation", "tested; no reader data", False), (884, 122, "Reader feedback", "trainer saves to S3", False)]
for x0, w0, title, sub, dashed in stages:
    box(x0, FY, w0, 56, "#ffffff", AWS[1] if dashed else APP[1], dashed, r=10)
    text(x0 + w0 / 2, FY + 24, title, 12.5, 700, INK, "middle")
    text(x0 + w0 / 2, FY + 42, sub, 10.5, 400, MUTED if dashed else APP[2], "middle")
arrow(882, FY + 28, 878, FY + 28, APP[2])
arrow(756, FY + 28, 752, FY + 28, APP[2])
arrow(630, FY + 28, 626, FY + 28, APP[2])
arrow(614, FY - 2, 614, Y0 + 405, AWS[1], dashed=True)
para(508, FY + 76, "Code for every stage is in retrain/. The loop has run end to end once, as a smoke test on expert outlines: it proves the code works and is not a model for use. No reader has corrected a case yet, so no model for use has been trained.", 498, 12)

# ---- 4 Application
panel(1044, Y0, 424, PH, APP, 4, "Application (web)")
for i, label in enumerate(["Next.js 16", "React 19", "TypeScript"]):
    box(1060 + i * 132, Y0 + 52, 124, 32, "#ffffff", APP[1], r=9)
    text(1060 + i * 132 + 62, Y0 + 73, label, 13, 700, INK, "middle")
with tempfile.TemporaryDirectory() as tmp:
    shot = Path(tmp) / "shot.jpg"
    subprocess.run([VIPS, "thumbnail", "docs/workstation-new-lesion.png", f"{shot}[Q=86]", "900"], check=True)
    b64 = base64.b64encode(shot.read_bytes()).decode()
add(f'<rect x="1058" y="{Y0 + 96}" width="396" height="251" rx="10" fill="#0b0f18"/>')
add(f'<image x="1061" y="{Y0 + 99}" width="390" height="244" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/jpeg;base64,{b64}"/>')
text(1060, Y0 + 364, "A real screen: prior and current scan, the ledger, the draft check.", 11.5, 400, MUTED)
box(1058, Y0 + 376, 192, 170, "#ffffff", APP[1])
glyph("code", 1070, Y0 + 386, 26, OUT[2])
text(1104, Y0 + 405, "Claude, through the API", 12.5, 700)
para(1070, Y0 + 430, "Proposes which of the reader's sentences describes which lesion. Rules check each proposal. The reader accepts or rejects it.", 170, 12)
box(1262, Y0 + 376, 192, 170, "#ffffff", APP[1])
ticks(1276, Y0 + 400, ["Follows every lesion across every scan", "Flags changes the draft report leaves out", "Blinded look back before calling a lesion new", "A research model as second reader, after the read"], 170, 12, 6)

# ---- 5 Outside systems and standards
panel(1482, Y0, 340, PH, OUT, 5, "Outside systems and standards")
cards = [
    ("braces", "HL7 FHIR R4", ["Patient, ImagingStudy, Observation, DiagnosticReport, Provenance.", "Sent to the SIIM hackathon server and read back, 1 Dec.", "CDS Hooks 2.0: sign-off check as a service (report-sign). EHR: not connected."]),
    ("grid", "DICOMweb (STOW-RS)", ["MR images, SEG and SR (TID 1500).", "To the SIIM hackathon server, when a person presses Send.", "PACS or VNA: not tried yet."]),
    ("code", "Claude API", ["Claude Opus 5.5. Run live.", "Receives text and numbers, never images.", "Proposes sentence links and writes registry filters. It never measures, counts or writes the report."]),
]
for i, (icon, title, lines) in enumerate(cards):
    y = Y0 + 56 + i * 166
    box(1496, y, 312, 156)
    glyph(icon, 1510, y + 12, 34, OUT[2])
    text(1556, y + 36, title, 17, 700)
    yy = y + 64
    for line in lines:
        yy = para(1512, yy, line, 284, 12.5) + 3

# ---- Arrows between panels. The app reads the build output today; the AWS loop is planned.
def nib(x, y, colour, left=False):
    """A small arrowhead that fits the narrow gap between two panels."""
    pts = f"{x + 4.500},{y - 6} {x - 4.500},{y} {x + 4.500},{y + 6}" if left else f"{x - 4.500},{y - 6} {x + 4.500},{y} {x - 4.500},{y + 6}"
    add(f'<polygon points="{pts}" fill="{colour}"/>')


nib(231, Y0 + 280, MUTED)
nib(477, Y0 + 280, AWS[1])
nib(1037, Y0 + 280, AWS[1])
nib(1037, Y0 + 452, APP[2], left=True)
nib(1475, Y0 + 271, MUTED)
nib(1475, Y0 + 289, MUTED, left=True)
add(f'<path d="M354 {Y0} V{Y0 - 16} H1256 V{Y0 - 2}" fill="none" stroke="{MUTED}" stroke-width="2" marker-end="url(#head)"/>')
add(f'<rect x="690" y="{Y0 - 27}" width="232" height="22" fill="#ffffff"/>')
text(806, Y0 - 11, "display files: how the app runs today", 12.5, 700, MUTED, "middle")

# ---- 6 Deployment and access (planned)
DY = Y0 + PH + 18
box(18, DY, 1804, 98, "#f3f7fd", "#9db8e6", True, r=16, sw=1.8)
add(f'<circle cx="44" cy="{DY + 30}" r="13" fill="#2d5aa8"/>')
text(44, DY + 35, "6", 14, 700, "#ffffff", "middle")
text(66, DY + 35, "Deployment and access", 16, 700, "#2d5aa8")
text(66, DY + 56, "planned: the public link for the stage", 12.5, 400, "#2d5aa8")
dep = [("hex", ORANGE, "Amazon ECS", "runs the app's container"), ("stack", ORANGE, "AWS Fargate", "no servers to manage"), ("globe", PURPLE, "Amazon CloudFront", "one HTTPS link, display files from S3")]
for i, (icon, colour, name, body) in enumerate(dep):
    x = 380 + i * 316
    tile(icon, x, DY + 19, 60, colour)
    text(x + 74, DY + 44, name, 15, 700)
    text(x + 74, DY + 64, body, 12.5, 400, MUTED)
    if i < 2:
        arrow(x + 262, DY + 49, x + 300, DY + 49, "#9db8e6", dashed=True)
add(f'<line x1="1322" y1="{DY + 18}" x2="1322" y2="{DY + 80}" stroke="#9db8e6" stroke-width="1.4"/>')
glyph("lock", 1340, DY + 26, 40, INK)
text(1392, DY + 34, "Keys stay on the server, never in the browser.", 13, 700)
text(1392, DY + 54, "The public copy holds no key that can send.", 13, 400, MUTED)
text(1392, DY + 73, "Public, de-identified data only.", 13, 400, MUTED)

# ---- Bottom row
BY = DY + 116
box(18, BY, 412, 196, "#fafbfd", LINE, r=14)
glyph("check", 34, BY + 16, 26, INK)
text(70, BY + 36, "What it does today", 16, 700)
ticks(40, BY + 62, ["One identity per lesion, on every scan", "Flags changes the draft report leaves out", "Blinded look back before a lesion is called new", "A research model as second reader, after the read", "Leaves in DICOM and FHIR, read back by two toolkits"], 380, 13.5, 5)

box(444, BY, 880, 196, "#fafbfd", LINE, r=14)
glyph("net", 460, BY + 16, 26, INK)
text(496, BY + 36, "Data flow, end to end", 16, 700)
flow = [("Public data", "(TCIA)", DATA, False), ("Build pipeline", "(Python)", BUILD, False), ("Amazon S3", "(AWS)", AWS, False), ("SageMaker jobs", "(two models)", AWS, False), ("Web app", "(Next.js + Claude)", APP, False), ("FHIR, DICOMweb", "(SIIM server)", OUT, False)]
for i, (a, b, c, dashed) in enumerate(flow):
    x = 462 + i * 144
    box(x, BY + 62, 124, 66, c[0], c[1], dashed, r=10)
    text(x + 62, BY + 90, a, 12.5, 700, INK, "middle")
    text(x + 62, BY + 108, b, 11.5, 400, MUTED, "middle")
    if i < len(flow) - 1:
        arrow(x + 126, BY + 95, x + 142, BY + 95, MUTED)
text(462, BY + 158, "The models ran once, ahead of time. At reading time the app uses precomputed files: no model and no GPU in the loop.", 12.5, 400, MUTED)
text(462, BY + 177, "Nothing reaches the SIIM server unless a person presses Send. Reader feedback returns as a review record.", 12.5, 400, MUTED)

box(1338, BY, 484, 196, "#fafbfd", LINE, r=14)
glyph("doc", 1354, BY + 16, 26, INK)
text(1390, BY + 36, "Standards and interoperability", 16, 700)
yy = BY + 64
for line in ["DICOM: MR images, SEG, SR (TID 1500), one tracking UID per lesion", "HL7 FHIR R4: five record types, with Provenance", "DICOMweb STOW-RS and FHIR transaction to the SIIM server", "PACS or VNA: not tried yet", "CDS Hooks 2.0: sign-off service, cards by Study UID"]:
    text(1358, yy, line, 13, 400, INK if "not" not in line else MUTED)
    yy += 25

text(18, H - 16, "Research prototype on public, de-identified data. Not a medical device. The ledger is built from expert annotations; the research model is shown only as a second reader.", 12.5, 400, MUTED)
add("</svg>")

Path("docs/architecture.svg").write_text("\n".join(out))
subprocess.run([VIPS, "copy", "docs/architecture.svg[scale=2]", "docs/architecture.png"], check=True)
print("wrote docs/architecture.svg and docs/architecture.png")
