"""Crop the deck's pictures out of real captures of the running app.

Every picture in the deck is a region of a capture; nothing is drawn, retouched or stretched.
Sources: video/public/shots/*.png (the film's 4K captures), video/out/thumbnail.png,
docs/architecture.png, and docs/deck/assets/raw/*.png (extra read-only captures made by
docs/deck/capture_extra*.mjs). Boxes are in the capture's own pixels (left, top, right, bottom).

Usage (from the lesionledger folder):  python3 docs/deck/prepare_assets.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "video/public/shots"
RAW = ROOT / "docs/deck/assets/raw"
OUT = ROOT / "docs/deck/assets"

# name: (source, box or None, max width in pixels, format)
CROPS = {
    # Title: the registry wall, four patient cards wide.
    "title_registry.jpg": (SHOTS / "21-registry-wall.png", (486, 22, 2396, 2160), 1700, "JPEG"),
    # Opener: prior scan 3 and current scan 4 of BMETS0232, zoomed on L1 (expert outline on scan 4).
    "opener_wells.jpg": (SHOTS / "02-lesion.png", (176, 250, 2868, 1408), 2600, "JPEG"),
    # Models: the current scan with the nnU-Net ring, beside the Second readers panel.
    "models_panel.jpg": (SHOTS / "11-ai-read.png", (1531, 250, 3666, 1408), 2135, "JPEG"),
    # Review: the reader's two calls in the ledger.
    "calls.png": (SHOTS / "02-lesion.png", (2925, 1250, 3612, 1650), None, "PNG"),
    # Look back: the four scans of L1, from the film's thumbnail (same physical scale).
    "four_scans.jpg": (ROOT / "video/out/thumbnail.png", (2250, 270, 3570, 1590), 1320, "JPEG"),
    # Recorded: the trace of one finding.
    "trace_rests.png": (RAW / "49-trace-card-1.png", None, None, "PNG"),
    "trace_calls.png": (RAW / "49-trace-card-0.png", None, None, "PNG"),
    # Draft check, before and after.
    "draft_before.png": (SHOTS / "02-lesion.png", (1195, 1425, 2868, 1915), None, "PNG"),
    "draft_after.png": (SHOTS / "10-read-complete.png", (1195, 1425, 2868, 1885), None, "PNG"),
    # Integration: the round trip block of the archive panel.
    "roundtrip.png": (SHOTS / "32-archive-verified.png", (1212, 1118, 2640, 1668), None, "PNG"),
    # Learning: the trainer on BMETS0232 scan 4, started from the nnU-Net outline.
    "trainer.jpg": (RAW / "51-trainer-zoom.png", (170, 10, 3670, 2150), 2400, "JPEG"),
    # Backup: the reader's curated model chart, the CDS Hooks card, the architecture.
    "reader_chart.png": (RAW / "71-reader-gate.png", (850, 10, 2100, 640), None, "PNG"),
    "cds_card.png": (RAW / "60-cds-cards.png", None, None, "PNG"),
    "architecture.png": (ROOT / "docs/architecture.png", None, 3000, "PNG"),
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (src, box, max_w, fmt) in CROPS.items():
        im = Image.open(src).convert("RGB")
        if box:
            im = im.crop(box)
        if max_w and im.width > max_w:
            im = im.resize((max_w, round(im.height * max_w / im.width)), Image.LANCZOS)
        if fmt == "JPEG":
            im.save(OUT / name, "JPEG", quality=90, optimize=True)
        else:
            im.save(OUT / name, "PNG", optimize=True)
        print(f"{name}: {im.width} x {im.height} from {src.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
