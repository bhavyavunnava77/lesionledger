#!/bin/bash
# Starts the cross-fitted curated model: one SageMaker GPU job per fold, in parallel.
#   bash retrain/launch_crossfit.sh results/curated/reader-<reader>-<snapshot> [epochs]
#   RETRY=ll-crossfit-<stamp> FOLDS="0 2" TYPES_FOR="ml.g5.xlarge ml.g6.4xlarge" bash retrain/launch_crossfit.sh <set> [epochs]
#       starts those folds of that run again (a fold stuck waiting for a machine), one type per fold
# Then, when they have finished: python -m retrain.collect_crossfit
# Refused unless the cadence says a run is due for this set (retrain/trigger.py). The account runs
# at most four training machines and one per GPU type, so each fold gets its own type.
set -euo pipefail
cd "$(dirname "$0")/.."
SET=${1:?a reader training set folder (python -m retrain.curate ...)}; EPOCHS=${2:-10}
PY=.venv/bin/python
DUE=$($PY -m retrain.trigger "$SET" | $PY -c "import json,sys; d=json.load(sys.stdin); print(d['due'], '|', d['why'])")
[ -n "${RETRY:-}" ] || case "$DUE" in True*) ;; *) echo "No run: ${DUE#*| }"; exit 0 ;; esac
NAME=$(basename "$SET")
B=$(cat scripts/aws/.bucket); R=us-east-2
ACCT=$(aws sts get-caller-identity --query Account --output text)
RULE=$($PY -c 'import json;print(json.load(open("docs/batch_selection.json"))["rule"])')
PREP=$(grep "^prep " scripts/aws/.batch_steps | tail -1 | cut -d' ' -f2)
# Where the reader's scans lie in the bucket (all four sequences of each; a scan the atlas
# registration does not hold is registered inside the job). The batch's scans by default.
SCANS=${SCANS:-batch/${RULE}/scans/}
[ -n "$PREP" ] || { echo "No atlas registration of the batch (scripts/aws/batch_models.sh prep)"; exit 1; }
CODE=/tmp/ll-crossfit-code; rm -rf "$CODE"; mkdir -p "$CODE"
cp retrain/crossfit/crossfit.py retrain/crossfit/entry.sh retrain/train/finetune.py "$CODE/"
aws s3 sync "$CODE/" "s3://${B}/retrain/crossfit-code/" --delete --only-show-errors
aws s3 sync "$SET/" "s3://${B}/retrain/labels/${NAME}/" --delete --only-show-errors
CH() { echo "{\"ChannelName\":\"$1\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/$2\",\"S3DataDistributionType\":\"FullyReplicated\"}}}"; }
TYPES=(ml.g6.xlarge ml.g5.xlarge ml.g6.2xlarge ml.g5.2xlarge)
STAMP=$(date -u +%Y%m%d-%H%M%S); PREFIX="ll-crossfit-${STAMP}"; ONLY=""
if [ -n "${RETRY:-}" ]; then
  PREFIX="${RETRY}-r$(date -u +%H%M%S)"; ONLY=" ${FOLDS:?FOLDS to start again} "
  read -r -a OVR <<< "${TYPES_FOR:?TYPES_FOR, one type per fold}"; i=0
  for f in $FOLDS; do TYPES[$f]=${OVR[$i]}; i=$((i+1)); done
fi
# The fold plan, from the scans of the training set and the batch's test patients.
PLAN=$($PY - "$SET" <<'PYEOF'
import json, sys
from pathlib import Path
from retrain.folds import plan
from retrain.testset import is_test
m = json.loads((Path(sys.argv[1]) / "manifest.json").read_text())
scans = [f"{c['patient']}_{c['scan']}" for c in m["cases"]] + [f"{a['patient']}_{a['scan']}" for a in m.get("set_aside", []) if is_test(a["patient"])]
for f in plan(scans):
    print(f["fold"], ",".join(f["train"]), ",".join(f["predict"]))
PYEOF
)
while read -r FOLD TRAIN PREDICT; do
  [ -z "$ONLY" ] || [[ "$ONLY" == *" $FOLD "* ]] || continue
  JOB="${PREFIX}-f${FOLD}"
  HP=$($PY -c 'import json,sys; print(json.dumps({"fold":sys.argv[1],"epochs":sys.argv[2],"lr":"0.001","train":sys.argv[3],"predict":sys.argv[4]}))' "$FOLD" "$EPOCHS" "$TRAIN" "$PREDICT")
  aws sagemaker create-training-job --region $R --training-job-name "$JOB" \
    --role-arn "arn:aws:iam::${ACCT}:role/lesionledger-sagemaker-run" \
    --algorithm-specification '{"TrainingImage":"763104351884.dkr.ecr.us-east-2.amazonaws.com/pytorch-training:2.6.0-gpu-py312-cu126-ubuntu22.04-sagemaker","TrainingInputMode":"File","ContainerEntrypoint":["bash","/opt/ml/input/data/code/entry.sh"]}' \
    --hyper-parameters "$HP" \
    --input-data-config "[$(CH code retrain/crossfit-code/),$(CH atlas batch/${RULE}/out/${PREP}/output/),$(CH scans "${SCANS}"),$(CH labels retrain/labels/${NAME}/)]" \
    --output-data-config "{\"S3OutputPath\":\"s3://${B}/retrain/crossfit/\"}" \
    --resource-config "{\"InstanceType\":\"${TYPES[$FOLD]}\",\"InstanceCount\":1,\"VolumeSizeInGB\":80}" \
    --stopping-condition '{"MaxRuntimeInSeconds":14400}' \
    --tags Key=project,Value=lesionledger --query TrainingJobArn --output text > /dev/null
  echo "${FOLD} ${JOB} ${TYPES[$FOLD]} ${NAME}" >> scripts/aws/.crossfit_jobs
  echo "started fold ${FOLD}: ${JOB} on ${TYPES[$FOLD]}"
done <<< "$PLAN"
