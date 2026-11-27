// The shapes written by scripts/build_cases.py (webdata/<source>/<id>/case.json).

export type Vec3 = [number, number, number];

export type ScanEntry = {
  volume_ml: number;
  enhancing_ml: number;
  diameter_mm: number;
  voxels: number;
  parts: number;
  centroid_vox: Vec3;
  centroid_mm: Vec3;
  axial_slice: number;
  side: "left" | "right" | "midline";
};

export type Track = { id: number; scans: Record<string, ScanEntry>; cavity_at: Record<string, boolean> };

export type ScanMeta = {
  tp: string;
  field_strength_t: number | null;
  scanner: string;
  months_from_first: number | null;
  radiation_before: boolean;
  window_t1c: [number, number];
  window_t2f: [number, number];
  has_cavity: boolean;
  total_ml: number;
  lesions: number;
};

export type MeshRef = { v: number; vn: number; i: number; in: number };

export type Case = {
  id: string;
  source: string;
  primary: string;
  sex: string;
  age_first_scan: number | null;
  resection_before_first: boolean;
  voxel_mm: Vec3;
  shape: Vec3;
  centre_mm: Vec3;
  scans: ScanMeta[];
  tracks: Track[];
  near: { from: string; to: string; prior_track: number; current_track: number; distance_mm: number }[];
  meshes: Record<string, MeshRef>;
  link_mm: number;
  near_mm: number;
  /** Present only when a model has really been run on this case (written by the build). */
  ai?: { model: string; version: string; ran_at: string } | null;
};

export type TissueCase = {
  id: string;
  source: string;
  patient: string;
  sex: string;
  age_at_resection: string;
  location: string;
  size_cm_sheet: string;
  lesions_at_diagnosis: string;
  histology: string;
  histology_class: string;
  egfr: boolean | null;
  alk: boolean | null;
  pdl1: boolean | null;
  field_strength_t: number | null;
  scanner: string;
  voxel_mm: Vec3;
  shape: Vec3;
  centre_mm: Vec3;
  window_t1c: [number, number];
  lesion: { volume_ml: number; diameter_mm: number; centroid_vox: Vec3; centroid_mm: Vec3; axial_slice: number };
  meshes: Record<string, MeshRef>;
};

export type CaseIndex = {
  ucsd: { id: string; primary: string; scans: number; tracks: number; fields: (number | null)[]; total_ml: number[] }[];
  yale: { id: string; patient: string; location: string; histology: string; size_cm_sheet: string; age_at_resection: string }[];
};
