#!/bin/bash
# Starts one GPU job that runs a published model on the scans in the bucket. Nothing is trained.
#   bash scripts/aws/launch_model.sh nnunet_met [machine type]
# The account may run one GPU job per machine type (ml.g5.* or ml.g6.*).
set -euo pipefail
cd "$(dirname "$0")/../.."
MODEL=$1; TYPE=${2:-ml.g5.xlarge}
[ -d "scripts/aws/$MODEL" ] || { echo "no scripts/aws/$MODEL"; exit 1; }
B=$(cat scripts/aws/.bucket); R=us-east-2
# The scans folder in the bucket (the five demo patients by default; the batch: SCANS=batch/<rule>/scans/),
# a tag for the job name, and the time limit in seconds.
SCANS=${SCANS:-aurora/scans/}; TAG=${TAG:-}; MAX=${MAX:-5400}
ACCT=$(aws sts get-caller-identity --query Account --output text)
JOB="lesionledger-${MODEL//_/-}${TAG:+-$TAG}-$(date -u +%Y%m%d-%H%M%S)"
aws s3 sync "scripts/aws/$MODEL/" "s3://${B}/${MODEL}/code/" --exclude "*.pyc" --exclude "__pycache__/*" --delete --only-show-errors
aws sagemaker create-training-job --region $R \
  --training-job-name "$JOB" \
  --role-arn "arn:aws:iam::${ACCT}:role/lesionledger-sagemaker-run" \
  --algorithm-specification '{"TrainingImage":"763104351884.dkr.ecr.us-east-2.amazonaws.com/pytorch-training:2.6.0-gpu-py312-cu126-ubuntu22.04-sagemaker","TrainingInputMode":"File","ContainerEntrypoint":["bash","/opt/ml/input/data/code/entry.sh"]}' \
  --input-data-config "[{\"ChannelName\":\"code\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/${MODEL}/code/\",\"S3DataDistributionType\":\"FullyReplicated\"}}},{\"ChannelName\":\"scans\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/${SCANS}\",\"S3DataDistributionType\":\"FullyReplicated\"}}}]" \
  --output-data-config "{\"S3OutputPath\":\"s3://${B}/${MODEL}/output/\"}" \
  --resource-config "{\"InstanceType\":\"${TYPE}\",\"InstanceCount\":1,\"VolumeSizeInGB\":30}" \
  --stopping-condition "{\"MaxRuntimeInSeconds\":${MAX}}" \
  --tags Key=project,Value=lesionledger --query TrainingJobArn --output text > /dev/null
if [ -n "$TAG" ]; then echo "$JOB" >> "scripts/aws/.batch_jobs"; else echo "$JOB" > "scripts/aws/.job_${MODEL}"; fi
echo "started $JOB on $TYPE"
