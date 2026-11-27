"""Side-by-side axial previews of each lesion the ledger calls new, prior scan on the
left, current on the right (contrast T1, window 1st-99.5th percentile). The new lesion
is outlined red; any lesion in the prior mask is outlined yellow. Also reports whether a
"new" lesion overlaps a lesion on any EARLIER scan (reappeared rather than new).

Usage: python preview.py <cases_dir> <ledger.json> <out_dir>
"""
import json
import struct
import sys
import zlib
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage


def png(rgb):
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


def gray(sl):
    lo, hi = np.percentile(sl, [1, 99.5])
    g = np.clip((sl - lo) / max(hi - lo, 1e-6), 0, 1)
    return np.repeat((g * 255).astype(np.uint8)[..., None], 3, axis=2)


def outline(rgb, mask, color):
    edge = mask & ~ndimage.binary_erosion(mask)
    rgb[edge] = color


def core(seg):
    return np.isin(seg, (1, 3))


def main(cases, ledger_path, out_dir):
    cases, out = Path(cases), Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    led = json.loads(Path(ledger_path).read_text())
    report = []
    for pid, v in led.items():
        segs = {t["tp"]: np.asarray(nib.load(str(cases / f"{pid}_{t['tp']}-seg.nii.gz")).dataobj).astype(np.int16) for t in v["timepoints"]}
        for pr in v["pairs"]:
            news = [l for l in pr["links"] if l["kind"] == "new"]
            if not news:
                continue
            a, b = pr["from"], pr["to"]
            lab_b, _ = ndimage.label(core(segs[b]), structure=np.ones((3, 3, 3)))
            earlier = [t for t in segs if t < a]
            t1a = np.asarray(nib.load(str(cases / f"{pid}_{a}-t1c.nii.gz")).dataobj, dtype=np.float32)
            t1b = np.asarray(nib.load(str(cases / f"{pid}_{b}-t1c.nii.gz")).dataobj, dtype=np.float32)
            les_b = {l["id"]: l for l in next(t for t in v["timepoints"] if t["tp"] == b)["lesions"]}
            for n in news:
                m = lab_b == n["current"]
                seen_before = [t for t in earlier if (core(segs[t]) & ndimage.binary_dilation(m, iterations=3)).any()]
                c = les_b[n["current"]]["centroid_vox"]
                z = c[2]
                left, right = gray(t1a[:, :, z].T[::-1]), gray(t1b[:, :, z].T[::-1])
                outline(left, core(segs[a])[:, :, z].T[::-1], (255, 210, 0))
                outline(right, m[:, :, z].T[::-1], (255, 40, 40))
                gap = np.zeros((left.shape[0], 6, 3), np.uint8)
                name = f"{pid}_{a}-{b}_new{n['current']}.png"
                (out / name).write_bytes(png(np.ascontiguousarray(np.concatenate([left, gap, right], axis=1))))
                # Zoomed crop (48 voxels around the lesion, 5x) for judging small foci.
                H, W = left.shape[:2]
                cy, cx = H - 1 - c[1], c[0]
                y0, x0 = max(0, min(H - 48, cy - 24)), max(0, min(W - 48, cx - 24))
                crop = lambda im: np.kron(im[y0:y0 + 48, x0:x0 + 48], np.ones((5, 5, 1), np.uint8))
                zgap = np.zeros((240, 6, 3), np.uint8)
                (out / name.replace(".png", "_zoom.png")).write_bytes(png(np.ascontiguousarray(np.concatenate([crop(left), zgap, crop(right)], axis=1))))
                report.append({"patient": pid, "pair": f"{a}->{b}", "lesion": n["current"], "volume_ml": les_b[n["current"]]["volume_ml"],
                               "max_extent_mm": les_b[n["current"]]["max_extent_mm"], "nearest_prior_mm": n.get("nearest_prior_mm"),
                               "seen_on_earlier_scan": seen_before, "png": name})
    (out / "new_lesions.json").write_text(json.dumps(report, indent=1))
    for r in report:
        print(r)


if __name__ == "__main__":
    main(*sys.argv[1:4])
