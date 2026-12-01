import { TIME_RULE } from "./timing";

// What a reader changed when they corrected a model's outline: the trainer's feedback.
// Everything is counted from two masks on the same grid, the model's and the reader's.
// The corrected mask is the training target a model maintainer needs; this record says how
// far it is from what the model drew, and how long the correction took.

export type CorrectionStats = {
  model_ml: number;
  corrected_ml: number;
  added_ml: number;
  removed_ml: number;
  /** Overlap between the model's outline and the reader's (Dice); null when both are empty. */
  dice: number | null;
  /** The model's separate marks: kept (any voxel left) and removed entirely. */
  marks_kept: number;
  marks_removed: number;
  /** Regions in the reader's mask that touch none of the model's marks. */
  regions_added: number;
};

export type Region = {
  /** Voxels in the region, and its middle (voxel indices). */
  voxels: number;
  centre: [number, number, number];
  /** True when the region holds at least one voxel the model marked. */
  fromModel: boolean;
};

/**
 * The separate regions (26-connected) of the reader's mask, lowest image first.
 * `labels`: the model's marks numbered 1..n (0 elsewhere). `dims`: voxels along x, y, z.
 */
export function regionsOf(labels: Uint8Array, mask: Uint8Array, dims: [number, number, number]): Region[] {
  const n = mask.length, [nx, ny, nz] = dims, nxy = nx * ny;
  const seen = new Uint8Array(n);
  const out: Region[] = [];
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    let voxels = 0, sx = 0, sy = 0, sz = 0, fromModel = false;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % nx, y = Math.floor((i % nxy) / nx), z = Math.floor(i / nxy);
      voxels++; sx += x; sy += y; sz += z;
      if (labels[i]) fromModel = true;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy && !dz) continue;
        const X = x + dx, Y = y + dy, Z = z + dz;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const j = X + Y * nx + Z * nxy;
        if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    out.push({ voxels, centre: [Math.round(sx / voxels), Math.round(sy / voxels), Math.round(sz / voxels)], fromModel });
  }
  return out.sort((a, b) => a.centre[2] - b.centre[2]);
}

/** Take the whole region that holds this voxel out of the mask. Returns how many voxels went. */
export function removeRegionAt(mask: Uint8Array, dims: [number, number, number], at: [number, number, number]): number {
  const [nx, ny, nz] = dims, nxy = nx * ny;
  const [x0, y0, z0] = at;
  if (x0 < 0 || y0 < 0 || z0 < 0 || x0 >= nx || y0 >= ny || z0 >= nz) return 0;
  const start = x0 + y0 * nx + z0 * nxy;
  if (!mask[start]) return 0;
  const stack = [start];
  mask[start] = 0;
  let gone = 0;
  while (stack.length) {
    const i = stack.pop()!;
    gone++;
    const x = i % nx, y = Math.floor((i % nxy) / nx), z = Math.floor(i / nxy);
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy && !dz) continue;
      const X = x + dx, Y = y + dy, Z = z + dz;
      if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
      const j = X + Y * nx + Z * nxy;
      if (mask[j]) { mask[j] = 0; stack.push(j); }
    }
  }
  return gone;
}

/**
 * `labels`: the model's marks numbered 1..n (0 elsewhere). `mask`: the reader's result (non-zero is lesion).
 * `dims`: voxels along x, y, z. `voxelMl`: millilitres per voxel.
 */
export function correctionStats(labels: Uint8Array, mask: Uint8Array, dims: [number, number, number], voxelMl: number): CorrectionStats {
  const n = labels.length;
  let model = 0, corrected = 0, both = 0;
  const kept = new Set<number>(), all = new Set<number>();
  for (let i = 0; i < n; i++) {
    const m = labels[i], r = mask[i] ? 1 : 0;
    if (m) { model++; all.add(m); if (r) { both++; kept.add(m); } }
    if (r) corrected++;
  }
  const regionsAdded = regionsOf(labels, mask, dims).filter((r) => !r.fromModel).length;
  const ml = (v: number) => Math.round(v * voxelMl * 10000) / 10000;
  return {
    model_ml: ml(model), corrected_ml: ml(corrected), added_ml: ml(corrected - both), removed_ml: ml(model - both),
    dice: model + corrected ? Math.round((2 * both / (model + corrected)) * 1000) / 1000 : null,
    marks_kept: kept.size, marks_removed: all.size - kept.size, regions_added: regionsAdded,
  };
}

export type CorrectionRecord = ReturnType<typeof correctionRecord>;

export function correctionRecord(x: {
  patient: string; scan: string; reader: string; at: string; activeSeconds: number;
  model: { model: string; version: string; ran_at: string } | null; stats: CorrectionStats; app: { name: string; version: string };
  /** How many strokes or clicks the reader made with each tool. */
  strokes?: Record<string, number>;
}) {
  const label = x.reader.trim().slice(0, 60);
  return {
    record: "outline correction", record_version: 1, app: x.app, recorded_at: x.at,
    patient: x.patient, scan: Number(x.scan),
    reader: label || "Reader at this workstation (not signed in)", reader_label_given: Boolean(label),
    /** The outline the reader started from. Null means they started from an empty scan. */
    started_from: x.model,
    /** The expert outline was not shown in the trainer: this is the reader's own correction of the model. */
    expert_outline_shown: false,
    reading_time: { active_seconds: x.activeSeconds, rule: TIME_RULE },
    change: x.stats,
    tools_used: x.strokes ?? {},
    note: "One reader's correction of a research model's outline. A training target only after curation; it does not change any model by itself.",
  };
}
