"""Builds a narration track from the caption lines in record_video.mjs with the Mac's built-in
voice, each line placed at its time in the video, and reports whether each line fits its slot.

  python3 scripts/video_voice.py Samantha 178     -> results/video/voice/narration.wav
"""
import json, re, subprocess, sys, wave, struct
from pathlib import Path
root = Path(__file__).parent.parent
here = root / "results/video/voice"
here.mkdir(parents=True, exist_ok=True)
src = (root / "scripts/record_video.mjs").read_text()
lines = [(float(a), float(b), t) for a, b, t in re.findall(r'\[\s*([\d.]+),\s*([\d.]+),\s*"((?:[^"\\]|\\.)*)"\]', src)]
voice, rate = sys.argv[1], sys.argv[2]
RATE = 22050
total = int(90.6 * RATE)
track = [0] * total
report = []
for i, (a, b, text) in enumerate(lines):
    f = here / f"line{i:02d}.wav"
    spoken = text.replace("1.5 to 3 tesla", "one point five to three tesla").replace("23.6", "twenty-three point six").replace("0.1", "zero point one").replace("3.8", "three point eight").replace("5,911", "five thousand nine hundred and eleven").replace("1,211", "one thousand two hundred and eleven")
    subprocess.run(["say", "-v", voice, "-r", rate, "--file-format=WAVE", f"--data-format=LEI16@{RATE}", "-o", str(f), spoken], check=True)
    with wave.open(str(f)) as w:
        n = w.getnframes(); data = struct.unpack(f"<{n}h", w.readframes(n))
    dur = n / RATE
    start = int(a * RATE)
    for k, v in enumerate(data):
        if start + k < total: track[start + k] = v
    nxt = lines[i + 1][0] if i + 1 < len(lines) else 90.6
    report.append((a, dur, nxt - a, "OVERRUNS" if a + dur > nxt else "ok"))
with wave.open(str(here / "narration.wav"), "w") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(struct.pack(f"<{total}h", *track))
for a, dur, slot, ok in report: print(f"{a:5.1f}s  speech {dur:4.1f}s  room {slot:4.1f}s  {ok}")
