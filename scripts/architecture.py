"""Draws the architecture diagram: docs/architecture-detail.svg (and a PNG beside it with libvips).

Solid boxes are built and tested. Dashed boxes are planned and have not run. When a model
has really run on AWS, change MODEL_PLANE_RUN to True and redraw.

  python3 scripts/architecture.py && vips copy "docs/architecture-detail.svg[scale=2]" docs/architecture-detail.png
"""
from html import escape
from pathlib import Path

MODEL_PLANE_RUN = True

W, H = 1640, 1076
INK, MUTED, LINE = "#172033", "#55607a", "#cfd6e4"
FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif"
MONO = "Menlo, Consolas, monospace"
# zone: fill, stroke, accent
DATA = ("#f3f5f9", "#c3cbda", "#3d4a63")
BUILD = ("#eef1fc", "#b7c1ee", "#3443b5")
APP = ("#e9f6f4", "#a5d5cf", "#0d6b63")
OUT = ("#fdf1ea", "#efc4aa", "#a8481a")
AWS = ("#fff8e6", "#d9a43a", "#7d5200")

out = []
add = out.append


def text(x, y, s, size=13, weight=400, fill=INK, anchor="start", font=FONT, style=""):
    add(f'<text x="{x}" y="{y}" font-family="{font}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}" {style}>{escape(s)}</text>')


def wrap(s, size, width):
    """Greedy wrap by an average glyph width; good enough for Helvetica at these sizes."""
    per = max(8, int(width / (size * 0.47)))
    lines, cur = [], ""
    for word in s.split():
        if len(cur) + len(word) + (1 if cur else 0) > per:
            lines.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}" if cur else word
    if cur:
        lines.append(cur)
    return lines


def para(x, y, s, width, size=12.5, fill=MUTED, lead=1.36, weight=400):
    for i, line in enumerate(wrap(s, size, width)):
        text(x, y + i * size * lead, line, size, weight, fill)
    return y + len(wrap(s, size, width)) * size * lead


def box(x, y, w, h, fill="#ffffff", stroke=LINE, dashed=False, r=10, sw=1.3):
    dash = ' stroke-dasharray="7 5"' if dashed else ""
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash}/>')


def zone(x, y, w, h, colours, n, title, dashed=False):
    fill, stroke, accent = colours
    box(x, y, w, h, fill, stroke, dashed, r=16, sw=1.6)
    add(f'<circle cx="{x + 24}" cy="{y + 25}" r="12" fill="{accent}"/>')
    text(x + 24, y + 29.5, str(n), 13, 700, "#ffffff", "middle")
    text(x + 44, y + 30, title, 15, 700, accent)


def card(x, y, w, h, colours, title, body, mono=None, status=None, dashed=False, title_size=14):
    box(x, y, w, h, "#ffffff", colours[1], dashed)
    text(x + 14, y + 23, title, title_size, 700, INK)
    end = para(x + 14, y + 42, body, w - 28)
    if mono:
        text(x + 14, y + h - 11, mono, 11, 400, colours[2], font=MONO)
    if status:
        text(x + w - 14, y + 22, status, 11, 700, colours[2], "end")
    return end


def arrow(x1, y1, x2, y2, colour=MUTED, dashed=False, both=False, label=None, lx=0, ly=-7):
    dash = ' stroke-dasharray="6 5"' if dashed else ""
    start = ' marker-start="url(#tail)"' if both else ""
    add(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{colour}" stroke-width="1.8"{dash}{start} marker-end="url(#head)"/>')
    if label:
        text((x1 + x2) / 2 + lx, (y1 + y2) / 2 + ly, label, 11, 700, colour, "middle")


add(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">')
add(f'<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{MUTED}"/></marker>'
    f'<marker id="tail" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{MUTED}"/></marker></defs>')
add(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')

# ---- Title and legend
text(30, 44, "LesionLedger: architecture", 25, 700)
text(30, 70, "Rules measure and decide. Models and Claude only propose. The reader accepts. Every lesion leaves with one identity, in standard files.", 14.5, 400, MUTED)
box(1232, 22, 22, 15, "#ffffff", MUTED, r=4)  # legend
text(1262, 34, "Built and tested", 12.5, 400, MUTED)
box(1380, 22, 22, 15, "#ffffff", AWS[1], True, r=4)
text(1410, 34, "Planned, has not run", 12.5, 400, MUTED)
add(f'<rect x="1232" y="48" width="22" height="15" rx="4" fill="{INK}"/>')
text(1262, 60, "A person decides here", 12.5, 400, MUTED)

# ---- 1 Public data
zone(30, 92, 240, 450, DATA, 1, "Public data")
card(44, 136, 212, 168, DATA, "UCSD-BMETS-Longitudinal", "300 patients, 1,065 scans. MRI: T1 before contrast, T1 with contrast, FLAIR. Expert outlines and a clinical table (radiation, surgery, scanner).")
card(44, 316, 212, 122, DATA, "Brain-Mets-Lung-MRI-Path-Segs", "Resected lesions: the MRI and the H&E slide of the same lesion.", title_size=12)
para(46, 462, "The Cancer Imaging Archive, CC BY 4.0, de-identified. No hospital data anywhere in the system.", 208, 12)

# ---- 2 Build pipeline
zone(310, 92, 350, 450, BUILD, 2, "Build pipeline (Python, offline, repeatable)")
steps = [
    ("Lesion identity", "Split, measure, match across scans (3 mm rule).", "build_cases.py"),
    ("Cohort registry", "5,911 lesions, 10,799 measurements, 300 patients.", "registry.py  cohort_pattern.py"),
    ("Standards export", "DICOM MR, SEG, SR. One tracking UID per lesion.", "export_standards.py"),
    ("Read-back check", "Two toolkits rebuild the histories: 116 of 116.", "read_standards.py"),
]
y = 132
for title, body, mono in steps:
    card(324, y, 322, 74, BUILD, title, body, mono)
    y += 81
card(324, y, 322, 74, BUILD, "Model slot", "Model mask against expert outline, per lesion.", "model_slot.py", status=None if MODEL_PLANE_RUN else "waits for a run")

# ---- 3 Model plane on AWS
zone(30, 572, 630, 290, AWS, 3, "Model plane on AWS" + ("" if MODEL_PLANE_RUN else " (planned: nothing has run)"), dashed=not MODEL_PLANE_RUN)
card(46, 620, 160, 112, AWS, "Amazon S3", "Public scans in. Model masks out.", dashed=not MODEL_PLANE_RUN)
box(232, 616, 412, 150, "#ffffff", AWS[1], not MODEL_PLANE_RUN)
text(246, 639, "GPU job on Amazon SageMaker", 14, 700)
para(246, 658, "SageMaker GPU jobs ran AURORA and an nnU-Net (BraTS 2024) on the 20 demo scans (30 Nov 2026). Both run as published. QTIM has not run.", 384)
for cx, cw, label in [(246, 96, "AURORA"), (350, 158, "nnU-Net BraTS 2024"), (516, 122, "QTIM: not run")]:
    box(cx, 722, cw, 30, AWS[0], AWS[1], label.startswith("QTIM"), r=15)
    text(cx + cw / 2, 742, label, 12, 700, AWS[2], "middle")
para(46, 786, "Each run is recorded with the model's name, version and date. The app shows a model only when a record exists, and shows where two models disagree. Agreement with the expert outlines is not accuracy. Reader feedback (an answer per outline, with reading time) is exported today; turning it into a next model version is a supervised step that is not built.", 600, 12)
arrow(150, 542, 150, 571, AWS[1], dashed=not MODEL_PLANE_RUN, label="scans", lx=26, ly=4)
arrow(206, 676, 230, 676, AWS[1], dashed=not MODEL_PLANE_RUN, both=True)
arrow(485, 572, 485, 532, AWS[1], dashed=not MODEL_PLANE_RUN, label="masks", lx=28, ly=4)

# ---- 4 Application
zone(700, 92, 470, 770, APP, 4, "Application (Next.js 16, React 19)")
card(716, 132, 438, 78, APP, "Display files, precomputed", "Volumes, outlines, 3D meshes, slide tiles, case records and DICOM. No GPU and no model at reading time.")
box(716, 232, 438, 176, "#ffffff", APP[1])
text(730, 255, "Server (route handlers)", 14, 700)
rows = [
    ("/data", "Read-only display files, confined to one folder."),
    ("/api/link", "Claude gate. The ledger is rebuilt here, so the page cannot supply other numbers. Rate limit, same origin."),
    ("/api/siim", "Send gate. Create-only, five record types, same origin."),
]
yy = 278
for route, what in rows:
    text(730, yy, route, 11.5, 700, APP[2], font=MONO)
    yy = para(806, yy, what, 336, 12.5) + 6
text(730, 396, "Keys stay in the server's environment. They never reach the browser.", 12, 700, APP[2])

box(716, 430, 438, 416, "#ffffff", APP[1])
text(730, 453, "Reading workstation (browser)", 14, 700)
for i, label in enumerate(["NiiVue MRI viewer", "three.js 3D", "OpenSeadragon slides"]):
    box(730 + i * 140, 466, 132, 34, APP[0], APP[1], r=8)
    text(730 + i * 140 + 66, 488, label, 11.5, 700, APP[2], "middle")
box(730, 514, 410, 112, APP[0], APP[1], r=8)
text(744, 536, "Rules in TypeScript, no model", 13, 700)
para(744, 555, "Ledger: each lesion is new, back, larger, stable, smaller or gone, with its cautions. Draft check before sign-off. Blinded look back. Response call (imaging part of RANO-BM).", 384, 12.5)
add(f'<rect x="730" y="640" width="410" height="156" rx="8" fill="{INK}"/>')
text(744, 664, "The reader decides, three times", 13.5, 700, "#ffffff")
for i, line in enumerate(["1  Confirm, question or set aside each change.", "2  Accept or reject each link Claude proposes.", "3  Press Send or Download. Nothing leaves otherwise."]):
    text(744, 690 + i * 22, line, 12.5, 400, "#e3e8f2")
text(744, 780, "Models and Claude are shown only after the reader's verdict.", 12, 400, "#aab4c8")
text(730, 824, "The reader's work stays in the browser until they export it.", 12, 400, MUTED)
arrow(660, 171, 714, 171, BUILD[2], label="build")
arrow(714, 790, 662, 790, APP[2], label="feedback", ly=-8)
arrow(935, 210, 935, 230, APP[2])
arrow(935, 408, 935, 428, APP[2], both=True)

# ---- 5 Outside systems
zone(1230, 92, 380, 770, OUT, 5, "Outside systems")
card(1246, 132, 348, 172, OUT, "Claude API", "Claude Opus 5.5. In: the draft's sentences and ledger numbers, or a question about the registry. Out: proposed sentence links, or a filter. No images. Rules vet every proposal and do all the counting.", mono="api/link/route.ts  domain/link.ts", status="run live")
card(1246, 320, 348, 172, OUT, "SIIM hackathon server", "FHIR R4 transaction: Patient, ImagingStudy, Observation, DiagnosticReport, Provenance. DICOMweb STOW-RS: MR images, SEG, SR. Only when a person presses Send.", mono="api/siim/route.ts  server/siim.ts", status="key accepted, nothing sent")
card(1246, 508, 348, 164, OUT, "Standard files, for any PACS or registry", "DICOM SEG and SR in which a lesion keeps one tracking UID on every scan. FHIR that names the outline's source, the software and the reader separately. Not yet loaded into a PACS.", mono="domain/exports.ts  export_standards.py", title_size=13.5)
card(1246, 688, 348, 158, AWS, "Public copy on AWS", "The same app in a container (ECS on Fargate) behind CloudFront, display files in S3. It runs without the SIIM key: there is no sign-in, so a public copy must not be able to send.", status="planned", dashed=True)
arrow(1156, 290, 1244, 290, OUT[2], both=True, label="text only")
arrow(1156, 380, 1244, 380, OUT[2], label="on Send")
arrow(1156, 590, 1244, 590, OUT[2], label="download")
arrow(1156, 767, 1244, 767, AWS[1], dashed=True, label="deploy")

# ---- Design rules
add(f'<line x1="30" y1="888" x2="{W - 30}" y2="888" stroke="{LINE}" stroke-width="1.3"/>')
text(30, 918, "Design rules", 16, 700)
rules = [
    ("Rules at the core", "Every size, change and response call is computed by rules from the outlines. Same input, same answer, no network needed."),
    ("AI at the edges, and it only proposes", "Segmentation models and Claude never write into the record. Rules check what they return, and every mark shows its source."),
    ("A person at every gate", "Nothing enters the report and nothing leaves the computer without the reader's own action."),
    ("Least data out", "Claude receives text and numbers, never images. The public copy holds no key that can send."),
    ("Standards are the contract", "One tracking identifier per lesion in DICOM and FHIR, read back by an independent toolkit."),
]
cw = (W - 60 - 4 * 24) / 5
for i, (title, body) in enumerate(rules):
    x = 30 + i * (cw + 24)
    add(f'<rect x="{x}" y="936" width="34" height="4" rx="2" fill="{INK}"/>')
    text(x, 962, title, 13.5, 700)
    para(x, 982, body, cw, 12.5)
text(30, 1054, "Research prototype on public, de-identified data. Not a medical device.", 12, 400, MUTED)
text(W - 30, 1054, "Drawn by scripts/architecture.py", 11, 400, "#8a94a8", "end", MONO)
add("</svg>")

Path("docs/architecture-detail.svg").write_text("\n".join(out))
print("wrote docs/architecture-detail.svg")
