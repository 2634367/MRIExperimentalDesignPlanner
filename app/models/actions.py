"""Small edits to an experiment, one at a time: add a phase, rename a run,
move a session step. For scripts and agents, which would otherwise have to
read the whole document, change it and send it all back.

An action is `<thing>.<verb>`. The things are the lists of the document and
what they hold; the verbs are the same for all of them:

    list   item      trial   phase     run   block     session   step
    step_group  group_step   (steps several sessions share; a session step
            of kind "group" names one in its `group` field)
    folder      run_folder      trial_folder      list_folder
            (folders of sessions, runs, trial types and lists: each of those
            has a `folder` field holding a folder id of its own library, ""
            for none, and a folder's `parent` field the id of the folder it
            sits in, "" for the top level)
    add    { parent id }, fields               -> the new id
    update { parent id }, id, fields           -- only the fields given change
    delete { parent id }, id                   -- refused while something uses it
    move   { parent id }, id, position

and settings.update { section, fields } for scanner, display, keys, budget,
limits, hrf, jitter, fixation and meta, and experiment.update { fields } for
name and notes.

order.set { fields: { ids } } replaces doc.order, the sequence of visits each
participant makes: one session id per visit, a session as many times as it
is done. While the order holds anything, each session's count is the number
of times it appears there, so the order and the counts never disagree; an
empty list hands the counts back to the sessions. A session still in the
order cannot be deleted.

The server still does not interpret a design: fields go in as given, and a new
thing needs only what you care about, because static/js/schema.js fills in
everything else the next time the document is opened. Each action is one save,
with the same revision check as any other; a save that loses a race is simply
tried again against the newer document, since the action says what to change
rather than what the result should be.
"""
from __future__ import annotations

import copy
from typing import Any, Callable

from app.core import encryption
from app.core.db import Store
from app.models import experiments
from app.models.experiments import Experiment, RevisionConflictError

RETRIES = 3
SETTINGS = ("scanner", "display", "keys", "budget", "limits", "hrf", "jitter", "fixation", "meta")
EXPERIMENT_FIELDS = ("name", "notes")
VERBS = ("add", "update", "delete", "move")
# thing -> (the key it is held under, the thing that holds it, its id prefix)
THINGS: dict[str, tuple[str, str | None, str]] = {
    "list": ("lists", None, "list"),
    "item": ("items", "list", "i"),
    "trial": ("trial_types", None, "tt"),
    "phase": ("phases", "trial", "ph"),
    "run": ("runs", None, "run"),
    "block": ("blocks", "run", "b"),
    "session": ("sessions", None, "ses"),
    "step": ("steps", "session", "st"),
    "step_group": ("step_groups", None, "sg"),
    "group_step": ("steps", "step_group", "st"),
    "folder": ("session_folders", None, "sf"),
    "run_folder": ("run_folders", None, "rf"),
    "trial_folder": ("trial_type_folders", None, "tf"),
    "list_folder": ("list_folders", None, "lf"),
}
# a folder thing -> the key of what its folders hold
FOLDER_ITEMS = {"folder": "sessions", "run_folder": "runs", "trial_folder": "trial_types", "list_folder": "lists"}
ACTIONS = tuple(f"{thing}.{verb}" for thing in THINGS for verb in VERBS) + ("settings.update", "experiment.update", "order.set")


class BadActionError(ValueError):
    pass


def _fields(args: dict[str, Any]) -> dict[str, Any]:
    fields = args.get("fields")
    if not isinstance(fields, dict):
        raise BadActionError("fields must be an object")
    if "id" in fields:
        raise BadActionError("an id cannot be changed")
    return fields


def _find(rows: list[dict[str, Any]], wanted: object, what: str) -> dict[str, Any]:
    for row in rows:
        if isinstance(row, dict) and row.get("id") == wanted:
            return row
    raise BadActionError(f"no such {what}: {wanted}")


def _rows(doc: dict[str, Any], thing: str, args: dict[str, Any]) -> list[dict[str, Any]]:
    """The list a thing lives in, reached through its parent if it has one."""
    key, parent, _ = THINGS[thing]
    if parent is None:
        return doc.setdefault(key, [])
    holder = _find(doc.get(THINGS[parent][0], []), args.get(parent), parent)
    return holder.setdefault(key, [])


def _uses(doc: dict[str, Any], thing: str, wanted: object) -> list[str]:
    """What still points at this thing; the document holds ids, so deleting
    it would leave them pointing at nothing."""
    if thing == "list":
        return [tt.get("name") or tt.get("id", "") for tt in doc.get("trial_types", []) if tt.get("list") == wanted]
    if thing == "trial":
        return [run.get("name") or run.get("id", "") for run in doc.get("runs", [])
                if any(entry.get("trial_type") == wanted for block in run.get("blocks", []) for entry in block.get("mix", []))]
    if thing == "run":
        return [holder.get("name") or holder.get("id", "") for holder in [*doc.get("sessions", []), *doc.get("step_groups", [])]
                if any(step.get("run") == wanted for step in holder.get("steps", []))]
    if thing == "step_group":
        return [session.get("name") or session.get("id", "") for session in doc.get("sessions", [])
                if any(step.get("kind") == "group" and step.get("group") == wanted for step in session.get("steps", []))]
    if thing == "session":
        return ["the visit order"] if wanted in doc.get("order", []) else []
    if thing in FOLDER_ITEMS:
        return [row.get("name") or row.get("id", "")
                for row in [*doc.get(FOLDER_ITEMS[thing], []), *doc.get(THINGS[thing][0], [])]
                if row.get("folder") == wanted or row.get("parent") == wanted]
    return []


def apply(doc: dict[str, Any], action: object, args: dict[str, Any]) -> dict[str, Any]:
    """Make the change in doc; what to tell the caller."""
    if action not in ACTIONS:
        raise BadActionError(f"no such action: {action}")
    thing, verb = str(action).split(".")
    if thing == "settings":
        section = args.get("section")
        if section not in SETTINGS:
            raise BadActionError(f"section must be one of {', '.join(SETTINGS)}")
        doc.setdefault(section, {}).update(_fields(args))
        return {}
    if thing == "experiment":
        fields = _fields(args)
        unknown = [key for key in fields if key not in EXPERIMENT_FIELDS]
        if unknown:
            raise BadActionError(f"an experiment has no field {unknown[0]}")
        doc.update(fields)
        return {}
    if thing == "order":
        set_order(doc, _fields(args).get("ids"))
        return {}
    rows = _rows(doc, thing, args)
    if verb == "add":
        row = dict(_fields(args), id=f"{THINGS[thing][2]}_{encryption.url_token(6)}")
        rows.append(row)
        return {"id": row["id"]}
    row = _find(rows, args.get("id"), thing)
    if verb == "update":
        row.update(_fields(args))
    elif verb == "delete":
        users = _uses(doc, thing, row["id"])
        if users:
            raise BadActionError(f"still used by {', '.join(users)}")
        rows.remove(row)
    else:
        position = args.get("position")
        if not isinstance(position, int) or isinstance(position, bool) or not 0 <= position < len(rows):
            raise BadActionError(f"position must be from 0 to {len(rows) - 1}")
        rows.remove(row)
        rows.insert(position, row)
    return {}


def set_order(doc: dict[str, Any], ids: object) -> None:
    """Replace the visit order, and make every session's count agree with it."""
    if not isinstance(ids, list) or not all(isinstance(wanted, str) for wanted in ids):
        raise BadActionError("fields.ids must be a list of session ids")
    sessions = [row for row in doc.get("sessions", []) if isinstance(row, dict)]
    known = {row.get("id") for row in sessions}
    unknown = [wanted for wanted in ids if wanted not in known]
    if unknown:
        raise BadActionError(f"no such session: {unknown[0]}")
    doc["order"] = list(ids)
    if ids:
        for row in sessions:
            row["count"] = ids.count(row.get("id"))


def run_action(store: Store, experiment_id: str, user_id: int, action: object, args: dict[str, Any],
               save: Callable[..., Experiment] = experiments.save_doc, base_revision: int | None = None) -> dict[str, Any]:
    """With base_revision, the action is refused if the experiment has moved on
    since, like a save; without it, a lost race is retried on the newer doc."""
    for attempt in range(RETRIES):
        experiment = experiments.experiment_for(store, experiment_id, user_id)
        if base_revision is not None and experiment.revision != base_revision:
            raise RevisionConflictError(experiment.revision)
        doc = copy.deepcopy(experiment.doc)
        result = apply(doc, action, args)
        try:
            saved = save(store, experiment_id, user_id, doc, experiment.revision)
        except RevisionConflictError:
            if base_revision is not None or attempt == RETRIES - 1:
                raise
            continue
        return dict(result, revision=saved.revision)
    raise AssertionError("unreachable")
