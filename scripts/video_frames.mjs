// Plays the recorded WebM in a headless browser and saves each decoded frame as a JPEG named
// by its time in milliseconds, for scripts/video_join.m.
//   node scripts/video_frames.mjs <video.webm> <framesDir>
import http from "node:http";
import { chromium } from "@playwright/test";
import { createReadStream, statSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
const [FILE, OUT] = process.argv.slice(2);
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const srv = http.createServer((req, res) => {
  if (req.url === "/") { res.setHeader("content-type", "text/html"); res.end('<body style="margin:0;background:#000"><video id=v src="/v.webm" muted></video><canvas id=c width=1600 height=900></canvas>'); return; }
  const size = statSync(FILE).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || "");
  const a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : size - 1;
  res.writeHead(m ? 206 : 200, { "content-type": "video/webm", "accept-ranges": "bytes", "content-length": b - a + 1, ...(m ? { "content-range": `bytes ${a}-${b}/${size}` } : {}) });
  createReadStream(FILE, { start: a, end: b }).pipe(res);
}).listen(0);
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
let n = 0;
await page.exposeFunction("__frame", (ms, b64) => { writeFileSync(`${OUT}/${String(ms).padStart(6, "0")}.jpg`, Buffer.from(b64, "base64")); n++; });
await page.goto(`http://localhost:${srv.address().port}/`);
const stats = await page.evaluate(() => new Promise((done) => {
  const v = document.getElementById("v"), c = document.getElementById("c"), g = c.getContext("2d");
  let busy = false, seen = 0, kept = 0, last = -1;
  const onFrame = (_now, meta) => {
    seen++;
    const ms = Math.round(meta.mediaTime * 1000);
    if (!busy && ms > last) {
      busy = true; last = ms; kept++;
      g.drawImage(v, 0, 0, 1600, 900);
      c.toBlob(async (blob) => {
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        await window.__frame(ms, btoa(s));
        busy = false;
      }, "image/jpeg", 0.92);
    }
    v.requestVideoFrameCallback(onFrame);
  };
  v.requestVideoFrameCallback(onFrame);
  v.onended = () => setTimeout(() => done({ seen, kept }), 800);
  v.playbackRate = 0.4;
  v.play();
}));
console.log("frames decoded", stats.seen, "kept", stats.kept, "written", n);
await browser.close(); srv.close();
