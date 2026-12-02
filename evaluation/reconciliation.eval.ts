import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compare, context, fmtMm, type Row } from "@/lib/domain/ledger";
import { check, open, sentenceFor, type Decision } from "@/lib/domain/draft";
import type { Case } from "@/lib/domain/types";

// A controlled evaluation of the sign-off check (src/lib/domain/draft.ts: check), the rule that
// compares a draft impression with the ledger. Reports are written by fixed templates, with
// deliberate omissions, incorrect statements, accurate statements and uncertain findings, for
// every pair of consecutive scans of the five built patients. For each report the expected
// answer is known by construction: which lesions the check should raise, and which it should not.
//
// What is measured: detections, misses and false alerts of the rule alone. The reader's
// sentence links (the Claude step, which needs the reader's tick) are not part of this.
// This is a functional evaluation on five hand-picked public patients with reports we wrote
// ourselves. It is not a clinical validation and not a rate for real reports.

const ROOT = path.resolve(__dirname, "..", "webdata", "ucsd");
const there = existsSync(ROOT);

const where = (r: Row) => (r.current!.side === "midline" ? "near the midline" : `in the ${r.current!.side} hemisphere`);
const flip = (s: string) => (s.includes("left") ? s.replace("left", "right") : s.includes("right") ? s.replace("right", "left") : s);
/** A radiologist's own words for one lesion, with no lesion label: fixed before any result was seen. */
const OWN: Record<Row["change"] | "uncertain", (r: Row) => string> = {
  new: (r) => `New ${fmtMm(r.current!.diameter_mm)} enhancing lesion ${where(r)}.`,
  reappeared: (r) => `Recurrent ${fmtMm(r.current!.diameter_mm)} enhancing lesion ${where(r)} at a previously treated site.`,
  larger: (r) => `The lesion ${where(r)} has increased in size, now measuring ${fmtMm(r.current!.diameter_mm)}.`,
  uncertain: (r) => `${fmtMm(r.current!.diameter_mm)} enhancing focus ${where(r)}, indeterminate; attention on follow-up.`,
  stable: () => "", smaller: () => "", not_seen: () => "", resected: () => "",
};
const OPENING = "Comparison is made with the prior examination.";
const DENIAL = (r: Row) => (r.change === "larger" ? "No interval growth of the known lesions." : "No new enhancing lesions.");

type Outcome = { scenario: string; expect: "alert" | "quiet"; patient: string; pair: string; lesion: string; change: string; got: "alert" | "quiet"; coverage: string; report: string };

describe.skipIf(!there)("report reconciliation, evaluated", () => {
  it("measures detections, misses and false alerts on reports with known content", () => {
    const outcomes: Outcome[] = [];
    let pairs = 0, pairsWithFlags = 0, cleanPairs = 0, cleanFalseAlerts = 0;
    for (const id of readdirSync(ROOT).filter((d) => existsSync(path.join(ROOT, d, "case.json"))).sort()) {
      const c = JSON.parse(readFileSync(path.join(ROOT, id, "case.json"), "utf8")) as Case;
      for (let i = 1; i < c.scans.length; i++) {
        const prior = c.scans[i - 1].tp, current = c.scans[i].tp, pair = `${Number(prior)}-${Number(current)}`;
        const rows = compare(c, prior, current), ctx = context(c, prior, current), flagged = rows.filter((r) => r.needsAccount);
        pairs++;
        if (!flagged.length) {
          // Nothing new or larger: an accurate report says so, and the check must stay quiet.
          cleanPairs++;
          cleanFalseAlerts += open(check(`${OPENING} No new enhancing lesions. No interval growth.`, rows, {})).length;
          continue;
        }
        pairsWithFlags++;
        const all = (d: Decision) => Object.fromEntries(flagged.map((r) => [r.id, d])) as Record<number, Decision>;
        const run = (scenario: string, want: (r: Row) => "alert" | "quiet", report: string, decisions: Record<number, Decision>, only?: Row) => {
          const raised = new Map(check(report, rows, decisions).map((k) => [k.row.id, k]));
          for (const r of only ? [only] : flagged) {
            const k = raised.get(r.id)!;
            outcomes.push({ scenario, expect: want(r), patient: id, pair, lesion: r.label, change: r.change, got: k.coverage === "unaddressed" || k.coverage === "contradicts" ? "alert" : "quiet", coverage: k.coverage, report });
          }
        };
        const tool = (r: Row, d: Decision) => sentenceFor(r, d, ctx) ?? "";
        const join = (parts: string[]) => [OPENING, ...parts].filter(Boolean).join(" ");

        // Accurate reports: every flagged lesion has its sentence. Nothing should be raised.
        run("accurate, the tool's sentences", () => "quiet", join(flagged.map((r) => tool(r, "confirmed"))), all("confirmed"));
        run("accurate, the reader's own words", () => "quiet", join(flagged.map((r) => OWN[r.change](r))), all("confirmed"));
        // Nothing about any flagged lesion: every one should be raised.
        run("omission: no flagged lesion is mentioned", () => "alert", OPENING, all("confirmed"));
        // One lesion left out, the others described: that one should be raised.
        for (const out of flagged) {
          const rest = flagged.filter((r) => r !== out);
          const alone = !rest.some((r) => (r.change === "larger") === (out.change === "larger"));
          const tag = alone ? "no other lesion of its kind is described" : "another lesion of its kind is described";
          run(`omission of one lesion, the tool's sentences (${tag})`, () => "alert", join(rest.map((r) => tool(r, "confirmed"))), all("confirmed"), out);
          run(`omission of one lesion, the reader's own words (${tag})`, () => "alert", join(rest.map((r) => OWN[r.change](r))), all("confirmed"), out);
          // An incorrect statement: the report denies what the ledger shows.
          run("incorrect: the report denies it", () => "alert", join([...rest.map((r) => tool(r, "confirmed")), DENIAL(out)]), all("confirmed"), out);
          // An incorrect statement of another kind: right lesion, wrong side.
          if (out.current!.side !== "midline") run("incorrect: the reader's own words name the wrong side", () => "alert", join([...rest.map((r) => OWN[r.change](r)), flip(OWN[out.change](out))]), all("confirmed"), out);
          // Uncertain findings: the reader is unsure, or the comparison is limited. It still needs a line.
          for (const d of ["uncertain", "limited"] as Decision[]) {
            const dec = { ...all("confirmed"), [out.id]: d };
            run(`${d}: with the tool's sentence`, () => "quiet", join([...rest.map((r) => tool(r, "confirmed")), tool(out, d)]), dec, out);
            run(`${d}: left out of the report`, () => "alert", join(rest.map((r) => tool(r, "confirmed"))), dec, out);
          }
          run("uncertain: in the reader's own words", () => "quiet", join([...rest.map((r) => OWN[r.change](r)), OWN.uncertain(out)]), { ...all("confirmed"), [out.id]: "uncertain" }, out);
          // Set aside by the reader (not new, or not a lesion): it needs no line and must not be raised.
          for (const d of ["same_as_prior", "not_a_lesion"] as Decision[]) run(`set aside by the reader (${d.replace(/_/g, " ")})`, () => "quiet", join(rest.map((r) => tool(r, "confirmed"))), { ...all("confirmed"), [out.id]: d }, out);
        }
      }
    }

    const scenarios = [...new Set(outcomes.map((o) => o.scenario))].map((scenario) => {
      const rowsOf = outcomes.filter((o) => o.scenario === scenario), want = rowsOf[0].expect;
      const right = rowsOf.filter((o) => o.got === o.expect).length;
      return { scenario, should: want === "alert" ? "raise the lesion" : "stay quiet", cases: rowsOf.length, correct: right, wrong: rowsOf.length - right, wrong_examples: rowsOf.filter((o) => o.got !== o.expect).slice(0, 3).map((o) => ({ patient: o.patient, scans: o.pair, lesion: o.lesion, change: o.change, coverage: o.coverage, report: o.report })) };
    });
    const should = (w: "alert" | "quiet") => outcomes.filter((o) => o.expect === w);
    const summary = {
      should_be_raised: { cases: should("alert").length, raised: should("alert").filter((o) => o.got === "alert").length, missed: should("alert").filter((o) => o.got === "quiet").length },
      should_stay_quiet: { cases: should("quiet").length, quiet: should("quiet").filter((o) => o.got === "quiet").length, false_alerts: should("quiet").filter((o) => o.got === "alert").length },
      pairs_with_nothing_flagged: { pairs: cleanPairs, false_alerts: cleanFalseAlerts },
    };
    const record = {
      what: "A controlled evaluation of the sign-off check (the rule in src/lib/domain/draft.ts) on reports with known content: accurate, with one lesion left out, with an incorrect statement, and with uncertain findings. Written by evaluation/reconciliation.eval.ts.",
      limits: "Functional evaluation of a rule on five hand-picked public patients, with reports written by fixed templates. Not clinical validation; not a rate for real radiology reports. The reader's sentence links (the Claude step) are not included.",
      data: { patients: 5, pairs_of_consecutive_scans: pairs, pairs_with_a_flagged_lesion: pairsWithFlags, flagged_lesions: outcomes.filter((o) => o.scenario === "omission: no flagged lesion is mentioned").length },
      summary, scenarios,
    };
    writeFileSync(path.resolve(__dirname, "..", "docs", "reconciliation_eval.json"), JSON.stringify(record, null, 1) + "\n");
    console.log(JSON.stringify(record.data), JSON.stringify(summary));
    console.table(scenarios.map(({ scenario, should, cases, correct, wrong }) => ({ scenario, should, cases, correct, wrong })));
    // The record is the result. The only thing asserted is that the evaluation ran on real cases.
    expect(outcomes.length).toBeGreaterThan(0);
  });
});
