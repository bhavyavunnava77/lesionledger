#!/bin/bash
# Copies a published model image into the private ECR registry, or builds one from its source,
# on AWS CodeBuild. See README.md beside this file.
#   bash scripts/aws/containers/mirror.sh pull  <name> <docker-hub-image>
#   bash scripts/aws/containers/mirror.sh build <name> <git-url> <commit>
#   bash scripts/aws/containers/mirror.sh status <name>
set -euo pipefail
cd "$(dirname "$0")/../../.."
R=us-east-2; P=lesionledger-mirror
MODE=${1:?pull, build or status}; NAME=${2:?a short name, e.g. brats25_1}
B=$(cat scripts/aws/.bucket)
ACCT=$(aws sts get-caller-identity --query Account --output text)
REPO="${ACCT}.dkr.ecr.${R}.amazonaws.com/lesionledger-${NAME//_/-}"
STATE="scripts/aws/.batch_mirror_${NAME}"

if [ "$MODE" = "status" ]; then
  aws codebuild batch-get-builds --ids "$(cat "$STATE")" --region $R --query 'builds[0].[buildStatus,currentPhase]' --output text
  aws s3 cp "s3://${B}/images/${NAME}.json" - --region $R 2>/dev/null || echo "no record yet"
  exit 0
fi
SOURCE=${3:?the image or the git URL}; COMMIT=${4:-}
[ "$MODE" = "build" ] && [ -z "$COMMIT" ] && { echo "a build needs a pinned commit"; exit 1; }

aws ecr describe-repositories --repository-names "lesionledger-${NAME//_/-}" --region $R >/dev/null 2>&1 \
  || aws ecr create-repository --repository-name "lesionledger-${NAME//_/-}" --region $R --tags Key=project,Value=lesionledger >/dev/null
if ! aws iam get-role --role-name $P >/dev/null 2>&1; then
  aws iam create-role --role-name $P --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=project,Value=lesionledger >/dev/null
  aws iam put-role-policy --role-name $P --policy-name mirror --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[
    {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:${R}:${ACCT}:log-group:/aws/codebuild/${P}*\"},
    {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:GetObjectVersion\"],\"Resource\":\"arn:aws:s3:::${B}/batch/source/*\"},
    {\"Effect\":\"Allow\",\"Action\":\"s3:PutObject\",\"Resource\":\"arn:aws:s3:::${B}/images/*\"},
    {\"Effect\":\"Allow\",\"Action\":\"ecr:GetAuthorizationToken\",\"Resource\":\"*\"},
    {\"Effect\":\"Allow\",\"Action\":[\"ecr:BatchCheckLayerAvailability\",\"ecr:InitiateLayerUpload\",\"ecr:UploadLayerPart\",\"ecr:CompleteLayerUpload\",\"ecr:PutImage\",\"ecr:BatchGetImage\",\"ecr:GetDownloadUrlForLayer\"],\"Resource\":\"arn:aws:ecr:${R}:${ACCT}:repository/lesionledger-*\"}]}"
  sleep 12
fi
src=$(mktemp -d); (cd "$src" && mkdir -p scripts/aws/containers && cp "$OLDPWD/scripts/aws/containers/buildspec.yml" scripts/aws/containers/ && zip -q -r source.zip scripts)
aws s3 cp "$src/source.zip" "s3://${B}/batch/source/mirror.zip" --region $R --only-show-errors
if ! aws codebuild batch-get-projects --names $P --region $R --query 'projects[0].name' --output text 2>/dev/null | grep -q $P; then
  aws codebuild create-project --name $P --region $R \
    --source "{\"type\":\"S3\",\"location\":\"${B}/batch/source/mirror.zip\",\"buildspec\":\"scripts/aws/containers/buildspec.yml\"}" \
    --artifacts '{"type":"NO_ARTIFACTS"}' \
    --environment '{"type":"LINUX_CONTAINER","image":"aws/codebuild/amazonlinux-x86_64-standard:5.0","computeType":"BUILD_GENERAL1_LARGE","privilegedMode":true}' \
    --service-role "arn:aws:iam::${ACCT}:role/${P}" --timeout-in-minutes 120 --tags key=project,value=lesionledger >/dev/null
fi
# PATCH_FILE and PATCH_EXPR (environment): one sed expression applied to one file of the source
# before building, recorded in the image record. Used only when the source no longer builds as published.
ENVV="[{\"name\":\"PATCH_FILE\",\"value\":\"${PATCH_FILE:-}\"},{\"name\":\"PATCH_EXPR\",\"value\":\"${PATCH_EXPR:-}\"},{\"name\":\"MODE\",\"value\":\"${MODE}\"},{\"name\":\"NAME\",\"value\":\"${NAME}\"},{\"name\":\"SOURCE\",\"value\":\"${SOURCE}\"},{\"name\":\"COMMIT\",\"value\":\"${COMMIT}\"},{\"name\":\"REPO\",\"value\":\"${REPO}\"},{\"name\":\"BUCKET\",\"value\":\"${B}\"}]"
ID=$(aws codebuild start-build --project-name $P --region $R --environment-variables-override "$ENVV" --query build.id --output text)
echo "$ID" > "$STATE"
echo "started $ID: $MODE $SOURCE -> $REPO"
