"""JSON Patch (RFC 6902) for experiment documents, so a small change does not
mean sending the whole document back.

Paths are JSON Pointers (RFC 6901): "/sessions/3/name", with "~1" for "/" and
"~0" for "~" inside a key, and "-" for the end of an array when adding. One
extension: a segment written [id=ses_ab12] picks the array element whose "id"
is ses_ab12, so a path need not depend on where something sits in its list:
"/sessions/[id=ses_ab12]/steps/[id=st_x9]/repeat".

The operations are add, remove, replace, move, copy and test. They are
applied in order to a copy of the document; if any one fails, none of them
take effect. Like a whole-document save, a patch says which revision it was
made from, and is refused if the stored one has moved on.
"""
from __future__ import annotations

import copy
import re
from typing import Any

from app.core.db import Store
from app.models import experiments
from app.models.experiments import Experiment, RevisionConflictError

OPS = ("add", "remove", "replace", "move", "copy", "test")
OPS_MAX = 2000
_BY_ID = re.compile(r"^\[id=(.+)\]$")
_INDEX = re.compile(r"^(0|[1-9][0-9]*)$")


class BadPatchError(ValueError):
    pass


def parse_pointer(path: object) -> list[str]:
    if not isinstance(path, str):
        raise BadPatchError("path must be a string")
    if path == "":
        return []
    if not path.startswith("/"):
        raise BadPatchError(f"path must start with /: {path}")
    return [part.replace("~1", "/").replace("~0", "~") for part in path[1:].split("/")]


def _index(container: list[Any], part: str, path: str, adding: bool = False) -> int:
    found = _BY_ID.match(part)
    if found:
        wanted = found.group(1)
        for position, row in enumerate(container):
            if isinstance(row, dict) and row.get("id") == wanted:
                return position
        raise BadPatchError(f"no element with id {wanted} in {path}")
    if adding and part == "-":
        return len(container)
    if not _INDEX.match(part):
        raise BadPatchError(f"{part} is not an array index in {path}")
    position = int(part)
    limit = len(container) if adding else len(container) - 1
    if position > limit:
        raise BadPatchError(f"index {position} is out of range in {path}")
    return position


def _child(node: Any, part: str, path: str) -> Any:
    if isinstance(node, dict):
        if part not in node:
            raise BadPatchError(f"no key {part} in {path}")
        return node[part]
    if isinstance(node, list):
        return node[_index(node, part, path)]
    raise BadPatchError(f"{path} goes through a value that is not an object or array")


def _parent(doc: Any, parts: list[str], path: str) -> tuple[Any, str]:
    if not parts:
        raise BadPatchError("an operation cannot replace or remove the whole document")
    node = doc
    for part in parts[:-1]:
        node = _child(node, part, path)
    if not isinstance(node, (dict, list)):
        raise BadPatchError(f"{path} goes through a value that is not an object or array")
    return node, parts[-1]


def get(doc: Any, path: str) -> Any:
    node = doc
    for part in parse_pointer(path):
        node = _child(node, part, path)
    return node


def _add(doc: Any, path: str, value: Any) -> None:
    parent, last = _parent(doc, parse_pointer(path), path)
    if isinstance(parent, dict):
        parent[last] = value
    else:
        parent.insert(_index(parent, last, path, adding=True), value)


def _remove(doc: Any, path: str) -> Any:
    parent, last = _parent(doc, parse_pointer(path), path)
    if isinstance(parent, dict):
        if last not in parent:
            raise BadPatchError(f"no key {last} in {path}")
        return parent.pop(last)
    return parent.pop(_index(parent, last, path))


def _replace(doc: Any, path: str, value: Any) -> None:
    parent, last = _parent(doc, parse_pointer(path), path)
    if isinstance(parent, dict):
        if last not in parent:
            raise BadPatchError(f"no key {last} in {path}")
        parent[last] = value
    else:
        parent[_index(parent, last, path)] = value


def _value(op: dict[str, Any]) -> Any:
    if "value" not in op:
        raise BadPatchError("needs a value")
    return copy.deepcopy(op["value"])


def apply_ops(doc: dict[str, Any], ops: object) -> dict[str, Any]:
    """A patched copy of doc. BadPatchError names the failing op by index."""
    if not isinstance(ops, list) or not ops:
        raise BadPatchError("ops must be a non-empty list")
    if len(ops) > OPS_MAX:
        raise BadPatchError(f"at most {OPS_MAX} ops per patch")
    result = copy.deepcopy(doc)
    for number, op in enumerate(ops):
        try:
            if not isinstance(op, dict):
                raise BadPatchError("must be an object")
            kind, path = op.get("op"), op.get("path")
            if kind not in OPS:
                raise BadPatchError(f"op must be one of {', '.join(OPS)}")
            if not isinstance(path, str):
                raise BadPatchError("path must be a string")
            if kind == "add":
                _add(result, path, _value(op))
            elif kind == "remove":
                _remove(result, path)
            elif kind == "replace":
                _replace(result, path, _value(op))
            elif kind == "test":
                if get(result, path) != op.get("value"):
                    raise BadPatchError(f"test failed at {path}")
            else:
                source = op.get("from")
                if not isinstance(source, str):
                    raise BadPatchError("from must be a string")
                if kind == "move":
                    if path.startswith(source + "/"):
                        raise BadPatchError("cannot move a value into itself")
                    _add(result, path, _remove(result, source))
                else:
                    _add(result, path, copy.deepcopy(get(result, source)))
        except BadPatchError as refusal:
            where = f" ({op.get('op')} {op.get('path')})" if isinstance(op, dict) else ""
            raise BadPatchError(f"op {number}{where}: {refusal}") from None
    if not isinstance(result, dict):
        raise BadPatchError("the patched document must be an object")
    return result


def patch_experiment(store: Store, experiment_id: str, user_id: int, ops: object, base_revision: int) -> Experiment:
    """Apply ops to the stored document, if it is still at base_revision. The
    save checks the revision again atomically, so a save that lands in between
    is never overwritten."""
    experiment = experiments.experiment_for(store, experiment_id, user_id)
    if experiment.revision != base_revision:
        raise RevisionConflictError(experiment.revision)
    patched = apply_ops(experiment.doc, ops)
    return experiments.save_doc(store, experiment_id, user_id, patched, base_revision)
