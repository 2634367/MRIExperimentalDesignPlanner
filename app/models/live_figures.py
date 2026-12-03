"""Each experiment's figures as they are now, at addresses that do not change:
right-click a figure's SVG or PNG button in the app and Open link in new tab
or Copy link address, and paste it into a wiki page or a chat.

Only the browser can draw a figure, so the editor sends each one when it
changes (static/js/charts.js, Charts.syncOne) and these files are its latest
copy. A design changed only through the API catches up the next time someone
opens it in the app.

    <storage>/figures/<experiment id>/<name>.svg | .png

A file is written beside its final name and renamed into place, so a reader
never gets half of one.
"""
from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path

from app.core import encryption
from app.core.db import BUCKET_EXPERIMENTS, Store
from app.models.published import FILE, BadPublishError, check_figure

FIGURES_DIR_NAME = "figures"
MAX_NAMES = 500
MAX_PER_REQUEST = 50


class NoSuchFigureError(Exception):
    pass


def _folder(storage_dir: Path, experiment_id: str) -> Path:
    return storage_dir / FIGURES_DIR_NAME / experiment_id


def _write(path: Path, data: bytes) -> None:
    temporary = path.with_name(f".{path.name}.{encryption.url_token(6)}")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def _trim(folder: Path) -> None:
    """At most MAX_NAMES figures; the ones not drawn for longest go first."""
    svgs = sorted(folder.glob("*.svg"), key=lambda path: path.stat().st_mtime)
    for path in svgs[: max(0, len(svgs) - MAX_NAMES)]:
        path.unlink(missing_ok=True)
        path.with_suffix(".png").unlink(missing_ok=True)


def save(storage_dir: Path, experiment_id: str, figures: object) -> dict[str, str]:
    """Store {name, svg, png?} figures, replacing any of the same name.
    Answers each saved name's hash, as hashes() would."""
    if not isinstance(figures, list) or len(figures) > MAX_PER_REQUEST:
        raise BadPublishError(f"figures must be a list of at most {MAX_PER_REQUEST}")
    checked = [check_figure(figure) for figure in figures]
    folder = _folder(storage_dir, experiment_id)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    saved = {}
    for name, svg, png in checked:
        data = svg.encode("utf-8")
        _write(folder / f"{name}.svg", data)
        if png is not None:
            _write(folder / f"{name}.png", png)
        else:
            (folder / f"{name}.png").unlink(missing_ok=True)
        saved[name] = hashlib.sha256(data).hexdigest()
    _trim(folder)
    return saved


def hashes(storage_dir: Path, experiment_id: str) -> dict[str, str]:
    """name -> sha256 of its SVG, for every figure held."""
    folder = _folder(storage_dir, experiment_id)
    if not folder.is_dir():
        return {}
    return {path.stem: hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(folder.glob("*.svg"))}


def path(storage_dir: Path, experiment_id: str, name: str) -> Path:
    """A held figure file, <name>.svg or <name>.png. The name is matched
    against what a figure's file can be called, so it is only ever one."""
    if not isinstance(name, str) or not FILE.match(name):
        raise NoSuchFigureError()
    found = _folder(storage_dir, experiment_id) / name
    if not found.is_file():
        raise NoSuchFigureError()
    return found


def purge_orphans(store: Store, storage_dir: Path) -> int:
    """Drop the figures of experiments that no longer exist."""
    root = storage_dir / FIGURES_DIR_NAME
    if not root.is_dir():
        return 0
    live = {key for key, _ in store.all(BUCKET_EXPERIMENTS)}
    removed = 0
    for folder in root.iterdir():
        if folder.is_dir() and folder.name not in live:
            shutil.rmtree(folder, ignore_errors=True)
            removed += 1
    return removed
