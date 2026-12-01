#!/bin/bash
# Last lines of the current AWS job's log.  bash scripts/aws/logs.sh [lines]
cd "$(dirname "$0")/../.."; JOB=$(cat "${JOBFILE:-scripts/aws/.job}"); N=${1:-40}
S=$(aws logs describe-log-streams --region us-east-2 --log-group-name /aws/sagemaker/TrainingJobs --log-stream-name-prefix "$JOB" --query 'logStreams[0].logStreamName' --output text 2>/dev/null | head -1)
[ -z "$S" ] || [ "$S" = "None" ] && { echo "no log yet"; exit 0; }
aws logs get-log-events --region us-east-2 --log-group-name /aws/sagemaker/TrainingJobs --log-stream-name "$S" --limit "$N" --query 'events[].message' --output text | tr '\t' '\n' | cut -c1-${WIDTH:-260}
