"""What of the designer's own data an account copy or a mirror carries
(app/models/user_data.py, app/models/mirrors.py).

experiments: every experiment the source account owns, copied the way the
Duplicate button copies one -- the document and its pictures, under a new id,
owned by the target. Editors are not carried: the source's owner chose them
for the original, and a copy is the target's own until the target shares it.
An experiment the source only edits belongs to its owner and is not copied.
A mirror keeps the same experiments in step, document and deletion; each side
keeps its own editors, revision count and creation time.

Pictures are content-addressed files (app/models/media.py) and are never
written here: a copy is attached to the pictures its original already has, as
Duplicate does.

Not copied, with the reason the copy report and the mirror list give:
participants' seen items and run results (the original study's records),
the picture files (only moved, never copied), published copies (their
addresses belong to the original), and the scanner card library (shared by
the team). Share links and calendar feeds are credentials and are never
registered.

Moving an account to another instance is experiments_transfer.py: the
experiments, the seen items and run results of the ones that move, and the
pictures' bytes go; published copies and the scanner card library stay.
"""
from __future__ import annotations

import copy as copy_module
from typing import Any, Callable

from app.core import encryption
from app.core.db import BUCKET_EXPERIMENTS, BUCKET_MEDIA, Record, Transaction
from app.models import mark_deleted, to_iso, utc_now
from app.models.experiments import NAME_MAX
from app.models.media import SHA
from app.models.experiments_transfer import (
    export_experiments,
    export_participant_records,
    export_pictures,
    import_experiments,
    import_participant_records,
    import_pictures,
    left_experiments,
    left_participant_records,
    left_pictures,
)
from app.models.mirrors import MirrorFields, MirrorSync
from app.models.user_data import (
    CLASH_SKIP,
    CopyOptions,
    IDMap,
    PartReport,
    name_key,
    register_user_data,
    register_user_data_not_copied,
    suffixed_name,
)
from app.models.users import User

PART = "experiments"


def _shas(doc: Any) -> list[str]:
    entries = doc.get("media") if isinstance(doc, dict) else None
    found = []
    for entry in entries or []:
        sha = entry.get("id") if isinstance(entry, dict) else None
        if isinstance(sha, str) and SHA.match(sha):
            found.append(sha)
    return found


def _attach_tx(tx: Transaction, doc: Any, from_experiment: str, to_experiment: str) -> None:
    """media.attach inside a transaction: the copy may use the pictures its
    original already has, and no others."""
    for sha in set(_shas(doc)):
        record = tx.get(BUCKET_MEDIA, sha)
        if record is None or from_experiment not in (record.get("experiments") or []):
            continue
        if to_experiment not in record["experiments"]:
            record["experiments"].append(to_experiment)
            tx.put(BUCKET_MEDIA, sha, record)


def _doc_name(record: Record) -> str:
    name = (record.get("doc") or {}).get("name")
    return name if isinstance(name, str) else ""


def _view(record: Record) -> Record:
    """An experiment as the mirror engine sees it (ExperimentsMirror)."""
    return {
        "id": record["id"],
        "owner": record["owner"],
        "name": _doc_name(record),
        "doc": {key: value for key, value in (record.get("doc") or {}).items() if key != "name"},
        "deleted_at": record.get("deleted_at"),
        "updated_at": record.get("updated_at"),
    }


def _new_record(owner: int, doc: dict) -> Record:
    now = to_iso(utc_now())
    return {
        "id": encryption.url_token(9),
        "owner": owner,
        "editors": [],
        "revision": 1,
        "created_at": now,
        "updated_at": now,
        "updated_by": owner,
        "deleted_at": None,
        "deleted_by": None,
        "doc": doc,
    }


def copy_experiments(tx: Transaction, from_user: User, to_user: User, ids: IDMap, options: CopyOptions) -> PartReport:
    report = PartReport()
    theirs: list[Record] = []
    taken: set[str] = set()
    for _, record in tx.all(BUCKET_EXPERIMENTS):
        if record.get("deleted_at") is not None:
            continue
        if record.get("owner") == from_user.id:
            theirs.append(record)
        elif record.get("owner") == to_user.id:
            taken.add(name_key(_doc_name(record)))
    existing = set(taken)
    for record in sorted(theirs, key=lambda each: each.get("created_at") or ""):
        name = _doc_name(record)
        if name_key(name) in existing:
            report.clash(name)
            if options.on_name_clash == CLASH_SKIP:
                report.skipped += 1
                continue
            name = options.suffixed_name(name, NAME_MAX, lambda candidate: name_key(candidate) in taken)
        taken.add(name_key(name))
        doc = copy_module.deepcopy(record["doc"])
        doc["name"] = name
        made = _new_record(to_user.id, doc)
        tx.put(BUCKET_EXPERIMENTS, made["id"], made)
        _attach_tx(tx, doc, record["id"], made["id"])
        ids.set(PART, record["id"], made["id"])
        report.copied += 1
    return report


class ExperimentsMirror:
    """Keeps an account's own experiments in step with another's.

    The engine sees each experiment as {id, owner, name, doc, deleted_at,
    updated_at}: the name is lifted out of the document so the clash rule can
    see it, and what is each side's own (editors, revision, creation time,
    who saved last) is left out, so it never counts as a change."""

    def fields(self) -> MirrorFields:
        def rename(name: str, source_name: str, taken: Callable[[str], bool]) -> str:
            return suffixed_name(name, "", source_name, lambda text: len(text) <= NAME_MAX, taken)

        return MirrorFields(user_field="owner", name_field="name", rename=rename)

    def list(self, tx: Transaction, user: User) -> dict[str, Record]:
        return {record["id"]: _view(record) for _, record in tx.all(BUCKET_EXPERIMENTS) if record.get("owner") == user.id}

    def write(self, tx: Transaction, user: User, record_id: str, record: Record, sync: MirrorSync) -> tuple[str, Record]:
        source_id = record.get("id")
        doc = copy_module.deepcopy(record.get("doc") or {})
        doc["name"] = record.get("name") or ""
        stored = tx.get(BUCKET_EXPERIMENTS, record_id) if record_id else None
        if stored is None:
            stored = _new_record(user.id, doc)
        else:
            stored["doc"] = doc
            stored["revision"] = int(stored.get("revision") or 0) + 1
            stored["updated_at"] = to_iso(utc_now())
            stored["updated_by"] = user.id
        if record.get("deleted_at") is not None:
            mark_deleted(stored, user.id)
        else:
            # Put back on the other side: back here too.
            stored["deleted_at"], stored["deleted_by"] = None, None
        tx.put(BUCKET_EXPERIMENTS, stored["id"], stored)
        if isinstance(source_id, str):
            _attach_tx(tx, doc, source_id, stored["id"])
        return stored["id"], _view(stored)

    def delete(self, tx: Transaction, user: User, record: Record, sync: MirrorSync) -> None:
        stored = tx.get(BUCKET_EXPERIMENTS, record["id"])
        if stored is None or stored.get("deleted_at") is not None:
            return
        mark_deleted(stored, user.id)
        tx.put(BUCKET_EXPERIMENTS, stored["id"], stored)


register_user_data(
    PART, copy_experiments, mirror=ExperimentsMirror(),
    export=export_experiments, import_=import_experiments, left=left_experiments,
)
register_user_data_not_copied(
    "participant_records", "seen items and run results belong to the original study; a copy starts with none, like Duplicate",
    export=export_participant_records, import_=import_participant_records, left=left_participant_records,
)
register_user_data_not_copied(
    "experiment_pictures", "a copy is attached to the pictures its original already has; their files only travel when an account moves",
    export=export_pictures, import_=import_pictures, left=left_pictures,
)
register_user_data_not_copied("published", "a published copy's addresses belong to the original experiment; Publish the copy to give it its own")
register_user_data_not_copied("scanner_cards", "the scanner card library is shared by the whole team")
