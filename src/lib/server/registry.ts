import { readFile } from "node:fs/promises";
import path from "node:path";
import { respond, type Call } from "../domain/response";

// The lesion registry, read from docs/registry.json (written by scripts/registry.py from
// the expert annotation files of the whole collection). Without the file, nothing is shown.

type Raw = {
  collection: string; link_mm: number;
  totals: { patients: number; scans: number; lesions: number; lesion_measurements: number };
  patients: { id: string; primary: string; sex: string; scans: number; months: (number | null)[]; field: (number | null)[]; radiation: boolean[]; cavity: boolean[]; tracks: { d: (number | null)[]; v: (number | null)[] }[] }[];
};

export type RegistryPatient = {
  id: string; primary: string; scans: number; months: (number | null)[];
  /** Longest diameter of every lesion on every scan. */
  lines: (number | null)[][];
  /** Lesions back after a scan without them, and lesions of 5 mm or more annotated for the first time, over all scans. */
  back: number; fresh: number;
  /** The imaging part of RANO-BM at the last scan. */
  call: Call;
  loaded: boolean;
};

export type Registry = {
  collection: string; linkMm: number; totals: Raw["totals"];
  backLesions: number; backPatients: number; withThree: number;
  /** Lesions that never reach 5 mm, and how concentrated the count is in patients with more than 50 lesions. */
  under5: number; heavyPatients: number; heavyLesions: number; medianPerPatient: number;
  calls: Record<Call, number>;
  patients: RegistryPatient[];
};

export async function registry(loaded: string[]): Promise<Registry | null> {
  let raw: Raw;
  try {
    raw = JSON.parse(await readFile(path.join(process.cwd(), "docs/registry.json"), "utf8"));
  } catch {
    return null;
  }
  const calls: Record<Call, number> = { baseline: 0, complete: 0, partial: 0, stable: 0, progression: 0, not_measurable: 0 };
  const patients = raw.patients.map((p) => {
    const r = respond(p.tracks.map((t, i) => ({ id: i, d: t.d })), p.scans);
    const call = r.scans[r.scans.length - 1].call;
    calls[call]++;
    return {
      id: p.id, primary: p.primary || "Not given", scans: p.scans, months: p.months, lines: p.tracks.map((t) => t.d),
      back: r.scans.reduce((n, s) => n + s.back.length, 0), fresh: r.scans.reduce((n, s) => n + s.fresh.length, 0), call, loaded: loaded.includes(p.id),
    };
  });
  return {
    collection: raw.collection, linkMm: raw.link_mm, totals: raw.totals,
    backLesions: patients.reduce((n, p) => n + p.back, 0), backPatients: patients.filter((p) => p.back).length, withThree: patients.filter((p) => p.scans >= 3).length,
    under5: patients.reduce((n, p) => n + p.lines.filter((d) => Math.max(...d.map((v) => v ?? 0)) < 5).length, 0),
    heavyPatients: patients.filter((p) => p.lines.length > 50).length, heavyLesions: patients.filter((p) => p.lines.length > 50).reduce((n, p) => n + p.lines.length, 0),
    medianPerPatient: [...patients].map((p) => p.lines.length).sort((a, b) => a - b)[Math.floor(patients.length / 2)],
    calls, patients,
  };
}
