# Security and data

**What this repository holds.** Code, documentation, and records the tools wrote: model scores, run records and the registry of model versions. It holds no image volumes, no masks, no model weights and no keys. It does hold screenshots that show images from the public collections (`docs/`, `public/site/`), a sample report as a PDF (`docs/report-sample.pdf`) and measurements derived from the collections (`docs/registry.json` and the model records):
- Image volumes, outlines and model outputs stay in folders git ignores (`data/`, `webdata/`, `results/`).
- Keys live only in `.env.local` on the computer that runs the app (`bash scripts/set_keys.sh`), which git also ignores.
- The AWS bucket name and job lists stay in ignored files under `scripts/aws/`.

**The data.** The collections are public and de-identified by their publishers (see `NOTICE.md`). Nothing else may be put into this tool's folders without the approvals that data needs.

**Running it.**
- The app has no sign-in. Keep these switched off on any copy that others can reach: the SIIM key, saving corrections (`LESIONLEDGER_SAVE_CORRECTIONS`) and copying them to AWS. Every reader's own curated model on that computer is shown on `/reader`; `/models` and `/api/provenance` never list a reader's own model.
- The routes that spend, save or read a private account (Claude, the hackathon server, saved corrections, AWS) answer only on localhost or a host listed in `LESIONLEDGER_ALLOWED_HOSTS`. Pages still open from another device on the network. This stops other web pages. It does not stop a program on the same network that forges headers, so on shared Wi-Fi keep the keys off or the port unreachable.
- Request bodies are size-capped.
- A hosted copy needs `LESIONLEDGER_BASE_URL` and `LESIONLEDGER_ALLOWED_HOSTS`; `scripts/aws/deploy_site.sh` sets them.
- The scripts that start AWS jobs act in the account they are signed in to. Read them before running them.

**Reporting a problem.** Write to the repository's owner directly, not in a public issue.
