"""Calendar subscription links: /cal/<id>.<secret>.ics and /cal/<id>.<secret>.

A calendar app cannot sign in, so a feed is a link that is its own
credential, built exactly like a share link (app/models/share_links.py): only
the sha256 of the secret is stored, the link is shown once when it is made,
and one answer covers every way it can fail. It dies when it is revoked, when
its experiment is deleted, and when the person who made it loses access.

kind says what the link shows. "study" is every visit with who and which
session (for staff). "participant" is one participant's own visits and nothing
else (app/core/ics.py keeps the two apart); it names that participant by id.
The id stays in the document, so a participant removed from the calendar
leaves a link that shows nothing, not one that shows someone else.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from app.core import encryption
from app.core.db import BUCKET_CALENDAR_FEEDS, BUCKET_EXPERIMENTS, Record, Store
from app.models import from_iso, to_iso, utc_now
from app.models.experiments import Experiment, get_experiment
from app.models.sessions import join_credential, split_credential

LABEL_MAX = 80
FEEDS_PER_EXPERIMENT_MAX = 100
KIND_STUDY = "study"
KIND_PARTICIPANT = "participant"
KINDS = (KIND_STUDY, KIND_PARTICIPANT)


class FeedInvalidError(Exception):
    """Malformed, unknown, wrong secret, revoked, or its experiment is gone --
    one answer for all of them."""


class BadFeedError(ValueError):
    """The request to make a feed is wrong; the message is safe to show."""


class TooManyFeedsError(Exception):
    def __init__(self) -> None:
        super().__init__(f"an experiment can have at most {FEEDS_PER_EXPERIMENT_MAX} calendar feeds")


@dataclass
class CalendarFeed:
    id: str
    secret_hash: str
    experiment_id: str
    kind: str
    participant: str
    label: str
    created_by: int
    created_at: datetime
    revoked_at: datetime | None = None

    def row(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "participant": self.participant,
            "label": self.label,
            "created_by": self.created_by,
            "created_at": to_iso(self.created_at),
            "revoked": self.revoked_at is not None,
        }

    def to_record(self) -> Record:
        return {
            "id": self.id,
            "secret_hash": self.secret_hash,
            "experiment_id": self.experiment_id,
            "kind": self.kind,
            "participant": self.participant,
            "label": self.label,
            "created_by": self.created_by,
            "created_at": to_iso(self.created_at),
            "revoked_at": to_iso(self.revoked_at),
        }

    @classmethod
    def from_record(cls, record: Record) -> "CalendarFeed":
        return cls(
            id=record["id"],
            secret_hash=record["secret_hash"],
            experiment_id=record["experiment_id"],
            kind=record["kind"],
            participant=record.get("participant", ""),
            label=record["label"],
            created_by=record["created_by"],
            created_at=from_iso(record["created_at"]),
            revoked_at=from_iso(record.get("revoked_at")),
        )


def feeds_for(store: Store, experiment_id: str) -> list[CalendarFeed]:
    feeds = [CalendarFeed.from_record(record) for _, record in store.all(BUCKET_CALENDAR_FEEDS)]
    return sorted((feed for feed in feeds if feed.experiment_id == experiment_id), key=lambda feed: feed.created_at)


def issue_feed(store: Store, experiment: Experiment, kind: str, participant: str, label: str, created_by: int) -> tuple[str, CalendarFeed]:
    """Returns (credential, feed); the credential exists only in this answer."""
    if kind not in KINDS:
        raise BadFeedError("kind must be study or participant")
    participant = (participant or "").strip()
    if kind == KIND_PARTICIPANT:
        known = {p.get("id") for p in participants_of(experiment.doc)}
        if not participant or participant not in known:
            raise BadFeedError("participant must be one of this experiment's participants")
    else:
        participant = ""
    if sum(1 for feed in feeds_for(store, experiment.id) if feed.revoked_at is None) >= FEEDS_PER_EXPERIMENT_MAX:
        raise TooManyFeedsError()
    secret = encryption.url_token(24)
    feed = CalendarFeed(
        id=encryption.url_token(9),
        secret_hash=encryption.sha256_hex(secret),
        experiment_id=experiment.id,
        kind=kind,
        participant=participant,
        label=(label or "").strip()[:LABEL_MAX],
        created_by=created_by,
        created_at=utc_now(),
    )
    store.put(BUCKET_CALENDAR_FEEDS, feed.id, feed.to_record())
    return join_credential(store, feed.id, secret), feed


def participants_of(doc: object) -> list[dict]:
    calendar = doc.get("calendar") if isinstance(doc, dict) else None
    found = calendar.get("participants") if isinstance(calendar, dict) else None
    return [item for item in found if isinstance(item, dict)] if isinstance(found, list) else []


def revoke_feed(store: Store, experiment_id: str, feed_id: str) -> bool:
    """Final, like revoking a share link: a link that may have leaked must not
    quietly come back."""

    def mutate(record: Record) -> None:
        if record["experiment_id"] != experiment_id:
            raise FeedInvalidError()
        if record.get("revoked_at") is None:
            record["revoked_at"] = to_iso(utc_now())

    try:
        return store.update_value(BUCKET_CALENDAR_FEEDS, feed_id, mutate) is not None
    except FeedInvalidError:
        return False


def load_feed(store: Store, credential: object) -> tuple[CalendarFeed, Experiment]:
    parts = split_credential(store, credential.strip().strip("/")) if isinstance(credential, str) else None
    record = None if parts is None else store.get(BUCKET_CALENDAR_FEEDS, parts[0])
    if record is None:
        raise FeedInvalidError()
    feed = CalendarFeed.from_record(record)
    if not encryption.constant_time_equal(feed.secret_hash, encryption.sha256_hex(parts[1])) or feed.revoked_at is not None:
        raise FeedInvalidError()
    experiment = get_experiment(store, feed.experiment_id)
    if experiment is None or not experiment.can_edit(feed.created_by):
        raise FeedInvalidError()
    return feed, experiment


def purge_orphaned_feeds(store: Store) -> int:
    """Feeds whose experiment has been purged for good. A feed is always made
    after its experiment, so reading the experiments first cannot miss one."""
    live = {key for key, _ in store.all(BUCKET_EXPERIMENTS)}
    return store.delete_where(BUCKET_CALENDAR_FEEDS, lambda _key, record: record["experiment_id"] not in live)
