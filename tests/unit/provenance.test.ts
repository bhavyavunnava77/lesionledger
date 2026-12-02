import { describe, expect, it } from "vitest";
import { candidates, shared } from "@/lib/server/provenance";

// /api/provenance is served without a sign-in. A model curated for one reader, and a reader's
// personal run, are that reader's own: neither is in the list (the same rule as models.ts).

const VERSIONS = [
  { id: "nnunet-brats2024-dkfz", status: "published", model: "nnU-Net BraTS 2024", reader: null },
  { id: "smoke-4e34", status: "smoke test", model: "Fine-tune", label_kind: "SMOKE TEST: expert annotation", data_snapshot: "4e3453355615", job: "lesionledger-retrain-1", weights_md5: "abc" },
  { id: "curated-dr-a-f087", status: "candidate", model: "Curated for Dr A", reader: "Dr A", label_kind: "reader-specific", job: "ll-crossfit-1" },
];

describe("the candidates anyone may see", () => {
  it("leave out published models and every model curated for one reader", () => {
    const out = shared(VERSIONS);
    expect(out.map((c) => c.id)).toEqual(["smoke-4e34"]);
    expect(out[0]).toMatchObject({ labelSource: "Expert annotation (smoke test), not radiologist corrections", labelSet: "4e3453355615", job: "lesionledger-retrain-1", checkpoint: "md5 abc", verified: false });
    expect(JSON.stringify(out)).not.toMatch(/Dr A|ll-crossfit/);
  });

  it("hold no reader's name or personal record, whatever is on this computer", async () => {
    // Read from the records in this repository (retrain/registry.json, retrain/reviews/).
    const out = await candidates();
    expect(out.filter((c) => /^(personal|curated)-/.test(c.id))).toEqual([]);
    expect(JSON.stringify(out)).not.toMatch(/personalised to|test-synthetic-reader|stand-in/i);
  });
});
