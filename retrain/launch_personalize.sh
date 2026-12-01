#!/bin/bash
# Starts one SageMaker GPU job that personalises the published model to one reader's set.
#   bash retrain/launch_personalize.sh results/curated/reader-<reader>-<snapshot> [machine type]
# Then: python -m retrain.collect_personalize
# A few optimizer steps on a few patches: minutes of GPU time, about a dollar at most.
set -euo pipefail
cd "$(dirname "$0")/.."
SET=${1:?a reader training set folder (python -m retrain.curate --reader ...)}; TYPE=${2:-ml.g5.xlarge}
grep -q '"scope": "reader"' "$SET/manifest.json" || { echo "Not a reader's training set: $SET"; exit 1; }
NAME=$(basename "$SET")
B=$(cat scripts/aws/.bucket); R=us-east-2
ACCT=$(aws sts get-caller-identity --query Account --output text)
JOB="lesionledger-personal-$(date -u +%Y%m%d-%H%M%S)-${TYPE//[^a-z0-9]/}"
JOB=${JOB:0:63}
mkdir -p /tmp/ll-personal-code && cp retrain/personalize.py retrain/personal/entry.sh /tmp/ll-personal-code/
aws s3 sync /tmp/ll-personal-code/ "s3://${B}/personal/code/" --delete --only-show-errors
aws s3 sync "$SET/" "s3://${B}/personal/sets/${NAME}/" --delete --only-show-errors
CH() { echo "{\"ChannelName\":\"$1\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/$2\",\"S3DataDistributionType\":\"FullyReplicated\"}}}"; }
aws sagemaker create-training-job --region $R \
  --training-job-name "$JOB" \
  --role-arn "arn:aws:iam::${ACCT}:role/lesionledger-sagemaker-run" \
  --algorithm-specification '{"TrainingImage":"763104351884.dkr.ecr.us-east-2.amazonaws.com/pytorch-training:2.6.0-gpu-py312-cu126-ubuntu22.04-sagemaker","TrainingInputMode":"File","ContainerEntrypoint":["bash","/opt/ml/input/data/code/entry.sh"]}' \
  --input-data-config "[$(CH code personal/code/),$(CH scans aurora/scans/),$(CH labels personal/sets/${NAME}/)]" \
  --output-data-config "{\"S3OutputPath\":\"s3://${B}/personal/output/\"}" \
  --resource-config "{\"InstanceType\":\"${TYPE}\",\"InstanceCount\":1,\"VolumeSizeInGB\":30}" \
  --stopping-condition '{"MaxRuntimeInSeconds":2400}' \
  --tags Key=project,Value=lesionledger --query TrainingJobArn --output text > /dev/null
echo "$JOB" >> scripts/aws/.job_personal_all
echo "started $JOB on $TYPE for $NAME"
