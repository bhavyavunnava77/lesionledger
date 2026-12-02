#!/bin/bash
# Builds the deck, exports it to PDF with Microsoft PowerPoint, and writes one preview image per slide.
#   bash docs/deck/render.sh        (from the lesionledger folder; needs PowerPoint and pdftoppm)
# PowerPoint is sandboxed, so the export happens inside its own container folder and is copied back.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BOX="$HOME/Library/Containers/com.microsoft.Powerpoint/Data/lesionledger_deck"
node "$HERE/build.js"   # needs pptxgenjs where node can find it: npm install --no-save pptxgenjs
mkdir -p "$BOX" "$HERE/preview"
cp "$HERE/LesionLedger_RSNA2026.pptx" "$BOX/deck.pptx"
osascript <<OSA
with timeout of 300 seconds
tell application "Microsoft PowerPoint"
  open POSIX file "$BOX/deck.pptx"
  delay 4
  set thePres to active presentation
  save thePres in (POSIX file "$BOX/deck.pdf") as save as PDF
  close thePres saving no
end tell
end timeout
OSA
cp "$BOX/deck.pdf" "$HERE/LesionLedger_RSNA2026_preview.pdf"
pdftoppm -jpeg -r 110 "$HERE/LesionLedger_RSNA2026_preview.pdf" "$HERE/preview/slide"
ls "$HERE/preview" | wc -l
