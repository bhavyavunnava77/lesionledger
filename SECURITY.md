# Security and data

**What this repository holds.** Code, documentation, and records the tools wrote: model scores, run records and the registry of model versions. It holds no patient data, no images, no model weights and no keys:
- Images, outlines and model outputs stay in folders git ignores (`data/`, `webdata/`, `results/`).
- Keys live only in `.env.local` on the computer that runs the app (`bash scripts/set_keys.sh`), which git also ignores.
- The AWS bucket name and job lists stay in ignored files under `scripts/aws/`.

**The data.** The collections are public and de-identified by their publishers (see `NOTICE.md`). Nothing else may be put into this tool's folders without the approvals that data needs.

**Running it.**
- The app has no sign-in. Keep these switched off on any copy that others can reach: the SIIM key, saving corrections (`LESIONLEDGER_SAVE_CORRECTIONS`) and copying them to AWS. Every reader's own curated model on that computer is shown on `/reader`.
- The scripts that start AWS jobs act in the account they are signed in to. Read them before running them.

**Reporting a problem.** Write to the repository's owner directly, not in a public issue.
