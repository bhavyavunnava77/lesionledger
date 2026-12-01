#!/bin/bash
# Inside the AWS PyTorch container: one fold of the cross-fitted curated model
# (retrain/crossfit/crossfit.py). This job DOES train.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
# The previous job's output (the atlas registration) arrives as model.tar.gz: unpack it in place.
for d in /opt/ml/input/data/*/; do
  [ -f "${d}model.tar.gz" ] && tar -xzf "${d}model.tar.gz" -C "$d" && rm -f "${d}model.tar.gz"
done
python -c "import torch; print('torch==' + torch.__version__.split('+')[0])" > /tmp/keep.txt
pip install --no-cache-dir -c /tmp/keep.txt "git+https://github.com/MIC-DKFZ/nnUNet.git" "antspyx<1.0" nibabel requests huggingface_hub safetensors 2>&1 | tail -2
export nnUNet_raw=/tmp/nnunet/raw nnUNet_preprocessed=/tmp/nnunet/preprocessed nnUNet_results=/tmp/nnunet/results
export nnUNet_compile=f nnUNet_n_proc_DA=4
mkdir -p $nnUNet_raw $nnUNet_preprocessed $nnUNet_results
cd /opt/ml/input/data/code
python crossfit.py
code=$?
cp /tmp/work/*.log /opt/ml/model/ 2>/dev/null || true
exit $code
