"""One fold of the cross-fitted curated model, inside one SageMaker GPU job.

The curated model is the published nnU-Net (BraTS 2024 metastases) fine-tuned on a reader's
corrected outlines. To judge it honestly, and to let the mixture's router learn when to trust
it, every scan needs an outline from a version that never trained on that patient. So the
training patients are split into folds (retrain/folds.py); each job trains on every fold but
one, outlines the patients of the fold it left out, and outlines the frozen test patients too.
The fold models together are the release candidate: on a test patient they vote.

In:  channel "atlas"  a registration to the BraTS SRI-24 atlas made before (scripts/aws/brats_atlas
                      prep): four sequences per scan in atlas space, the rigid transform, cases.json.
                      Reusing it means no scan is registered twice, and every model in the
                      comparison saw the same registration. A scan it does not hold (a reader's
                      case from outside the batch) is registered here, the same way.
     channel "scans"  each scan's native sequences (contrast T1 at least: the grid its outline is
                      written back to; all four for a scan the atlas channel does not hold)
     channel "labels" the reader's training set (curate.py): one mask per scan, native space, and
                      manifest.json
     hyperparameters  fold, epochs, lr, train (patients to train on), predict (scans to outline)
Out: <scan>_curated_core.nii.gz for every scan it outlined, and run.json, which pins the version.

Training reuses train/finetune.py: the same base weights, preprocessing plan and trainer.
"""
import hashlib
import json
import shutil
import sys
import time
from importlib import metadata
from pathlib import Path

import ants
import nibabel as nib
import numpy as np
import torch

import finetune as ft

ATLAS = ft.IN / "atlas" / "atlas"


def hyper() -> dict:
    f = Path("/opt/ml/input/config/hyperparameters.json")
    h = json.loads(f.read_text()) if f.exists() else {}
    split = lambda k: [s for s in h.get(k, "").split(",") if s]  # noqa: E731
    return {"fold": int(h["fold"]), "epochs": int(h.get("epochs", 10)), "lr": float(h.get("lr", 1e-3)),
            "train": split("train"), "predict": split("predict")}


def case_of(index: dict) -> dict[str, tuple[str, dict]]:
    return {info["scan"]: (case, info) for case, info in index["cases"].items()}


def atlas_files(case: str) -> list[str]:
    """The four atlas-space sequences of one case, in the base model's channel order."""
    return [str(ATLAS / case / f"{case}-{m}.nii.gz") for m in ft.ORDER]


class Registered:
    """Each scan in atlas space: from the shared registration when it holds the scan, otherwise
    registered here with train/finetune.py's own rigid registration (the same transform type)."""

    def __init__(self, cases: dict):
        self.cases, self._atlas, self._own = cases, None, {}

    def _register(self, sid: str):
        if sid not in self._own:
            if self._atlas is None:
                self._atlas = ft.fetch_atlas()
            folder = ft.WORK / "own" / sid
            folder.mkdir(parents=True, exist_ok=True)
            native, reg, files = ft.to_atlas(sid, self._atlas, folder, sid)
            self._own[sid] = (reg, files)
        return self._own[sid]

    def usable(self, sid: str) -> bool:
        if sid in self.cases:
            return bool(self.cases[sid][1].get("registration_ok"))
        return all((ft.IN / "scans" / f"{sid}-{m}.nii.gz").exists() for m in ft.ORDER)

    def files(self, sid: str) -> list[str]:
        return atlas_files(self.cases[sid][0]) if sid in self.cases else self._register(sid)[1]

    def forward(self, sid: str) -> list[str]:
        return [str(ATLAS / f"{self.cases[sid][0]}.mat")] if sid in self.cases else self._register(sid)[0]["fwdtransforms"]

    def inverse(self, sid: str) -> tuple[list[str], list[bool]]:
        if sid in self.cases:
            return [str(ATLAS / f"{self.cases[sid][0]}.mat")], [True]
        return self._register(sid)[0]["invtransforms"], [True]

    def label(self, sid: str) -> str:
        return self.cases[sid][0] if sid in self.cases else "registered in this job"


def main() -> None:
    h = hyper()
    manifest = json.loads((ft.IN / "labels" / "manifest.json").read_text())
    index = json.loads((ATLAS / "cases.json").read_text()) if (ATLAS / "cases.json").exists() else {"cases": {}}
    space = Registered(case_of(index))
    train = [c for c in manifest["cases"] if c["patient"] in set(h["train"])]
    train_ids = [f"{c['patient']}_{c['scan']}" for c in train]
    leak = {s.rsplit("_", 1)[0] for s in h["predict"]} & set(h["train"])
    if leak:
        sys.exit(f"Patients to outline are in the training set: {sorted(leak)}. Refusing to train.")
    print(f"fold {h['fold']}: {len(train)} training scans from {len(h['train'])} patients; {len(h['predict'])} scans to outline; "
          f"epochs {h['epochs']}, lr {h['lr']}; labels {manifest['snapshot']}", flush=True)
    base_folder, base_weights, base_sha, base_md5 = ft.fetch_base()
    base_dataset = json.loads((base_folder / "dataset.json").read_text())

    # ---- The training set, in nnU-Net's layout, from the shared atlas registration
    raw = ft.RAW / ft.DATASET
    (raw / "imagesTr").mkdir(parents=True, exist_ok=True)
    (raw / "labelsTr").mkdir(parents=True, exist_ok=True)
    skipped = {}
    used = []
    for c in train:
        sid = f"{c['patient']}_{c['scan']}"
        if not space.usable(sid):
            skipped[sid] = "no passing atlas registration, and not all four sequences to register it here"
            continue
        files = space.files(sid)
        for i, f in enumerate(files):
            shutil.copy(f, raw / "imagesTr" / f"{sid}_{i:04d}.nii.gz")
        fixed = ants.image_read(files[1])
        label = ants.image_read(str(ft.IN / "labels" / c["mask"]))
        moved = ants.apply_transforms(fixed=fixed, moving=label, transformlist=space.forward(sid), interpolator="nearestNeighbor")
        ants.image_write(moved.new_image_like((moved.numpy() > 0).astype("float32")).clone("unsigned char"), str(raw / "labelsTr" / f"{sid}.nii.gz"))
        used.append(sid)
    if len(used) < 10:
        sys.exit(f"Only {len(used)} usable training scans.")
    (raw / "dataset.json").write_text(json.dumps({"channel_names": base_dataset["channel_names"], "labels": {"background": 0, "core": 1},
                                                  "numTraining": len(used), "file_ending": ".nii.gz"}, indent=1))
    ft.sh("nnUNetv2_extract_fingerprint", "-d", "901", "--verify_dataset_integrity")
    pre = ft.PRE / ft.DATASET
    pre.mkdir(parents=True, exist_ok=True)
    plans = json.loads((base_folder / "plans.json").read_text())
    plans["dataset_name"] = ft.DATASET
    (pre / "nnUNetPlans.json").write_text(json.dumps(plans, indent=1))
    if not (pre / "dataset.json").exists():
        shutil.copy(raw / "dataset.json", pre / "dataset.json")
    ft.sh("nnUNetv2_preprocess", "-d", "901", "-plans_name", "nnUNetPlans", "-c", "3d_fullres", "-np", "4")

    # ---- Train from the published weights
    ft.write_trainer(h["epochs"], h["lr"])
    t1 = time.time()
    ft.sh("nnUNetv2_train", "901", "3d_fullres", "all", "-tr", ft.TRAINER, "-p", "nnUNetPlans", "-pretrained_weights", str(base_weights))
    trained = ft.RES / ft.DATASET / f"{ft.TRAINER}__nnUNetPlans__3d_fullres"
    finals = sorted((trained / "fold_all").glob("checkpoint_final*"), key=lambda f: (f.suffix == ".json", f.name))
    if not finals:
        sys.exit("Training ended without a final checkpoint.")
    final = finals[0]
    keep = ft.OUT / "model" / "fold_all"
    keep.mkdir(parents=True, exist_ok=True)
    for f in ("dataset.json", "plans.json"):
        shutil.copy(trained / f, keep.parent / f)
    for f in (trained / "fold_all").glob("*"):
        if f.is_file() and (f.name.startswith("checkpoint_final") or f.name.startswith("training_log") or f.name in ("progress.png", "debug.json")):
            shutil.copy(f, keep / f.name)
    weights_md5 = hashlib.md5(final.read_bytes()).hexdigest()
    training_seconds = round(time.time() - t1)

    # ---- Outline the left-out and test scans, back on each scan's own grid
    from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

    predictor = nnUNetPredictor(tile_step_size=0.5, use_gaussian=True, use_mirroring=True, device=torch.device("cuda"), verbose=False, allow_tqdm=False)
    predictor.initialize_from_trained_model_folder(str(trained), use_folds=("all",), checkpoint_name=final.name)
    outlined, failed = {}, {}
    for sid in h["predict"]:
        try:
            if not space.usable(sid):
                raise RuntimeError("no passing atlas registration, and not all four sequences to register it here")
            seg_file = ft.WORK / f"{sid}_seg.nii.gz"
            predictor.predict_from_files([space.files(sid)], [str(seg_file)], save_probabilities=False, overwrite=True,
                                         num_processes_preprocessing=1, num_processes_segmentation_export=1)
            seg = ants.image_read(str(seg_file))
            core = (seg.numpy().round() == 1).astype("float32")
            native = ants.image_read(str(ft.IN / "scans" / f"{sid}-t1c.nii.gz"))
            tlist, invert = space.inverse(sid)
            back = ants.apply_transforms(fixed=native, moving=seg.new_image_like(core), transformlist=tlist,
                                         whichtoinvert=invert, interpolator="linear").numpy()
            ref = nib.load(str(ft.IN / "scans" / f"{sid}-t1c.nii.gz"))
            if back.shape != ref.shape:
                raise RuntimeError(f"grid changed on the way back: {back.shape} vs {ref.shape}")
            hdr = ref.header.copy()
            hdr.set_data_dtype(np.uint8)
            nib.save(nib.Nifti1Image((back >= 0.5).astype(np.uint8), ref.affine, hdr), str(ft.OUT / f"{sid}_curated_core.nii.gz"))
            outlined[sid] = {"registration": space.label(sid),
                             "core_ml_native": round(float((back >= 0.5).sum()) * float(np.prod(ref.header.get_zooms()[:3])) / 1000.0, 4)}
        except Exception as e:  # one scan's failure is recorded, never hidden, and never stops the rest
            failed[sid] = f"{type(e).__name__}: {e}"
        print("outlined", sid, outlined.get(sid) or failed.get(sid), flush=True)

    run = {
        "what": "one fold of the cross-fitted curated model: fine-tuned on the other folds' patients, outlining patients it never saw",
        "fold": h["fold"], "label_snapshot": manifest["snapshot"], "label_kind": manifest.get("kind"), "reader": manifest.get("reader"),
        "trained_on_scans": used, "skipped": skipped, "trained_on_patients": h["train"], "outlined": outlined, "failed": failed,
        "base": {"repository": ft.BASE_REPO, "revision": base_sha, "checkpoint_md5": base_md5, "licence": "CC BY-NC 4.0: a fine-tuned version inherits it"},
        "settings": {"epochs": h["epochs"], "iterations_per_epoch": 250, "initial_lr": h["lr"], "trainer": ft.TRAINER, "label": "one class: lesion core",
                     "space": "BraTS SRI-24, rigid, the batch's shared registration"},
        "weights_md5": weights_md5, "nnunetv2": metadata.version("nnunetv2"), "torch": torch.__version__, "device": torch.cuda.get_device_name(0),
        "training_seconds": training_seconds, "finished": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()),
    }
    (ft.OUT / "run.json").write_text(json.dumps(run, indent=1))
    print("done", json.dumps({k: run[k] for k in ("fold", "weights_md5", "training_seconds")}), {"outlined": len(outlined), "failed": len(failed)}, flush=True)


if __name__ == "__main__":
    main()
