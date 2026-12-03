"""Each experiment's figures as the app last drew them: the editor stores
them, anyone who can open the experiment or holds a share link reads them,
nobody else does, and a name can only ever be a figure file."""
from __future__ import annotations

import hashlib
import tempfile
import unittest
from pathlib import Path

from app.core import db
from app.models import experiments, live_figures, share_links, users
from app.models.live_figures import NoSuchFigureError
from app.models.published import BadPublishError
from app.tests.route_support import RoutesTestCase
from app.tests.test_designer import doc
from app.tests.test_published import FIGURE

SVG = FIGURE["svg"]


class LiveFiguresTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.store = db.Store(self.root / "app.db", "", False)
        self.store.initialise()
        self.alice = users.create_user(self.store, "Alice", users.ROLE_USER)
        self.experiment = experiments.create_experiment(self.store, self.alice.id, doc())

    def test_saved_figures_replace_and_hash(self) -> None:
        saved = live_figures.save(self.root, self.experiment.id, [FIGURE])
        self.assertEqual(saved, {"run-1": hashlib.sha256(SVG.encode()).hexdigest()})
        self.assertTrue(live_figures.path(self.root, self.experiment.id, "run-1.png").is_file())
        newer = SVG.replace("<svg ", "<svg width='5' ")
        live_figures.save(self.root, self.experiment.id, [{"name": "Run 1", "svg": newer}])
        self.assertEqual(live_figures.hashes(self.root, self.experiment.id), {"run-1": hashlib.sha256(newer.encode()).hexdigest()})
        # A figure sent without a PNG has none, not the last one's.
        with self.assertRaises(NoSuchFigureError):
            live_figures.path(self.root, self.experiment.id, "run-1.png")
        self.assertEqual([p.name for p in (self.root / "figures" / self.experiment.id).iterdir()], ["run-1.svg"])

    def test_bad_figures_and_names_are_refused(self) -> None:
        for bad in ({"name": "x", "svg": "<script>"}, {"name": "x", "svg": SVG, "png": "not base64!"},
                    {"name": "x", "svg": SVG, "png": "R0lGODlh"}):
            with self.assertRaises(BadPublishError):
                live_figures.save(self.root, self.experiment.id, [bad])
        with self.assertRaises(BadPublishError):
            live_figures.save(self.root, self.experiment.id, "x")
        live_figures.save(self.root, self.experiment.id, [FIGURE])
        for name in ("../app.db", "run-1.json", "RUN-1.svg", ".run-1.svg", "run-1"):
            with self.assertRaises(NoSuchFigureError):
                live_figures.path(self.root, self.experiment.id, name)

    def test_the_oldest_go_past_the_limit(self) -> None:
        limit = live_figures.MAX_NAMES
        live_figures.MAX_NAMES = 2
        self.addCleanup(setattr, live_figures, "MAX_NAMES", limit)
        for name in ("a", "b", "c"):
            live_figures.save(self.root, self.experiment.id, [{"name": name, "svg": SVG}])
        self.assertEqual(len(live_figures.hashes(self.root, self.experiment.id)), 2)

    def test_orphans_are_purged(self) -> None:
        live_figures.save(self.root, self.experiment.id, [FIGURE])
        (self.root / "figures" / "gone").mkdir()
        self.assertEqual(live_figures.purge_orphans(self.store, self.root), 1)
        self.assertTrue((self.root / "figures" / self.experiment.id).is_dir())


class LiveFiguresRoutesTest(RoutesTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.experiment = experiments.create_experiment(self.store, self.owner.id, doc())
        self.base = f"/api/experiments/{self.experiment.id}/figures"

    def save(self) -> tuple[int, dict]:
        return self.call("POST", self.base, cookie=self.owner_cookie, body={"csrf_token": self.csrf(self.owner_cookie), "figures": [FIGURE]})

    def test_saved_then_served(self) -> None:
        status, body = self.save()
        self.assertEqual(status, 200)
        self.assertEqual(self.call("GET", self.base, cookie=self.owner_cookie)[1], body)
        svg = self.request("GET", self.base + "/run-1.svg", cookie=self.owner_cookie)
        self.assertEqual(svg.status_code, 200)
        self.assertEqual(svg.headers["content-type"], "image/svg+xml")
        self.assertIn("sandbox", svg.headers["content-security-policy"])
        self.assertEqual(svg.text, SVG)
        self.assertEqual(self.request("GET", self.base + "/run-1.png", cookie=self.owner_cookie).headers["content-type"], "image/png")
        self.assertEqual(self.request("GET", self.base + "/nothing.svg", cookie=self.owner_cookie).status_code, 404)

    def test_bad_figures_are_refused(self) -> None:
        body = {"csrf_token": self.csrf(self.owner_cookie), "figures": [{"name": "x", "svg": "nope"}]}
        self.assertEqual(self.call("POST", self.base, cookie=self.owner_cookie, body=body)[0], 400)

    def test_someone_without_the_experiment_gets_nothing(self) -> None:
        self.save()
        self.assertEqual(self.call("GET", self.base, cookie=self.user_cookie)[0], 404)
        self.assertEqual(self.request("GET", self.base + "/run-1.svg", cookie=self.user_cookie).status_code, 404)
        self.assertIn(self.request("GET", self.base + "/run-1.svg").status_code, (401, 403, 404))
        body = {"csrf_token": self.csrf(self.user_cookie), "figures": [FIGURE]}
        self.assertEqual(self.call("POST", self.base, cookie=self.user_cookie, body=body)[0], 404)

    def test_a_share_link_reads_until_revoked(self) -> None:
        self.save()
        credential, link = share_links.issue_share_link(self.store, self.experiment, "", self.owner.id)
        response = self.request("GET", f"/s/{credential}/figures/run-1.png")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "image/png")
        self.assertEqual(response.headers["referrer-policy"], "no-referrer")
        share_links.revoke_share_link(self.store, self.experiment.id, link.id)
        self.assertEqual(self.request("GET", f"/s/{credential}/figures/run-1.png").status_code, 404)


if __name__ == "__main__":
    unittest.main()
