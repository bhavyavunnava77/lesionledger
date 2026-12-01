"""Finds the package paths of the wanted files by listing only the folders that hold them:
the package's top level, the folder(s) under it until patient folders appear, then each wanted
patient's folder. A few dozen small requests, never a crawl of the whole package.

  python3 browse.py <files.txt> > sources.txt      (needs ascli, PACKAGE_ID and PACKAGE_URL)
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from pick import paths_for, wanted  # noqa: E402


def listing(folder: str) -> list[dict]:
    out = subprocess.run(["ascli", "faspex5", "packages", "browse", os.environ["PACKAGE_ID"], folder, f"--url={os.environ['PACKAGE_URL']}",
                          "--format=json", "--display=data"], check=True, capture_output=True, text=True).stdout
    data = json.loads(out)
    return data if isinstance(data, list) else data.get("items", [])


def path_of(item: dict, folder: str) -> str:
    p = item.get("path") or item.get("name") or item.get("basename") or ""
    return p if p.startswith("/") else f"{folder.rstrip('/')}/{p}"


def is_folder(item: dict) -> bool:
    return str(item.get("type", "")).lower() in ("directory", "folder", "dir")


def main(files_txt: Path) -> None:
    names = wanted(files_txt)
    # The package holds one folder per scan or per patient; either way the folder is named by the
    # start of the file name (BMETS0001_01 or BMETS0001).
    keys = {n.split("-")[0] for n in names} | {n.split("_")[0] for n in names}
    folder, found = "/", {}
    for _ in range(3):
        items = listing(folder)
        dirs = {Path(path_of(i, folder)).name: path_of(i, folder) for i in items if is_folder(i)}
        print(f"{folder}: {len(items)} entries, {len(dirs)} folders", file=sys.stderr)
        if keys & set(dirs):
            found = {k: v for k, v in dirs.items() if k in keys}
            break
        if len(dirs) != 1:
            raise SystemExit(f"cannot find the patient or scan folders under {folder}: {sorted(dirs)[:10]}")
        folder = next(iter(dirs.values()))
    files: list[dict] = []
    for key, path in sorted(found.items()):
        for i in listing(path):
            if is_folder(i):
                files += [{"path": path_of(j, path_of(i, path))} for j in listing(path_of(i, path)) if not is_folder(j)]
            else:
                files.append({"path": path_of(i, path)})
    print(f"listed {len(found)} folders, {len(files)} files", file=sys.stderr)
    print("\n".join(paths_for(files, names)))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
