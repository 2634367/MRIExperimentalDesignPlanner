"""How the designer's own data moves with an account to another instance
(app/models/transfer.py, portal contract capability account_transfer and
account_move) and what the source lets go of afterwards (AUTH-89).

The house rule decides which records go:

- An experiment the account owns and nobody else may edit MOVES: it is
  exported, imported as a new experiment of the target account, and deleted
  at the source when the account is deleted after the move (left).
- An experiment the account owns and has shared with editors is COPIED: the
  target account gets a copy, and the original stays at the source for its
  editors, owner and all, as the plain account delete has always left it.
  The editors are accounts of the source instance, so the copy has none.
- An experiment someone else owns, even one the account edits, STAYS.
- Soft-deleted experiments are not carried and not touched: they leave with
  the hourly purge, as before.

Three parts, in the order the bundle carries them, so an import has the new
experiment ids by the time it reads the others:

experiments            the carried experiments' documents.
participant_records    the seen items and run results of the experiments
                       that MOVED (not of copied shared ones: those studies
                       stay with the original). Not copied inside one
                       instance, like Duplicate.
experiment_pictures    the picture files the carried experiments use. A
                       picture is a content-addressed file the template's
                       bundle has no place for, so it travels as lines of
                       this part, in chunks of PICTURE_CHUNK bytes of base64,
                       and is written to the target's storage only after the
                       import has committed (a dry run, or a failed import,
                       writes nothing).

At the source the experiments' left also removes the moved experiments'
seen items, run results and picture attachments, and a picture nobody else
uses is deleted once the delete has committed. Each part's own left does
the same for its own records and only looks at what still exists, so the
order they run in does not matter. Share links, calendar feeds, published
copies and figures of a moved experiment stop answering as soon as the
experiment is gone (they all read through it) and the designer's hourly
purge (app/main.py purge_designer) removes them, so none of them has a hook.
"""
from __future__ import annotations

import base64
import binascii
import copy as copy_module
import hashlib
import os
import tempfile
from typing import Any, BinaryIO

from app.core import encryption, images, sounds
from app.core.db import BUCKET_EXPERIMENTS, BUCKET_MEDIA, BUCKET_RESULTS, BUCKET_SEEN, Record, Transaction
from app.models import from_iso, to_iso, utc_now
from app.models.experiments import NAME_MAX, BadDocumentError, Experiment, check_doc
from app.models.media import MEDIA_DIR_NAME, SHA, describe
from app.models.results import RUNS_PER_EXPERIMENT_MAX, TEXT_MAX
from app.models.seen import ITEM_MAX, PARTICIPANT_MAX, RUN_KEY_MAX, VISIT_MAX
from app.models.transfer import BadBundleError
from app.models.user_data import CLASH_SKIP, CopyOptions, IDMap, PartReport, name_key
from app.models.users import User

# One line of the pictures part carries at most this many bytes of a file
# (a line may be 16 MiB, base64 included).
PICTURE_CHUNK = 4 * 1024 * 1024
# The largest picture an import accepts. The upload limit is media.max_mb
# (20 by default); this is only a guard against an absurd bundle.
PICTURE_MAX_BYTES = 100 * 1024 * 1024

# What results.assess and the run list read from each stored run summary.
RUN_KEYS = (
    "run", "started", "error", "aborted", "pauses", "pulses_seen", "pulses_expected", "frame_ms",
    "worst_onset_ms", "onset_error_ms", "dropped_frames", "pulse_gaps",
)
PICTURE_EXTENSIONS = ("png", "jpg", "gif", "webp", sounds.EXT)  # sounds travel in the same part


def _name(record: Record) -> str:
    name = (record.get("doc") or {}).get("name")
    return name if isinstance(name, str) else ""


def _live_owned(tx: Transaction, user: User) -> list[Record]:
    """The experiments that travel: live ones the account owns, oldest first."""
    found = [
        record for _, record in tx.all(BUCKET_EXPERIMENTS)
        if record.get("owner") == user.id and record.get("deleted_at") is None
    ]
    return sorted(found, key=lambda each: (each.get("created_at") or "", each["id"]))


def moved_ids(tx: Transaction, user: User) -> set[str]:
    """The experiments that MOVE: owned, live and with no other editor."""
    return {record["id"] for record in _live_owned(tx, user) if not record.get("editors")}


def _date(value: Any, part: str, field: str) -> Any:
    if not isinstance(value, str):
        raise BadBundleError(f"parts/{part}.jsonl: {field} must be a date and time")
    try:
        return from_iso(value)
    except ValueError:
        raise BadBundleError(f"parts/{part}.jsonl: {value[:40]!r} is not a date and time") from None


# --- experiments -------------------------------------------------------------


def export_experiments(tx: Transaction, user: User, out: Any) -> None:
    """One line per carried experiment: moved and shared alike (a shared one
    arrives as a copy, without its editors)."""
    for record in _live_owned(tx, user):
        out.write({
            "id": record["id"],
            "revision": record["revision"],
            "created_at": record["created_at"],
            "updated_at": record["updated_at"],
            "doc": record["doc"],
        })


def import_experiments(tx: Transaction, user: User, reader: Any, ids: IDMap, options: CopyOptions) -> PartReport:
    """Each line a new experiment of user's, under a new id, with the clash
    rule of the copy (merge is suffix). The pictures part attaches the
    pictures to the new ids afterwards."""
    report = PartReport()
    taken: set[str] = set()
    for _, record in tx.all(BUCKET_EXPERIMENTS):
        if record.get("deleted_at") is None and record.get("owner") == user.id:
            taken.add(name_key(_name(record)))
    existing = set(taken)
    for line in reader:
        source_id, revision = line.get("id"), line.get("revision")
        if not isinstance(source_id, str) or not source_id:
            raise BadBundleError("parts/experiments.jsonl: an experiment needs an id")
        if not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
            raise BadBundleError("parts/experiments.jsonl: an experiment needs a revision of 1 or more")
        created = _date(line.get("created_at"), "experiments", "created_at")
        updated = _date(line.get("updated_at"), "experiments", "updated_at")
        try:
            doc = check_doc(copy_module.deepcopy(line.get("doc")))
        except BadDocumentError as fault:
            raise BadBundleError(f"parts/experiments.jsonl: {fault}") from None
        name = doc["name"]
        if name_key(name) in existing:
            report.clash(name)
            if options.on_name_clash == CLASH_SKIP:
                report.skipped += 1
                continue
            name = options.suffixed_name(name, NAME_MAX, lambda candidate: name_key(candidate) in taken)
            doc["name"] = name
        taken.add(name_key(name))
        made = Experiment(
            id=encryption.url_token(9), owner=user.id, revision=revision, created_at=created or utc_now(),
            updated_at=updated or utc_now(), updated_by=user.id, doc=doc,
        )
        tx.put(BUCKET_EXPERIMENTS, made.id, made.to_record())
        ids.set("experiments", source_id, made.id)
        report.copied += 1
    return report


def left_experiments(tx: Transaction, user: User) -> None:
    """The moved experiments go, with what hangs off them. Shared ones stay
    for their editors: the plain account delete leaves them too."""
    doomed = moved_ids(tx, user)
    _drop_records(tx, doomed)
    _drop_pictures(tx, doomed)
    tx.delete_where(BUCKET_EXPERIMENTS, lambda key, _record: key in doomed)


# --- participant records -----------------------------------------------------


def export_participant_records(tx: Transaction, user: User, out: Any) -> None:
    """The seen items and run results of the experiments that move."""
    moved = moved_ids(tx, user)
    for key, record in tx.all(BUCKET_SEEN):
        if record.get("experiment_id") in moved:
            out.write({
                "kind": "seen", "experiment_id": record["experiment_id"], "participant": record["participant"],
                "items": record["items"], "runs": record["runs"], "highest_visit": record["highest_visit"],
            })
    for key, record in tx.all(BUCKET_RESULTS):
        if key in moved:
            out.write({"kind": "results", "experiment_id": key, "runs": record["runs"]})


def _strings(value: Any, limit: int, longest: int, what: str) -> list[str]:
    if not isinstance(value, list) or len(value) > limit:
        raise BadBundleError(f"parts/participant_records.jsonl: {what} must be a list of at most {limit}")
    for each in value:
        if not isinstance(each, str) or not 1 <= len(each) <= longest:
            raise BadBundleError(f"parts/participant_records.jsonl: {what} must hold text of 1-{longest} characters")
    return value


def import_participant_records(tx: Transaction, user: User, reader: Any, ids: IDMap, options: CopyOptions) -> PartReport:
    """Each record is put under the new id of its experiment; one whose
    experiment did not come (skipped as a clash, or never carried) is
    skipped."""
    report = PartReport()
    for line in reader:
        kind, old = line.get("kind"), line.get("experiment_id")
        if kind not in ("seen", "results") or not isinstance(old, str) or not old:
            raise BadBundleError("parts/participant_records.jsonl: a record needs a kind (seen or results) and an experiment_id")
        new = ids.get("experiments", old)
        if kind == "seen":
            participant, visit = line.get("participant"), line.get("highest_visit")
            if not isinstance(participant, str) or not 1 <= len(participant) <= PARTICIPANT_MAX:
                raise BadBundleError("parts/participant_records.jsonl: a seen record needs a participant")
            if not isinstance(visit, int) or isinstance(visit, bool) or not 0 <= visit <= VISIT_MAX:
                raise BadBundleError("parts/participant_records.jsonl: highest_visit must be a number")
            items = _strings(line.get("items"), 1_000_000, ITEM_MAX, "items")
            runs = _strings(line.get("runs"), 1_000_000, RUN_KEY_MAX, "runs")
            if new is None:
                report.skipped += 1
                continue
            key = f"{new}:{participant}"
            if tx.get(BUCKET_SEEN, key) is not None:
                raise BadBundleError(f"parts/participant_records.jsonl: {participant!r} is seen twice for one experiment")
            tx.put(BUCKET_SEEN, key, {
                "experiment_id": new, "participant": participant, "items": items, "runs": runs, "highest_visit": visit,
            })
        else:
            runs = line.get("runs")
            if not isinstance(runs, list) or len(runs) > RUNS_PER_EXPERIMENT_MAX:
                raise BadBundleError("parts/participant_records.jsonl: results needs a list of runs")
            for run in runs:
                if not isinstance(run, dict) or any(key not in run for key in RUN_KEYS):
                    raise BadBundleError("parts/participant_records.jsonl: a run is missing what its verdict is worked out from")
                if not isinstance(run["run"], str) or not isinstance(run["started"], str) or len(run["run"]) > TEXT_MAX:
                    raise BadBundleError("parts/participant_records.jsonl: a run needs a name and a start time")
            if new is None:
                report.skipped += 1
                continue
            if tx.get(BUCKET_RESULTS, new) is not None:
                raise BadBundleError("parts/participant_records.jsonl: one experiment has two results records")
            tx.put(BUCKET_RESULTS, new, {
                "experiment_id": new,
                "runs": [{**run, "experiment": new} for run in runs],
            })
        report.copied += 1
    return report


def _drop_records(tx: Transaction, doomed: set[str]) -> None:
    tx.delete_where(BUCKET_SEEN, lambda _key, record: record.get("experiment_id") in doomed)
    tx.delete_where(BUCKET_RESULTS, lambda key, _record: key in doomed)


def left_participant_records(tx: Transaction, user: User) -> None:
    """Of the experiments that moved only; the copied shared ones keep
    theirs."""
    _drop_records(tx, moved_ids(tx, user))


# --- pictures ----------------------------------------------------------------


def _picture_path(tx: Transaction, sha: str, ext: str) -> Any:
    return tx.store.storage_dir / MEDIA_DIR_NAME / f"{sha}.{ext}"


def export_pictures(tx: Transaction, user: User, out: Any) -> None:
    """Each picture a carried experiment uses, in chunks, with the carried
    experiments that use it. A picture whose file is missing is left out
    (the experiment keeps pointing at it, as it does at the source)."""
    carried = {record["id"] for record in _live_owned(tx, user)}
    for sha, record in tx.all(BUCKET_MEDIA):
        used = sorted(each for each in record.get("experiments") or [] if each in carried)
        ext = record.get("ext")
        if not used or ext not in PICTURE_EXTENSIONS or not SHA.match(str(sha)):
            continue
        path = _picture_path(tx, str(sha), ext)
        try:
            size = path.stat().st_size
            handle = path.open("rb")
        except OSError:
            print(f"[transfer] picture {sha} has a record but no file: left out of the export", flush=True)
            continue
        with handle:
            count = max(1, -(-size // PICTURE_CHUNK))
            for index in range(count):
                out.write({
                    "sha": sha, "mime": record["mime"], "ext": ext, "width": record["width"], "height": record["height"],
                    "size": size, "created_at": record["created_at"], "experiments": used,
                    "index": index, "count": count,
                    "data": base64.b64encode(handle.read(PICTURE_CHUNK)).decode("ascii"),
                })


class _Incoming:
    """One picture arriving in chunks: its bytes go to a temporary file that
    the system removes, whatever happens, and are hashed as they come."""

    def __init__(self, line: dict[str, Any], mapped: list[str]) -> None:
        self.sha: str = line["sha"]
        self.size: int = line["size"]
        self.count: int = line["count"]
        self.created_at = line["created_at"]
        self.mapped = mapped
        self.next = 0
        self.have = 0
        self.hasher = hashlib.sha256()
        self.file: BinaryIO = tempfile.TemporaryFile()

    def add(self, data: bytes) -> None:
        self.have += len(data)
        if self.have > self.size:
            raise BadBundleError(f"parts/experiment_pictures.jsonl: picture {self.sha} is longer than its size says")
        self.hasher.update(data)
        self.file.write(data)
        self.next += 1


def _check_line(line: dict[str, Any]) -> bytes:
    where = "parts/experiment_pictures.jsonl"
    sha, size, count, index = line.get("sha"), line.get("size"), line.get("count"), line.get("index")
    if not isinstance(sha, str) or not SHA.match(sha):
        raise BadBundleError(f"{where}: a picture needs its sha256")
    for name, value in (("size", size), ("count", count), ("index", index)):
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            raise BadBundleError(f"{where}: a picture's {name} must be a number")
    if not 1 <= size <= PICTURE_MAX_BYTES or count != max(1, -(-size // PICTURE_CHUNK)) or index >= count:
        raise BadBundleError(f"{where}: picture {sha} has a size, count or index that does not fit")
    used = line.get("experiments")
    if not isinstance(used, list) or not used or any(not isinstance(each, str) for each in used):
        raise BadBundleError(f"{where}: a picture needs the experiments that use it")
    _date(line.get("created_at"), "experiment_pictures", "created_at")
    if not isinstance(line.get("data"), str):
        raise BadBundleError(f"{where}: a picture chunk needs its data")
    try:
        return base64.b64decode(line["data"], validate=True)
    except (binascii.Error, ValueError):
        raise BadBundleError(f"{where}: picture {sha} has data that is not base64") from None


def import_pictures(tx: Transaction, user: User, reader: Any, ids: IDMap, options: CopyOptions) -> PartReport:
    """Each picture gets its record (or the new experiments added to the one
    the target already has) inside the transaction; its file is written once
    the transaction has committed. A picture none of whose experiments came
    is read and dropped."""
    report = PartReport()
    current: _Incoming | None = None
    for line in reader:
        data = _check_line(line)
        if line["index"] == 0:
            if current is not None:
                raise BadBundleError(f"parts/experiment_pictures.jsonl: picture {current.sha} ends early")
            mapped = [new for new in (ids.get("experiments", old) for old in line["experiments"]) if new is not None]
            current = _Incoming(line, mapped)
        elif current is None or current.sha != line["sha"] or current.next != line["index"] or current.count != line["count"]:
            raise BadBundleError("parts/experiment_pictures.jsonl: the chunks of a picture must come in order")
        current.add(data)
        if line["index"] == current.count - 1:
            _finish(tx, current, report)
            current = None
    if current is not None:
        raise BadBundleError(f"parts/experiment_pictures.jsonl: picture {current.sha} ends early")
    return report


def _finish(tx: Transaction, incoming: _Incoming, report: PartReport) -> None:
    where = "parts/experiment_pictures.jsonl"
    if incoming.have != incoming.size:
        raise BadBundleError(f"{where}: picture {incoming.sha} is {incoming.have} bytes, its size says {incoming.size}")
    if incoming.hasher.hexdigest() != incoming.sha:
        raise BadBundleError(f"{where}: picture {incoming.sha} does not match its sha256")
    incoming.file.seek(0)
    try:
        info = describe(incoming.file.read())
    except (images.BadImageError, sounds.BadSoundError) as fault:
        raise BadBundleError(f"{where}: picture {incoming.sha}: {fault}") from None
    if not incoming.mapped:
        incoming.file.close()
        report.skipped += 1
        return
    record = tx.get(BUCKET_MEDIA, incoming.sha) or {
        **info, "sha": incoming.sha,
        "size": incoming.size, "created_at": to_iso(_date(incoming.created_at, "experiment_pictures", "created_at")),
        "experiments": [],
    }
    record["experiments"] = list(record.get("experiments") or []) + [new for new in incoming.mapped if new not in record["experiments"]]
    tx.put(BUCKET_MEDIA, incoming.sha, record)
    path = _picture_path(tx, incoming.sha, record["ext"])
    tx.after_commit(lambda: _place(path, incoming))
    report.copied += 1


def _place(path: Any, incoming: _Incoming) -> None:
    """After the commit: the bytes into the target's media folder, beside
    the file and renamed, as an upload is (media.add_media). A file already
    there (the same picture, by its hash) is the same bytes and stays."""
    try:
        if not path.exists():
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            temporary = path.with_name(f".{incoming.sha}.{os.getpid()}.{encryption.url_token(6)}.tmp")
            descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            incoming.file.seek(0)
            with os.fdopen(descriptor, "wb") as handle:
                while True:
                    piece = incoming.file.read(1024 * 1024)
                    if not piece:
                        break
                    handle.write(piece)
            os.replace(temporary, path)
    except OSError as fault:
        print(f"[transfer] could not write the imported picture {incoming.sha}: {fault}", flush=True)
    finally:
        incoming.file.close()


def _drop_pictures(tx: Transaction, doomed: set[str]) -> None:
    """Detaches the moved experiments from their pictures, and removes the
    record and, after the commit, the file of a picture nothing else uses."""
    if not doomed:
        return
    files: list[Any] = []
    for sha, record in tx.all(BUCKET_MEDIA):
        used = record.get("experiments") or []
        if not any(each in doomed for each in used):
            continue
        kept = [each for each in used if each not in doomed]
        if kept:
            record["experiments"] = kept
            tx.put(BUCKET_MEDIA, sha, record)
        else:
            tx.delete(BUCKET_MEDIA, sha)
            if record.get("ext") in PICTURE_EXTENSIONS and SHA.match(str(sha)):
                files.append(_picture_path(tx, str(sha), record["ext"]))
    if files:
        def remove_files() -> None:
            for path in files:
                path.unlink(missing_ok=True)

        tx.after_commit(remove_files)


def left_pictures(tx: Transaction, user: User) -> None:
    _drop_pictures(tx, moved_ids(tx, user))
