import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { Case, CaseIndex, ModelScan, TissueCase } from "../domain/types";
import type { Standards } from "../domain/standards";

// Cases are read from webdata/, which scripts/build_cases.py writes from the public
// TCIA collections. The folder is not in git; see docs/DATA_CHECK.md to rebuild it.

// Read from disk at run time and never bundled: the comment tells the bundler not to trace the folder.
export const WEBDATA = path.join(/*turbopackIgnore: true*/ process.cwd(), "webdata");
const ID = /^[A-Za-z0-9_]+$/;

async function json<T>(...parts: string[]): Promise<T | null> {
  if (!parts.every((p) => ID.test(p.replace(/\.json$/, "")))) return null;
  try {
    return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ WEBDATA, ...parts), "utf8")) as T;
  } catch {
    return null;
  }
}

export const caseIndex = async () => (await json<CaseIndex>("index.json")) ?? { ucsd: [], yale: [] };
/**
 * A follow-up case, with the record of any model run beside it. A model is named as having
 * run only when its record is on disk for that scan (scripts/model_slot.py writes it).
 */
export async function followUpCase(id: string): Promise<Case | null> {
  const c = await json<Case>("ucsd", id, "case.json");
  if (!c) return null;
  const models: Record<string, ModelScan> = {};
  for (const s of c.scans) {
    const m = await json<ModelScan>("ucsd", id, `${s.tp}_model.json`);
    if (m && Array.isArray(m.lesions)) models[s.tp] = m;
  }
  const first = Object.values(models)[0];
  if (!first) return c;
  // Further models: 02_model_<key>.json beside the first model's record.
  const moreModels: Record<string, ModelScan[]> = {};
  try {
    for (const name of (await readdir(path.join(/*turbopackIgnore: true*/ WEBDATA, "ucsd", id))).sort()) {
      const m = /^(\d\d)_model_([a-z0-9]+)\.json$/.exec(name);
      if (!m || !models[m[1]]) continue;
      const rec = await json<ModelScan>("ucsd", id, name);
      if (rec && Array.isArray(rec.lesions)) (moreModels[m[1]] ??= []).push({ ...rec, key: m[2] });
    }
  } catch { /* no further models */ }
  return { ...c, models, moreModels, ai: { model: first.model, version: first.version, ran_at: first.ran_at } };
}
export const standardsFor = (id: string) => json<Standards>("ucsd", id, "standards.json");
export const tissueCase = (id: string) => json<TissueCase>("yale", id, "case.json");

export async function slideSize(id: string): Promise<{ width: number; height: number } | null> {
  if (!ID.test(id)) return null;
  try {
    const [w, h] = await Promise.all(["slide_w.txt", "slide_h.txt"].map((f) => readFile(path.join(/*turbopackIgnore: true*/ WEBDATA, "yale", id, f), "utf8")));
    return { width: Number(w), height: Number(h) };
  } catch {
    return null;
  }
}
