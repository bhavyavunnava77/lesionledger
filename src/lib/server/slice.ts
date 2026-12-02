import { readFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync, gunzipSync } from "node:zlib";
import { WEBDATA } from "./cases";

// One axial MRI slice as a small PNG, for the report: the evidence under a finding has to
// print and has to open without a viewer. Drawn from the same display volumes the
// workstation shows, in the same orientation (radiological: the patient's right on the
// viewer's left, anterior at the top), with the same window. Nothing is resampled on disk;
// the picture is a crop around one point, scaled for the page.

type Volume = { dims: [number, number, number]; data: Int16Array | Uint8Array | Float32Array | Uint16Array | Int32Array; affine: number[][]; slope: number; inter: number };

// Kept as promises, so several requests for a file that is not here yet share one read.
const cache = new Map<string, Promise<Volume>>();
const CACHE_MAX = 8;

function parse(buf: Buffer): Volume {
  if (buf.readInt32LE(0) !== 348) throw new Error("Not a NIfTI-1 file.");
  const dims: [number, number, number] = [buf.readInt16LE(42), buf.readInt16LE(44), buf.readInt16LE(46)];
  const type = buf.readInt16LE(70);
  const offset = Math.round(buf.readFloatLE(108));
  const n = dims[0] * dims[1] * dims[2];
  const raw = buf.subarray(offset);
  const copy = (bytes: number) => { const b = new ArrayBuffer(n * bytes); new Uint8Array(b).set(raw.subarray(0, n * bytes)); return b; };
  const data = type === 2 ? new Uint8Array(copy(1)) : type === 4 ? new Int16Array(copy(2)) : type === 512 ? new Uint16Array(copy(2)) : type === 8 ? new Int32Array(copy(4)) : type === 16 ? new Float32Array(copy(4)) : null;
  if (!data) throw new Error(`Voxel type ${type} is not handled.`);
  const sform = buf.readInt16LE(254) > 0;
  const affine = sform ? [0, 1, 2].map((r) => [0, 1, 2, 3].map((k) => buf.readFloatLE(280 + r * 16 + k * 4))) : [[buf.readFloatLE(80), 0, 0, 0], [0, buf.readFloatLE(84), 0, 0], [0, 0, buf.readFloatLE(88), 0]];
  const slope = buf.readFloatLE(112) || 1, inter = buf.readFloatLE(116) || 0;
  return { dims, data, affine, slope, inter };
}

export async function volume(file: string): Promise<Volume> {
  const hit = cache.get(file);
  if (hit) { cache.delete(file); cache.set(file, hit); return hit; }
  const v = readFile(/*turbopackIgnore: true*/ file).then((raw) => parse(gunzipSync(raw)));
  cache.set(file, v);
  v.catch(() => { if (cache.get(file) === v) cache.delete(file); }); // a failed read is tried again
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return v;
}

/**
 * How screen pixels map to voxels on an axial slice. The screen's horizontal axis runs from
 * the patient's right to their left (world x falling, in NIfTI's RAS+ frame), the vertical
 * axis from anterior to posterior (world y falling). Which voxel axis carries each, and in
 * which direction, is read from the affine, so a volume stored the other way round is still
 * shown the right way up.
 */
export function layout(affine: number[][]) {
  const dominant = (row: number) => [0, 1, 2].reduce((best, k) => (Math.abs(affine[row][k]) > Math.abs(affine[row][best]) ? k : best), 0);
  const h = dominant(0), v = dominant(1), s = dominant(2);
  if (new Set([h, v, s]).size !== 3) throw new Error("The volume's axes are oblique; an axial slice is not defined.");
  if (s !== 2) throw new Error("The third voxel axis is not head to foot; image numbers would not match the ledger.");
  // Moving right on screen goes toward the patient's left: world x falls.
  const hStep = affine[0][h] > 0 ? -1 : 1;
  // Moving down on screen goes toward the back of the head: world y falls.
  const vStep = affine[1][v] > 0 ? -1 : 1;
  return { h, v, hStep, vStep };
}

export type SliceRequest = {
  caseId: string; tp: string; seq: "t1c" | "t2f";
  /** The point to centre on, as display voxels; z is the slice index (image number minus one). */
  at: [number, number, number];
  /** Width of the square crop in millimetres. */
  fovMm: number;
  /** Outline this lesion (label value in the lesion map), in this colour. */
  outline?: { label: number; rgb: [number, number, number] } | null;
  /** The reader's mark (solid ring) or, when unmarked, where to look (dashed ring). */
  ring?: "mark" | "where" | null;
  size?: number;
};

const ICE: [number, number, number] = [169, 200, 255];

export async function renderSlice(r: SliceRequest): Promise<Buffer> {
  const dir = path.join(WEBDATA, "ucsd", r.caseId);
  const meta = JSON.parse(await readFile(/*turbopackIgnore: true*/ path.join(dir, "case.json"), "utf8")) as { voxel_mm: number[]; scans: { tp: string; window_t1c: [number, number]; window_t2f: [number, number] }[] };
  const scan = meta.scans.find((s) => s.tp === r.tp);
  if (!scan) throw new Error("No such scan.");
  const [lo, hi] = r.seq === "t2f" ? scan.window_t2f : scan.window_t1c;
  const img = await volume(path.join(dir, `${r.tp}_${r.seq}.nii.gz`));
  const lab = r.outline ? await volume(path.join(dir, `${r.tp}_lesions.nii.gz`)) : null;
  const { h, v, hStep, vStep } = layout(img.affine);
  const [nx, ny, nz] = img.dims;
  const z = Math.max(0, Math.min(nz - 1, Math.round(r.at[2])));
  const mmH = Math.abs(img.affine[0][h]) || 1, mmV = Math.abs(img.affine[1][v]) || 1;
  const size = Math.max(64, Math.min(720, Math.round(r.size ?? 360)));
  const pxMm = size / r.fovMm;
  const idx = (a: number, b: number) => {
    const p = [0, 0, z];
    p[h] = a; p[v] = b;
    return p[0] + nx * (p[1] + ny * p[2]);
  };
  const extent = [nx, ny, nz];
  // Voxel coordinate (continuous) under the centre of output pixel (u, w).
  const at = (u: number, w: number): [number, number] => [
    r.at[h] + hStep * ((u + 0.5 - size / 2) / pxMm) / mmH,
    r.at[v] + vStep * ((w + 0.5 - size / 2) / pxMm) / mmV,
  ];
  const gray = new Uint8Array(size * size);
  const inside = new Uint8Array(size * size);
  for (let w = 0; w < size; w++) {
    for (let u = 0; u < size; u++) {
      const [a, b] = at(u, w);
      const a0 = Math.floor(a), b0 = Math.floor(b), fa = a - a0, fb = b - b0;
      let val = 0, wt = 0;
      for (const [da, db, k] of [[0, 0, (1 - fa) * (1 - fb)], [1, 0, fa * (1 - fb)], [0, 1, (1 - fa) * fb], [1, 1, fa * fb]] as const) {
        const ia = a0 + da, ib = b0 + db;
        if (ia < 0 || ib < 0 || ia >= extent[h] || ib >= extent[v] || k === 0) continue;
        val += k * (img.data[idx(ia, ib)] * img.slope + img.inter); wt += k;
      }
      const g = wt ? ((val / wt - lo) / (hi - lo)) * 255 : 0;
      gray[w * size + u] = Math.max(0, Math.min(255, Math.round(g)));
      if (lab && r.outline) {
        // Voxel centres sit on whole numbers, so the voxel under this pixel is the nearest one.
        const na = Math.round(a), nb = Math.round(b);
        if (na >= 0 && nb >= 0 && na < extent[h] && nb < extent[v] && lab.data[idx(na, nb)] === r.outline.label) inside[w * size + u] = 1;
      }
    }
  }
  const rgb = new Uint8Array(size * size * 3);
  for (let i = 0; i < size * size; i++) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = gray[i];
  const paint = (u: number, w: number, c: [number, number, number]) => {
    if (u < 0 || w < 0 || u >= size || w >= size) return;
    const i = (w * size + u) * 3;
    rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
  };
  // The outline sits just outside the lesion, as in the workstation, so the lesion itself stays visible.
  if (r.outline) {
    const t = Math.max(2, Math.round(size / 180));
    for (let w = 0; w < size; w++) for (let u = 0; u < size; u++) {
      if (inside[w * size + u]) continue;
      let near = false;
      for (let dw = -t; dw <= t && !near; dw++) for (let du = -t; du <= t; du++) {
        const uu = u + du, ww = w + dw;
        if (du * du + dw * dw <= t * t && uu >= 0 && ww >= 0 && uu < size && ww < size && inside[ww * size + uu]) { near = true; break; }
      }
      if (near) paint(u, w, r.outline.rgb);
    }
  }
  if (r.ring) {
    // A ring 6 mm across around the point: solid for the reader's own mark, dashed for "look here".
    const rad = Math.max(10, 6 * pxMm), cx = size / 2, cy = size / 2, th = Math.max(1.6, size / 220);
    for (let w = 0; w < size; w++) for (let u = 0; u < size; u++) {
      const d = Math.hypot(u + 0.5 - cx, w + 0.5 - cy);
      if (Math.abs(d - rad) > th) continue;
      if (r.ring === "where" && Math.floor(((Math.atan2(w - cy, u - cx) + Math.PI) / (2 * Math.PI)) * 24) % 2) continue;
      paint(u, w, r.ring === "mark" ? ICE : [205, 212, 226]);
    }
  }
  return png(size, size, rgb);
}

// A plain PNG encoder: 8-bit RGB, no filtering, one zlib stream.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Buffer) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function png(width: number, height: number, rgb: Uint8Array): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) { rows[y * (width * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(rows, y * (width * 3 + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}
