import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { cautions, compare, context } from "@/lib/domain/ledger";
import { check, open } from "@/lib/domain/draft";
import { draftFor } from "@/lib/domain/drafts";
import type { Case, ModelScan } from "@/lib/domain/types";

// The three cases described in docs/EVALUATION.md, checked against the built data: every fact
// stated there about a case is asserted here, so the description cannot drift from the app.

const ROOT = path.resolve(__dirname, "..", "webdata", "ucsd");
const load = <T,>(...p: string[]) => JSON.parse(readFileSync(path.join(ROOT, ...p), "utf8")) as T;
const outlined = (id: string, tp: string, key: string, lesion: string) => load<ModelScan>(id, `${tp}_model${key}.json`).lesions.find((l) => l.lesion === lesion);

describe.skipIf(!existsSync(ROOT))("the three cases, as described", () => {
  it("BMETS0232, scan 3 to 4: a lesion outlined on scans 1 and 2, not on 3, and again on 4", () => {
    const c = load<Case>("BMETS0232", "case.json");
    const row = compare(c, "03", "04").find((r) => r.label === "L1")!;
    expect(row).toMatchObject({ change: "reappeared", seenEarlier: ["01", "02"], needsAccount: true });
    expect([row.track.scans["01"].diameter_mm, row.track.scans["02"].diameter_mm, row.current!.diameter_mm, row.current!.side]).toEqual([4.7, 2.5, 6.1, "right"]);
    expect(row.track.scans["03"]).toBeUndefined();
    expect(row.radiationSince).toEqual(["02", "03"]);
    expect(new Set(c.scans.map((s) => s.field_strength_t))).toEqual(new Set([1.5]));
    expect(cautions(row, context(c, "03", "04")).join(" ")).toContain("A known site, not a new one.");
    expect(outlined("BMETS0232", "04", "", "L1")?.status).toBe("expert_only");            // AURORA
    expect(outlined("BMETS0232", "04", "_nnunet24", "L1")).toMatchObject({ status: "both", dice: 0.895 });
  });

  it("BMETS0105, scan 1 to 2: a small first-outlined focus across a change of scanner, and the models disagree", () => {
    const c = load<Case>("BMETS0105", "case.json");
    const rows = compare(c, "01", "02"), ctx = context(c, "01", "02"), row = rows.find((r) => r.label === "L17")!;
    expect(row).toMatchObject({ change: "new", small: true, needsAccount: true });
    expect([row.current!.diameter_mm, row.current!.side]).toEqual([3.8, "right"]);
    expect(ctx).toMatchObject({ fieldChange: { from: 1.5, to: 3 }, radiationBetween: true });
    expect([ctx.totalPrior, ctx.totalCurrent]).toEqual([23.617, 0.074]);
    const said = cautions(row, ctx).join(" ");
    expect(said).toContain("Scanner changed from 1.5 T to 3 T. A focus this small may be newly visible, not new.");
    expect(said).toContain("Different scanners: GE Medical Systems Signa HDxt on the prior scan, GE Medical Systems DISCOVERY MR750 on this one.");
    expect(outlined("BMETS0105", "02", "", "L17")?.status).toBe("expert_only");            // AURORA
    expect(outlined("BMETS0105", "02", "_nnunet24", "L17")).toMatchObject({ status: "both", dice: 0.583 });
  });

  it("BMETS0224, scan 3 to 4: the illustrative draft says nothing of a lesion that grew, and the check raises it", () => {
    const c = load<Case>("BMETS0224", "case.json");
    const rows = compare(c, "03", "04"), row = rows.find((r) => r.label === "L1")!;
    expect(row).toMatchObject({ change: "larger", pct: 64 });
    expect([row.prior!.diameter_mm, row.current!.diameter_mm, row.current!.side]).toEqual([10.6, 17.4, "left"]);
    const draft = draftFor("BMETS0224", "03", "04");
    expect(draft).toBe("Two treated left-sided lesions, without new lesions.");
    expect(open(check(draft, rows, {})).map((k) => k.row.label)).toEqual(["L1"]);
    expect(context(c, "03", "04")).toMatchObject({ fieldChange: null, radiationBetween: false });
    for (const key of ["", "_nnunet24"]) expect(outlined("BMETS0224", "04", key, "L1")?.status).toBe("both");
  });
});
