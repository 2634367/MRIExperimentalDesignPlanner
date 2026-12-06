"""The Days calendar feeds: the iCalendar writer (app/core/ics.py), the feed
links (app/models/calendar_feeds.py) and the routes that make and serve them
(app/routes/calendar.py)."""
from __future__ import annotations

import re
import unittest
import unittest.mock
from datetime import datetime, timezone

from app.core import ics
from app.models import calendar_feeds, experiments
from app.models.calendar_feeds import FeedInvalidError
from app.tests.route_support import RoutesTestCase

STAMP = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)


def unfold(text: str) -> str:
    return text.replace("\r\n ", "")


def doc(**calendar: object) -> dict:
    base = {
        "timezone": "Europe/London",
        "location": "Scanner room, Block A; level 2",
        "participant_title": "Brain scan",
        "participant_note": "Bring ID, no metal.",
        "participants": [
            {"id": "p1", "label": "sub-01", "notes": "SECRETPARTICIPANTNOTE"},
            {"id": "p2", "label": "sub-02", "notes": ""},
        ],
        "bookings": [
            {"id": "b1", "date": "2026-03-28", "start": "09:00", "minutes": 0, "participant": "p1", "session": "s1", "visit": 0, "status": "planned", "notes": "SECRETNOTE"},
            {"id": "b2", "date": "2026-03-30", "start": "09:00", "minutes": 90, "participant": "p1", "session": "s1", "visit": 0, "status": "planned", "notes": ""},
            {"id": "b3", "date": "2026-10-24", "start": "09:00", "minutes": 60, "participant": "p1", "session": "s1", "visit": 0, "status": "cancelled", "notes": ""},
            {"id": "b4", "date": "2026-10-26", "start": "09:00", "minutes": 60, "participant": "p2", "session": "s1", "visit": 0, "status": "planned", "notes": ""},
            {"id": "b5", "date": "2026-10-27", "start": "10:00", "minutes": 60, "participant": "p1", "session": "gone", "visit": 0, "status": "planned", "notes": ""},
        ],
        "day_notes": {"2026-03-28": "SECRETDAYNOTE"},
    }
    base.update(calendar)
    return {
        "name": "Inner speech, wave 1",
        "format_version": 1,
        "sessions": [{
            "id": "s1", "name": "SECRETSESSION", "steps": [],
            "estimate": {"minutes": 30, "outline": [
                {"kind": "break", "name": "Setup", "minutes": 10, "card_label": ""},
                {"kind": "run", "name": "Run A", "minutes": 8.5, "card_label": "SECRETCARD"},
            ]},
        }],
        "calendar": base,
    }


def events(text: str) -> dict[str, str]:
    """Each VEVENT's text, by its UID's booking id."""
    found = {}
    for block in unfold(text).split("BEGIN:VEVENT\r\n")[1:]:
        uid = re.search(r"UID:([^@\r]+)@", block).group(1)
        found[uid] = block
    return found


class IcsTest(unittest.TestCase):
    def staff(self, document: dict | None = None) -> str:
        return ics.build_calendar("exp1", document or doc(), STAMP, 7)

    def test_envelope_and_line_endings(self) -> None:
        text = self.staff()
        self.assertTrue(text.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:"))
        self.assertTrue(text.endswith("END:VCALENDAR\r\n"))
        self.assertIn("CALSCALE:GREGORIAN", text)
        self.assertNotIn("\n", text.replace("\r\n", ""))
        self.assertEqual(len(events(text)), 5)
        self.assertIn("UID:b1@exp1", text)
        self.assertIn("DTSTAMP:20261101T120000Z", text)
        self.assertIn("SEQUENCE:7", text)

    def test_no_line_is_longer_than_75_octets_and_nothing_is_cut_in_two(self) -> None:
        long_note = "Zażółć gęślą jaźń, éè ; \\ " * 20
        document = doc()
        document["calendar"]["bookings"][0]["notes"] = long_note
        text = self.staff(document)
        for line in text.split("\r\n"):
            self.assertLessEqual(len(line.encode("utf-8")), 75, line)
        text.encode("utf-8").decode("utf-8")
        self.assertIn(ics.escape_text(long_note.strip()), unfold(text))

    def test_text_escaping(self) -> None:
        self.assertEqual(ics.escape_text("a,b;c\\d\ne\r\nf"), "a\\,b\\;c\\\\d\\ne\\nf")
        self.assertEqual(ics.escape_text("x\x00y"), "xy")
        text = self.staff()
        self.assertIn("LOCATION:Scanner room\\, Block A\\; level 2", unfold(text))

    def test_utc_conversion_across_the_london_clock_changes(self) -> None:
        found = events(self.staff())
        # 28 March: still GMT. 30 March: BST, an hour ahead of UTC.
        self.assertIn("DTSTART:20260328T090000Z", found["b1"])
        self.assertIn("DTSTART:20260330T080000Z", found["b2"])
        self.assertIn("DTEND:20260330T093000Z", found["b2"])
        # 24 October: BST. 26 October: back to GMT.
        self.assertIn("DTSTART:20261024T080000Z", found["b3"])
        self.assertIn("DTSTART:20261026T090000Z", found["b4"])

    def test_a_missing_or_unknown_zone_is_utc(self) -> None:
        for name in ("", "Not/AZone", 5, None):
            found = events(self.staff(doc(timezone=name)))
            self.assertIn("DTSTART:20260330T090000Z", found["b2"], name)

    def test_duration_comes_from_the_booking_or_the_session(self) -> None:
        found = events(self.staff())
        self.assertIn("DTEND:20260328T093000Z", found["b1"])  # the session's 30 minutes
        self.assertIn("DTEND:20260330T093000Z", found["b2"].replace("T0930", "T0930"))  # 90 minutes of 08:00Z

    def test_staff_summary_description_and_status(self) -> None:
        found = events(self.staff())
        first = found["b1"]
        self.assertIn("SUMMARY:sub-01 · SECRETSESSION (visit 1)", first)
        self.assertIn("STATUS:CONFIRMED", first)
        self.assertIn("09:00 Setup (10 min)\\n09:10 Run A · SECRETCARD (8.5 min)", first)
        self.assertIn("SECRETNOTE", first)
        self.assertIn("Day note: SECRETDAYNOTE", first)
        self.assertIn("(visit 2)", found["b2"])
        self.assertIn("STATUS:CANCELLED", found["b3"])
        self.assertIn("[deleted session]", found["b5"])
        # b3 is cancelled, so b5 is p1's third standing visit, not fourth.
        self.assertIn("(visit 3)", found["b5"])

    def test_unknown_participant_and_odd_documents_do_not_crash(self) -> None:
        document = doc()
        document["calendar"]["bookings"][3]["participant"] = "nobody"
        self.assertIn("[unknown participant]", self.staff(document))
        for odd in (None, [], "x", {}, {"calendar": []}, {"calendar": {"bookings": "x", "participants": 3}},
                    {"sessions": {}, "calendar": {"bookings": [None, 5, {"date": "2026-02-30"}, {"date": "2026-01-01", "start": "99:99", "minutes": "x", "visit": []}]}}):
            text = ics.build_calendar("e", odd, STAMP)
            self.assertTrue(text.startswith("BEGIN:VCALENDAR"))
        self.assertEqual(len(events(ics.build_calendar("e", odd, STAMP))), 1)

    def test_outline_falls_back_to_the_steps(self) -> None:
        document = doc()
        document["sessions"][0] = {"id": "s1", "name": "S", "steps": [
            {"kind": "scan", "name": "Localiser", "minutes": 4},
            {"kind": "run", "name": "", "minutes": 5, "card": {"seconds": 120, "label": "EPI"}},
            {"kind": "break", "minutes": 3, "enabled": False},
        ]}
        first = events(self.staff(document))["b1"]
        self.assertIn("09:00 Localiser (4 min)\\n09:04 run · EPI (2 min)", first)
        self.assertIn("DTEND:20260328T090600Z", first)

    def test_participant_feed_has_only_their_visits_and_nothing_private(self) -> None:
        text = ics.build_calendar("exp1", doc(), STAMP, 7, ics.AUDIENCE_PARTICIPANT, "p1")
        found = events(text)
        self.assertEqual(sorted(found), ["b1", "b2", "b5"])  # b3 is cancelled, b4 is p2's
        for secret in ("SECRETSESSION", "SECRETCARD", "SECRETNOTE", "SECRETDAYNOTE", "SECRETPARTICIPANTNOTE",
                       "sub-01", "sub-02", "Setup", "Run A", "visit", "deleted session", "STATUS:CANCELLED"):
            self.assertNotIn(secret, text)
        self.assertIn("SUMMARY:Brain scan", found["b1"])
        self.assertIn("DESCRIPTION:Bring ID\\, no metal.", found["b1"])
        self.assertIn("LOCATION:", found["b1"])
        self.assertIn("X-WR-CALNAME:Brain scan", text)

    def test_participant_title_defaults_and_no_participant_means_no_events(self) -> None:
        document = doc(participant_title="")
        text = ics.build_calendar("exp1", document, STAMP, 0, ics.AUDIENCE_PARTICIPANT, "p1")
        self.assertIn("SUMMARY:Scanner visit", text)
        self.assertEqual(events(ics.build_calendar("exp1", doc(), STAMP, 0, ics.AUDIENCE_PARTICIPANT, "")), {})
        self.assertEqual(events(ics.build_calendar("exp1", doc(), STAMP, 0, ics.AUDIENCE_PARTICIPANT, "zzz")), {})


class FeedRoutesTest(RoutesTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.experiment = experiments.create_experiment(self.store, self.owner.id, doc())
        experiments.set_editors(self.store, self.experiment.id, self.owner.id, [self.admin.id])
        self.base = f"/api/experiments/{self.experiment.id}"

    def make(self, cookie: str | None = None, **fields: object) -> tuple[int, dict]:
        cookie = cookie or self.owner_cookie
        body = {"csrf_token": self.csrf(cookie), "kind": "study", **fields}
        return self.call("POST", self.base + "/calendar-feeds", cookie=cookie, body=body)

    def feed(self, **fields: object) -> dict:
        status, body = self.make(**fields)
        self.assertEqual(status, 201, body)
        return body

    def get(self, path: str, **kwargs: str):
        return self.request("GET", path, **kwargs)

    def test_export_needs_access_and_names_the_file_from_the_experiment(self) -> None:
        response = self.get(self.base + "/calendar.ics", cookie=self.owner_cookie)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/calendar"))
        self.assertEqual(response.headers["content-disposition"], 'attachment; filename="inner-speech-wave-1.ics"')
        self.assertIn("SECRETSESSION", response.text)
        self.assertEqual(self.get(self.base + "/calendar.ics", cookie=self.user_cookie).status_code, 404)
        self.assertIn(self.get(self.base + "/calendar.ics").status_code, (401, 403))
        # A key acts as the account that made it (the owner here).
        self.assertEqual(self.get(self.base + "/calendar.ics", key=self.admin_key).status_code, 200)

    def test_export_for_one_participant(self) -> None:
        response = self.get(self.base + "/calendar.ics?participant=p1", cookie=self.owner_cookie)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("SECRETSESSION", response.text)
        self.assertEqual(self.get(self.base + "/calendar.ics?participant=zzz", cookie=self.owner_cookie).status_code, 404)

    def test_create_list_revoke(self) -> None:
        feed = self.feed(label="Whole study")
        credential = feed["path"].removeprefix("/cal/")
        self.assertEqual(feed["ics_path"], f"/cal/{credential}.ics")
        self.assertTrue(feed["page_url"].endswith(feed["path"]))
        self.assertTrue(feed["ics_url"].endswith(feed["ics_path"]))
        self.assertTrue(feed["webcal_url"].startswith("webcal://"))
        self.assertTrue(feed["webcal_url"].endswith(feed["ics_path"]))
        self.assertNotIn("secret", " ".join(self.call("GET", self.base + "/calendar-feeds", cookie=self.owner_cookie)[1][0]))
        status, listed = self.call("GET", self.base + "/calendar-feeds", cookie=self.owner_cookie)
        self.assertEqual(status, 200)
        self.assertEqual([(row["id"], row["kind"], row["label"], row["revoked"]) for row in listed], [(feed["id"], "study", "Whole study", False)])
        self.assertNotIn(credential.split(".", 1)[1], str(listed))
        body = {"csrf_token": self.csrf(self.owner_cookie)}
        self.assertEqual(self.call("POST", f"{self.base}/calendar-feeds/{feed['id']}/revoke", cookie=self.owner_cookie, body=body)[0], 200)
        self.assertTrue(self.call("GET", self.base + "/calendar-feeds", cookie=self.owner_cookie)[1][0]["revoked"])
        self.assertEqual(self.call("POST", f"{self.base}/calendar-feeds/nope/revoke", cookie=self.owner_cookie, body=body)[0], 404)

    def test_create_checks_its_input_and_who_asks(self) -> None:
        self.assertEqual(self.make(kind="everyone")[0], 400)
        self.assertEqual(self.make(kind="participant")[0], 400)
        self.assertEqual(self.make(kind="participant", participant="zzz")[0], 400)
        self.assertEqual(self.make(cookie=self.user_cookie)[0], 404)
        self.assertEqual(self.call("GET", self.base + "/calendar-feeds", cookie=self.user_cookie)[0], 404)
        body = {"kind": "study"}
        self.assertEqual(self.call("POST", self.base + "/calendar-feeds", key=self.admin_key, body=body)[0], 403)

    def test_cap_per_experiment(self) -> None:
        with unittest.mock.patch.object(calendar_feeds, "FEEDS_PER_EXPERIMENT_MAX", 2):
            self.feed()
            self.feed()
            self.assertEqual(self.make()[0], 400)

    def test_public_ics_and_page_for_a_participant(self) -> None:
        feed = self.feed(kind="participant", participant="p1")
        credential = feed["path"].removeprefix("/cal/")
        response = self.get(f"/cal/{credential}.ics")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "text/calendar; charset=utf-8")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("noindex", response.headers["x-robots-tag"])
        self.assertNotIn("set-cookie", response.headers)
        self.assertEqual(sorted(events(response.text)), ["b1", "b2", "b5"])
        for secret in ("SECRETSESSION", "SECRETCARD", "SECRETNOTE", "sub-02"):
            self.assertNotIn(secret, response.text)
        page = self.get(f"/cal/{credential}")
        self.assertEqual(page.status_code, 200)
        self.assertTrue(page.headers["content-type"].startswith("text/html"))
        self.assertNotIn("<script", page.text.lower())
        self.assertIn("<h1>sub-01</h1>", page.text)
        self.assertIn("Week of Mon 23 Mar", page.text)
        self.assertIn("Sat 28 Mar, 09:00–09:30", page.text)
        self.assertIn("Bring ID, no metal.", page.text)
        self.assertIn("webcal://", page.text)
        self.assertIn(f"/cal/{credential}.ics", page.text)
        self.assertIn("@media print", page.text)
        for secret in ("SECRETSESSION", "SECRETNOTE", "sub-02", "cancel"):
            self.assertNotIn(secret, page.text)

    def test_public_study_feed_shows_staff_view_and_cancelled_flag(self) -> None:
        credential = self.feed()["path"].removeprefix("/cal/")
        found = events(self.get(f"/cal/{credential}.ics").text)
        self.assertIn("STATUS:CANCELLED", found["b3"])
        self.assertIn("SECRETSESSION", found["b1"])
        page = self.get(f"/cal/{credential}").text
        self.assertIn("sub-02", page)
        self.assertIn("SECRETSESSION", page)
        self.assertNotIn("SECRETNOTE", page)
        self.assertEqual(page.count("<li>"), 4)  # the cancelled visit is not listed

    def test_every_failure_is_the_same_404(self) -> None:
        feed = self.feed()
        credential = feed["path"].removeprefix("/cal/")
        identifier = credential.split(".", 1)[0]
        bad = [f"{identifier}.wrong", identifier, "nope.nope", f"{identifier}.", "%00", credential + "x"]
        bodies = set()
        for item in bad:
            for suffix in ("", ".ics"):
                response = self.get(f"/cal/{item}{suffix}")
                self.assertEqual(response.status_code, 404, item + suffix)
                bodies.add(response.text)
        self.assertEqual(len(bodies), 1, bodies)
        self.assertEqual(self.get(f"/cal/{credential}.ics").status_code, 200)

    def test_revoked_feed_is_404(self) -> None:
        feed = self.feed()
        credential = feed["path"].removeprefix("/cal/")
        calendar_feeds.revoke_feed(self.store, self.experiment.id, feed["id"])
        self.assertEqual(self.get(f"/cal/{credential}.ics").status_code, 404)
        self.assertEqual(self.get(f"/cal/{credential}").status_code, 404)

    def test_deleted_experiment_is_404_and_restoring_brings_it_back(self) -> None:
        credential = self.feed()["path"].removeprefix("/cal/")
        experiments.delete_experiment(self.store, self.experiment.id, self.owner.id)
        self.assertEqual(self.get(f"/cal/{credential}.ics").status_code, 404)
        experiments.restore_experiment(self.store, self.experiment.id, self.owner.id)
        self.assertEqual(self.get(f"/cal/{credential}.ics").status_code, 200)

    def test_the_maker_losing_access_kills_the_feed(self) -> None:
        credential = self.feed()["path"].removeprefix("/cal/")
        made_by_admin = self.make(cookie=self.admin_cookie)[1]["path"].removeprefix("/cal/")
        experiments.set_editors(self.store, self.experiment.id, self.owner.id, [])
        self.assertEqual(self.get(f"/cal/{made_by_admin}.ics").status_code, 404)
        self.assertEqual(self.get(f"/cal/{credential}.ics").status_code, 200)

    def test_orphans_are_purged(self) -> None:
        self.feed()
        self.assertEqual(calendar_feeds.purge_orphaned_feeds(self.store), 0)
        self.store.delete(calendar_feeds.BUCKET_EXPERIMENTS, self.experiment.id)
        self.assertEqual(calendar_feeds.purge_orphaned_feeds(self.store), 1)
        with self.assertRaises(FeedInvalidError):
            calendar_feeds.load_feed(self.store, "x.y")

    def test_the_page_escapes_everything(self) -> None:
        evil = '<script>alert(1)</script>"&'
        document = doc(location=evil, participant_note=evil, participant_title=evil)
        document["name"] = evil
        document["sessions"][0]["name"] = evil
        document["calendar"]["participants"][0]["label"] = evil
        document["calendar"]["participants"][1]["label"] = evil
        experiments.save_doc(self.store, self.experiment.id, self.owner.id, document, 1)
        for kind in ({"kind": "study"}, {"kind": "participant", "participant": "p1"}):
            credential = self.feed(**kind)["path"].removeprefix("/cal/")
            page = self.get(f"/cal/{credential}").text
            self.assertNotIn("<script>", page)
            self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&amp;", page)

    def test_the_page_gets_its_own_strict_policy(self) -> None:
        credential = self.feed()["path"].removeprefix("/cal/")
        headers = self.get(f"/cal/{credential}").headers
        self.assertIn("default-src 'none'", headers["content-security-policy"])
        self.assertNotIn("script-src", headers["content-security-policy"])
        self.assertEqual(headers["referrer-policy"], "no-referrer")

    def test_secret_is_not_written_to_the_request_log(self) -> None:
        from app.core import logs

        self.assertIn("/cal/", logs._SECRET_PATH_PREFIXES)

    def test_ics_paths_are_not_exempt_from_the_rate_limit(self) -> None:
        from app.core.middleware import BUDGET_GENERAL, budget_for

        self.assertEqual(budget_for("GET", "/cal/abc.def.ics"), BUDGET_GENERAL)


if __name__ == "__main__":
    unittest.main()
