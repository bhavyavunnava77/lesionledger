"""Stage 2. Curation: readers' corrections in, training labels out. A person still decides.

A scan becomes a training label only when at least two readers corrected it and they
agree: every region one of them outlined has a region of the other within 3 mm, and
their outlines overlap enough. The label is then the voxels both marked. Anything else
is listed for adjudication by a third reader and is not used. Corrections saved in a few
seconds are set aside, and test patients are refused.

  python -m retrain.curate                       (curates results/corrections/ into results/curated/<snapshot>/)
  python -m retrain.curate --from-expert         (the expert outlines of the non-test demo patients, for a smoke test only)
  python -m retrain.curate --reader <label>      (one reader's own corrections, for that reader's own model only)

The reader form is not a consensus label and never enters the shared model: it holds one
reader's corrections, for a model personalised to that reader (retrain/personalize.py).
The same rules set corrections aside (test patients, the expert outline on screen, a save
too quick to be a read). A reader label starting "test-synthetic" is a made-up reader used
by the integration test; its set is marked SYNTHETIC and only it may skip the time rule.

The second form exists so the training job can be run end to end before any reader has
used the trainer. Its manifest says "expert annotation (smoke test)" on every case.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from .config import LINK_MM, MIN_ACTIVE_SECONDS, MIN_PAIR_DICE, MIN_READERS
from .contract import ROOT, Correction, CuratedCase, load_corrections, write_manifest
from .readers import identity
from .testset import is_test, refuse_leak

S26 = np.ones((3, 3, 3))
SYNTHETIC = re.compile(r"^test-synthetic", re.I)
# Labels the automated checks use (the app does not upload them either): never a reader in the shared set.
TEST_READER = re.compile(r"^(e2e|test|selftest)(-|$)", re.I)


def dice(a: np.ndarray, b: np.ndarray) -> float | None:
    s = int(a.sum()) + int(b.sum())
    return None if s == 0 else 2.0 * int((a & b).sum()) / s


def unmatched_regions(a: np.ndarray, b: np.ndarray, zooms) -> int:
    """Regions of `a` with nothing of `b` within LINK_MM."""
    lab, n = ndimage.label(a, structure=S26)
    if n == 0:
        return 0
    near_b = ndimage.distance_transform_edt(~b, sampling=zooms) <= LINK_MM if b.any() else np.zeros_like(b)
    return sum(1 for i in range(1, n + 1) if not near_b[lab == i].any())


def apart_regions(a: np.ndarray, b: np.ndarray) -> int:
    """Regions of `a` that share no voxel with `b`. Two readers can outline the same small focus a
    voxel or two apart: linked by the 3 mm rule, yet with nothing in common, so a label made of
    what both marked would lose it."""
    lab, n = ndimage.label(a, structure=S26)
    return sum(1 for i in range(1, n + 1) if not b[lab == i].any())


def set_aside_reason(c: Correction, synthetic: bool = False) -> str | None:
    """Why one reader's correction cannot be used as their outline (None when it can). The same rule
    for a training label and for a test-patient outline a model is scored against."""
    if c.expert_outline_shown:
        return "the expert outline was on screen"
    if c.active_seconds < MIN_ACTIVE_SECONDS and not synthetic:
        return f"saved after {c.active_seconds} s"
    return None


def judge(masks: dict[str, np.ndarray], zooms) -> tuple[str, float | None]:
    """'agree' or the reason the readers do not."""
    lowest = None
    for (ra, a), (rb, b) in combinations(sorted(masks.items()), 2):
        if a.any() != b.any():
            return f"{ra if a.any() else rb} outlined something and {rb if a.any() else ra} outlined nothing", 0.0
        missing = unmatched_regions(a, b, zooms) + unmatched_regions(b, a, zooms)
        if missing:
            return f"{ra} and {rb} differ on {missing} region{'s' if missing != 1 else ''}", dice(a, b)
        apart = apart_regions(a, b) + apart_regions(b, a)
        if apart:
            return f"{ra} and {rb} outlined {apart} region{'s' if apart != 1 else ''} within {LINK_MM:g} mm of each other but with no voxel in common", dice(a, b)
        d = dice(a, b)
        if d is not None and d < MIN_PAIR_DICE:
            return f"{ra} and {rb} overlap only {d:.2f}", d
        lowest = d if lowest is None or (d is not None and d < lowest) else lowest
    return "agree", lowest


def curate(corrections: list[Correction], out_root: Path) -> dict:
    by_scan: dict[tuple[str, str], dict[str, Correction]] = defaultdict(dict)
    set_aside = []
    for c in sorted(corrections, key=lambda c: c.recorded_at):
        if TEST_READER.match(c.reader):
            set_aside.append({"patient": c.patient, "scan": c.scan, "reader": c.reader, "why": "made by an automated test, not a reader"})
        elif is_test(c.patient):
            set_aside.append({"patient": c.patient, "scan": c.scan, "reader": c.reader, "why": "test patient: never a training label"})
        elif c.active_seconds < MIN_ACTIVE_SECONDS:
            set_aside.append({"patient": c.patient, "scan": c.scan, "reader": c.reader, "why": f"saved after {c.active_seconds} s"})
        elif c.expert_outline_shown:
            set_aside.append({"patient": c.patient, "scan": c.scan, "reader": c.reader, "why": "the expert outline was on screen"})
        else:
            # Keyed by the person, not the label as typed: "Dr Lee" and "Dr. Lee" are one reader, and one
            # reader's latest correction of a scan replaces their earlier one.
            by_scan[c.key][identity(c.reader)] = c
    tmp = out_root / "_building"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    cases, waiting, adjudicate = [], [], []
    for (patient, scan), people in sorted(by_scan.items()):
        readers = {c.reader: c for c in people.values()}  # one entry per person, under the label they last typed
        if len(readers) < MIN_READERS:
            waiting.append({"patient": patient, "scan": scan, "readers": sorted(readers), "why": f"needs {MIN_READERS} readers"})
            continue
        imgs = {r: nib.load(str(c.mask)) for r, c in readers.items()}
        first = next(iter(imgs.values()))
        if any(i.shape != first.shape or not np.allclose(i.affine, first.affine, atol=1e-3) for i in imgs.values()):
            adjudicate.append({"patient": patient, "scan": scan, "readers": sorted(readers), "why": "the outlines are not on the same grid"})
            continue
        masks = {r: np.asarray(i.dataobj) > 0 for r, i in imgs.items()}
        verdict, lowest = judge(masks, first.header.get_zooms()[:3])
        if verdict != "agree":
            adjudicate.append({"patient": patient, "scan": scan, "readers": sorted(readers), "why": verdict})
            continue
        label = np.logical_and.reduce(list(masks.values()))  # what every reader marked
        name = f"{patient}_{scan}-core.nii.gz"
        nib.save(nib.Nifti1Image(label.astype(np.uint8), first.affine), str(tmp / name))
        cases.append(CuratedCase(patient, scan, name, f"consensus of {len(readers)} readers", sorted(readers), None if lowest is None else round(lowest, 3),
                                 sum(c.started_from == "empty scan" for c in readers.values())))
    refuse_leak({c.patient for c in cases}, "curate")  # belt and braces: no label set may hold a test patient
    manifest = write_manifest(tmp, cases, kind="reader corrections", waiting_for_a_second_reader=waiting, needs_adjudication=adjudicate, set_aside=set_aside)
    final = out_root / manifest["snapshot"]
    shutil.rmtree(final, ignore_errors=True)
    tmp.rename(final)
    return {**manifest, "folder": str(final)}


def reader_set(corrections: list[Correction], reader: str, out_root: Path, synthetic: bool = False) -> dict:
    """One reader's own corrections as a training set for a model personalised to that reader."""
    if synthetic != bool(SYNTHETIC.match(reader)):
        raise ValueError("A synthetic set is only for a reader label starting 'test-synthetic', and such a label is only synthetic.")
    latest: dict[tuple[str, str], Correction] = {}
    set_aside = []
    for c in sorted((c for c in corrections if c.reader == reader), key=lambda c: c.recorded_at):
        if is_test(c.patient):
            set_aside.append({"patient": c.patient, "scan": c.scan, "why": "test patient: never a training label"})
        elif (why := set_aside_reason(c, synthetic)) is not None:
            set_aside.append({"patient": c.patient, "scan": c.scan, "why": why})
        else:
            latest[c.key] = c  # the reader's latest correction of a scan replaces their earlier one
    tmp = out_root / "_building"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    cases = []
    for (patient, scan), c in sorted(latest.items()):
        img = nib.load(str(c.mask))
        name = f"{patient}_{scan}-core.nii.gz"
        nib.save(nib.Nifti1Image((np.asarray(img.dataobj) > 0).astype(np.uint8), img.affine), str(tmp / name))
        cases.append(CuratedCase(patient, scan, name, "synthetic edit (integration test)" if synthetic else "one reader's correction", [reader], None, int(c.started_from == "empty scan")))
    kind = ("SYNTHETIC reader edits for an integration test: they prove the plumbing and say nothing about benefit." if synthetic
            else f"reader-specific: {reader}'s own corrections, not agreed by a second reader. For that reader's model only; never the shared model.")
    refuse_leak({c.patient for c in cases}, "curate")  # belt and braces: no label set may hold a test patient
    manifest = write_manifest(tmp, cases, kind=kind, scope="reader", reader=reader, synthetic=synthetic, set_aside=set_aside)
    slug = re.sub(r"[^A-Za-z0-9]+", "-", reader).strip("-")[:40] or "reader"
    final = out_root / f"reader-{slug}-{manifest['snapshot']}"
    shutil.rmtree(final, ignore_errors=True)
    tmp.rename(final)
    return {**manifest, "folder": str(final)}


def from_expert(out_root: Path) -> dict:
    """The collection's expert outlines of the non-test demo patients, as a stand-in set. For a smoke test only."""
    tmp = out_root / "_building"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    cases = []
    for seg in sorted((ROOT / "data/raw/cases").glob("*-seg.nii.gz")):
        patient, scan = seg.name[: -len("-seg.nii.gz")].split("_")
        if is_test(patient):
            continue
        img = nib.load(str(seg))
        core = np.isin(np.asarray(img.dataobj), [1, 3])  # non-enhancing core and enhancing tumour, as the app's ledger
        name = f"{patient}_{scan}-core.nii.gz"
        nib.save(nib.Nifti1Image(core.astype(np.uint8), img.affine), str(tmp / name))
        cases.append(CuratedCase(patient, scan, name, "expert annotation (smoke test)"))
    refuse_leak({c.patient for c in cases}, "curate")  # belt and braces: no label set may hold a test patient
    manifest = write_manifest(tmp, cases, kind="SMOKE TEST: expert outlines, not reader corrections. A model trained on this is not for use.")
    final = out_root / f"smoke-{manifest['snapshot']}"
    shutil.rmtree(final, ignore_errors=True)
    tmp.rename(final)
    return {**manifest, "folder": str(final)}


STAND_IN_READER = "ucsd-neuroradiologist (stand-in)"


def expert_as_reader(scans: list[str], seg_dir: Path, out_root: Path, reader: str = STAND_IN_READER) -> dict:
    """The collection's expert annotation (made with a model's first pass and approved by one
    board-certified neuroradiologist) as one reader's corrected outlines, for running the whole
    loop before any radiologist has used the trainer. It is labelled a stand-in everywhere it goes.
    It carries no reading time, because none was recorded; nothing here invents one. Test
    patients are left out, as for any reader."""
    tmp = out_root / "_building"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    cases, set_aside = [], []
    for sid in sorted(scans):
        patient, scan = sid.rsplit("_", 1)
        if is_test(patient):
            set_aside.append({"patient": patient, "scan": scan, "why": "test patient: never a training label"})
            continue
        img = nib.load(str(seg_dir / f"{sid}-seg.nii.gz"))
        core = np.isin(np.asarray(img.dataobj), [1, 3])
        name = f"{sid}-core.nii.gz"
        nib.save(nib.Nifti1Image(core.astype(np.uint8), img.affine), str(tmp / name))
        cases.append(CuratedCase(patient, scan, name, "expert annotation, standing in for one reader's corrections", [reader]))
    refuse_leak({c.patient for c in cases}, "curate")  # belt and braces: no label set may hold a test patient
    manifest = write_manifest(tmp, cases, scope="reader", reader=reader, synthetic=False, set_aside=set_aside,
                              kind=f"STAND-IN: the collection's expert annotation as {reader}'s corrections. No reading time was recorded for it.")
    slug = re.sub(r"[^A-Za-z0-9]+", "-", reader).strip("-")[:40] or "reader"
    final = out_root / f"reader-{slug}-{manifest['snapshot']}"
    shutil.rmtree(final, ignore_errors=True)
    tmp.rename(final)
    return {**manifest, "folder": str(final)}


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--from-expert", action="store_true")
    a.add_argument("--reader", help="one reader's own corrections, for that reader's model only")
    a.add_argument("--synthetic", action="store_true", help="the reader is a made-up test reader (label starts test-synthetic)")
    a.add_argument("--out", default=str(ROOT / "results" / "curated"))
    x = a.parse_args()
    m = from_expert(Path(x.out)) if x.from_expert else reader_set(load_corrections(), x.reader, Path(x.out), x.synthetic) if x.reader else curate(load_corrections(), Path(x.out))
    print(json.dumps({"snapshot": m["snapshot"], "folder": m["folder"], "labels": len(m["cases"]),
                      "waiting": len(m.get("waiting_for_a_second_reader", [])), "adjudicate": len(m.get("needs_adjudication", [])), "set_aside": len(m.get("set_aside", []))}, indent=1))
