// Are the keys on this computer accepted? Asks the running app (not the services directly),
// so it checks the same code the app uses. Prints answers only, never a key.
//
//   node scripts/check_keys.mjs            (the app must be running on :3130)
//
// What it does:
//   1. /api/status           which Claude provider the app sees
//   2. /api/siim?check=1     one read on the hackathon server (a count; nothing is sent)
//   3. /api/link             one real Claude call: a test sentence about the 3.8 mm focus in
//                            BMETS0105, scans 1 to 2. Costs a fraction of a cent.
const BASE = process.env.LESIONLEDGER_URL || "http://localhost:3130";
const get = (p) => fetch(BASE + p).then((r) => r.json());

const status = await get("/api/status").catch(() => null);
if (!status) { console.log(`The app is not answering on ${BASE}. Start it first.`); process.exit(1); }
console.log(`Claude provider: ${status.ai.provider}${status.ai.model ? ` (${status.ai.model})` : ""}`);

const siim = await get("/api/siim?check=1");
console.log(`Hackathon server: ${siim.connected ? `${siim.check.detail} (${siim.check.status})` : "no key on this computer"}`);

if (status.ai.provider === "none") { console.log("Claude: no key on this computer, so no call was made."); process.exit(0); }
const draft = "Marked interval decrease in intracranial metastatic burden. There is a 4 mm enhancing focus on the right at image 96. No other change.";
const res = await fetch(`${BASE}/api/link`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ case: "BMETS0105", prior: "01", current: "02", draft }) });
const out = await res.json();
if (out.status !== "ok") { console.log(`Claude: ${out.status}. ${out.message}`); process.exit(1); }
console.log(`Claude answered in ${(out.latencyMs / 1000).toFixed(1)} s (${out.model}). Proposals that passed the rules: ${out.links.length}; dropped: ${out.dropped}.`);
for (const l of out.links) console.log(`  ${l.label}  "${l.quote}"  ${l.sure ? "clear" : "possible"}${l.issues.length ? "  " + l.issues.join(" ") : ""}`);
const hit = out.links.some((l) => l.label === "L17");
console.log(hit ? "Expected link found: the sentence was tied to L17." : "The sentence was NOT tied to L17. Look at the prompt before relying on this.");
process.exit(hit ? 0 : 1);
