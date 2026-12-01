# Research models that ship as containers

Some models are published only as Docker images (the BraTS challenge winners, through the
BraTS orchestrator) or as a Dockerfile (QTIM Brain-Mets-Seg). SageMaker runs images from the
account's private registry (ECR), so each one is first copied or built there, on AWS CodeBuild,
and its own start command is recorded. Nothing runs on a laptop.

    bash scripts/aws/containers/mirror.sh pull brats25_1 brainles/brats25_met_gli-team:latest
    bash scripts/aws/containers/mirror.sh pull brats23_1 brainles/brats23_met_nvauto:latest
    PATCH_FILE=requirements.txt PATCH_EXPR='s#mlperf-common.git$#mlperf-common.git@7112e7b73951dcde8e89934e8b5392348bcad198#' \
      bash scripts/aws/containers/mirror.sh build qtim https://github.com/QTIM-Lab/Brain-Mets-Seg.git 02d100e106b7076c66293ebcf6e122f8eb8e6e9e

QTIM's requirements install NVIDIA's mlperf-common from its newest commit, which now needs Python 3.9;
the image QTIM's Dockerfile builds on (NGC TensorFlow 22.11) has 3.8. The build therefore pins that one
line to mlperf-common's training-v2.1 tag (October 2022, the base image's era). Nothing else is changed,
and the change is written into the image record.
    bash scripts/aws/containers/mirror.sh status brats25_1

Each image's record (its digest, entrypoint and command, as `docker inspect` reports them) is
written to `s3://<bucket>/images/<name>.json`; the run step reads its start command from there.

Which models, and what each can and cannot say, is in `docs/RESEARCH.md`: the BraTS 2025
winner was very likely trained on these very patients, so it is run and kept apart, never
shown as an independent reader.
