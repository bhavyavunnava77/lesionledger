"""Rebuild each lesion's history from the DICOM files alone, then check it against the ledger.

Reads only webdata/dicom/<patient>/<scan>/{sr.dcm, seg.dcm, mr/}. Lesions are joined across
scans by the Tracking Unique Identifier in the reports, nothing else. The result is compared
with case.json (the app's own format), and the segmentation and image voxels are compared
with the files they were made from. Writes webdata/ucsd/<patient>/standards.json, which the
app shows on its Standards page.

Usage: python read_standards.py <project_dir>
"""
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import highdicom as hd
import nibabel as nib
import numpy as np
import pydicom


def from_frames(frames):
    """Undo export_standards.to_frames: DICOM [image, row, column] back to NIfTI [right, anterior, superior]."""
    return np.transpose(frames, (2, 1, 0))[::-1, ::-1, :]


def tree(item, depth=0, out=None):
    """The report's content as indented lines, for showing what is inside it."""
    out = [] if out is None else out
    name = item.ConceptNameCodeSequence[0].CodeMeaning if "ConceptNameCodeSequence" in item else ""
    vt, value = item.ValueType, ""
    if vt == "TEXT":
        value = item.TextValue
    elif vt == "UIDREF":
        value = str(item.UID)
    elif vt == "CODE":
        value = item.ConceptCodeSequence[0].CodeMeaning
    elif vt == "NUM":
        m = item.MeasuredValueSequence[0]
        value = f"{float(m.NumericValue):g} {m.MeasurementUnitsCodeSequence[0].CodeValue}"
    elif vt == "IMAGE":
        r = item.ReferencedSOPSequence[0]
        value = f"segment {r.ReferencedSegmentNumber}" if "ReferencedSegmentNumber" in r else "image"
    elif vt == "PNAME":
        value = str(item.PersonName)
    out.append([depth, name, value, vt])
    for child in item.get("ContentSequence", []):
        tree(child, depth + 1, out)
    return out


def dcmtk_groups(path):
    """The same report read by a toolkit that shares no code with the one that wrote it
    (DCMTK's dsrdump). Returns (version, [(label, tracking uid, long axis mm)]) or None."""
    exe = shutil.which("dsrdump")
    if not exe:
        return None
    version = subprocess.run([exe, "--version"], capture_output=True, text=True).stdout.split("\n")[0]
    m = re.search(r"v[\d.]+", version)
    run = subprocess.run([exe, str(path)], capture_output=True, text=True)
    if run.returncode != 0:
        return (m.group(0) if m else "", None)
    out, cur = [], None
    for line in run.stdout.splitlines():
        if '"Measurement Group"' in line:
            cur = {}
            out.append(cur)
        elif cur is not None:
            for key, name in (("label", "Tracking Identifier"), ("uid", "Tracking Unique Identifier"), ("mm", "Long axis")):
                hit = re.search(r'\(,,"' + name + r'"\)="([^"]+)"', line)
                if hit:
                    cur[key] = hit.group(1)
    return (m.group(0) if m else "", [(g.get("label"), g.get("uid"), float(g["mm"]) if "mm" in g else None) for g in out])


def main(project):
    project = Path(project)
    summary = []
    for case_dir in sorted(p for p in (project / "webdata/ucsd").iterdir() if (p / "case.json").exists()):
        case = json.loads((case_dir / "case.json").read_text())
        pid = case["id"]
        root = project / "webdata/dicom" / pid
        if not root.exists():
            continue
        history, scans, problems = {}, [], []
        checks = {"measurements_expected": 0, "measurements_matched": 0, "lesion_scans_expected": 0, "lesion_scans_found": 0,
                  "seg_voxels_compared": 0, "seg_voxels_equal": 0, "image_voxels_compared": 0, "image_voxels_equal": 0}
        frame_uids = set()
        second = {"tool": None, "reports": 0, "entries_expected": 0, "entries_matched": 0}
        for n, scan in enumerate(case["scans"], 1):
            tp = scan["tp"]
            d = root / tp
            files = sorted((d / "mr").glob("*.dcm"))
            images = [pydicom.dcmread(f) for f in files]
            images.sort(key=lambda ds: int(ds.InstanceNumber))
            frame_uids.add(str(images[0].FrameOfReferenceUID))
            # The images, back to the grid they came from.
            vol = from_frames(np.stack([ds.pixel_array for ds in images]))
            src = np.asarray(nib.load(str(case_dir / f"{tp}_t1c.nii.gz")).dataobj)
            checks["image_voxels_compared"] += int(src.size)
            checks["image_voxels_equal"] += int((vol == src).sum())
            entry = {"tp": tp, "study_uid": str(images[0].StudyInstanceUID),
                     "mr": {"series_uid": str(images[0].SeriesInstanceUID), "images": len(images), "bytes": sum(f.stat().st_size for f in files)},
                     "seg": None, "sr": None, "tree": []}
            if (d / "seg.dcm").exists():
                seg = hd.seg.segread(d / "seg.dcm")
                labels = seg.get_pixels_by_source_instance([ds.SOPInstanceUID for ds in images], combine_segments=True, ignore_spatial_locations=True)
                back = from_frames(np.asarray(labels))
                lesions = np.asarray(nib.load(str(case_dir / f"{tp}_lesions.nii.gz")).dataobj)
                by_uid = {}
                for s in seg.SegmentSequence:
                    by_uid[str(s.TrackingUID)] = (int(s.SegmentNumber), str(s.TrackingID))
                    track = int(str(s.TrackingID)[1:])
                    a, b = back == int(s.SegmentNumber), lesions == track
                    checks["seg_voxels_compared"] += int(b.sum())
                    checks["seg_voxels_equal"] += int((a & b).sum())
                    if int(a.sum()) != int(b.sum()):
                        problems.append(f"scan {tp} {s.TrackingID}: segment has {int(a.sum())} voxels, annotation {int(b.sum())}")
                entry["seg"] = {"file": f"dicom/{pid}/{tp}/seg.dcm", "series_uid": str(seg.SeriesInstanceUID), "sop_uid": str(seg.SOPInstanceUID), "segments": len(seg.SegmentSequence),
                                "bytes": (d / "seg.dcm").stat().st_size}
            if (d / "sr.dcm").exists():
                sr = hd.sr.srread(d / "sr.dcm")
                groups = sr.content.get_volumetric_roi_measurement_groups()
                for g in groups:
                    tuid, label = str(g.tracking_uid), str(g.tracking_identifier)
                    values = {}
                    for m in g.get_measurements():
                        values[m.name.meaning] = (float(m.value), m.unit.value)
                    site = g.finding_sites[0] if g.finding_sites else None
                    side = site.laterality.meaning.lower() if site is not None and site.laterality is not None else "midline"
                    h = history.setdefault(tuid, {"label": label, "tracking_uid": tuid, "scans": {}})
                    h["scans"][tp] = {"diameter_mm": values["Long axis"][0], "volume_ml": values["Volume"][0], "side": side,
                                      "segment": int(g.referenced_segment.referenced_segment_numbers[0])}
                entry["sr"] = {"file": f"dicom/{pid}/{tp}/sr.dcm", "series_uid": str(sr.SeriesInstanceUID), "sop_uid": str(sr.SOPInstanceUID), "groups": len(groups),
                               "bytes": (d / "sr.dcm").stat().st_size, "complete": sr.CompletionFlag, "verified": sr.VerificationFlag}
                entry["tree"] = tree(pydicom.dcmread(d / "sr.dcm"))
                other = dcmtk_groups(d / "sr.dcm")
                if other is not None:
                    second["tool"] = f"DCMTK dsrdump {other[0]}"
                    second["entries_expected"] += len(groups)
                    if other[1] is not None:
                        second["reports"] += 1
                        mine = {(str(g.tracking_identifier), str(g.tracking_uid)): next(float(m.value) for m in g.get_measurements() if m.name.meaning == "Long axis") for g in groups}
                        second["entries_matched"] += sum(1 for label, tuid, mm in other[1] if mm is not None and abs(mine.get((label, tuid), -1) - mm) < 1e-6)
            scans.append(entry)

        # Compare the history rebuilt from the reports with the app's own ledger.
        by_label = {h["label"]: h for h in history.values()}
        if len(by_label) != len(history):
            problems.append("a lesion label maps to more than one tracking identifier")
        for t in case["tracks"]:
            h = by_label.get(f"L{t['id']}")
            for tp, e in t["scans"].items():
                checks["lesion_scans_expected"] += 1
                checks["measurements_expected"] += 2
                got = h["scans"].get(tp) if h else None
                if not got:
                    problems.append(f"L{t['id']} scan {tp}: not in the reports")
                    continue
                checks["lesion_scans_found"] += 1
                for key in ("diameter_mm", "volume_ml"):
                    if abs(got[key] - e[key]) < 1e-6:
                        checks["measurements_matched"] += 1
                    else:
                        problems.append(f"L{t['id']} scan {tp} {key}: report {got[key]}, ledger {e[key]}")
                if got["side"] != e["side"]:
                    problems.append(f"L{t['id']} scan {tp} side: report {got['side']}, ledger {e['side']}")
        extra = sum(len(h["scans"]) for h in history.values()) - checks["lesion_scans_found"]
        if extra:
            problems.append(f"{extra} lesion entries in the reports are not in the ledger")
        ok = not problems and all(checks[a] == checks[b] for a, b in (("measurements_expected", "measurements_matched"), ("lesion_scans_expected", "lesion_scans_found"),
                                                                       ("seg_voxels_compared", "seg_voxels_equal"), ("image_voxels_compared", "image_voxels_equal")))
        out = {
            "patient": pid, "written_with": f"highdicom {hd.__version__}, pydicom {pydicom.__version__}",
            "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "frame_of_reference_uids": sorted(frame_uids),
            "scans": scans,
            "lesions": sorted(history.values(), key=lambda h: int(h["label"][1:])),
            "checks": checks, "second_reader": second if second["tool"] else None, "problems": problems[:40], "ok": ok,
        }
        (case_dir / "standards.json").write_text(json.dumps(out))
        summary.append((pid, ok, checks, len(problems)))
        print(pid, "OK" if ok else "PROBLEMS", checks, second, problems[:5], flush=True)
    return 0 if all(s[1] for s in summary) and summary else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "."))
