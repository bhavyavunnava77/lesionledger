"""Stage 4. The training job: fine-tune a published model on a curated set of labels.

Runs inside one SageMaker GPU job. In: the scans (four sequences each), one snapshot of
curated labels (curate.py) and the list of held-out scans. Out, under /opt/ml/model:
the fine-tuned model folder, its outline of every held-out scan on the scan's own grid,
and run.json with everything that pins this version (base weights, label snapshot, code
settings). The gate (gate.py) then decides whether it may be used. This job never does.

Design choices, and why:
- Base: the DKFZ nnU-Net for BraTS 2024 metastases. Fine-tuning starts from its weights;
  only the last layer is new, because the label here is one class (lesion core), which is
  what a reader outlines in the trainer, where the base model has three.
- Same space as inference: every scan is registered rigidly to the BraTS SRI-24 atlas,
  with the base model's own preprocessing plan, so the weights meet the data they expect.
- Gentle: a low learning rate and few epochs. We do not have the base model's training
  data, so a hard fine-tune could make it forget untreated brains; the gate checks that.
- Deterministic inputs: the label snapshot id names exactly the masks used.
"""
import hashlib
import inspect
import json
import os
import shutil
import subprocess
import sys
import time
from importlib import metadata
from pathlib import Path

os.environ.setdefault("ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS", "4")
os.environ.setdefault("ANTS_RANDOM_SEED", "1")

import ants
import nibabel as nib
import numpy as np
import requests
import torch

IN = Path("/opt/ml/input/data")
OUT = Path("/opt/ml/model")
WORK = Path("/tmp/work")
RAW, PRE, RES = (Path(os.environ[k]) for k in ("nnUNet_raw", "nnUNet_preprocessed", "nnUNet_results"))
ATLAS_URL = "https://zenodo.org/api/records/15927391/files/brats_sri24_skullstripped.nii/content"
ATLAS_MD5 = "c10d0d2cd64eff18c83c7ca1540a8c0e"
BASE_REPO = "MIC-DKFZ/nnUNet_brats2024-met"
ORDER = ["t1n", "t1c", "t2w", "t2f"]
DATASET = "Dataset901_LesionLedgerCore"
TRAINER = "nnUNetTrainer_LLfinetune"
OUT.mkdir(parents=True, exist_ok=True)
WORK.mkdir(parents=True, exist_ok=True)


def hyper():
    f = Path("/opt/ml/input/config/hyperparameters.json")
    h = json.loads(f.read_text()) if f.exists() else {}
    return {"epochs": int(h.get("epochs", 50)), "lr": float(h.get("lr", 1e-3)), "holdout": [s for s in h.get("holdout", "").split(",") if s]}


def sh(*cmd):
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True)


def fetch_atlas():
    path = WORK / "brats_sri24_skullstripped.nii"
    data = requests.get(ATLAS_URL, timeout=300).content
    if hashlib.md5(data).hexdigest() != ATLAS_MD5:
        sys.exit("The atlas file is not the one expected.")
    path.write_bytes(data)
    return ants.image_read(str(path))


def fetch_base():
    """The base model folder from Hugging Face, and its weights as a .pth file nnU-Net can start from."""
    from huggingface_hub import HfApi, snapshot_download

    info = HfApi().model_info(BASE_REPO)
    files = [s.rfilename for s in info.siblings]
    plans = sorted((f for f in files if f.endswith("plans.json") and "3d_fullres" in f), key=len)[0]
    folder = str(Path(plans).parent)
    root = Path(snapshot_download(BASE_REPO, revision=info.sha, allow_patterns=[f"{folder}/*.json", f"{folder}/fold_all/checkpoint_final*"])) / folder
    ckpt = next(iter(sorted((root / "fold_all").glob("checkpoint_final.safetensors"))), None) or next(iter(sorted((root / "fold_all").glob("checkpoint_final*"))))
    # The published file stores layers that share weights under one name only. nnU-Net's
    # own loader knows how to put them back, so the base network is built and filled by
    # it, and its complete set of weights is what the fine-tune starts from.
    from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

    loader = nnUNetPredictor(device=torch.device("cuda"), verbose=False, allow_tqdm=False)
    loader.initialize_from_trained_model_folder(str(root), use_folds=("all",), checkpoint_name=ckpt.name)
    try:
        loader.network.load_state_dict(loader.list_of_parameters[0])
    except Exception as e:
        print("the plain load did not fit, using the safetensors loader:", str(e)[:160], flush=True)
        from safetensors.torch import load_model

        load_model(loader.network, str(ckpt))
    state = {k: v.detach().cpu() for k, v in loader.network.state_dict().items()}
    print(f"base weights: {len(state)} tensors", flush=True)
    del loader
    torch.cuda.empty_cache()
    base = WORK / "base_weights.pth"
    torch.save({"network_weights": state}, str(base))
    return root, base, info.sha, hashlib.md5(ckpt.read_bytes()).hexdigest()


def to_atlas(sid, atlas, folder, case):
    """The four sequences of one scan in atlas space, named the way nnU-Net reads them. Returns the registration."""
    native = {m: ants.image_read(str(IN / "scans" / f"{sid}-{m}.nii.gz")) for m in ORDER}
    reg = ants.registration(fixed=atlas, moving=native["t1c"], type_of_transform="Rigid", random_seed=1)
    files = []
    for i, m in enumerate(ORDER):
        moved = ants.apply_transforms(fixed=atlas, moving=native[m], transformlist=reg["fwdtransforms"], interpolator="linear")
        f = folder / f"{case}_{i:04d}.nii.gz"
        ants.image_write(moved, str(f))
        files.append(str(f))
    return native["t1c"], reg, files


def write_trainer(epochs, lr):
    """A trainer that differs from nnU-Net's own in two numbers only: fewer epochs and a lower learning rate."""
    import nnunetv2
    from nnunetv2.training.nnUNetTrainer.nnUNetTrainer import nnUNetTrainer

    args = [p for p in inspect.signature(nnUNetTrainer.__init__).parameters if p != "self"]
    src = (
        "from nnunetv2.training.nnUNetTrainer.nnUNetTrainer import nnUNetTrainer\n\n\n"
        f"class {TRAINER}(nnUNetTrainer):\n"
        f"    def __init__(self, {', '.join(args)}):\n"
        f"        super().__init__({', '.join(args)})\n"
        f"        self.num_epochs = {epochs}\n"
        f"        self.initial_lr = {lr}\n"
    )
    (Path(nnunetv2.__file__).parent / "training" / "nnUNetTrainer" / f"{TRAINER}.py").write_text(src)


def main():
    h = hyper()
    manifest = json.loads((IN / "labels" / "manifest.json").read_text())
    cases = manifest["cases"]
    train_ids = [f"{c['patient']}_{c['scan']}" for c in cases]
    if set(train_ids) & set(h["holdout"]):
        sys.exit("A held-out scan is in the training labels. Refusing to train.")
    print(f"label snapshot {manifest['snapshot']} ({manifest.get('kind')}): {len(cases)} scans; holdout {h['holdout']}; epochs {h['epochs']}, lr {h['lr']}", flush=True)
    atlas = fetch_atlas()
    base_folder, base_weights, base_sha, base_md5 = fetch_base()
    base_dataset = json.loads((base_folder / "dataset.json").read_text())

    # ---- The training set in nnU-Net's layout, in atlas space
    raw = RAW / DATASET
    (raw / "imagesTr").mkdir(parents=True, exist_ok=True)
    (raw / "labelsTr").mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    for c in cases:
        sid = f"{c['patient']}_{c['scan']}"
        t1c, reg, _ = to_atlas(sid, atlas, raw / "imagesTr", sid)
        label = ants.image_read(str(IN / "labels" / c["mask"]))
        moved = ants.apply_transforms(fixed=atlas, moving=label, transformlist=reg["fwdtransforms"], interpolator="nearestNeighbor")
        hdr_ok = (moved.numpy() > 0).astype("float32")
        ants.image_write(moved.new_image_like(hdr_ok).clone("unsigned char"), str(raw / "labelsTr" / f"{sid}.nii.gz"))
    (raw / "dataset.json").write_text(json.dumps({"channel_names": base_dataset["channel_names"], "labels": {"background": 0, "core": 1}, "numTraining": len(cases), "file_ending": ".nii.gz"}, indent=1))
    print(f"training set written in {time.time() - t0:.0f} s", flush=True)

    # ---- The base model's own preprocessing plan, for our dataset
    sh("nnUNetv2_extract_fingerprint", "-d", "901", "--verify_dataset_integrity")
    pre = PRE / DATASET
    pre.mkdir(parents=True, exist_ok=True)
    plans = json.loads((base_folder / "plans.json").read_text())
    plans["dataset_name"] = DATASET
    (pre / "nnUNetPlans.json").write_text(json.dumps(plans, indent=1))
    if not (pre / "dataset.json").exists():
        shutil.copy(raw / "dataset.json", pre / "dataset.json")
    sh("nnUNetv2_preprocess", "-d", "901", "-plans_name", "nnUNetPlans", "-c", "3d_fullres", "-np", "2")

    # ---- Train: all curated cases, starting from the published weights
    write_trainer(h["epochs"], h["lr"])
    t1 = time.time()
    sh("nnUNetv2_train", "901", "3d_fullres", "all", "-tr", TRAINER, "-p", "nnUNetPlans", "-pretrained_weights", str(base_weights))
    trained = RES / DATASET / f"{TRAINER}__nnUNetPlans__3d_fullres"
    keep = OUT / "model"
    (keep / "fold_all").mkdir(parents=True, exist_ok=True)
    for f in ("dataset.json", "plans.json"):
        shutil.copy(trained / f, keep / f)
    # nnU-Net names the final weights checkpoint_final with an extension that depends on its version.
    print("trained files:", sorted(f.name for f in (trained / "fold_all").glob("*")), flush=True)
    for f in (trained / "fold_all").glob("*"):
        if f.is_file() and (f.name.startswith("checkpoint_final") or f.name in ("progress.png", "debug.json") or f.name.startswith("training_log")):
            shutil.copy(f, keep / "fold_all" / f.name)
    finals = sorted((keep / "fold_all").glob("checkpoint_final*"), key=lambda f: (f.suffix == ".json", f.name))
    if not finals:
        sys.exit("Training ended without a final checkpoint.")
    final = finals[0]
    weights_md5 = hashlib.md5(final.read_bytes()).hexdigest()

    # ---- Outline the held-out scans with the fine-tuned model, back on each scan's own grid
    from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

    predictor = nnUNetPredictor(tile_step_size=0.5, use_gaussian=True, use_mirroring=True, device=torch.device("cuda"), verbose=False, allow_tqdm=False)
    predictor.initialize_from_trained_model_folder(str(trained), use_folds=("all",), checkpoint_name=final.name)
    held = {}
    for sid in h["holdout"]:
        t1c, reg, files = to_atlas(sid, atlas, WORK, f"held_{sid}")
        seg_file = WORK / f"held_{sid}_seg.nii.gz"
        predictor.predict_from_files([files], [str(seg_file)], save_probabilities=False, overwrite=True, num_processes_preprocessing=1, num_processes_segmentation_export=1)
        seg = ants.image_read(str(seg_file))
        core = (seg.numpy().round() == 1).astype("float32")
        back = ants.apply_transforms(fixed=t1c, moving=seg.new_image_like(core), transformlist=reg["invtransforms"], whichtoinvert=[True], interpolator="linear").numpy()
        ref = nib.load(str(IN / "scans" / f"{sid}-t1c.nii.gz"))
        hdr = ref.header.copy()
        hdr.set_data_dtype(np.uint8)
        nib.save(nib.Nifti1Image((back >= 0.5).astype(np.uint8), ref.affine, hdr), str(OUT / f"{sid}_finetuned_core.nii.gz"))
        held[sid] = {"core_ml_native": round(float((back >= 0.5).sum()) * float(np.prod(ref.header.get_zooms()[:3])) / 1000.0, 4)}
        print("held-out", sid, held[sid], flush=True)

    run = {
        "what": "fine-tune of a published model on a curated label snapshot", "label_snapshot": manifest["snapshot"], "label_kind": manifest.get("kind"),
        "trained_on_scans": train_ids, "held_out_scans": h["holdout"],
        "base": {"repository": BASE_REPO, "revision": base_sha, "checkpoint_md5": base_md5, "licence": "CC BY-NC 4.0 (model card): a fine-tuned version inherits it"},
        "settings": {"epochs": h["epochs"], "iterations_per_epoch": 250, "initial_lr": h["lr"], "trainer": TRAINER, "label": "one class: lesion core", "space": "BraTS SRI-24, 1 mm, rigid"},
        "weights_md5": weights_md5, "nnunetv2": metadata.version("nnunetv2"), "torch": torch.__version__, "device": torch.cuda.get_device_name(0),
        "training_seconds": round(time.time() - t1), "held_out": held, "finished": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()),
        "note": "A candidate only. It is not used by the app until the gate has passed on a frozen test set and a person has promoted it.",
    }
    (OUT / "run.json").write_text(json.dumps(run, indent=1))
    print("done", json.dumps({k: run[k] for k in ("label_snapshot", "weights_md5", "training_seconds")}), flush=True)


if __name__ == "__main__":
    main()
