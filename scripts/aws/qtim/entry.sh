#!/bin/bash
# Inside the QTIM Brain-Mets-Seg image on SageMaker. Nothing is trained.
set -uo pipefail
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no GPU visible"
python -m pip install --no-cache-dir SimpleITK nibabel 2>&1 | tail -1
python /opt/ml/input/data/code/run_qtim.py
