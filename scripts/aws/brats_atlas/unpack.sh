#!/bin/bash
# SageMaker hands a previous job's output to the next as model.tar.gz: unpack each one in place.
for d in /opt/ml/input/data/*/; do
  [ -f "${d}model.tar.gz" ] && tar -xzf "${d}model.tar.gz" -C "$d" && rm -f "${d}model.tar.gz"
done
exit 0
