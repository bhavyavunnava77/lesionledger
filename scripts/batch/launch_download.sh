#!/bin/bash
# Fetches the batch's MRI files from TCIA into the private S3 bucket, on AWS CodeBuild.
#   bash scripts/batch/launch_download.sh          (then: bash scripts/batch/launch_download.sh status)
# The files: scripts/batch/download/files.txt (four sequences of every scan of the patients in
# docs/batch_selection.json). About 1 GB. CodeBuild minutes cost cents.
set -euo pipefail
cd "$(dirname "$0")/../.."
R=us-east-2; N=lesionledger-batch-download
B=$(cat scripts/aws/.bucket)
ACCT=$(aws sts get-caller-identity --query Account --output text)
PREFIX="batch/$(python3 -c 'import json;print(json.load(open("docs/batch_selection.json"))["rule"])')/scans/"
# TCIA's public Aspera link for UCSD-BMETS-Longitudinal, as shown on the collection page. It is not a
# secret: the long token is TCIA's own public package address (it names their help desk), the same for everyone.
URL='https://faspex.cancerimagingarchive.net/aspera/faspex/public/package?context=eyJyZXNvdXJjZSI6InBhY2thZ2VzIiwidHlwZSI6ImV4dGVybmFsX2Rvd25sb2FkX3BhY2thZ2UiLCJpZCI6IjEzNDMiLCJwYXNzY29kZSI6ImI5MDI5NmEwNTgxNDhlMGIzZTM1MjY2MDQ4NjRjOWM1ZDQ3YWVkZmMiLCJwYWNrYWdlX2lkIjoiMTM0MyIsImVtYWlsIjoiaGVscEBjYW5jZXJpbWFnaW5nYXJjaGl2ZS5uZXQifQ=='
STATE=scripts/aws/.batch_download

if [ "${1:-}" = "status" ]; then
  ID=$(cat "$STATE"); aws codebuild batch-get-builds --ids "$ID" --region $R --query 'builds[0].[buildStatus,currentPhase]' --output text
  aws s3 ls "s3://${B}/${PREFIX}" --region $R | wc -l | xargs echo "files in S3:"
  exit 0
fi

if ! aws iam get-role --role-name $N >/dev/null 2>&1; then
  aws iam create-role --role-name $N --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=project,Value=lesionledger >/dev/null
  # Only what the job needs: its logs, its own source, and writing the batch folder of the bucket.
  aws iam put-role-policy --role-name $N --policy-name download --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[
    {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:${R}:${ACCT}:log-group:/aws/codebuild/${N}*\"},
    {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:GetObjectVersion\"],\"Resource\":\"arn:aws:s3:::${B}/batch/source/*\"},
    {\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::${B}/batch/*\"},
    {\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::${B}\",\"Condition\":{\"StringLike\":{\"s3:prefix\":\"batch/*\"}}}]}"
  sleep 12   # a new role takes a moment to be usable
fi

zip_dir=$(mktemp -d)
zip -q -r "$zip_dir/source.zip" scripts/batch/download/buildspec.yml scripts/batch/download/pick.py scripts/batch/download/browse.py scripts/batch/download/files.txt
aws s3 cp "$zip_dir/source.zip" "s3://${B}/batch/source/download.zip" --region $R --only-show-errors
if ! aws codebuild batch-get-projects --names $N --region $R --query 'projects[0].name' --output text 2>/dev/null | grep -q $N; then
  aws codebuild create-project --name $N --region $R \
    --source "{\"type\":\"S3\",\"location\":\"${B}/batch/source/download.zip\",\"buildspec\":\"scripts/batch/download/buildspec.yml\"}" \
    --artifacts '{"type":"NO_ARTIFACTS"}' \
    --environment '{"type":"LINUX_CONTAINER","image":"aws/codebuild/amazonlinux-x86_64-standard:5.0","computeType":"BUILD_GENERAL1_MEDIUM"}' \
    --service-role "arn:aws:iam::${ACCT}:role/${N}" --timeout-in-minutes 90 --tags key=project,value=lesionledger >/dev/null
fi
ENVV="[{\"name\":\"BUCKET\",\"value\":\"${B}\"},{\"name\":\"PREFIX\",\"value\":\"${PREFIX}\"},{\"name\":\"PACKAGE_URL\",\"value\":\"${URL}\"},{\"name\":\"PACKAGE_ID\",\"value\":\"1343\"}]"
ID=$(aws codebuild start-build --project-name $N --region $R --environment-variables-override "$ENVV" --query build.id --output text)
echo "$ID" > "$STATE"
echo "started $ID: $(wc -l < scripts/batch/download/files.txt | tr -d ' ') files to s3://${B}/${PREFIX}"
