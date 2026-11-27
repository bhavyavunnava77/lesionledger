"""Write every built follow-up case as standard DICOM objects.

For each scan of each patient in webdata/ucsd/:
  mr/NNNN.dcm  the T1 post-contrast volume as MR Image Storage, one file per axial image
               (converted from the dataset's NIfTI, and marked as converted)
  seg.dcm      DICOM Segmentation: one segment per lesion
  sr.dcm       DICOM Structured Report, TID 1500 Measurement Report: one measurement group
               per lesion, with its long axis and its volume

The point of the exercise is the tracking identifier. A lesion keeps one Tracking Unique
Identifier on every scan it appears on, in both the segmentation (0062,0021) and the report
(DCM 112040). Any system that reads these files can rebuild the lesion's history without
knowing anything about this app. scripts/read_standards.py does exactly that and checks the
result against the ledger.

All scans of a patient share one Frame of Reference: the dataset authors registered every
scan to the patient's first.

Usage: python export_standards.py <project_dir>
"""
import csv
import json
import shutil
import sys
from pathlib import Path

import highdicom as hd
import nibabel as nib
import numpy as np
from highdicom.seg import Segmentation, SegmentDescription
from highdicom.sr import (
    AlgorithmIdentification, Comprehensive3DSR, DeviceObserverIdentifyingAttributes, FindingSite,
    Measurement, MeasurementReport, ObservationContext, ObserverContext, ReferencedSegment, SourceSeriesForSegmentation,
    TimePointContext, TrackingIdentifier, VolumetricROIMeasurementsAndQualitativeEvaluations,
)
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.sr.codedict import codes
from pydicom.sr.coding import Code
from pydicom.uid import ExplicitVRLittleEndian, MRImageStorage, generate_uid

APP, VERSION = "LesionLedger", "0.3"
MM = Code("mm", "UCUM", "millimeter")
CM3 = Code("cm3", "UCUM", "cubic centimeter")
SIDES = {"left": codes.SCT.Left, "right": codes.SCT.Right}
COLLECTION = "TCIA UCSD-BMETS-Longitudinal (DOI 10.7937/5ejb-9g94, CC BY 4.0)"


def uid(*parts):
    """A stable identifier: the same patient, scan and lesion always get the same one."""
    return generate_uid(entropy_srcs=["lesionledger", *map(str, parts)])


def tracking_uid(patient, track):
    return uid(patient, "track", track)


def scanners(project):
    out = {}
    f = project / "data/tcia_meta/UCSD-BMETS-Longitudinal_TCIA_MRImetadata.tsv"
    if f.exists():
        for row in csv.DictReader(f.open(encoding="latin-1"), delimiter="\t"):
            out[row["Study ID"].strip()] = (row["Manufacturer"].strip(), row["Model"].strip())
    return out


def to_frames(vol):
    """NIfTI voxels [right, anterior, superior] to DICOM frames [image, row, column], with rows
    running front to back and columns running from the patient's right to left."""
    return np.ascontiguousarray(np.transpose(vol[::-1, ::-1, :], (2, 1, 0)))


def mr_series(case, scan, n, vol, affine, maker):
    pid, tp = case["id"], scan["tp"]
    I, J, K = vol.shape
    dx, dy, dz = (float(abs(affine[a, a])) for a in range(3))
    assert np.allclose(affine[:3, :3], np.diag([dx, dy, dz]), atol=1e-4), "expected an axis-aligned grid"
    frames = to_frames(vol).astype(np.uint16)
    months = scan.get("months_from_first")
    when = "first scan" if n == 1 else (f"{months} months after the first scan" if months is not None else "interval not given")
    study, series = uid(pid, tp, "study"), uid(pid, tp, "mr")
    out = []
    for k in range(K):
        x, y, z, _ = affine @ np.array([I - 1, J - 1, k, 1.0])
        ds = Dataset()
        ds.file_meta = FileMetaDataset()
        ds.file_meta.MediaStorageSOPClassUID = MRImageStorage
        ds.file_meta.MediaStorageSOPInstanceUID = uid(pid, tp, "mr", k)
        ds.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
        ds.SpecificCharacterSet = "ISO_IR 192"
        ds.SOPClassUID, ds.SOPInstanceUID = MRImageStorage, ds.file_meta.MediaStorageSOPInstanceUID
        ds.ImageType = ["DERIVED", "SECONDARY", "OTHER"]
        ds.PatientName, ds.PatientID, ds.PatientBirthDate = pid, pid, ""
        ds.PatientSex = {"female": "F", "male": "M"}.get(str(case.get("sex", "")).lower(), "")
        ds.PatientIdentityRemoved = "YES"
        ds.DeidentificationMethod = "De-identified by the data provider (TCIA)"
        ds.StudyInstanceUID, ds.StudyID = study, tp
        ds.StudyDate = ds.StudyTime = ds.AccessionNumber = ds.ReferringPhysicianName = ""
        ds.StudyDescription = f"Brain MRI, scan {n} of {len(case['scans'])}"
        ds.ClinicalTrialTimePointID = tp
        ds.ClinicalTrialTimePointDescription = when
        ds.SeriesInstanceUID, ds.SeriesNumber, ds.Modality = series, 1, "MR"
        ds.SeriesDescription = "T1 post-contrast (converted from NIfTI)"
        ds.BodyPartExamined, ds.PatientPosition = "HEAD", ""
        ds.FrameOfReferenceUID, ds.PositionReferenceIndicator = uid(pid, "frame"), ""
        ds.Manufacturer, ds.ManufacturerModelName = maker
        ds.DerivationDescription = (f"Converted from the NIfTI files of {COLLECTION}. Registered to the patient's first scan by the dataset "
                                    f"authors; cropped to the head by {APP}. Acquisition settings are not in the source files.")[:1024]
        ds.ScanningSequence, ds.SequenceVariant, ds.ScanOptions, ds.MRAcquisitionType = "RM", "NONE", "", ""
        ds.EchoTime = ds.RepetitionTime = ds.EchoTrainLength = None
        if scan.get("field_strength_t"):
            ds.MagneticFieldStrength = float(scan["field_strength_t"])
        ds.ContrastBolusAgent = ""
        ds.InstanceNumber = k + 1
        ds.ImagePositionPatient = [round(-float(x), 4), round(-float(y), 4), round(float(z), 4)]
        ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
        ds.PixelSpacing = [round(dy, 5), round(dx, 5)]
        ds.SliceThickness = ds.SpacingBetweenSlices = round(dz, 5)
        ds.SliceLocation = round(float(z), 4)
        ds.SamplesPerPixel, ds.PhotometricInterpretation = 1, "MONOCHROME2"
        ds.Rows, ds.Columns = J, I
        ds.BitsAllocated, ds.BitsStored, ds.HighBit, ds.PixelRepresentation = 16, 16, 15, 0
        lo, hi = scan["window_t1c"]
        ds.WindowCenter, ds.WindowWidth = round((lo + hi) / 2), max(1, round(hi - lo))
        ds.LossyImageCompression = "00"
        ds.PixelData = frames[k].tobytes()
        out.append(ds)
    return out


def segmentation(case, scan, images, lesions, tracks):
    pid, tp = case["id"], scan["tp"]
    number = {t["id"]: i for i, t in enumerate(tracks, 1)}
    remap = np.zeros(int(lesions.max()) + 1, np.uint8)
    for t, i in number.items():
        remap[t] = i
    descriptions = [
        SegmentDescription(
            segment_number=number[t["id"]],
            segment_label=f"L{t['id']}",
            segmented_property_category=codes.SCT.MorphologicallyAbnormalStructure,
            segmented_property_type=codes.SCT.NeoplasmSecondary,
            algorithm_type="SEMIAUTOMATIC",
            algorithm_identification=hd.AlgorithmIdentificationSequence(
                name="nnU-Net first pass, hand-corrected, neuroradiologist-approved",
                family=codes.DCM.ArtificialIntelligence, version="as published with the collection", source="UCSD-BMETS-Longitudinal"),
            tracking_uid=tracking_uid(pid, t["id"]),
            tracking_id=f"L{t['id']}",
            anatomic_regions=[codes.SCT.Brain],
        ) for t in tracks
    ]
    return Segmentation(
        source_images=images,
        pixel_array=to_frames(remap[lesions]),
        segmentation_type="BINARY",
        segment_descriptions=descriptions,
        series_instance_uid=uid(pid, tp, "seg"), series_number=100,
        sop_instance_uid=uid(pid, tp, "seg", 1), instance_number=1,
        manufacturer=APP, manufacturer_model_name=APP, software_versions=VERSION, device_serial_number="0",
        content_label="LESIONS",
        content_description="Expert annotation, one segment per tracked lesion",
        series_description="Brain metastases: expert annotation, tracked per lesion",
        omit_empty_frames=True,
    )


def report(case, scan, n, images, seg, tracks):
    pid, tp = case["id"], scan["tp"]
    groups = []
    for i, t in enumerate(tracks, 1):
        e = t["scans"][tp]
        groups.append(VolumetricROIMeasurementsAndQualitativeEvaluations(
            tracking_identifier=TrackingIdentifier(uid=tracking_uid(pid, t["id"]), identifier=f"L{t['id']}"),
            referenced_segment=ReferencedSegment(sop_class_uid=seg.SOPClassUID, sop_instance_uid=seg.SOPInstanceUID, segment_number=i,
                                                 source_series=SourceSeriesForSegmentation(images[0].SeriesInstanceUID)),
            time_point_context=TimePointContext(time_point=tp, time_point_order=n),
            finding_type=codes.SCT.NeoplasmSecondary,
            algorithm_id=AlgorithmIdentification(name=f"{APP} lesion tracker", version=VERSION),
            finding_sites=[FindingSite(anatomic_location=codes.SCT.Brain, laterality=SIDES.get(e["side"]))],
            measurements=[
                Measurement(name=codes.SCT.LongAxis, value=float(e["diameter_mm"]), unit=MM),
                Measurement(name=codes.SCT.Volume, value=float(e["volume_ml"]), unit=CM3),
            ],
        ))
    content = MeasurementReport(
        observation_context=ObservationContext(observer_device_context=ObserverContext(
            observer_type=codes.DCM.Device,
            observer_identifying_attributes=DeviceObserverIdentifyingAttributes(uid=uid("device"), name=APP, model_name=f"{APP} {VERSION}"))),
        procedure_reported=Code("241601008", "SCT", "MRI of head"),
        imaging_measurements=groups,
        title=codes.DCM.ImagingMeasurementReport,
    )
    return Comprehensive3DSR(
        evidence=[seg],
        content=content[0],
        series_instance_uid=uid(pid, tp, "sr"), series_number=200,
        sop_instance_uid=uid(pid, tp, "sr", 1), instance_number=1,
        manufacturer=APP, is_complete=True, is_final=False, is_verified=False,
        series_description="Lesion measurements with tracking identifiers (not signed)",
    )


def main(project):
    project = Path(project)
    web, out_root = project / "webdata/ucsd", project / "webdata/dicom"
    makers = scanners(project)
    for case_dir in sorted(p for p in web.iterdir() if (p / "case.json").exists()):
        case = json.loads((case_dir / "case.json").read_text())
        pid = case["id"]
        dest = out_root / pid
        shutil.rmtree(dest, ignore_errors=True)
        for n, scan in enumerate(case["scans"], 1):
            tp = scan["tp"]
            img = nib.load(str(case_dir / f"{tp}_t1c.nii.gz"))
            vol = np.asarray(img.dataobj)
            lesions = np.asarray(nib.load(str(case_dir / f"{tp}_lesions.nii.gz")).dataobj).astype(np.int64)
            tracks = sorted((t for t in case["tracks"] if tp in t["scans"]), key=lambda t: t["id"])
            maker = makers.get(f"{pid}_{tp}") or (scan.get("scanner") or "", "")
            images = mr_series(case, scan, n, vol, img.affine, maker)
            (dest / tp / "mr").mkdir(parents=True)
            for ds in images:
                ds.save_as(dest / tp / "mr" / f"{ds.InstanceNumber:04d}.dcm", enforce_file_format=True)
            seg = None
            if tracks:
                seg = segmentation(case, scan, images, lesions, tracks)
                seg.save_as(dest / tp / "seg.dcm")
            if tracks:  # a measurement report needs at least one measurement; none is written for a scan with no lesions
                report(case, scan, n, images, seg, tracks).save_as(dest / tp / "sr.dcm")
            print(pid, tp, f"{len(images)} images, {len(tracks)} lesions", flush=True)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
