#!/bin/bash
# The batch's container models on SageMaker, in three steps that share one registration:
#   bash scripts/aws/batch_models.sh prep [type]               the batch's scans into BraTS atlas space
#   bash scripts/aws/batch_models.sh run  <name> [type]        one container model on the atlas-space cases (GPU)
#   bash scripts/aws/batch_models.sh back <name> [type]        its outlines back onto each scan's own grid
#   bash scripts/aws/batch_models.sh qtim [type]               QTIM Brain-Mets-Seg, preprocessing and prediction (GPU)
#   bash scripts/aws/batch_models.sh status
# <name> is an image copied by scripts/aws/containers/mirror.sh (brats25_1, brats23_1).
# Job names and outputs are kept in scripts/aws/.batch_steps (ignored by git).
set -euo pipefail
cd "$(dirname "$0")/../.."
R=us-east-2; B=$(cat scripts/aws/.bucket)
ACCT=$(aws sts get-caller-identity --query Account --output text)
RULE=$(python3 -c 'import json;print(json.load(open("docs/batch_selection.json"))["rule"])')
BASE="batch/${RULE}"; STEPS=scripts/aws/.batch_steps; touch "$STEPS"
# The account may run one job per machine type and has no CPU-only allowance, so the atlas steps
# (ANTs registration, CPU work) run on GPU machine types the models are not using.
CPU_IMAGE="763104351884.dkr.ecr.us-east-2.amazonaws.com/pytorch-training:2.6.0-gpu-py312-cu126-ubuntu22.04-sagemaker"
MODE=${1:?prep, run, back or status}
CH() { echo "{\"ChannelName\":\"$1\",\"DataSource\":{\"S3DataSource\":{\"S3DataType\":\"S3Prefix\",\"S3Uri\":\"s3://${B}/$2\",\"S3DataDistributionType\":\"FullyReplicated\"}}}"; }
last() { grep "^$1 " "$STEPS" | tail -1 | cut -d' ' -f2; }
out_of() { echo "${BASE}/out/$1/output/"; }   # where a finished job's model.tar.gz lies

job() {  # name image type max-seconds channels-json hyperparameters-json
  aws sagemaker create-training-job --region $R --training-job-name "$1" \
    --role-arn "arn:aws:iam::${ACCT}:role/lesionledger-sagemaker-run" \
    --algorithm-specification "{\"TrainingImage\":\"$2\",\"TrainingInputMode\":\"File\",\"ContainerEntrypoint\":[\"bash\",\"/opt/ml/input/data/code/$7\"]}" \
    --input-data-config "$5" --hyper-parameters "$6" \
    --output-data-config "{\"S3OutputPath\":\"s3://${B}/${BASE}/out/\"}" \
    --resource-config "{\"InstanceType\":\"$3\",\"InstanceCount\":1,\"VolumeSizeInGB\":60}" \
    --stopping-condition "{\"MaxRuntimeInSeconds\":$4}" --tags Key=project,Value=lesionledger --query TrainingJobArn --output text > /dev/null
}
stamp() { date -u +%Y%m%d-%H%M%S; }
aws s3 sync scripts/aws/brats_atlas/ "s3://${B}/${BASE}/code/" --exclude "*.pyc" --exclude "__pycache__/*" --delete --only-show-errors

case "$MODE" in
  prep)
    J="ll-batch-prep-$(stamp)"
    job "$J" "$CPU_IMAGE" "${2:-ml.g6.4xlarge}" 14400 "[$(CH code ${BASE}/code/),$(CH scans ${BASE}/scans/)]" '{"mode":"prep"}' entry.sh
    echo "prep $J" >> "$STEPS"; echo "started $J" ;;
  run)
    NAME=${2:?the model image name}; TYPE=${3:-ml.g5.2xlarge}
    PREP=$(last prep); [ -n "$PREP" ] || { echo "run prep first"; exit 1; }
    REC=$(aws s3 cp "s3://${B}/images/${NAME}.json" - --region $R)
    # The orchestrator's two conventions (brats/core/docker.py): up to 2024 the entrypoint is given
    # "infer --data_path ... --output_path ..."; from 2025 the image's own command reads /input, writes /output.
    STYLE=mlcube; [[ "$NAME" == brats25_* ]] && STYLE=io
    START=$(echo "$REC" | STYLE=$STYLE python3 -c 'import json,os,sys,shlex; r=json.load(sys.stdin); parts=(r.get("entrypoint") or []) if os.environ["STYLE"]=="mlcube" else ((r.get("entrypoint") or []) + (r.get("cmd") or [])); print(" ".join(shlex.quote(x) for x in parts))')
    WORKDIR=$(echo "$REC" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("workdir") or "/")')
    [ -n "$START" ] || { echo "the image record has no start command; look at it before running: $REC"; exit 1; }
    PARAMS=$([ "$NAME" = "brats23_1" ] && echo dummy || echo "")
    HP=$(python3 -c 'import json,sys; print(json.dumps({"style":sys.argv[1],"start":sys.argv[2],"params":sys.argv[3],"workdir":sys.argv[4]}))' "$STYLE" "$START" "$PARAMS" "$WORKDIR")
    J="ll-batch-${NAME//_/-}-$(stamp)"
    job "$J" "${ACCT}.dkr.ecr.${R}.amazonaws.com/lesionledger-${NAME//_/-}:latest" "$TYPE" 14400 "[$(CH code ${BASE}/code/),$(CH atlas "$(out_of "$PREP")")]" "$HP" run_container.sh
    echo "run_${NAME} $J" >> "$STEPS"; echo "started $J on $TYPE" ;;
  back)
    NAME=${2:?the model image name}; PREP=$(last prep); RUN=$(last "run_${NAME}")
    [ -n "$PREP" ] && [ -n "$RUN" ] || { echo "prep and run ${NAME} first"; exit 1; }
    J="ll-batch-back-${NAME//_/-}-$(stamp)"
    job "$J" "$CPU_IMAGE" "${3:-ml.g6.8xlarge}" 7200 "[$(CH code ${BASE}/code/),$(CH scans ${BASE}/scans/),$(CH atlas "$(out_of "$PREP")"),$(CH segs "$(out_of "$RUN")")]" "{\"mode\":\"back\",\"model\":\"${NAME}\"}" entry.sh
    echo "back_${NAME} $J" >> "$STEPS"; echo "started $J" ;;
  qtim)
    # QTIM Brain-Mets-Seg: its own preprocessing and prediction in one GPU job (scripts/aws/qtim/).
    aws s3 sync scripts/aws/qtim/ "s3://${B}/${BASE}/code-qtim/" --exclude "*.pyc" --delete --only-show-errors
    J="ll-batch-qtim-$(stamp)"
    job "$J" "${ACCT}.dkr.ecr.${R}.amazonaws.com/lesionledger-qtim:latest" "${2:-ml.g5.2xlarge}" 14400 "[$(CH code ${BASE}/code-qtim/),$(CH scans ${BASE}/scans/)]" '{}' entry.sh
    echo "run_qtim $J" >> "$STEPS"; echo "started $J" ;;
  status)
    while read -r step j; do printf "%-18s %-48s %s\n" "$step" "$j" "$(aws sagemaker describe-training-job --region $R --training-job-name "$j" --query '[TrainingJobStatus,SecondaryStatus,FailureReason]' --output text 2>/dev/null)"; done < "$STEPS" ;;
  *) sed -n 2,8p "$0" ;;
esac
