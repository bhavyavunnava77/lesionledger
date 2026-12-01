#!/bin/bash
# Starts the training job on AWS for one snapshot of curated labels, if a run is due.
#   bash retrain/launch_retrain.sh results/curated/<snapshot> [machine type]
#   bash retrain/launch_retrain.sh results/curated/smoke-<snapshot> ml.g6.xlarge --smoke   (2 epochs, to prove the job runs)
# A real run is refused unless the trigger says it is due (retrain/trigger.py).
set -euo pipefail
cd "$(dirname "$0")/.."
SNAP=${1:?the curated snapshot folder}; TYPE=${2:-ml.g5.xlarge}; MODE=${3:-}
PY=.venv/bin/python
NAME=$(basename "$SNAP")
if [ "$MODE" = "--smoke" ]; then EPOCHS=2; else
  DUE=$($PY -m retrain.trigger "$SNAP" | $PY -c "import json,sys; d=json.load(sys.stdin); print(d['due'], '|', d['why'])")
  case "$DUE" in True*) EPOCHS=50 ;; *) echo "No run: ${DUE#*| }"; exit 0 ;; esac
fi
HOLDOUT=$($PY - <<PYEOF
import glob, os
from retrain.testset import is_test
ids = sorted({os.path.basename(f)[:-len("-t1c.nii.gz")] for f in glob.glob("data/raw/cases/*-t1c.nii.gz")})
print(",".join(s for s in ids if is_test(s.split("_")[0])))
PYEOF
)
B=$(cat scripts/aws/.bucket); R=us-east-2
ACCT=$(aws sts get-caller-identity --query Account --output text)
JOB="lesionledger-retrain-$(date -u +%Y%m%d-%H%M%S)"
aws s3 sync retrain/train/ "s3://${B}/retrain/code/" --exclude "*.pyc" --exclude "__pycache__/*" --delete --only-show-errors
aws s3 sync "$SNAP/" "s3://${B}/retrain/labels/${NAME}/" --delete --only-show-errors
CH() { echo "{\"ChannelName\":\"$1\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/$2\",\"S3DataDistributionType\":\"FullyReplicated\"}}}"; }
aws sagemaker create-training-job --region $R \
  --training-job-name "$JOB" \
  --role-arn "arn:aws:iam::${ACCT}:role/lesionledger-sagemaker-run" \
  --algorithm-specification '{"TrainingImage":"763104351884.dkr.ecr.us-east-2.amazonaws.com/pytorch-training:2.6.0-gpu-py312-cu126-ubuntu22.04-sagemaker","TrainingInputMode":"File","ContainerEntrypoint":["bash","/opt/ml/input/data/code/entry.sh"]}' \
  --hyper-parameters "{\"epochs\":\"${EPOCHS}\",\"lr\":\"0.001\",\"holdout\":\"${HOLDOUT}\"}" \
  --input-data-config "[$(CH code retrain/code/),$(CH scans aurora/scans/),$(CH labels retrain/labels/${NAME}/)]" \
  --output-data-config "{\"S3OutputPath\":\"s3://${B}/retrain/output/\"}" \
  --resource-config "{\"InstanceType\":\"${TYPE}\",\"InstanceCount\":1,\"VolumeSizeInGB\":50}" \
  --stopping-condition '{"MaxRuntimeInSeconds":7200}' \
  --tags Key=project,Value=lesionledger --query TrainingJobArn --output text > /dev/null
echo "$JOB" > scripts/aws/.job_retrain
echo "started $JOB on $TYPE: ${EPOCHS} epochs on ${NAME}, held out ${HOLDOUT}"
