import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Case, CaseIndex, TissueCase } from "../domain/types";
import type { Standards } from "../domain/standards";

// Cases are read from webdata/, which scripts/build_cases.py writes from the public
// TCIA collections. The folder is not in git; see docs/DATA_CHECK.md to rebuild it.

export const WEBDATA = path.join(process.cwd(), "webdata");
const ID = /^[A-Za-z0-9_]+$/;

async function json<T>(...parts: string[]): Promise<T | null> {
  if (!parts.every((p) => ID.test(p.replace(/\.json$/, "")))) return null;
  try {
    return JSON.parse(await readFile(path.join(WEBDATA, ...parts), "utf8")) as T;
  } catch {
    return null;
  }
}

export const caseIndex = async () => (await json<CaseIndex>("index.json")) ?? { ucsd: [], yale: [] };
export const followUpCase = (id: string) => json<Case>("ucsd", id, "case.json");
export const standardsFor = (id: string) => json<Standards>("ucsd", id, "standards.json");
export const tissueCase = (id: string) => json<TissueCase>("yale", id, "case.json");

export async function slideSize(id: string): Promise<{ width: number; height: number } | null> {
  if (!ID.test(id)) return null;
  try {
    const [w, h] = await Promise.all(["slide_w.txt", "slide_h.txt"].map((f) => readFile(path.join(WEBDATA, "yale", id, f), "utf8")));
    return { width: Number(w), height: Number(h) };
  } catch {
    return null;
  }
}
