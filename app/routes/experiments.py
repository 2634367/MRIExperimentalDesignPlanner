"""Experiments: list, open, save, duplicate, share with editors, delete.

The document is stored as the browser sends it (see app/models/experiments.py
for the few things checked). Every route here works for whoever can edit the
experiment -- its owner and its editors -- except changing the editors and
deleting it, which are the owner's.

Each route is also an MCP tool where an agent has a use for it (mcp= in its
@route), so an agent sees exactly what the browser sees and is refused for the
same reasons. A save needs the revision it was made from, like the
browser's, so an agent cannot silently overwrite a person's edit. Deleting and
restoring need a browser session.
"""
from __future__ import annotations

from typing import Annotated, Any, Callable, ClassVar, Literal

import msgspec
from msgspec import Meta
from starlette.requests import Request

from app.apidocs import PATH, QUERY, SESSION_ONLY, Reply, route
from app.apidocs import Request as RequestType
from app.core.db import Store
from app.core.security import actor_from
from app.mcp.registry import Call  # feature:mcp
from app.models import RestoreError, actions, experiments, media, patch, users
from app.models import experiments_user_data  # noqa: F401 -- registers the experiments copy and mirror part
from app.models.experiments import (
    BadDocumentError,
    Experiment,
    NoSuchExperimentError,
    NotOwnerError,
    RevisionConflictError,
)
from app.routes.helpers import DateTime, Refused, get_store, restore_refusal

NO_SUCH = "no such experiment"
TAG = "Experiments"

# What get_experiment's doc holds, for the agent reading it.
DOC_GUIDE = (
    "The doc holds scanner settings, display defaults, the fixation mark, design-wide jitter, the hours budget, media "
    "(pictures by sha256), prompt lists (columns + items), trial_types (phases with durations and layers; a layer value "
    "written {column} is filled from the trial's prompt item; a duration with inherit set follows doc.jitter), runs "
    "(blocks of trial types), sessions (steps, each with a repeat count; a step of kind group plays a step group's "
    "steps in its place), step_groups (steps several sessions share), session_folders, run_folders, "
    "trial_type_folders and list_folders (display-only folder trees; sessions, runs, trial types and lists name theirs "
    "in a folder field), order (session ids, one per "
    "visit), figures (Figure builder grids: trial type ids in panel order and display options) and calendar "
    "(participants and bookings). Its top-level keys are " + ", ".join(
        ("format_version", "name", "notes", "meta", "scanner", "display", "fixation", "jitter", "schedule", "keys", "hrf",
         "budget", "limits", "media", "lists", "trial_types", "runs", "sessions", "step_groups", "session_folders", "run_folders",
         "trial_type_folders", "list_folders", "order", "figures",
         "calendar")) + "."
)
SMALL_CHANGES = (
    "For a small change, experiment_action (one named thing: rename a session, add a step) or patch_experiment (JSON "
    "Patch on any path) send only the change. To read part of a big design, experiment_outline gives ids and names, "
    "and get_experiment's sections gives only the keys you name."
)
ACTION_GUIDE = (
    "action is <thing>.<verb>: things are list, item, trial, phase, run, block, session, step, step_group, group_step (a step of a step group: steps sessions share, played wherever a session step of kind group names the group in its group field), folder, run_folder, trial_folder and list_folder (folders of sessions, runs, trial types and lists; each of those has a folder field holding its folder's id, \"\" for none, and a folder's parent field holds the id of the folder it sits in, \"\" for the top level); verbs are add (fields; "
    "returns the new id), update (id, fields; only those fields change), delete (id; refused while something uses it) "
    "and move (id, position from 0). An item needs list, a phase trial, a block run, a step session, a group_step step_group: each the parent's "
    "id. Also settings.update (section: scanner, display, keys, budget, limits, hrf, jitter, fixation or meta; fields) "
    "and experiment.update (fields: name, notes). A new thing needs only the fields you care about; the rest get their "
    "defaults. order.set (fields: ids, a list of session ids, one per visit in the order each participant does them) "
    "replaces the visit order that Auto-fill books from; while it is not empty each session's count is how often it "
    "appears there, and an empty list hands the counts back to the sessions."
)

ExperimentID = Annotated[str, PATH, Meta(description="The experiment's id, from GET /api/experiments (list_experiments over MCP).")]
Doc = Annotated[dict[str, Any], Meta(description="The whole design document.")]


class ExperimentPath(RequestType):
    """The experiment a route under /api/experiments/{experiment_id} acts on."""

    experiment_id: ExperimentID


class Editor(Reply):
    api_name: ClassVar[str] = "ExperimentEditor"
    id: int
    display_name: str


class ExperimentRow(Reply):
    """An experiment as the list shows it."""

    api_name: ClassVar[str] = "Experiment"
    id: str
    name: str
    owner: Annotated[int, Meta(description="The owner's user id.")]
    owner_name: str
    is_owner: Annotated[bool, Meta(description="Whether you own it: only the owner sets editors and deletes it.")]
    editors: list[Editor]
    revision: int
    created_at: DateTime
    updated_at: DateTime
    updated_by_name: str


class ExperimentDoc(ExperimentRow):
    """An experiment with its design document."""

    api_name: ClassVar[str] = "ExperimentWithDoc"
    doc: Doc


class RevisionReply(Reply):
    revision: int
    updated_by_name: Annotated[str, Meta(description="Who changed it last, or empty when it was you.")]


class SavedReply(Reply):
    id: str
    revision: int
    updated_at: DateTime


class OKReply(Reply):
    ok: bool


def _names(store: Store) -> dict[int, str]:
    return {user.id: user.display_name for user in users.list_users(store)}


def experiment_row(store: Store, experiment: Experiment, user_id: int, with_doc: bool = False,
                   names: dict[int, str] | None = None) -> dict[str, Any]:
    if names is None:
        names = _names(store)
    row: dict[str, Any] = {
        "id": experiment.id,
        "name": experiment.name,
        "owner": experiment.owner,
        "owner_name": names.get(experiment.owner, ""),
        "is_owner": experiment.owner == user_id,
        "editors": [{"id": editor, "display_name": names.get(editor, "")} for editor in experiment.editors],
        "revision": experiment.revision,
        "created_at": experiment.created_at.isoformat(),
        "updated_at": experiment.updated_at.isoformat(),
        "updated_by_name": names.get(experiment.updated_by, ""),
    }
    if with_doc:
        row["doc"] = experiment.doc
    return row


def _doc_reply(store: Store, experiment: Experiment, user_id: int) -> ExperimentDoc:
    return msgspec.convert(experiment_row(store, experiment, user_id, True), ExperimentDoc)


def _row_reply(store: Store, experiment: Experiment, user_id: int) -> ExperimentRow:
    return msgspec.convert(experiment_row(store, experiment, user_id), ExperimentRow)


def list_rows(store: Store, user_id: int) -> list[dict[str, Any]]:
    names = _names(store)
    return [experiment_row(store, experiment, user_id, names=names) for experiment in experiments.list_for_user(store, user_id)]


def revision_row(store: Store, experiment_id: str, user_id: int) -> dict[str, Any]:
    """What an open page asks every few seconds. Raises NoSuchExperimentError
    once the experiment is deleted or this user can no longer open it."""
    experiment = experiments.experiment_for(store, experiment_id, user_id)
    names = {user.id: user.display_name for user in users.list_users(store)}
    return {"revision": experiment.revision, "updated_by_name": "" if experiment.updated_by == user_id else names.get(experiment.updated_by, "")}


def _user_id(request: Request) -> int:
    return actor_from(request).user.id


def list_experiments_tool(call: Call, body: Any, serve: Callable[[Any, Any], Any]) -> dict[str, Any]:  # feature:mcp
    """The route answers a bare list; a tool answers an object."""  # feature:mcp
    return {"experiments": msgspec.to_builtins(serve(call.request, body))}  # feature:mcp


@route(
    "GET /api/experiments", summary="List experiments",
    tag=TAG,
    description="Every experiment this account owns or can edit: id, name, owner, editors, revision and when it last changed.",
    mcp="list_experiments", read_only=True, call=list_experiments_tool,  # feature:mcp
)
def list_experiments(request: Request) -> list[ExperimentRow]:
    return msgspec.convert(list_rows(get_store(request), _user_id(request)), list[ExperimentRow])


class CreateExperiment(RequestType):
    doc: Annotated[dict[str, Any], Meta(description="A design document: at least {\"name\": ..., \"format_version\": 3}.", extra={"error": "doc must be an object"})]


@route(
    "POST /api/experiments", summary="Create an experiment",
    tag=TAG, status=201,
    description="A new experiment owned by this account. doc needs at least name and format_version (3); everything "
    "left out gets its default when the experiment is opened or changed. Answers the new experiment with its doc.",
    mcp_note="To start from another experiment, duplicate_experiment is simpler; experiment_action changes it a piece at a time.",  # feature:mcp
    mcp="create_experiment",
)
def create_experiment(request: Request, body: CreateExperiment) -> ExperimentDoc:
    store, user_id = get_store(request), _user_id(request)
    try:
        created = experiments.create_experiment(store, user_id, body.doc)
    except BadDocumentError as refusal:
        raise Refused(400, str(refusal)) from None
    return _doc_reply(store, created, user_id)


class GetExperiment(RequestType):
    experiment_id: ExperimentID
    sections: Annotated[str, QUERY, Meta(description="Comma-separated top-level doc keys, e.g. sessions,runs: doc then "
                                         "holds only those. Left out, the whole doc.")] = ""


@route(
    "GET /api/experiments/{experiment_id}", summary="Read an experiment",
    tag=TAG, errors=(400, 404),
    description="One experiment's design document (doc) and its revision; sections limits doc to the keys named. " + DOC_GUIDE,
    mcp_note=SMALL_CHANGES,  # feature:mcp
    mcp="get_experiment", read_only=True,
)
def get_experiment(request: Request, body: GetExperiment) -> ExperimentDoc:
    store, user_id = get_store(request), _user_id(request)
    try:
        experiment = experiments.experiment_for(store, body.experiment_id, user_id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    reply = _doc_reply(store, experiment, user_id)
    wanted = [key.strip() for key in body.sections.split(",") if key.strip()]
    if wanted:
        unknown = [key for key in wanted if key not in experiment.doc]
        if unknown:
            raise Refused(400, f"no section {unknown[0]}; the doc has {', '.join(experiment.doc)}")
        reply.doc = {key: experiment.doc[key] for key in wanted}
    return reply


@route(
    "GET /api/experiments/{experiment_id}/outline", summary="An experiment's outline",
    tag=TAG, errors=(404,),
    description="Ids and names of what an experiment holds, without the details: sessions (count, folder and steps with "
    "their run names), runs (blocks with their trial type names), trial types (notes and phase names), prompt lists "
    "(columns and item count), session folders, the visit order and figures, with the revision to send as "
    "base_revision.",
    mcp_note="Use the ids with experiment_action or patch_experiment ([id=...] path segments), and get_experiment's "  # feature:mcp
    "sections for the full detail of one part.",  # feature:mcp
    mcp="experiment_outline", read_only=True,
)
def get_outline(request: Request, body: ExperimentPath) -> dict[str, Any]:
    store, user_id = get_store(request), _user_id(request)
    try:
        experiment = experiments.experiment_for(store, body.experiment_id, user_id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    return outline(experiment)


@route(
    "GET /api/experiments/{experiment_id}/revision", summary="An experiment's revision",
    tag=TAG, errors=(404,),
    description="Only the revision, and who changed it last if not you: a cheap way to see whether an experiment "
    "changed since it was read. An open page asks every few seconds.",
    mcp="experiment_revision", read_only=True,
)
def get_revision(request: Request, body: ExperimentPath) -> RevisionReply:
    try:
        return RevisionReply(**revision_row(get_store(request), body.experiment_id, _user_id(request)))
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None


class SaveExperiment(RequestType):
    experiment_id: ExperimentID
    doc: Annotated[dict[str, Any], Meta(description="The whole design document.", extra={"error": "doc must be an object"})]
    base_revision: Annotated[int, Meta(ge=1, description="The revision the doc was read at.", extra={"error": "base_revision must be a revision number"})]


@route(
    "POST /api/experiments/{experiment_id}/save", summary="Save an experiment",
    tag=TAG, errors=(404, 409),
    description="Replace an experiment's design document. Send the whole doc as read, changed, with base_revision "
    "set to the revision it came from. Refused with 409 (and the current revision) if it has changed since; read it "
    "again and reapply. Anyone with the experiment open in a browser sees the change within a few seconds.",
    mcp_note="Read it with get_experiment. " + SMALL_CHANGES,  # feature:mcp
    mcp="save_experiment",
)
def save_experiment(request: Request, body: SaveExperiment) -> SavedReply:
    try:
        saved = experiments.save_doc(get_store(request), body.experiment_id, _user_id(request), body.doc, body.base_revision)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except BadDocumentError as refusal:
        raise Refused(400, str(refusal)) from None
    except RevisionConflictError as stale:
        raise Refused(409, str(stale), revision=stale.current) from None
    return SavedReply(id=saved.id, revision=saved.revision, updated_at=saved.updated_at.isoformat())


class PatchExperiment(RequestType):
    experiment_id: ExperimentID
    ops: Annotated[list[dict[str, Any]], Meta(description="JSON Patch operations (RFC 6902), applied in order.",
                                              extra={"error": "ops must be a list of operations"})]
    base_revision: Annotated[int, Meta(ge=1, description="The revision the change was made from.", extra={"error": "base_revision must be a revision number"})]


@route(
    "POST /api/experiments/{experiment_id}/patch", summary="Change part of an experiment",
    tag=TAG, errors=(400, 404, 409),
    description="Change an experiment's design document with JSON Patch (RFC 6902) instead of sending all of it. Each "
    "op is {op, path, value} (add, remove, replace, test) or {op, from, path} (move, copy); paths are JSON Pointers "
    "into the doc, e.g. /sessions/3/name. A segment written [id=ses_ab12] picks the array element with that id: "
    "/sessions/[id=ses_ab12]/name. The ops are applied in order and all or nothing. base_revision works as for a "
    "save: refused with 409 (and the current revision) if the experiment has changed since.",
    mcp_note="experiment_outline gives the ids and the revision.",  # feature:mcp
    mcp="patch_experiment",
)
def patch_experiment(request: Request, body: PatchExperiment) -> SavedReply:
    try:
        saved = patch.patch_experiment(get_store(request), body.experiment_id, _user_id(request), body.ops, body.base_revision)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except (patch.BadPatchError, BadDocumentError) as refusal:
        raise Refused(400, str(refusal)) from None
    except RevisionConflictError as stale:
        raise Refused(409, str(stale), revision=stale.current) from None
    return SavedReply(id=saved.id, revision=saved.revision, updated_at=saved.updated_at.isoformat())


class DuplicateExperiment(RequestType):
    experiment_id: ExperimentID
    name: Annotated[str, Meta(description="The copy's name. Left out or blank, it keeps the original's.")] = ""


def _duplicate(store: Store, experiment_id: str, user_id: int, name: str) -> Experiment:
    source = experiments.experiment_for(store, experiment_id, user_id)
    doc = dict(source.doc)
    if name.strip():
        doc["name"] = name.strip()
    copy = experiments.create_experiment(store, user_id, doc)
    shas = [entry.get("id") for entry in source.doc.get("media") or [] if isinstance(entry, dict)]
    media.attach(store, shas, source.id, copy.id)
    return copy


@route(
    "POST /api/experiments/{experiment_id}/duplicate", summary="Duplicate an experiment",
    tag=TAG, status=201, errors=(404,),
    description="A copy of an experiment, owned by this account, with its pictures. name is the copy's name; left "
    "out, it keeps the original's. Answers the copy with its doc.",
    mcp="duplicate_experiment",
)
def duplicate_experiment(request: Request, body: DuplicateExperiment) -> ExperimentDoc:
    store, user_id = get_store(request), _user_id(request)
    try:
        copy = _duplicate(store, body.experiment_id, user_id, body.name)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except BadDocumentError as refusal:
        raise Refused(400, str(refusal)) from None
    return _doc_reply(store, copy, user_id)


class SetEditors(RequestType):
    experiment_id: ExperimentID
    editors: Annotated[list[int], Meta(description="User ids, from GET /api/team (list_team over MCP).", extra={"error": "editors must be a list of user ids"})]


@route(
    "POST /api/experiments/{experiment_id}/editors", summary="Choose who can edit an experiment",
    tag=TAG, errors=(403, 404),
    description="Replaces the list of people, by user id, who may edit an experiment besides its owner. Only the owner may.",
    mcp="set_experiment_editors",
)
def set_editors(request: Request, body: SetEditors) -> ExperimentRow:
    store, user_id = get_store(request), _user_id(request)
    known = {user.id for user in users.list_users(store) if not user.disabled}
    unknown = [editor for editor in body.editors if editor not in known]
    if unknown:
        raise Refused(400, f"no such user: {unknown[0]}")
    try:
        updated = experiments.set_editors(store, body.experiment_id, user_id, body.editors)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except NotOwnerError as refusal:
        raise Refused(403, str(refusal)) from None
    except BadDocumentError as refusal:
        raise Refused(400, str(refusal)) from None
    return _row_reply(store, updated, user_id)


@route(
    "POST /api/experiments/{experiment_id}/delete", summary="Delete an experiment",
    tag=TAG, access=SESSION_ONLY, errors=(403, 404),
    description="Deletes an experiment; the owner can restore it for a while. Only the owner may.",
)
def delete_experiment(request: Request, body: ExperimentPath) -> OKReply:
    try:
        experiments.delete_experiment(get_store(request), body.experiment_id, _user_id(request))
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except NotOwnerError as refusal:
        raise Refused(403, str(refusal)) from None
    return OKReply(ok=True)


@route(
    "POST /api/experiments/{experiment_id}/restore", summary="Undo deleting an experiment",
    tag=TAG, access=SESSION_ONLY, errors=(403, 404, 409),
    description="Brings back an experiment deleted a short while ago.",
)
def restore_experiment(request: Request, body: ExperimentPath) -> ExperimentRow:
    store, user_id = get_store(request), _user_id(request)
    try:
        restored = experiments.restore_experiment(store, body.experiment_id, user_id)
    except RestoreError as refusal:
        raise restore_refusal(refusal) from None
    return _row_reply(store, restored, user_id)


class RunAction(RequestType):
    experiment_id: ExperimentID
    action: Annotated[Literal[actions.ACTIONS], Meta(description="<thing>.<verb>.")]  # type: ignore[valid-type]
    id: Annotated[str, Meta(description="What to update, delete or move.")] | msgspec.UnsetType = msgspec.UNSET
    fields: Annotated[dict[str, Any], Meta(description="The fields to set.")] | msgspec.UnsetType = msgspec.UNSET
    position: Annotated[int, Meta(ge=0, description="Where to move it, from 0.")] | msgspec.UnsetType = msgspec.UNSET
    section: Annotated[str, Meta(description="For settings.update.")] | msgspec.UnsetType = msgspec.UNSET
    list: Annotated[str, Meta(description="The prompt list, for an item action.")] | msgspec.UnsetType = msgspec.UNSET
    trial: Annotated[str, Meta(description="The trial type, for a phase action.")] | msgspec.UnsetType = msgspec.UNSET
    run: Annotated[str, Meta(description="The run, for a block action.")] | msgspec.UnsetType = msgspec.UNSET
    session: Annotated[str, Meta(description="The session, for a step action.")] | msgspec.UnsetType = msgspec.UNSET
    step_group: Annotated[str, Meta(description="The step group, for a group_step action.")] | msgspec.UnsetType = msgspec.UNSET
    base_revision: Annotated[int, Meta(ge=1, description="The revision the change was made from. Given, a changed "
                                       "experiment refuses it with 409; left out, the action applies to the latest.")] | msgspec.UnsetType = msgspec.UNSET


class ActionReply(Reply):
    """What an action answers: the new revision, and for an add the new
    thing's id."""

    api_name: ClassVar[str] = "ActionResult"
    revision: int
    id: str | msgspec.UnsetType = msgspec.UNSET


@route(
    "POST /api/experiments/{experiment_id}/action", summary="Make one change to an experiment",
    tag=TAG, errors=(404, 409),
    description="One small edit, without sending the whole document. " + ACTION_GUIDE + " With base_revision, refused "
    "with 409 if the experiment has changed since; without it, applied to the latest revision.",
    mcp="experiment_action",
)
def run_action(request: Request, body: RunAction) -> ActionReply:
    args = {name: value for name, value in msgspec.structs.asdict(body).items() if value is not msgspec.UNSET}
    base = args.pop("base_revision", None)
    try:
        result = actions.run_action(get_store(request), body.experiment_id, _user_id(request), body.action, args, base_revision=base)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except (actions.BadActionError, BadDocumentError) as refusal:
        raise Refused(400, str(refusal)) from None
    except RevisionConflictError as stale:
        raise Refused(409, f"{stale} -- try again", revision=stale.current) from None
    return msgspec.convert(result, ActionReply)


def _named(row: Any, *keys: str) -> dict[str, Any]:
    return {key: row.get(key) for key in keys if key in row}


def outline(experiment: Experiment) -> dict[str, Any]:
    """The design's skeleton: what each part is called and where it points."""
    doc = experiment.doc

    def rows(key: str) -> list[dict[str, Any]]:
        value = doc.get(key)
        return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []

    run_names = {run.get("id"): run.get("name", "") for run in rows("runs")}
    trial_names = {trial.get("id"): trial.get("name", "") for trial in rows("trial_types")}

    group_names = {group.get("id"): group.get("name", "") for group in rows("step_groups")}

    def step(row: dict[str, Any]) -> dict[str, Any]:
        found = _named(row, "id", "kind", "name", "repeat", "enabled")
        if row.get("run"):
            found["run_id"] = row["run"]
            found["run_name"] = run_names.get(row["run"], "")
        if row.get("kind") == "group":
            found["group_id"] = row.get("group", "")
            found["group_name"] = group_names.get(row.get("group"), "")
        return found

    def block(row: dict[str, Any]) -> dict[str, Any]:
        mix = [entry for entry in row.get("mix") or [] if isinstance(entry, dict)]
        return dict(_named(row, "id", "name"), trial_types=[trial_names.get(entry.get("trial_type"), "") for entry in mix])

    return {
        "id": experiment.id,
        "name": experiment.name,
        "revision": experiment.revision,
        "sessions": [dict(_named(row, "id", "name", "count", "folder"),
                          steps=[step(item) for item in row.get("steps") or [] if isinstance(item, dict)])
                     for row in rows("sessions")],
        "step_groups": [dict(_named(row, "id", "name"), steps=[step(item) for item in row.get("steps") or [] if isinstance(item, dict)])
                        for row in rows("step_groups")],
        "session_folders": [_named(row, "id", "name", "parent") for row in rows("session_folders")],
        "run_folders": [_named(row, "id", "name", "parent") for row in rows("run_folders")],
        "trial_type_folders": [_named(row, "id", "name", "parent") for row in rows("trial_type_folders")],
        "list_folders": [_named(row, "id", "name", "parent") for row in rows("list_folders")],
        "order": [wanted for wanted in doc.get("order") or [] if isinstance(wanted, str)],
        "runs": [dict(_named(row, "id", "name", "folder"), blocks=[block(item) for item in row.get("blocks") or [] if isinstance(item, dict)])
                 for row in rows("runs")],
        "trial_types": [dict(_named(row, "id", "name", "notes", "list", "folder"),
                             phases=[phase.get("name", "") for phase in row.get("phases") or [] if isinstance(phase, dict)])
                        for row in rows("trial_types")],
        "lists": [dict(_named(row, "id", "name", "columns", "folder"), items=len(row.get("items") or [])) for row in rows("lists")],
        "figures": [_named(row, "id", "name") for row in rows("figures")],
    }
