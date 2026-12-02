// The archive round trip for one scan, through the running app, written down as a record.
//
//   node scripts/pacs_roundtrip.mjs BMETS0105 02            reads only: connection, query, retrieve, verify
//   node scripts/pacs_roundtrip.mjs BMETS0105 02 --send     also stores: the examination if the archive
//                                                           lacks it, then the outlines (SEG) and report (SR)
//
// The app must be running (npm run dev -- --port 3130) with the archive configured on its server
// (SIIM_API_KEY in .env.local, or LESIONLEDGER_DICOMWEB_URL for another archive such as Orthanc).
// This script holds no key: it asks the app, as the PACS panel does. --send writes to the archive,
// so it is never the default. Exit code 0 only when the round trip verified.
import { writeFileSync } from "node:fs";

const [patient, tp] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const sending = process.argv.includes("--send");
const BASE = process.env.LESIONLEDGER_URL || "http://localhost:3130";
if (!patient || !/^\d\d$/.test(tp ?? "")) { console.error("usage: node scripts/pacs_roundtrip.mjs <patient> <scan, two digits> [--send]"); process.exit(2); }

const steps = [];
async function ask(action) {
  const res = await fetch(`${BASE}/api/pacs`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ action, patient, tp }) });
  const answer = await res.json();
  steps.push({ step: action, ...answer });
  console.log(`${answer.ok ? "ok  " : "FAIL"} ${action}: ${answer.detail}`);
  for (const c of answer.calls ?? []) console.log(`       ${c.service} ${c.status} ${c.request} (${c.ms} ms)${c.note ? " · " + c.note : ""}`);
  for (const c of answer.checks ?? []) console.log(`       ${c.ok ? "holds" : "DOES NOT HOLD"}: ${c.name}. ${c.detail}`);
  return answer;
}

const which = await fetch(`${BASE}/api/pacs`).then((r) => r.json());
console.log(`archive: ${which.archive} (${which.connected ? "configured" : which.why})`);
let verified = false;
if (which.connected && (await ask("status")).ok) {
  let held = await ask("look");
  if (sending && held.ok && !held.source) { await ask("send-source"); held = await ask("look"); }
  if (held.source) await ask("retrieve");
  if (sending && held.source) await ask("send");
  verified = (await ask("verify")).ok === true;
}
const record = {
  what: "One scan's round trip through an imaging archive over DICOMweb, as the app's server saw it (scripts/pacs_roundtrip.mjs). Every status is the archive's own answer.",
  archive: which.archive, patient, scan: Number(tp), ran_at: new Date().toISOString(), stored_in_this_run: sending, verified, steps,
};
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
if (out) { writeFileSync(out, JSON.stringify(record, null, 1) + "\n"); console.log("written", out); }
process.exit(verified ? 0 : 1);
