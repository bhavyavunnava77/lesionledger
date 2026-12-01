#!/bin/bash
# Inside the AWS PyTorch container: into the BraTS atlas space (mode prep) or back out (mode back).
set -uo pipefail
bash /opt/ml/input/data/code/unpack.sh
pip install --no-cache-dir "antspyx<1.0" nibabel requests 2>&1 | tail -1
python /opt/ml/input/data/code/atlas.py
