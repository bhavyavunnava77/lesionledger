"""Two small steps of the download job, kept here so they are tested, not inline shell.

  pick.py <listing.json> <files.txt>          the package paths for the wanted file names, one per line
  pick.py --check <folder> <files.txt>        exits non-zero unless every wanted file is in the folder
"""
from __future__ import annotations

import json
import sys
from pathlib import Path


def wanted(files_txt: Path) -> list[str]:
    return [line.strip() for line in files_txt.read_text().splitlines() if line.strip()]


def paths_for(listing: list[dict], names: list[str]) -> list[str]:
    """Each wanted name's path in the package. Every name must be found exactly once."""
    by_name: dict[str, list[str]] = {}
    for item in listing:
        # ascli's browse gives each entry's path; some versions give only a base name and a folder.
        p = str(item.get("path") or "/".join(x for x in (item.get("folder"), item.get("basename") or item.get("name")) if x))
        by_name.setdefault(p.rsplit("/", 1)[-1], []).append(p)
    missing = [n for n in names if n not in by_name]
    twice = [n for n in names if len(by_name.get(n, [])) > 1]
    if missing or twice:
        raise SystemExit(f"not in the package: {missing[:5]} ({len(missing)}); more than once: {twice[:5]}")
    return [by_name[n][0] for n in names]


def check(folder: Path, names: list[str]) -> list[str]:
    """The wanted files that are not in the folder, or are empty."""
    return [n for n in names if not (folder / n).is_file() or (folder / n).stat().st_size == 0]


if __name__ == "__main__":
    if sys.argv[1] == "--check":
        gone = check(Path(sys.argv[2]), wanted(Path(sys.argv[3])))
        if gone:
            raise SystemExit(f"{len(gone)} file(s) did not arrive: {gone[:5]}")
        print("all files arrived")
    else:
        listing = json.loads(Path(sys.argv[1]).read_text())
        print("\n".join(paths_for(listing if isinstance(listing, list) else listing.get("items", []), wanted(Path(sys.argv[2])))))
