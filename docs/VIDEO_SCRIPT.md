# LesionLedger: the 90-second video

The video is a recording of the app itself, driven step by step by `scripts/record_video.mjs`. Nothing in it is mocked. The narration below is also shown as captions on screen, so the video works with the sound off.

Files (in `results/video/`, which is not committed):

- `lesionledger-90s-captions.mp4`: captions only, no sound. Record your own voice over this one.
- `lesionledger-90s-mac-voice.mp4`: the same video with the Mac's built-in voice reading the lines. A stand-in, not the recommended final.
- `lesionledger-90s.webm`: the original recording.

To make everything again after a change to the app (the app must be running; nothing needs installing, the joiner uses the Mac's own video framework):

```bash
node scripts/record_video.mjs
node scripts/video_frames.mjs results/video/lesionledger-90s.webm /tmp/ll-frames
clang -O2 -fobjc-arc -Wno-deprecated-declarations -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework CoreGraphics -framework ImageIO -framework Foundation scripts/video_join.m -o /tmp/ll-join
/tmp/ll-join /tmp/ll-frames results/video/lesionledger-90s-captions.mp4
```

To add a voice, give the joiner an audio file as a third argument. The Mac-voice track comes from `python3 scripts/video_voice.py Samantha 178`, then `afconvert -f m4af -d aac results/video/voice/narration.wav results/video/narration-mac-voice.m4a`.

## Narration, with times

225 words. Each line was timed against a spoken reading and fits its slot at an ordinary pace.

| Time | On screen | Say |
|---|---|---|
| 0:00.5 to 0:06.4 | Site, opening screen | A patient with brain metastases is scanned every few months. The report describes only the main lesions. |
| 0:06.6 to 0:10.4 | Site, opening screen | Nothing gives a lesion an identity that lasts from scan to scan. |
| 0:11.5 to 0:19.9 | Patient BMETS0105, scans 1 and 2 | This patient has had 23 lesions. Between these two scans, total volume fell from 23.6 to under 0.1 millilitres. |
| 0:20.0 to 0:24.3 | Same screen: the draft and the banner | The draft says improved, and that is true. But one change is not in the draft. |
| 0:24.5 to 0:29.9 | Review button pressed: both scans jump to the lesion | One click takes both scans to it: a 3.8 millimetre focus, never outlined before. |
| 0:30.0 to 0:34.6 | Same: the cautions in the ledger | The scanner also changed from 1.5 to 3 tesla, and the tool says so. |
| 0:34.8 to 0:40.2 | New, then Add to the draft: banner turns teal | The reader calls it new. The sentence uses measured values only, and the banner clears. |
| 0:41.0 to 0:48.4 | Patient BMETS0232, scan 4: Look back opens, outlines hidden | Another patient. This lesion looks new against the previous scan. Before saying new, the reader looks back, outlines hidden. |
| 0:48.5 to 0:57.6 | Mark on scan 1, verdict, Use in the draft, Reveal | They mark it on the first scan and give their verdict. Only then are the annotations shown: it was outlined there. The sentence follows the reader. |
| 0:58.6 to 1:05.2 | Registry of all 300 patients | The same rule across 300 public patients gives 5,911 annotated lesions a line through time. |
| 1:05.4 to 1:15.3 | Registry, scrolling the patient cards | 153 of 1,211 lesions that looked new against the previous scan had been outlined on an older one. A pattern in annotations, not missed lesions. |
| 1:15.6 to 1:21.5 | Standards page for BMETS0105 | Each lesion keeps one identifier in standard DICOM files, read back identically by two toolkits. |
| 1:21.7 to 1:29.4 | Standards page, lesion histories | LesionLedger does not find lesions yet: every outline is an expert annotation. A research prototype, not a medical device. |

## Recording your own voice

1. Open `lesionledger-90s-captions.mp4` in QuickTime Player and play it once while reading the captions aloud, to get the pace.
2. Record the reading on a phone or with QuickTime (File, New Audio Recording) while the video plays muted. Start speaking when the first caption appears.
3. Give the audio file to the joiner as its third argument (see above), or hand it to whoever built the video.

## What every figure in the script rests on

- 23 lesions, 23.6 mL to under 0.1 mL, the 3.8 mm focus and the change from 1.5 T to 3 T: patient BMETS0105, scans 1 and 2, as shown in the ledger.
- The lesion in the look back: patient BMETS0232, lesion L1, annotated on scans 1 and 2, not on scan 3, and again on scan 4.
- 300 patients, 5,911 annotated lesions, and 153 of 1,211 (36 of 251 patients): `docs/registry.json` and `docs/cohort_pattern.json`. These are patterns in annotations, not counts of lesions a radiologist missed.
- "Read back identically by two toolkits": the Standards page, from `scripts/read_standards.py` and DCMTK.
- No model has run. Every outline is the dataset's expert annotation.
