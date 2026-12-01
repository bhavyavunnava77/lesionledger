#!/bin/bash
# Stage 4, inside the AWS PyTorch container: fine-tune the published nnU-Net on a curated
# set of labels, then outline the held-out scans with the result. This job DOES train.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
python -c "import torch; print('torch==' + torch.__version__.split('+')[0])" > /tmp/keep.txt
pip install --no-cache-dir -c /tmp/keep.txt "git+https://github.com/MIC-DKFZ/nnUNet.git" "antspyx<1.0" nibabel requests huggingface_hub safetensors 2>&1 | tail -2
export nnUNet_raw=/tmp/nnunet/raw nnUNet_preprocessed=/tmp/nnunet/preprocessed nnUNet_results=/tmp/nnunet/results
export nnUNet_compile=f nnUNet_n_proc_DA=4
mkdir -p $nnUNet_raw $nnUNet_preprocessed $nnUNet_results
python /opt/ml/input/data/code/finetune.py
code=$?
cp /tmp/work/*.log /opt/ml/model/ 2>/dev/null || true
exit $code
