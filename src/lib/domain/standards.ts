// What scripts/read_standards.py found when it rebuilt each lesion's history from the
// DICOM files alone (webdata/ucsd/<id>/standards.json).

export type StandardsScan = {
  tp: string;
  study_uid: string;
  mr: { series_uid: string; images: number; bytes: number };
  seg: { file: string; series_uid: string; sop_uid: string; segments: number; bytes: number } | null;
  sr: { file: string; series_uid: string; sop_uid: string; groups: number; bytes: number; complete: string; verified: string } | null;
  /** The report's content tree: depth, concept name, value, value type. */
  tree: [number, string, string, string][];
};

export type StandardsLesion = {
  label: string;
  tracking_uid: string;
  scans: Record<string, { diameter_mm: number; volume_ml: number; side: string; segment: number }>;
};

export type Standards = {
  patient: string;
  written_with: string;
  checked_at: string;
  frame_of_reference_uids: string[];
  scans: StandardsScan[];
  lesions: StandardsLesion[];
  checks: {
    measurements_expected: number; measurements_matched: number;
    lesion_scans_expected: number; lesion_scans_found: number;
    seg_voxels_compared: number; seg_voxels_equal: number;
    image_voxels_compared: number; image_voxels_equal: number;
  };
  /** The reports read again by a toolkit that shares no code with the one that wrote them. */
  second_reader?: { tool: string; reports: number; entries_expected: number; entries_matched: number } | null;
  problems: string[];
  ok: boolean;
};

export const SOP = {
  segmentation: "1.2.840.10008.5.1.4.1.1.66.4",
  comprehensive3dSr: "1.2.840.10008.5.1.4.1.1.88.34",
  mr: "1.2.840.10008.5.1.4.1.1.4",
};

export const trackingUid = (s: Standards | null, label: string) => s?.lesions.find((l) => l.label === label)?.tracking_uid ?? null;
export const scanOf = (s: Standards | null, tp: string) => s?.scans.find((x) => x.tp === tp) ?? null;
