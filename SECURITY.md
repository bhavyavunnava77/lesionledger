# Security and data

**What this repository holds.** Code, documentation, and records the tools wrote: model scores, run records and the registry of model versions. It holds no image volumes, no masks, no model weights and no keys. It does hold screenshots that show images from the public collections (`docs/`, `public/site/`), a sample report as a PDF (`docs/report-sample.pdf`) and measurements derived from the collections (`docs/registry.json` and the model records):
- Image volumes, outlines and model outputs stay in folders git ignores (`data/`, `webdata/`, `results/`).
- Keys live only in `.env.local` on the computer that runs the app (`bash scripts/set_keys.sh`), which git also ignores.
- The AWS bucket name and the lists of running jobs stay in ignored files under `scripts/aws/`. The names of finished training jobs are part of the model records (`retrain/registry.json`).

**The data.** The collections are public and de-identified by their publishers (see `NOTICE.md`). Nothing else may be put into this tool's folders without the approvals that data needs.

**Running it.**
- `npm run dev` and `npm start` listen on this computer only (127.0.0.1). `npm run dev:lan` opens the app to the local network, for showing pages on another device; use it only without keys, or on a network you trust (see the next two points).
- The app has no sign-in. Keep these switched off on any copy that others can reach: the SIIM key, saving corrections (`LESIONLEDGER_SAVE_CORRECTIONS`) and copying them to AWS. Every reader's own curated model on that computer is shown on `/reader`; `/models` and `/api/provenance` never list a reader's own model.
- The routes that spend, save or read a private account (Claude, the hackathon server, saved corrections, AWS) answer only on localhost or a host listed in `LESIONLEDGER_ALLOWED_HOSTS`. With `npm run dev:lan`, pages also open from another device on the network. This stops other web pages. It does not stop a program on the same network that forges headers, so on shared Wi-Fi keep the keys off or the port unreachable.
- Request bodies are size-capped.
- Requests to the hackathon server or another archive never follow a redirect (it would carry the key header on), and an answer over 256 MB is not read.
- Every page is sent with headers against framing, MIME sniffing and referrer leaks, and a content policy limited to what cannot break the viewers: `frame-ancestors`, `base-uri`, `form-action`, `object-src`. Scripts are not restricted by a policy: the framework's own inline scripts and the WebGL viewers' workers would need per-request nonces, which this prototype does not have.
- A hosted copy needs `LESIONLEDGER_BASE_URL` and `LESIONLEDGER_ALLOWED_HOSTS`; `scripts/aws/deploy_site.sh` sets them.
- The scripts that start AWS jobs act in the account they are signed in to. Read them before running them.

**The public copy.** It is built from an allow-list, holds no key, and its code makes no outbound request (`LESIONLEDGER_PUBLIC=1`; `tests/unit/public-copy.test.ts`). Known limits, accepted for a short-lived demonstration:
- No rate limit or firewall in front of it. The pages that draw a slice or resize a picture cost processor time on one small server; a flood of requests would slow it, not expose anything.
- The load balancer accepts traffic from CloudFront's address range, not from this one distribution alone, and CloudFront reaches it over plain HTTP inside AWS.
- It shows the model records in `retrain/` and `results/readers/`. Today the only reader labels in them are a stand-in and a synthetic test reader. A real reader's label must not be put on a public copy without their consent.

**Models and containers.** The jobs in `scripts/aws/` and `retrain/` install published model code at the version current when they run (nnU-Net from its repository, containers by tag). They are research runs, recorded with the versions they used (`docs/model_run.json`, `retrain/registry.json`), not pinned builds.

**Reporting a problem.** Write to the repository's owner directly, not in a public issue.
