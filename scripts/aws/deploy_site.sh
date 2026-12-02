#!/bin/bash
# The public link: the app as a container on AWS, behind one HTTPS address.
#
#   CodeBuild (builds the image) -> ECR (keeps it) -> ECS on Fargate (runs it, no server to manage)
#   -> a load balancer that only CloudFront may reach -> CloudFront (the HTTPS link)
#
#   bash scripts/aws/deploy_site.sh upload     source zip and display files to the private bucket
#   bash scripts/aws/deploy_site.sh build      build and push the image (about 10 minutes)
#   bash scripts/aws/deploy_site.sh infra      network rules, load balancer, service, CloudFront (once)
#   bash scripts/aws/deploy_site.sh release    run the newest image
#   bash scripts/aws/deploy_site.sh status     the link, and whether the copy is healthy
#   bash scripts/aws/deploy_site.sh down       stop the running copy (the link then answers with an error; nothing is deleted)
#
# The public copy holds no key and cannot send or save: see the Dockerfile. It costs about
# two dollars a day while it runs (one small Fargate task and one load balancer).
set -euo pipefail
cd "$(dirname "$0")/../.."
R=us-east-2; N=lesionledger-site
B=$(cat scripts/aws/.bucket)
ACCT=$(aws sts get-caller-identity --query Account --output text)
REPO="${ACCT}.dkr.ecr.${R}.amazonaws.com/${N}"
STATE=scripts/aws/.site   # ids of what was created, one per line (ignored by git)
touch "$STATE"
get() { grep "^$1=" "$STATE" | tail -1 | cut -d= -f2- || true; }
put() { grep -v "^$1=" "$STATE" > "$STATE.tmp" || true; echo "$1=$2" >> "$STATE.tmp"; mv "$STATE.tmp" "$STATE"; }

upload() {
  local zip; zip=$(mktemp -d)/source.zip
  # An allow-list, as in .dockerignore. No env file, no scripts but the build recipe.
  zip -q -r "$zip" package.json package-lock.json next.config.ts tsconfig.json Dockerfile .dockerignore src public \
    docs/*.json retrain/registry.json retrain/reviews retrain/mixture/router-*.json \
    results/readers/*/gate.json results/readers/*/mixture_report.json results/readers/*/second_look.json \
    scripts/aws/site/buildspec.yml -x '*.DS_Store'
  if zipinfo -1 "$zip" | grep -E '(^|/)\.env'; then echo "An env file got into the zip. Stopping."; exit 1; fi
  aws s3 cp "$zip" "s3://${B}/site/source.zip" --region $R --only-show-errors
  aws s3 sync webdata/ "s3://${B}/site/webdata/" --region $R --delete --only-show-errors --exclude '*.DS_Store'
  echo "uploaded: source $(du -h "$zip" | cut -f1), display files $(du -sh webdata | cut -f1)"
}

build() {
  aws ecr describe-repositories --repository-names $N --region $R >/dev/null 2>&1 || aws ecr create-repository --repository-name $N --region $R --image-scanning-configuration scanOnPush=true --tags Key=project,Value=lesionledger >/dev/null
  if ! aws iam get-role --role-name ${N}-build >/dev/null 2>&1; then
    aws iam create-role --role-name ${N}-build --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=project,Value=lesionledger >/dev/null
    aws iam put-role-policy --role-name ${N}-build --policy-name build --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[
      {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:${R}:${ACCT}:log-group:/aws/codebuild/${N}*\"},
      {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:GetObjectVersion\"],\"Resource\":\"arn:aws:s3:::${B}/site/*\"},
      {\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::${B}\",\"Condition\":{\"StringLike\":{\"s3:prefix\":\"site/*\"}}},
      {\"Effect\":\"Allow\",\"Action\":\"ecr:GetAuthorizationToken\",\"Resource\":\"*\"},
      {\"Effect\":\"Allow\",\"Action\":[\"ecr:BatchCheckLayerAvailability\",\"ecr:InitiateLayerUpload\",\"ecr:UploadLayerPart\",\"ecr:CompleteLayerUpload\",\"ecr:PutImage\",\"ecr:BatchGetImage\",\"ecr:GetDownloadUrlForLayer\"],\"Resource\":\"arn:aws:ecr:${R}:${ACCT}:repository/${N}\"}]}"
    sleep 12   # a new role takes a moment to be usable
  fi
  local TAG; TAG=$(date -u +%Y%m%d-%H%M%S)
  local ENVV="[{\"name\":\"BUCKET\",\"value\":\"${B}\"},{\"name\":\"REPO\",\"value\":\"${REPO}\"},{\"name\":\"TAG\",\"value\":\"${TAG}\"}]"
  if ! aws codebuild batch-get-projects --names $N --region $R --query 'projects[0].name' --output text 2>/dev/null | grep -q $N; then
    aws codebuild create-project --name $N --region $R \
      --source "{\"type\":\"S3\",\"location\":\"${B}/site/source.zip\",\"buildspec\":\"scripts/aws/site/buildspec.yml\"}" \
      --artifacts '{"type":"NO_ARTIFACTS"}' \
      --environment '{"type":"LINUX_CONTAINER","image":"aws/codebuild/amazonlinux-x86_64-standard:5.0","computeType":"BUILD_GENERAL1_MEDIUM","privilegedMode":true}' \
      --service-role "arn:aws:iam::${ACCT}:role/${N}-build" --timeout-in-minutes 40 --tags key=project,value=lesionledger >/dev/null
  fi
  local ID; ID=$(aws codebuild start-build --project-name $N --region $R --environment-variables-override "$ENVV" --query build.id --output text)
  put build "$ID"; put tag "$TAG"
  echo "started build $ID (image tag $TAG)"
}

infra() {
  local VPC SUBNETS PL
  VPC=$(aws ec2 describe-vpcs --region $R --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
  SUBNETS=$(aws ec2 describe-subnets --region $R --filters Name=vpc-id,Values=$VPC Name=default-for-az,Values=true --query 'Subnets[].SubnetId' --output text | tr '\t' ',')
  PL=$(aws ec2 describe-managed-prefix-lists --region $R --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text)
  # Two doors. The load balancer opens only to CloudFront; the app opens only to the load balancer.
  if [ -z "$(get sg_alb)" ]; then
    local A T
    A=$(aws ec2 create-security-group --region $R --group-name ${N}-alb --description "LesionLedger public copy: CloudFront to the load balancer" --vpc-id $VPC --query GroupId --output text)
    aws ec2 authorize-security-group-ingress --region $R --group-id $A --ip-permissions "IpProtocol=tcp,FromPort=80,ToPort=80,PrefixListIds=[{PrefixListId=$PL}]" >/dev/null
    T=$(aws ec2 create-security-group --region $R --group-name ${N}-task --description "LesionLedger public copy: the load balancer to the app" --vpc-id $VPC --query GroupId --output text)
    aws ec2 authorize-security-group-ingress --region $R --group-id $T --ip-permissions "IpProtocol=tcp,FromPort=3000,ToPort=3000,UserIdGroupPairs=[{GroupId=$A}]" >/dev/null
    put sg_alb $A; put sg_task $T
  fi
  if [ -z "$(get alb)" ]; then
    local ALB TG
    ALB=$(aws elbv2 create-load-balancer --region $R --name $N --type application --scheme internet-facing --subnets ${SUBNETS//,/ } --security-groups "$(get sg_alb)" --tags Key=project,Value=lesionledger --query 'LoadBalancers[0].LoadBalancerArn' --output text)
    TG=$(aws elbv2 create-target-group --region $R --name $N --protocol HTTP --port 3000 --vpc-id $VPC --target-type ip --health-check-path /api/status --health-check-interval-seconds 20 --healthy-threshold-count 2 --query 'TargetGroups[0].TargetGroupArn' --output text)
    aws elbv2 create-listener --region $R --load-balancer-arn $ALB --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TG >/dev/null
    put alb $ALB; put tg $TG
    put alb_dns "$(aws elbv2 describe-load-balancers --region $R --load-balancer-arns $ALB --query 'LoadBalancers[0].DNSName' --output text)"
  fi
  if ! aws iam get-role --role-name ${N}-run >/dev/null 2>&1; then
    # Lets ECS fetch the image and write logs. The app itself gets no AWS permissions at all (no task role).
    aws iam create-role --role-name ${N}-run --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=project,Value=lesionledger >/dev/null
    aws iam attach-role-policy --role-name ${N}-run --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
    sleep 12
  fi
  aws logs create-log-group --region $R --log-group-name /ecs/$N 2>/dev/null || true
  aws logs put-retention-policy --region $R --log-group-name /ecs/$N --retention-in-days 14
  aws ecs describe-clusters --region $R --clusters lesionledger --query 'clusters[0].status' --output text 2>/dev/null | grep -q ACTIVE || aws ecs create-cluster --region $R --cluster-name lesionledger --tags key=project,value=lesionledger >/dev/null
  release
  if [ -z "$(get cf_id)" ]; then
    local CFG OUT
    CFG=$(mktemp)
    # Pages and API calls go straight through, never cached. Display files and built scripts are cached at the edge.
    cat > "$CFG" <<JSON
{"CallerReference":"${N}-$(date +%s)","Comment":"LesionLedger public copy","Enabled":true,"HttpVersion":"http2and3","PriceClass":"PriceClass_100",
 "Origins":{"Quantity":1,"Items":[{"Id":"app","DomainName":"$(get alb_dns)","CustomOriginConfig":{"HTTPPort":80,"HTTPSPort":443,"OriginProtocolPolicy":"http-only","OriginReadTimeout":60}}]},
 "DefaultCacheBehavior":{"TargetOriginId":"app","ViewerProtocolPolicy":"redirect-to-https","Compress":true,
   "AllowedMethods":{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}},
   "CachePolicyId":"4135ea2d-6df8-44a3-9df3-4b5a84be39ad","OriginRequestPolicyId":"216adef6-5c7f-47e4-b989-5492eafa07d3"},
 "CacheBehaviors":{"Quantity":2,"Items":[
   {"PathPattern":"/data/*","TargetOriginId":"app","ViewerProtocolPolicy":"redirect-to-https","Compress":true,"AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"]},"CachePolicyId":"658327ea-f89d-4fab-a63d-7e88639e58f6"},
   {"PathPattern":"/_next/static/*","TargetOriginId":"app","ViewerProtocolPolicy":"redirect-to-https","Compress":true,"AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"]},"CachePolicyId":"658327ea-f89d-4fab-a63d-7e88639e58f6"}]}}
JSON
    OUT=$(aws cloudfront create-distribution --distribution-config "file://$CFG" --query 'Distribution.[Id,DomainName]' --output text)
    put cf_id "$(echo "$OUT" | cut -f1)"; put cf_domain "$(echo "$OUT" | cut -f2)"
    release   # again, now that the link exists: the app is told its own public address
  fi
  status
}

release() {
  local TAG; TAG=$(get tag)
  aws ecr describe-images --region $R --repository-name $N --image-ids imageTag=$TAG >/dev/null || { echo "Image $TAG is not in the registry yet. Run: build"; exit 1; }
  # The link others use, once CloudFront has one: the app answers its own pages' requests at
  # that address only (LESIONLEDGER_ALLOWED_HOSTS) and writes it into the sign-off cards' links.
  local CF ENVV="[]"; CF=$(get cf_domain)
  [ -z "$CF" ] || ENVV="[{\"name\":\"LESIONLEDGER_ALLOWED_HOSTS\",\"value\":\"${CF}\"},{\"name\":\"LESIONLEDGER_BASE_URL\",\"value\":\"https://${CF}\"}]"
  local DEF
  DEF=$(aws ecs register-task-definition --region $R --family $N --requires-compatibilities FARGATE --network-mode awsvpc --cpu 1024 --memory 2048 \
    --runtime-platform cpuArchitecture=X86_64,operatingSystemFamily=LINUX --execution-role-arn "arn:aws:iam::${ACCT}:role/${N}-run" \
    --container-definitions "[{\"name\":\"app\",\"image\":\"${REPO}:${TAG}\",\"essential\":true,\"environment\":${ENVV},\"readonlyRootFilesystem\":false,\"portMappings\":[{\"containerPort\":3000,\"protocol\":\"tcp\"}],\"logConfiguration\":{\"logDriver\":\"awslogs\",\"options\":{\"awslogs-group\":\"/ecs/${N}\",\"awslogs-region\":\"${R}\",\"awslogs-stream-prefix\":\"app\"}}}]" \
    --tags key=project,value=lesionledger --query 'taskDefinition.taskDefinitionArn' --output text)
  if aws ecs describe-services --region $R --cluster lesionledger --services $N --query 'services[0].status' --output text 2>/dev/null | grep -q ACTIVE; then
    aws ecs update-service --region $R --cluster lesionledger --service $N --task-definition "$DEF" --desired-count 1 --force-new-deployment >/dev/null
  else
    local VPC SUBNETS
    VPC=$(aws ec2 describe-vpcs --region $R --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
    SUBNETS=$(aws ec2 describe-subnets --region $R --filters Name=vpc-id,Values=$VPC Name=default-for-az,Values=true --query 'Subnets[].SubnetId' --output text | tr '\t' ',')
    aws ecs create-service --region $R --cluster lesionledger --service-name $N --task-definition "$DEF" --desired-count 1 --launch-type FARGATE \
      --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$(get sg_task)],assignPublicIp=ENABLED}" \
      --load-balancers "targetGroupArn=$(get tg),containerName=app,containerPort=3000" --health-check-grace-period-seconds 120 \
      --deployment-configuration "deploymentCircuitBreaker={enable=true,rollback=true}" --tags key=project,value=lesionledger >/dev/null
  fi
  echo "released image $TAG"
}

status() {
  local ID; ID=$(get build)
  [ -n "$ID" ] && echo "build:   $(aws codebuild batch-get-builds --ids "$ID" --region $R --query 'builds[0].[buildStatus,currentPhase]' --output text | tr '\t' ' ')"
  aws ecs describe-services --region $R --cluster lesionledger --services $N --query 'services[0].[runningCount,desiredCount,deployments[0].rolloutState]' --output text 2>/dev/null | awk '{print "service: " $1 " of " $2 " running, rollout " $3}' || true
  [ -n "$(get tg)" ] && echo "health:  $(aws elbv2 describe-target-health --region $R --target-group-arn "$(get tg)" --query 'TargetHealthDescriptions[].TargetHealth.State' --output text)"
  [ -n "$(get cf_id)" ] && echo "link:    https://$(get cf_domain)  ($(aws cloudfront get-distribution --id "$(get cf_id)" --query 'Distribution.Status' --output text))"
  return 0
}

down() {
  aws ecs update-service --region $R --cluster lesionledger --service $N --desired-count 0 >/dev/null
  echo "The copy is stopped. The link now answers with an error. Start it again with: release"
  echo "The load balancer still costs about 55 cents a day until it is deleted in the AWS console."
}

case "${1:-status}" in upload|build|infra|release|status|down) "$1" ;; *) sed -n 2,14p "$0" ;; esac
