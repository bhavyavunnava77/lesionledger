#!/bin/bash
# Inside the AWS PyTorch container: a model personalised to one reader, run small, with its
# checks (retrain/personalize.py). This job DOES train, for a few optimizer steps only.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
# Keep the container's own torch: an upgraded one breaks its CUDA libraries.
python -c "import torch; print('torch==' + torch.__version__.split('+')[0])" > /tmp/keep.txt
pip install --no-cache-dir -c /tmp/keep.txt dynamic-network-architectures safetensors nibabel scipy 2>&1 | tail -2
cd /opt/ml/input/data/code
python personalize.py --fetch-base --base /tmp/base || exit 1
python personalize.py --set /opt/ml/input/data/labels --steps 3 --out /opt/ml/model --base /tmp/base --scans /opt/ml/input/data/scans
