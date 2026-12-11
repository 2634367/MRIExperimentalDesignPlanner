"""The Days calendar as feeds (app/core/ics.py).

Staff with edit access download the whole calendar, or one participant's, as an
.ics file, and make, list and revoke subscription links. Opening a link is
public: /cal/<credential>.ics is the file a calendar app subscribes to and
/cal/<credential> a printable page of the same visits. Like a share link, the
credential is the permission, checked on every request, and every way it can
fail is the same 404; no session is set and nothing is stored in the visitor's
browser.

A "participant" link carries only that participant's own visits (see ics.py for
what is kept out); a "study" link is staff's view of everyone.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from html import escape
from typing import Annotated, Any, Callable, ClassVar
from urllib.parse import quote

import msgspec
from msgspec import Meta
from starlette.requests import Request
from starlette.responses import Response

from app.apidocs import PATH, PUBLIC, QUERY, SESSION_ONLY, Reply, route
from app.apidocs import Request as RequestType
from app.core import bundle, ics, instances
from app.core.db import Store
from app.core.security import actor_from, bind
from app.mcp.registry import Call  # feature:mcp
from app.models import calendar_feeds, experiments
from app.models.calendar_feeds import BadFeedError, FeedInvalidError, TooManyFeedsError
from app.models.experiments import Experiment, NoSuchExperimentError
from app.routes.experiments import NO_SUCH, ExperimentID, ExperimentPath
from app.routes.helpers import DateTime, Refused, get_store

TAG = "Calendar"
INVALID = "this calendar link does not work any more"
ICS_TYPE = "text/calendar; charset=utf-8"
ICS_SUFFIX = ".ics"

Credential = Annotated[
    str,
    PATH,
    Meta(description="The feed's credential: what follows /cal/ in the link, with or without the .ics that makes it the calendar file."),
]


def _participant_ics(experiment: Experiment, participant: str) -> str:
    return ics.build_calendar(
        experiment.id, experiment.doc, experiment.updated_at, experiment.revision, ics.AUDIENCE_PARTICIPANT, participant
    )


def _staff_ics(experiment: Experiment) -> str:
    return ics.build_calendar(experiment.id, experiment.doc, experiment.updated_at, experiment.revision, ics.AUDIENCE_STAFF)


def _ics_response(text: str, name: str, disposition: str) -> Response:
    filename = bundle.folder_name(name) + ICS_SUFFIX
    return Response(
        text.encode("utf-8"),
        media_type=ICS_TYPE,
        headers={"content-disposition": f'{disposition}; filename="{filename}"', "cache-control": "no-store"},
    )


# -- signed in -----------------------------------------------------------------


class ExportRequest(ExperimentPath):
    participant: Annotated[
        str,
        QUERY,
        Meta(description="A participant's id (from the experiment's calendar.participants). Given, the file holds only that participant's visits, "
                         "as the participant sees them; left out, it is the whole calendar for staff."),
    ] = ""


@route(
    "GET /api/experiments/{experiment_id}/calendar.ics", summary="Download the calendar as an .ics file",
    tag=TAG, errors=(404,), reply_type=ICS_TYPE,
    reply_description="The calendar, as an attachment",
    description="Every booking of the experiment, for staff; or with participant, only that participant's visits "
    "without staff details.",
    mcp_http="A file, not JSON: it goes over HTTP, with the same key.",
)
def export_calendar(request: Request, body: ExportRequest) -> Response:
    try:
        experiment = experiments.experiment_for(get_store(request), body.experiment_id, actor_from(request).user.id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    if not body.participant:
        return _ics_response(_staff_ics(experiment), experiment.name, "attachment")
    known = {p.get("id") for p in calendar_feeds.participants_of(experiment.doc)}
    if body.participant not in known:
        raise Refused(404, "no such participant")
    return _ics_response(_participant_ics(experiment, body.participant), experiment.name, "attachment")


class CalendarFeed(Reply):
    """A calendar feed, without its secret."""

    api_name: ClassVar[str] = "CalendarFeed"
    id: str
    kind: Annotated[str, Meta(description="study (every visit, for staff) or participant (one participant's own visits).")]
    participant: Annotated[str, Meta(description="The participant's id for a participant feed; empty for a study feed.")]
    label: str
    created_by: Annotated[int, Meta(description="The user id of whoever made it.")]
    created_at: DateTime
    revoked: bool


def _rows(store: Store, experiment_id: str, user_id: int) -> list[dict]:
    experiments.experiment_for(store, experiment_id, user_id)
    return [feed.row() for feed in calendar_feeds.feeds_for(store, experiment_id)]


def list_calendar_feeds(call: Call, body: Any, serve: Callable[[Any, Any], Any]) -> dict[str, Any]:  # feature:mcp
    """The route answers a bare list; a tool answers an object."""  # feature:mcp
    return {"feeds": msgspec.to_builtins(serve(call.request, body))}  # feature:mcp


@route(
    "GET /api/experiments/{experiment_id}/calendar-feeds", summary="List an experiment's calendar feeds",
    tag=TAG, errors=(404,),
    description="The calendar links that are out there: id, kind, participant, label, who made it, when, and "
    "whether it still works. Making one needs a browser.",
    mcp="list_calendar_feeds", read_only=True, call=list_calendar_feeds,  # feature:mcp
)
def list_feeds(request: Request, body: ExperimentPath) -> list[CalendarFeed]:
    try:
        rows = _rows(get_store(request), body.experiment_id, actor_from(request).user.id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    return [CalendarFeed(**row) for row in rows]


class CreateFeedRequest(ExperimentPath):
    kind: Annotated[
        str,
        Meta(description="study: every visit, with who and which session, for staff. participant: one participant's own visits.",
             extra={"error": "kind must be study or participant"}),
    ]
    participant: Annotated[str, Meta(description="The participant's id. Required for a participant feed.")] = ""
    label: Annotated[str, Meta(description=f"What the link is for. Cut to {calendar_feeds.LABEL_MAX} characters.")] = ""


class NewCalendarFeed(CalendarFeed):
    api_name: ClassVar[str] = "NewCalendarFeed"
    path: Annotated[str, Meta(description="/cal/<credential>: the printable page. Shown once.")]
    ics_path: Annotated[str, Meta(description="/cal/<credential>.ics: the calendar file to subscribe to. Shown once.")]
    page_url: Annotated[str, Meta(description="The printable page, as a full address.")]
    ics_url: Annotated[str, Meta(description="The calendar file, as a full https:// address.")]
    webcal_url: Annotated[str, Meta(description="The calendar file as a webcal:// address, which opens the person's calendar app.")]


def _origin(request: Request) -> str:
    return str(request.base_url).rstrip("/")


def _webcal(address: str) -> str:
    scheme, separator, rest = address.partition("://")
    return "webcal://" + rest if separator and scheme in ("http", "https") else address


def _issue(request: Request, body: CreateFeedRequest, user_id: int) -> dict:
    store = get_store(request)
    experiment = experiments.experiment_for(store, body.experiment_id, user_id)
    credential, feed = calendar_feeds.issue_feed(store, experiment, body.kind, body.participant, body.label, user_id)
    row = feed.row()
    origin = _origin(request)
    row["path"] = f"/cal/{credential}"
    row["ics_path"] = f"/cal/{credential}{ICS_SUFFIX}"
    row["page_url"] = origin + row["path"]
    row["ics_url"] = origin + row["ics_path"]
    row["webcal_url"] = _webcal(row["ics_url"])
    return row


@route(
    "POST /api/experiments/{experiment_id}/calendar-feeds", summary="Make a calendar feed",
    tag=TAG, access=SESSION_ONLY, status=201, errors=(404,),
    reply_description="Created",
    description="A link a calendar app can subscribe to, shown once. Whoever holds it can read the calendar it names "
    "and nothing else.",
)
def create_feed(request: Request, body: CreateFeedRequest) -> NewCalendarFeed:
    try:
        row = _issue(request, body, actor_from(request).user.id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    except (BadFeedError, TooManyFeedsError) as refusal:
        raise Refused(400, str(refusal)) from None
    return NewCalendarFeed(**row)


class FeedPath(RequestType):
    experiment_id: ExperimentID
    feed_id: Annotated[str, PATH, Meta(description="The feed's id, from GET /api/experiments/{experiment_id}/calendar-feeds (list_calendar_feeds over MCP).")]


class OKReply(Reply):
    ok: bool


@route(
    "POST /api/experiments/{experiment_id}/calendar-feeds/{feed_id}/revoke", summary="Revoke a calendar feed",
    tag=TAG, errors=(404,),
    description="Stops a calendar link working, for good.",
    mcp_note="feed_id is from list_calendar_feeds.",  # feature:mcp
    mcp="revoke_calendar_feed", destructive=True,  # feature:mcp
)
def revoke_feed(request: Request, body: FeedPath) -> OKReply:
    store = get_store(request)
    try:
        experiments.experiment_for(store, body.experiment_id, actor_from(request).user.id)
    except NoSuchExperimentError:
        raise Refused(404, NO_SUCH) from None
    if not calendar_feeds.revoke_feed(store, body.experiment_id, body.feed_id):
        raise Refused(404, "no such calendar feed")
    return OKReply(ok=True)


# -- the public side -------------------------------------------------------------
# Holding the link is the permission; there is no session to forge, so none of
# this looks for a csrf token. Read-only.


class FeedRequest(RequestType):
    credential: Credential


def _load(request: Request, credential: str) -> tuple[calendar_feeds.CalendarFeed, Experiment, bool]:
    """The feed and its experiment, and whether the address asked for the
    .ics file rather than the page. The request is bound to the instance the
    credential names first (security.bind), so an unknown, archived or
    offline one answers the same 404 as a bad link."""
    wants_file = credential.endswith(ICS_SUFFIX)
    if wants_file:
        credential = credential[: -len(ICS_SUFFIX)]
    try:
        store = bind(request, credential)
    except instances.InstanceError:
        raise Refused(404, INVALID) from None
    try:
        feed, experiment = calendar_feeds.load_feed(store, credential)
    except FeedInvalidError:
        raise Refused(404, INVALID) from None
    return feed, experiment, wants_file


def _feed_ics(feed: calendar_feeds.CalendarFeed, experiment: Experiment) -> str:
    if feed.kind == calendar_feeds.KIND_PARTICIPANT:
        return _participant_ics(experiment, feed.participant)
    return _staff_ics(experiment)


@route(
    "GET /cal/{credential}", summary="A calendar feed's file or page",
    tag=TAG, access=PUBLIC, errors=(404,), reply_type="text/calendar",
    reply_description="The .ics file when the credential ends in .ics (text/calendar); otherwise a printable HTML page of the same visits",
    description="Public: the link is the permission. Every way it can fail answers the same 404.",
)
def open_feed(request: Request, body: FeedRequest) -> Response:
    feed, experiment, wants_file = _load(request, body.credential)
    if wants_file:
        return _ics_response(_feed_ics(feed, experiment), experiment.name, "inline")
    return _page_response(request, feed, experiment, body.credential)


# -- the printable page ---------------------------------------------------------------

# No scripts, and the app's own style rule (style-src 'self') would refuse an
# inline <style>, so this page says exactly what it needs and nothing else.
PAGE_POLICY = (
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)
PAGE_STYLE = """
body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; color: #111; background: #fff; }
h1 { margin: 0 0 .25rem; font-size: 1.6rem; }
h2 { margin: 1.75rem 0 .5rem; font-size: 1.05rem; border-bottom: 1px solid #999; }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: .35rem 0; }
.when { font-weight: 600; }
.note { margin: 1rem 0; white-space: pre-wrap; }
.sub { color: #444; margin: 0; }
.links a { margin-right: 1rem; }
@media print { .links { display: none; } body { margin: 0; max-width: none; } }
"""


def _day(day: date) -> str:
    return f"{day:%a} {day.day} {day:%b}"


def _span(start: datetime, end: datetime) -> str:
    if end.date() == start.date():
        return f"{start:%H:%M}–{end:%H:%M}"
    return f"{start:%H:%M}–{_day(end.date())} {end:%H:%M}"


def _weeks(visits: list[ics.Visit]) -> list[tuple[date, list[ics.Visit]]]:
    grouped: dict[date, list[ics.Visit]] = {}
    for visit in visits:
        monday = visit.start.date() - timedelta(days=visit.start.weekday())
        grouped.setdefault(monday, []).append(visit)
    return sorted(grouped.items())


def render_page(
    heading: str, subtitle: str, note: str, visits: list[ics.Visit], location: str, zone_name: str,
    staff: bool, ics_url: str = "", webcal_url: str = "",
) -> str:
    """The page as HTML. Every value goes through escape(); a link's address is
    the only thing that is not text, and it is built from the credential."""
    body = [f"<h1>{escape(heading)}</h1>"]
    if subtitle:
        body.append(f'<p class="sub">{escape(subtitle)}</p>')
    if note:
        body.append(f'<p class="note">{escape(note)}</p>')
    if ics_url:
        body.append(
            f'<p class="links"><a href="{escape(webcal_url, quote=True)}">Add to calendar</a>'
            f'<a href="{escape(ics_url, quote=True)}">Download .ics</a></p>'
        )
    if zone_name:
        body.append(f'<p class="sub">Times are in {escape(zone_name)}.</p>')
    if not visits:
        body.append("<p>No visits are booked.</p>")
    for monday, week in _weeks(visits):
        body.append(f"<h2>Week of {escape(_day(monday))}</h2><ul>")
        for visit in week:
            parts = [f'<span class="when">{escape(_day(visit.start.date()))}, {escape(_span(visit.start, visit.end))}</span>']
            if staff:
                who = f"{visit.participant} · {visit.session}"
                if visit.visit > 0:
                    who += f" (visit {visit.visit})"
                parts.append(escape(who))
            if location:
                parts.append(escape(location))
            body.append("<li>" + " &middot; ".join(parts) + "</li>")
        body.append("</ul>")
    return (
        '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="robots" content="noindex, nofollow">'
        f"<title>{escape(heading)}</title><style>{PAGE_STYLE}</style></head><body>"
        + "".join(body)
        + "</body></html>\n"
    )


def _page_response(request: Request, feed: calendar_feeds.CalendarFeed, experiment: Experiment, credential: str) -> Response:
    calendar = ics.read_calendar(experiment.doc, experiment.updated_at, experiment.revision)
    zone_name = getattr(calendar.zone, "key", "") or "UTC"
    origin = _origin(request)
    ics_url = f"{origin}/cal/{quote(credential, safe='.-_')}{ICS_SUFFIX}"
    if feed.kind == calendar_feeds.KIND_PARTICIPANT:
        participants = {p.get("id"): p for p in calendar_feeds.participants_of(experiment.doc)}
        label = participants.get(feed.participant, {}).get("label")
        heading = label.strip() if isinstance(label, str) and label.strip() else ics.NO_PARTICIPANT
        html = render_page(
            heading, calendar.participant_title or ics.PARTICIPANT_TITLE, calendar.participant_note,
            ics.for_participant(calendar, feed.participant), calendar.location, zone_name, False,
            ics_url, _webcal(ics_url),
        )
    else:
        standing = [visit for visit in calendar.visits if not visit.cancelled]
        html = render_page(
            calendar.name or "Calendar", "", "", standing, calendar.location, zone_name, True, ics_url, _webcal(ics_url),
        )
    return Response(
        html.encode("utf-8"),
        media_type="text/html; charset=utf-8",
        headers={
            "content-security-policy": PAGE_POLICY,
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "x-robots-tag": "noindex, nofollow",
        },
    )
