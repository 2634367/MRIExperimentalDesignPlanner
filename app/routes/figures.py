"""Each experiment's figures as they are now (see app/models/live_figures.py).

The editor sends a figure whenever it draws a changed one; anyone who can open
the experiment, and anyone holding one of its share links, can fetch it by
name. These are the addresses of each figure's SVG and PNG download links, so
the browser's right-click menu gives them out.
"""
from __future__ import annotations

from pathlib import Path
from typing import Annotated, Any

from msgspec import Meta
from starlette.requests import Request
from starlette.responses import FileResponse, Response

from app.apidocs import PATH, PUBLIC, Reply, route
from app.apidocs import Request as RequestType
from app.core.security import actor_from
from app.models import experiments, live_figures
from app.models.experiments import NoSuchExperimentError
from app.models.live_figures import NoSuchFigureError
from app.models.published import BadPublishError
from app.routes.helpers import Refused, get_config, get_store
from app.routes.published import MEDIA_TYPES, SVG_HEADERS
from app.routes.share import _load

TAG = "Experiments"
NO_SUCH_EXPERIMENT = "no such experiment"
NO_SUCH_FIGURE = "no such figure"

ExperimentID = Annotated[str, PATH, Meta(description="The experiment's id, from GET /api/experiments (list_experiments over MCP).")]
FileName = Annotated[str, PATH, Meta(description="<name>.svg or <name>.png, name as GET .../figures lists it.")]


class ExperimentPath(RequestType):
    experiment_id: ExperimentID


class FigureHashes(Reply):
    hashes: Annotated[dict[str, str], Meta(description="Each figure's name and the sha256 of its SVG.")]


class SaveFigures(RequestType):
    experiment_id: ExperimentID
    figures: Annotated[list[Any], Meta(description=f"Up to {live_figures.MAX_PER_REQUEST} figures: {{name, svg, png}}, png as base64.")]


def _experiment_id(request: Request, experiment_id: str) -> str:
    try:
        return experiments.experiment_for(get_store(request), experiment_id, actor_from(request).user.id).id
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH_EXPERIMENT) from None


@route(
    "GET /api/experiments/{experiment_id}/figures", summary="List the experiment's figures",
    tag=TAG, errors=(404,),
    description="The figures held for the experiment, as the app last drew them, each with the sha256 of its "
    "SVG. Each is at .../figures/<name>.svg, and .../figures/<name>.png.",
    mcp_http="Figures are drawn in the browser; their bytes are fetched over HTTP.",
)
def list_figures(request: Request, body: ExperimentPath) -> FigureHashes:
    experiment_id = _experiment_id(request, body.experiment_id)
    return FigureHashes(hashes=live_figures.hashes(get_config(request).storage_dir, experiment_id))


@route(
    "POST /api/experiments/{experiment_id}/figures", summary="Store figures the browser drew",
    tag=TAG, errors=(404,),
    description="The app sends each figure when it changes, replacing the one of the same name.",
    mcp_http="Figures are drawn in the browser.",
)
def save_figures(request: Request, body: SaveFigures) -> FigureHashes:
    experiment_id = _experiment_id(request, body.experiment_id)
    try:
        saved = live_figures.save(get_config(request).storage_dir, experiment_id, body.figures)
    except BadPublishError as refusal:
        raise Refused(400, str(refusal)) from None
    return FigureHashes(hashes=saved)


def _file(storage_dir: Path, experiment_id: str, name: str) -> Response:
    try:
        path = live_figures.path(storage_dir, experiment_id, name)
    except NoSuchFigureError:
        raise Refused(404, NO_SUCH_FIGURE) from None
    headers = {"cache-control": "no-cache"}
    if path.suffix == ".svg":
        headers.update(SVG_HEADERS)
    return FileResponse(path, media_type=MEDIA_TYPES[path.suffix], headers=headers)


class FigurePath(RequestType):
    experiment_id: ExperimentID
    name: FileName


@route(
    "GET /api/experiments/{experiment_id}/figures/{name}", summary="Get a figure",
    tag=TAG, errors=(404,), reply_type="application/octet-stream",
    reply_description="The figure, as SVG (with a sandboxing Content-Security-Policy) or PNG.",
    mcp_http="Figure bytes: MCP messages are JSON.",
)
def serve_figure(request: Request, body: FigurePath) -> Response:
    return _file(get_config(request).storage_dir, _experiment_id(request, body.experiment_id), body.name)


class SharedFigurePath(RequestType):
    credential: Annotated[str, PATH, Meta(description="The share link's credential: what follows /s/ in the link.")]
    name: FileName


@route(
    "GET /s/{credential}/figures/{name}", summary="A figure, through a share link",
    tag="Share links", access=PUBLIC, errors=(404,), reply_type="application/octet-stream",
    reply_description="The figure, as SVG or PNG.",
)
def shared_figure(request: Request, body: SharedFigurePath) -> Response:
    _, experiment = _load(get_store(request), body.credential)
    response = _file(get_config(request).storage_dir, experiment.id, body.name)
    # The credential is in this URL; keep it out of anything cached publicly.
    response.headers["referrer-policy"] = "no-referrer"
    return response
