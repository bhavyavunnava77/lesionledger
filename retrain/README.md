# The retraining loop

How a reader's correction could become a better model, stage by stage, and what of it exists.

**Read this first.** No model for use has been trained here. No radiologist has corrected a case in the trainer yet, so there is nothing real to train on. Two runs have used the collection's expert outlines in place of a radiologist's corrections:
- **30 Nov 2026, smoke test:** the training job, end to end. It is entered in the registry as "smoke test, not for use".
- **1 Dec 2026, the whole cycle:** one reader's curated model, cross-fitted on AWS, scored on patients each version never saw, gated, and registered as that stand-in reader's candidate. The gate held it back (below).

The stages that do not need reader data are tested and run today on real results.

| Stage | Code | State |
|---|---|---|
| 1. Collect: a reader corrects a model's outline, timed. The saved files are copied to the private S3 bucket (`corrections/<reader>/`) and `pull.py` brings every reader's files down for curation | the app: `/trainer`, `src/components/trainer.tsx`, `src/app/api/corrections`, `src/lib/server/aws.ts`; `pull.py` | Built and tested in the browser. The S3 leg was checked once with a labelled wiring file (up, down, then removed; 30 Nov 2026). Used by nobody but us: the bucket holds no reader's correction. |
| 2. Curate: two readers must agree before a correction is a label | `curate.py` | Rules tested (`tests/test_pipeline.py`). Run on real data: 0 labels, because no corrections exist. |
| 3. Freeze a test set by patient | `testset.py` | Tested. Of the five demo patients, one (BMETS0099) is a test patient. |
| 4. Train: fine-tune the published model on the curated labels | `train/finetune.py`, `train/entry.sh`, `launch_retrain.sh` | **Run once, as a smoke test** (details below). Never run on readers' corrections. |
| 5. Gate: score the candidate against the current model, by lesion size | `gate.py` | Tested. Runs today on the two published models: it answers "not enough test data". |
| 6. Release: registry, shadow first, a person signs | `registry.py`, `registry.json` | Tested. Holds four versions: the two published models, the smoke test (not for use) and the stand-in reader's curated model (a candidate). No version trained on a radiologist's corrections. |
| Cadence: retrain on data, not on the calendar | `trigger.py` | Tested. Today: "0 new curated scans; a run needs 50". |
| The monthly review: a fixed day for the check, never for the release | `review.py`, `reviews/` | Tested. Run for 30 Nov 2026: no run due. The AWS schedule is written down below and not set up in any account. |
| After a run: score it on the held-out scans and enter it in the registry | `collect.py` | Run once, on the smoke test. |
| A model personalised to one reader: their own corrections only, a few real optimizer steps from the published weights, a checkpoint of its own | `curate.py --reader`, `personalize.py`, `personal/entry.sh`, `launch_personalize.sh`, `collect_personalize.py` | Proven end to end once with **synthetic** edits (1 Dec 2026, SageMaker job lesionledger-personal-20261201-034005-mlg5xlarge, NVIDIA A10G): a correction saved through the app, the reader's set, optimizer steps, a new checkpoint, a strict reload, inference, and the published file unchanged. Three steps moved 282 of the published model's 292 weight tensors (loss 2.30, 2.25, 2.18); the checkpoint (sha256 c9a03bf9…) came back intact, a strict reload gave the trained network's output exactly, and the published file's checksum did not change. The new one-class head after three steps marks most of the patch as lesion: expected, and the reason this proves the mechanism, not quality. The browser test `personalisation end to end` repeats the first half live and checks the job's record. Synthetic edits prove the plumbing; whether a personalised model helps a reader needs real reader sessions, and none has happened. A personalised model is never shown in the app. |
| A mixture of experts: the published models stay as they are, and a small router learns from the curated labels which expert to trust for which kind of region; refitted on a CPU in seconds at each review | `mixture.py`, `tests/test_mixture.py` | Built and tested. Tried on the model batch with the expert annotation standing in for readers, leaving each patient out in turn (1 Dec 2026, below). It does not beat the best single model, because the models miss the same small foci. Never shown as a reader in the app; a reader's own mixture is described on `/reader`. |
| Every radiologist their own curated model: a workspace per reader (`results/readers/<slug>/`: their curated model's outlines, their mixture rows and report), their own router, their own cadence, their own versions in the registry, their reading time from the trainer; each scored only against their own outlines; a fair queue for the four training machines | `readers.py`, `cycle.py`, `collect_crossfit.py`, `mixture.py` (`build_rows_for`, `lesion_table`), `tests/test_cycle.py` | Built and tested with several synthetic readers. Run for real on the one stand-in reader; no second radiologist exists yet. |
| The cycle: one pass of the whole loop, on a cadence. It builds the label sets (shared, and one per reader), applies the cadence rule to each, starts one cross-fitted training run, collects it, rebuilds the mixture with the curated model as one more expert, refits that reader's router, gates both against the best published model with the beyond-chance rule, and records the pass | `cycle.py`, `folds.py`, `crossfit/crossfit.py`, `crossfit/entry.sh`, `launch_crossfit.sh`, `collect_crossfit.py`, `tests/test_cycle.py` | Built and tested. Run end to end once, 1 Dec 2026, on the stand-in reader (below). |
| What readers and judges see | the app: `/models` (what is on AWS now, read from SageMaker and S3 when the page opens; a card per model, the review, the gate), `/reader` (a reader's own summary, their own curated model and their mixture; the shared `/models` page never lists a reader's model), `/agreement` (two readers) | Built and tested in the browser. |

Every threshold is in `config.py` with the reason for it.

## Run what runs

```bash
.venv/bin/python -m unittest retrain.tests.test_pipeline -v      # the rules
.venv/bin/python -m retrain.testset                               # who is a test patient
.venv/bin/python -m retrain.curate                                # readers' corrections -> labels
.venv/bin/python -m retrain.gate --current "" --candidate nnunet24   # the two models that have run
.venv/bin/python -m retrain.registry
.venv/bin/python -m retrain.review                                # the monthly check, as of today
```

## The schedule

The check runs on the first Monday of each month. On AWS that is one EventBridge Scheduler rule, `cron(0 14 ? * 2#1 *)`, that runs `python -m retrain.review --launch`. The rule is not set up in any account: a standing rule that can start GPU jobs should be switched on by the account's owner, once readers' corrections exist.

The review fixes the day of the check, never the day of a release. If fewer than 50 new agreed scans from 10 patients have arrived, it writes "no run due" and stops. If a run is due it starts one training job; `collect.py` then scores the result against the model it started from and enters it in the registry as a candidate. A person promotes it to shadow, and later to released, with `registry.promote`, which refuses without a passed gate and a name.

## Why it is built this way

- **A correction is not a label.** One reader's outline is an opinion. A label needs two readers who agree on every region; the rest goes to a third reader. Two readers means two people: labels are normalised, so "Dr Lee" and "Dr. Lee" are one reader. A focus both outlined within 3 mm but with no voxel in common goes to the third reader too; it is not lost. Saves made in seconds, and any made with the expert outline on screen, are set aside.
- **The test set is a rule, not a list.** A patient is in or out by a fixed hash of the patient's id, so nobody can move a patient after seeing results. All scans of a patient go together.
- **The gate can say "I cannot tell".** With fewer than 30 lesions in a size band, a difference between two models is chance, and the gate does not decide. On the 58 lesions of the demo scans that is its answer.
- **Retraining starts on data.** Fifty new curated scans from at least ten patients, at most once a month. A weekly run on three corrections is training on noise.
- **The loop must not feed itself.** A correction that starts from a model's outline inherits its blind spots. The record says what each correction started from (`started_from`, or an empty scan), so a share of from-scratch outlines can be required.
- **Fine-tuning can forget.** We do not have the base model's training data. The job uses a low learning rate and few epochs, and the gate must include untreated cases before anything is released.
- **Readers get their work back.** Everyone shares the published models and, once one exists, the shared curated model, each with its card on `/models`. Each reader also gets their own curated model and their own summary on `/reader`: time, decisions, and how far their corrections moved a model's outline.
- **Per-reader models are an instrument, not a second reader.** A model trained on one reader's corrections agrees with that reader by construction. It can measure how readers differ; it must not be shown back to the same reader as a second opinion.
- **Nothing promotes itself.** A version is a candidate until the gate passes and a named person moves it to shadow, where it runs beside the current model before it replaces it.

## What the training job does

`launch_retrain.sh <snapshot>` asks `trigger.py` whether a run is due, then starts one SageMaker GPU job. `train/finetune.py` registers each scan to the BraTS SRI-24 atlas, writes the set in nnU-Net's layout with one class (lesion core, which is what the trainer captures), applies the base model's own preprocessing plan, and fine-tunes from the published weights with a new last layer. It then outlines the held-out scans and writes `run.json`, which pins the version: base weights, label snapshot, settings, weights checksum.

`curate.py --from-expert` builds a stand-in label set from the collection's expert outlines, so the job can be smoke-tested before any reader has used the trainer. A model trained on it is not for use, and its manifest says so.

The base model's licence is non-commercial (CC BY-NC 4.0). A fine-tuned version inherits it.

## The smoke test of 30 Nov 2026

One run of the whole loop on stand-in labels, to prove the code executes. It is not a result about any model.

- **Labels:** `curate.py --from-expert`: the expert outlines of the 16 scans of the four non-test demo patients (snapshot `4e3453355615`). Not reader corrections.
- **Job:** one SageMaker GPU job (ml.g6.xlarge, NVIDIA L4). Fine-tune of the DKFZ nnU-Net for BraTS 2024 metastases: 2 epochs of 250 iterations, learning rate 0.001, one class (lesion core), 457 seconds of training. Training loss went from -0.21 to -0.61 (from the job's log on the day; not in a committed record).
- **Held out:** the four scans of the test patient (BMETS0099), never in training. The fine-tuned version outlined 4 of 4 lesions from 5 to under 10 mm and 0 of 1 under 5 mm, with no extra marks. The published model it started from: the same lesions, and 1 extra mark.
- **Gate:** "not enough test data". Five lesions cannot tell two models apart, and the gate says so.
- **Registry:** entered as `smoke-4e3453355615-2a2416e1`, status "smoke test". It is not shown in the app as a second reader and must not be used.
- **What it took:** three attempts. The first stopped loading the published weights (the file stores layers that share weights under one name; fixed by letting nnU-Net's own loader fill the network). The second trained, then stopped on the name of the saved checkpoint (fixed). The third completed. 2,906 billable seconds of GPU in all (read from AWS on the day; not in a committed record).


## The mixture of experts, tried on the model batch (1 Dec 2026)

**The idea.** The experts are four independent published models in five rows: QTIM, nnU-Net BraTS 2024, the BraTS-METS 2023 winner, and AURORA in two modes. The 2025 winner is left out because it was very likely trained on these patients.
- Every region any expert outlines becomes one row. The row records which experts marked it, their volumes, its size, and the scan's context (3 T, radiation since the previous scan, cavity).
- A weighted logistic router, with every patient weighing the same, learns which regions the reference keeps.
- For each region it keeps, the mixture uses the outline of the expert most trusted for regions of that size.
- In use, the reference is the curated reader labels. The router refits in seconds at every monthly review; no GPU, and no expert forgets anything.

**The test.** On the 20 batch patients, leaving each patient out in turn, with the expert annotation standing in for readers:
- The router and its threshold are fitted on the other 19 patients.
- The threshold allows no more extra marks per scan than QTIM alone makes on those patients.
- Lesions are matched by the app's 3 mm rule. Every single expert scored this way reproduces `docs/batch_scores.json` for all 1464 lesions, and its extra marks per scan.

`python -m retrain.mixture rows` then `python -m retrain.mixture evaluate` writes `reviews/mixture-batch.json` and `mixture/router-batch-expert.json`.

| Hard calls (no expert outline within 3 mm on the scan before) | 2 to under 5 mm | 5 to under 10 mm | Extra marks per scan |
|---|---|---|---|
| QTIM alone | 79 / 160 | 59 / 91 | 0.35 |
| Vote of 2 or more experts | 65 / 160 | 60 / 91 | 0.16 |
| Mixture | 80 / 160 | 61 / 91 | 0.41 |
| Any expert at all (the ceiling) | 84 / 160 | 64 / 91 | 2.0 |

**What it says:**
- **No gain over QTIM alone.** The mixture minus QTIM is +1 lesion from 2 to under 5 mm (95% interval over patients −3 to +5) and +2 from 5 to under 10 mm (0 to +6).
- **The reason is the ceiling.** Even counting every mark of every expert, only 84 of the 160 small hard calls are reached, against 79 for QTIM.
- **The experts miss the same foci.** 76 of 160 small hard calls from 2 to under 5 mm, and 27 of 91 from 5 to under 10 mm, were outlined by the expert team and by none of these models, in either AURORA mode. Many of those were faint on the day and clear on the next scan, and the expert team saw every scan.
- **What follows:** mixing published models cannot close this gap. Only the readers' own corrections, through the retraining loop, can add what no expert learned. Once a fine-tuned model exists, it joins the mixture as another expert, and the router learns from readers when to trust it.

**Limits:**
- 20 patients, one expert team's outlines, and agreement rather than accuracy.
- The router's only signals are the experts' masks and the scan's context. Image features, such as how bright a region is, were not tried.
- One more small hard call is not a gain. In the gate's own band (all lesions under 5 mm) this mixture outlined 284 of 865 against QTIM's 285, with 0.41 extra marks per scan against 0.35, and the paired interval above includes zero. The gate now also asks that a gain be beyond chance (`config.MUST_BEAT_CHANCE`, below).
- The best published model (QTIM) and the mixture's extra-mark budget were chosen on the same 20 patients the gate scores on, so neither is an independent check. That needs patients outside the batch.

## The cycle, and each reader's curated model (1 Dec 2026)

**One reader, one curated model, one router.** Every reader's own corrections train that reader's curated model: the published nnU-Net, fine-tuned. Every reader also gets their own router over the shared experts. The shared model still needs two readers who agree. A reader's curated model is that reader's tool. It agrees with them by construction, so it is never shown as an independent second reader.

**Cross-fitted, so every score is on unseen patients.**
- A reader's training patients are dealt into four folds by a fixed hash (`folds.py`).
- Each fold's job trains on the other three folds and outlines its own, so every training patient is outlined by a version that never saw it.
- Every fold also outlines the frozen test patients, and on those the four versions vote; that vote is the release candidate.
- The jobs reuse the batch's atlas registration, so no scan is registered twice, and the curated model sees exactly the registration the BraTS models saw.
- The four folds run in parallel, one per machine type, because the account runs at most four training machines and one of each type.

**The pass, on a cadence.** `python -m retrain.cycle [--stand-in] [--launch] [--register] [--rescore]`:
- A daily look is cheap.
- Training happens at most once a month per set, and only when 50 new scans from 10 patients have arrived (`trigger.py`, now per reader).
- While a run is in flight, a pass only waits. Nothing new starts while any job holds a machine, or when AWS cannot be asked.
- A finished run is collected and registered before anything new starts for that reader.
- A run that failed is started at most once more in those 30 days (`config.MAX_LAUNCHES_PER_WINDOW`); after that a person looks at it.
- One reader's failure never stops the others' pass. A scan with nothing to score is recorded, not a crash. Reader labels that would share a workspace are refused and listed in the record.
- When it has finished, a pass collects it, rebuilds the mixture with "curated" as one more expert, refits that reader's router (`mixture/router-<reader>.json`), and gates both.
- Gate 1 covers every patient, each outlined by a version that never saw it. Gate 2 covers the frozen test patients alone, with those scans' own extra marks.
- With `--register`, the result enters the registry as a candidate for that reader; nothing is promoted without a person.
- `--rescore` scores and gates each reader's latest finished run again. With `--register` it replaces a candidate's recorded gate answer and dates the change (`registry.rescore`); a version a person has promoted keeps the answer they signed for.
- Each pass is written to `reviews/cycle-<date>-<time>.json` (kept on the computer, not in git), and the newest also to `reviews/cycle-latest.json`.
- On AWS the pass would be one EventBridge Scheduler rule, `cron(0 13 * * ? *)`, running `python -m retrain.cycle --launch --register`. It is not set up: the account's owner switches on anything that can start GPU jobs.

**The gate now asks about chance.** In the target band (under 5 mm), a candidate's gain over the current model must hold when patients are resampled: the 95% interval of the gain must lie above zero (`config.MUST_BEAT_CHANCE`). Without paired lesions the gate answers as before.

**The stand-in reader.** Until a radiologist has used the trainer, `--stand-in` makes the collection's expert annotation one reader, "ucsd-neuroradiologist (stand-in)":
- It covers 70 scans of the 19 non-test batch patients. The one test patient (BMETS0177, 4 scans) is never trained on.
- No reading time exists for it, and none is invented.
- The labels it trains on are the same outlines every model is scored against. That is fair only because each patient is outlined by a version that never saw that patient.

### The first full cycle, 1 Dec 2026 (stand-in reader)

**What ran.**
- **Training:** run `ll-crossfit-20261201-152158`. Four folds, 50 to 54 training scans each, fine-tuned from the DKFZ nnU-Net for 10 epochs of 250 iterations at learning rate 0.001.
- **Machines:** NVIDIA A10G and L4, one job per machine type. Folds 1 and 2 ran as first started. Fold 0 was started three times and fold 3 twice, each time on another machine type, after waiting for AWS capacity (from the job list on the launching computer, which git ignores).
- **Compute:** 8,280 billable GPU seconds (2,371 + 2,279 + 2,061 + 1,569; 2.3 hours), about $3 to $4. Billable seconds and cost were read from AWS on the day and are not in a committed record. The registry holds each fold's training seconds (1,666, 1,612, 1,484 and 995).
- **Then:** `python -m retrain.cycle --stand-in --register` collected the folds, rebuilt the mixture with the curated model as one more expert, refitted the reader's router (`mixture/router-ucsd-neuroradiologist-stand-in.json`), gated, and entered `curated-ucsd-neuroradiologist-stand-in-f0874bdce2bc` in the registry as a candidate for that reader.
- **The passes after it:** each found the reader's set not due ("0 new curated scans") and started no new run, which is the cadence working. The finished run was scored and gated again. After the scoring of extra marks changed, the candidate's recorded gate answer in the registry was replaced (`gate_rescored` in `registry.json`, with its date); it is still a candidate.

**Results.** Every patient is outlined by a version that never trained on that patient. Lesions are matched by the app's 3 mm rule against the expert annotation.

| | Hard calls, 2 to under 5 mm | Hard calls, 5 to under 10 mm | All lesions under 5 mm (the gate's band) | Extra marks per scan |
|---|---|---|---|---|
| nnU-Net BraTS 2024 (where the curated model started) | 45 / 160 | 56 / 91 | 163 / 865 | 0.18 |
| **Curated model** (fine-tuned on the reader's corrections) | **55 / 160** | **60 / 91** | **227 / 865** | 0.77 |
| QTIM (best published model) | 79 / 160 | 59 / 91 | 285 / 865 | 0.35 |
| Mixture of all six rows | 80 / 160 | 62 / 91 | 284 / 865 | 0.39 |

**The gate's answers:**
- **Curated model against the model it started from: fail, on extra marks.**
  - The reader's corrections made it outline 64 more lesions under 5 mm.
  - That gain holds beyond chance: 95% interval over patients +25 to +112.
  - It also made 0.59 more extra marks per scan (0.77 against 0.18), and the limit is 0.25.
  - In short, the loop moved the model in the right direction, and the gate held it back for its false marks.
- **Curated model against QTIM: fail.** It is still well below QTIM on small foci: 58 fewer under 5 mm (interval −135 to +4).
- **Mixture against QTIM: fail, within chance.** It found 1 fewer lesion under 5 mm (interval −11 to +9).
- **Frozen test patient alone:** "not enough test data". It is one patient (BMETS0177, 4 scans), outlined by the folds' vote.

**What a next cycle would change, in order of evidence:**
1. Cut the curated model's extra marks. Two options: a minimum size or confidence for a new mark, or train on whole scans with more background, since the fine-tune samples around lesions.
2. Fine-tune for longer, once more labels exist.
3. Let the router weigh the curated model with image features.

None of these was run. The stand-in labels are one expert team's outlines, and every result here is agreement with that team, not accuracy.

## Every radiologist gets their own curated model

**Who gets a model.** Each radiologist who corrects outlines in the trainer gets the same five things, kept apart from everyone else's:

| Their own | Where | What it holds |
|---|---|---|
| Training set | `results/curated/reader-<slug>-<snapshot>/` (`curate.py --reader`) | Their latest correction of each scan. It leaves out test patients, saves under 20 seconds, and saves made with the expert outline on screen. |
| Curated model | `results/readers/<slug>/curated/`, registry versions with `"reader"` | The published nnU-Net fine-tuned on their corrections, cross-fitted. |
| Router | `retrain/mixture/router-<slug>.json` | Which expert to trust, learned from what they keep. |
| Scores and gate | `results/readers/<slug>/mixture_report.json`, `reviews/cycle-*.json` | Every expert, their model and their mixture, scored against their own outlines on patients the model never saw. |
| Feedback | the cycle record's `reading_time` | Corrections, median active seconds per scan and total minutes, only as the trainer recorded them. |

**Scored on their own outlines.**
- Lesions, sizes and hard calls come from the reader's own masks (`mixture.lesion_table`).
- A hard call is judged against that reader's own previous scan. If they did not outline the previous scan, the lesion is not counted as a hard call either way, and the record says the previous scan was not read.
- Their test-patient outlines are scored on and never trained on. They pass the same rule as training labels first (not saved too quickly, the expert outline not on screen).
- An outline saved on the app's cropped display grid is placed on the scan's grid before scoring.

**One pass covers everyone.** `python -m retrain.cycle --launch --register` does the following for each reader:
- It waits on a run that is in flight.
- It collects a run that has finished, rebuilds their mixture, refits their router, gates, and registers.

It then starts at most one new run, because one run fills the account's four machines. The queue puts readers without a curated model first, then the most new scans waiting, then name. Each run takes about 40 minutes once its machines have started (the first run's longest fold was billed 2,371 seconds), so with daily passes and the monthly limit per reader, about 30 readers a month fit before the queue backs up. Past that, ask AWS for more training machines.

**The shared model** is trained the same way, from scans two readers agree on, in the workspace `shared`. It is the one model the app may show to everyone, once it passes the gate and a person promotes it.

**What a reader's model is for.** It is trained on their corrections, so it agrees with them by construction. It can do two things: pre-outline their cases the way they would, and show how far they differ from the shared model. It is never shown to them, or to anyone, as an independent second reader. The app's `/models` page lists no reader's model.

**Not done:**
- A reader's model starts from the published weights, not from the shared curated model. Starting from the shared model will suit readers with few corrections, once a shared model exists.
- The training job can register scans outside the model batch (a reader's own cases), but that path has not yet run on AWS.
- `/reader` shows every reader's model held on that computer. The app has no sign-in, so it cannot show each reader only their own.

## Vetting: what a reader's model may outline on its own authority (2 Dec 2026)

**The finding behind it.** The curated model failed the gate on one thing: extra marks, 0.77 per scan against 0.18 where it started. Looking at those marks (all on this computer, from the outlines already collected; nothing was run on AWS):
- 0.77 per scan over 74 scans is 57 extra marks.
- About half of them sit where no published model marks anything: 28 of the 57. They are small: a median of 2.65 µL (2.2 mm) (`results/readers/<reader>/second_look.json`).

**The rule** (`vetting.py`). The loop already says a correction becomes a label only when two readers agree. The same rule, for models:
- **Stands:** a mark of the curated model that a published model also makes at the same place. It is part of the curated model's outline.
- **Second look:** a mark the curated model makes alone. It is held back from the outline and listed for the reader as a question.

There is no threshold, so nothing is fitted and nothing can be overfitted. The published models are the witnesses; the reader's own model and the mixture are not.

**The result.** Same scoring as before: every patient outlined by a version that never trained on it.

| | Hard calls, 2 to under 5 mm | All lesions under 5 mm | Extra marks per scan | Gate against the model it started from |
|---|---|---|---|---|
| nnU-Net BraTS 2024 (where it started) | 45 / 160 | 163 / 865 | 0.18 | |
| Curated model, as trained | 55 / 160 | 227 / 865 | 0.77 | Fail: extra marks rose by 0.59, limit 0.25 |
| **Curated model, vetted** | **53 / 160** | **211 / 865** | **0.39** | **Pass:** +48 lesions under 5 mm (+17 to +88 over patients, beyond chance), extra marks rose by 0.21 |

- **Vetting keeps most of the gain and removes half the extra marks.** Of the 64 lesions under 5 mm the corrections added, 48 remain.
- **Against QTIM it still fails,** and clearly: 74 fewer lesions under 5 mm (−158 to −8 over patients). The vetted model is better than the model it started from, not the best model to show.
- **The second-look list** (`results/readers/<slug>/second_look.json`): 53 places on 74 scans that only the curated model marked. The reader had outlined 25 of them, lesions no published model marked, and had not outlined 28. Each answer is a label no published model could supply, which makes this list the most useful reading for the next cycle.

**Limits.**
- The rule was chosen after looking at these 20 patients. It has no fitted number, but the choice of rule is still a choice made with the results in view. The frozen test patient is one patient: too few to confirm it. New patients are needed.
- The reader here is the stand-in: the collection's expert outlines.
- A screen that puts the second-look questions to the reader one by one is not built. `/reader` shows the count and the list is a file.
- The vetted model is the candidate plus this rule. The registry holds one candidate with both gate answers; a person who promotes it must say which.

