#!/bin/bash
# Runs inside the AWS PyTorch container: the DKFZ nnU-Net baseline for BraTS 2024 brain
# metastases, on every scan in the "scans" channel. Nothing is trained.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
python --version
python -c "import torch; print('torch==' + torch.__version__.split('+')[0])" > /tmp/keep.txt
pip install --no-cache-dir -c /tmp/keep.txt "git+https://github.com/MIC-DKFZ/nnUNet.git" "antspyx<1.0" nibabel requests huggingface_hub safetensors 2>&1 | tail -3
python -c "import torch, nnunetv2; from importlib import metadata; print('torch now', torch.__version__, 'nnunetv2', metadata.version('nnunetv2'))"
python /opt/ml/input/data/code/run_nnunet.py
code=$?
cp /tmp/work/*.log /opt/ml/model/ 2>/dev/null || true
exit $code
