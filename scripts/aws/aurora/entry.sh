#!/bin/bash
# Runs inside the AWS PyTorch container. Installs AURORA and ANTs, then runs the model on
# every scan in the "scans" channel. Nothing is trained: the job type is SageMaker's
# "training job" only because that is the GPU job this account may start.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
python --version
# Keep the container's own PyTorch: a newer one from pip does not match its GPU libraries.
python -c "import torch; print('torch==' + torch.__version__.split('+')[0])" > /tmp/keep.txt
cat /tmp/keep.txt
pip install --no-cache-dir -c /tmp/keep.txt "brainles-aurora" "antspyx<1.0" nibabel requests 2>&1 | tail -4
python -c "import brainles_aurora" 2>/dev/null || pip install --no-cache-dir "brainles-aurora" "antspyx<1.0" nibabel requests 2>&1 | tail -4
python -c "import torch; print('torch now', torch.__version__, 'cudnn', torch.backends.cudnn.version())"
python /opt/ml/input/data/code/run_aurora.py
code=$?
cp /tmp/work/*.log /opt/ml/model/ 2>/dev/null || true
exit $code
