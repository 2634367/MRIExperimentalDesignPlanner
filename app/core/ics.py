"""The Days calendar as an iCalendar file (RFC 5545) and as plain visit rows.

One generator serves two audiences, and the difference between them is a
privacy rule, not a style choice:

- staff see everything the booking holds: who, which session, its outline as
  clock times, the booking's notes and the day's note;
- a participant sees only their own visits, with the title and the note the
  study chose to give participants. Cancelled visits are left out altogether,
  and no session name, step name, scanner card, other participant or staff
  note is ever read into their feed, so none can leak by a later edit.

The document is whatever the browser saved (static/js/schema.js normalises it,
but an older or hand-edited document can lack any of it), so nothing here
trusts a field's type.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

AUDIENCE_STAFF = "staff"
AUDIENCE_PARTICIPANT = "participant"

PRODID = "-//MRIExperimentalDesignPlanner//Days//EN"
DEFAULT_START = "09:00"
# A booking that says 0 minutes and whose session has no estimate still has to
# occupy some time on a calendar.
DEFAULT_MINUTES = 60
PARTICIPANT_TITLE = "Scanner visit"
NO_SESSION = "[deleted session]"
NO_PARTICIPANT = "[unknown participant]"
STATUSES = ("planned", "done", "cancelled")

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIME = re.compile(r"^(\d{1,2}):(\d{2})$")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


# -- reading the document ------------------------------------------------------


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _number(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value) if value == value and abs(value) != float("inf") else 0.0


def zone_of(name: Any) -> Any:
    """The calendar's time zone; UTC for none, an unknown name, or a name the
    machine has no data for."""
    if isinstance(name, str) and name.strip():
        try:
            return ZoneInfo(name.strip())
        except (ZoneInfoNotFoundError, ValueError, OSError):
            pass
    return timezone.utc


def parse_date(value: Any) -> date | None:
    if not isinstance(value, str) or not _DATE.match(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def parse_time(value: Any) -> time:
    match = _TIME.match(value) if isinstance(value, str) else None
    if match and int(match.group(1)) <= 23 and int(match.group(2)) <= 59:
        return time(int(match.group(1)), int(match.group(2)))
    return time(int(DEFAULT_START[:2]), int(DEFAULT_START[3:]))


def minutes_text(minutes: float) -> str:
    """8.5 as "8.5", 10.0 as "10"."""
    return f"{round(minutes, 1):g}"


@dataclass
class OutlineStep:
    kind: str
    name: str
    minutes: float
    card_label: str = ""


def session_outline(session: dict) -> list[OutlineStep]:
    """What a session is made of, in order. The browser stores its own
    estimate; an older document has none, so the steps are read directly."""
    estimate = _dict(session.get("estimate"))
    outline = [step for step in _list(estimate.get("outline")) if isinstance(step, dict)]
    if outline:
        return [
            OutlineStep(
                kind=_text(step.get("kind")) or "break",
                name=_text(step.get("name")).strip() or _text(step.get("kind")) or "break",
                minutes=max(_number(step.get("minutes")), 0.0),
                card_label=_text(step.get("card_label")).strip(),
            )
            for step in outline
        ]
    found: list[OutlineStep] = []
    for step in _list(session.get("steps")):
        step = _dict(step)
        if step.get("enabled") is False:
            continue
        kind = _text(step.get("kind")) or "break"
        card = _dict(step.get("card"))
        seconds = _number(card.get("seconds"))
        minutes = _number(step.get("minutes")) if kind in ("scan", "break") or seconds <= 0 else seconds / 60
        repeat = int(_number(step.get("repeat"))) if _number(step.get("repeat")) >= 1 else 1
        for _ in range(min(repeat, 100)):
            found.append(OutlineStep(kind, _text(step.get("name")).strip() or kind, max(minutes, 0.0), _text(card.get("label")).strip()))
    return found


def session_minutes(session: dict) -> int:
    estimate = _dict(session.get("estimate"))
    stored = int(_number(estimate.get("minutes")))
    if stored > 0:
        return stored
    return round(sum(step.minutes for step in session_outline(session)))


@dataclass
class Visit:
    id: str
    start: datetime  # aware, in the calendar's zone
    end: datetime
    status: str
    participant_id: str
    participant: str  # the participant's label, or the fallback
    session_id: str
    session: str
    visit: int  # 0: not known (a cancelled booking that gave none)
    notes: str
    day_note: str
    outline: list[OutlineStep] = field(default_factory=list)

    @property
    def cancelled(self) -> bool:
        return self.status == "cancelled"


@dataclass
class Calendar:
    name: str
    zone: Any
    location: str
    participant_title: str
    participant_note: str
    visits: list[Visit]
    stamp: datetime
    sequence: int


def read_calendar(doc: Any, stamp: datetime, sequence: int = 0) -> Calendar:
    """Every booking that has a date, in date order, with its participant and
    session looked up. stamp is the experiment's last change, so a feed is the
    same bytes until something changes."""
    doc = _dict(doc)
    calendar = _dict(doc.get("calendar"))
    zone = zone_of(calendar.get("timezone"))
    sessions = {_text(s.get("id")): s for s in map(_dict, _list(doc.get("sessions"))) if _text(s.get("id"))}
    participants = {_text(p.get("id")): p for p in map(_dict, _list(calendar.get("participants"))) if _text(p.get("id"))}
    day_notes = _dict(calendar.get("day_notes"))

    dated: list[tuple[date, time, dict]] = []
    for booking in map(_dict, _list(calendar.get("bookings"))):
        day = parse_date(booking.get("date"))
        if day is not None:
            dated.append((day, parse_time(booking.get("start")), booking))
    dated.sort(key=lambda item: (item[0], item[1]))

    # A visit number the booking does not carry is its place among that
    # participant's bookings that still stand, in date order.
    counted: dict[int, int] = {}
    seen: dict[str, int] = {}
    for _day, _start, booking in dated:
        if _text(booking.get("status")) == "cancelled":
            continue
        who = _text(booking.get("participant"))
        seen[who] = seen.get(who, 0) + 1
        counted[id(booking)] = seen[who]

    visits: list[Visit] = []
    for index, (day, start, booking) in enumerate(dated):
        session = sessions.get(_text(booking.get("session")))
        participant = participants.get(_text(booking.get("participant")))
        minutes = int(_number(booking.get("minutes")))
        if minutes <= 0:
            minutes = session_minutes(session) if session else 0
        if minutes <= 0:
            minutes = DEFAULT_MINUTES
        begins = datetime.combine(day, start, tzinfo=zone)
        status = _text(booking.get("status"))
        explicit = int(_number(booking.get("visit")))
        visits.append(Visit(
            id=_text(booking.get("id")) or f"booking-{index + 1}",
            start=begins,
            end=begins + timedelta(minutes=minutes),
            status=status if status in STATUSES else "planned",
            participant_id=_text(booking.get("participant")),
            participant=_text(_dict(participant).get("label")).strip() or NO_PARTICIPANT,
            session_id=_text(booking.get("session")),
            session=(_text(_dict(session).get("name")).strip() or "Session") if session else NO_SESSION,
            visit=explicit if explicit > 0 else counted.get(id(booking), 0),
            notes=_text(booking.get("notes")).strip(),
            day_note=_text(day_notes.get(day.isoformat())).strip(),
            outline=session_outline(session) if session else [],
        ))
    return Calendar(
        name=_text(doc.get("name")).strip(),
        zone=zone,
        location=_text(calendar.get("location")).strip(),
        participant_title=_text(calendar.get("participant_title")).strip(),
        participant_note=_text(calendar.get("participant_note")).strip(),
        visits=visits,
        stamp=stamp,
        sequence=max(sequence, 0),
    )


def for_participant(calendar: Calendar, participant_id: str) -> list[Visit]:
    """One participant's visits that still stand."""
    return [visit for visit in calendar.visits if visit.participant_id == participant_id and not visit.cancelled]


def outline_lines(visit: Visit) -> list[str]:
    """"09:10 Run A · EPI-TR2000-Task (8.5 min)", from the visit's start."""
    clock = visit.start
    lines = []
    for step in visit.outline:
        title = f"{step.name} · {step.card_label}" if step.card_label else step.name
        lines.append(f"{clock:%H:%M} {title} ({minutes_text(step.minutes)} min)")
        clock += timedelta(minutes=step.minutes)
    return lines


# -- writing iCalendar -----------------------------------------------------------


def escape_text(value: str) -> str:
    """A TEXT value: backslash, semicolon, comma and line breaks escaped."""
    value = _CONTROL.sub("", value.replace("\r\n", "\n").replace("\r", "\n"))
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line: str) -> str:
    """Lines of at most 75 octets, continued with CRLF and a space, never
    cutting a UTF-8 character in two."""
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return line
    parts: list[str] = []
    current = b""
    limit = 75
    for char in line:
        encoded = char.encode("utf-8")
        if len(current) + len(encoded) > limit:
            parts.append(current.decode("utf-8"))
            current = b""
            limit = 74  # the leading space counts
        current += encoded
    parts.append(current.decode("utf-8"))
    return "\r\n ".join(parts)


def _utc(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _property(lines: list[str], name: str, value: str) -> None:
    if value:
        lines.append(fold(f"{name}:{escape_text(value)}"))


def build_calendar(
    experiment_id: str,
    doc: Any,
    stamp: datetime,
    sequence: int = 0,
    audience: str = AUDIENCE_STAFF,
    participant_id: str = "",
) -> str:
    """The iCalendar text, CRLF-terminated. For the participant audience
    participant_id is required: a feed with no participant would be everyone's."""
    calendar = read_calendar(doc, stamp, sequence)
    staff = audience == AUDIENCE_STAFF
    if staff:
        chosen = calendar.visits
        title = calendar.name or "Days"
    else:
        chosen = for_participant(calendar, participant_id) if participant_id else []
        title = calendar.participant_title or PARTICIPANT_TITLE
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
    ]
    _property(lines, "X-WR-CALNAME", title)
    for visit in chosen:
        lines.append("BEGIN:VEVENT")
        lines.append(fold(f"UID:{escape_text(visit.id)}@{escape_text(experiment_id)}"))
        lines.append(f"DTSTAMP:{_utc(calendar.stamp)}")
        lines.append(f"DTSTART:{_utc(visit.start)}")
        lines.append(f"DTEND:{_utc(visit.end)}")
        lines.append(f"SEQUENCE:{calendar.sequence}")
        lines.append("STATUS:CANCELLED" if visit.cancelled else "STATUS:CONFIRMED")
        if staff:
            summary = f"{visit.participant} · {visit.session}"
            if visit.visit > 0:
                summary += f" (visit {visit.visit})"
            description = outline_lines(visit)
            if visit.notes:
                description += ["", visit.notes] if description else [visit.notes]
            if visit.day_note:
                description += ["", f"Day note: {visit.day_note}"] if description else [f"Day note: {visit.day_note}"]
            body = "\n".join(description)
        else:
            summary = title
            body = calendar.participant_note
        _property(lines, "SUMMARY", summary)
        _property(lines, "LOCATION", calendar.location)
        _property(lines, "DESCRIPTION", body)
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"
