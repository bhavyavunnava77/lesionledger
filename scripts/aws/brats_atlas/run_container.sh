#!/bin/bash
# Runs inside a BraTS challenge container on SageMaker, the way the BraTS orchestrator runs it
# with Docker (brats/core/docker.py, run_container), in one of its two conventions:
#   mlcube (algorithms up to 2024): cases in /mlcube_io0, outputs to /mlcube_io2, an empty
#          parameters file in /mlcube_io3 when asked for; started as "<entrypoint> infer --data_path=... --output_path=..."
#   io     (2025 algorithms): cases in /input, outputs to /output; started with the image's own command
# The start command and working folder come from the image record made when it was copied.
set -uo pipefail
bash /opt/ml/input/data/code/unpack.sh
H=/opt/ml/input/config/hyperparameters.json
hp() { python3 -c "import json; print(json.load(open('$H')).get('$1', ''))" 2>/dev/null || sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" "$H"; }
STYLE=$(hp style); START=$(hp start); PARAMS=$(hp params); WORKDIR=$(hp workdir)
[ -n "$START" ] || { echo "no start command given"; exit 2; }
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
df -h /dev/shm | tail -1 | awk '{print "shared memory: " $2}'   # data loaders fail on a small /dev/shm; this says so in the log
mkdir -p /opt/ml/model/segs
if [ "$STYLE" = "io" ]; then IN=/input; OUTD=/output; else IN=/mlcube_io0; OUTD=/mlcube_io2; mkdir -p /mlcube_io1 /mlcube_io3; : > /mlcube_io3/dummy.yml; fi
mkdir -p "$IN" "$OUTD"
# Only the case folders: the registration's transform files (BraTS-MET-*.mat) lie beside them, and
# a container that takes every entry of its input as a case stops at the first one.
A=/opt/ml/input/data/atlas/atlas
for d in "$A"/BraTS-MET-*/; do cp -r "${d%/}" "$IN"/; done
n=$(find "$IN" -mindepth 1 -maxdepth 1 | wc -l)
want=$(python3 -c "import json; print(len(json.load(open('$A/cases.json'))['cases']))")
echo "cases: $n (registered: $want)"
[ "$n" -eq "$want" ] || { echo "the input holds $n entries, not the $want registered cases"; exit 3; }
CMD="$START"
if [ "$STYLE" != "io" ]; then
  CMD="$START infer --data_path=/mlcube_io0 --output_path=/mlcube_io2"
  [ "$PARAMS" = "dummy" ] && CMD="$CMD --parameters_file=/mlcube_io3/dummy.yml"
fi
cd "${WORKDIR:-/}"
echo "+ $CMD"
eval "$CMD"
code=$?
cp -r "$OUTD"/. /opt/ml/model/segs/
echo "outputs: $(find /opt/ml/model/segs -name '*.nii.gz' | wc -l)"
exit $code
