"""The designer's own copy and mirror part (app/models/experiments_user_data.py):
an account copy carries the experiments the source owns, with their pictures;
a mirror keeps them in step."""
from __future__ import annotations

from typing import Any

from app.core.db import BUCKET_EXPERIMENTS, BUCKET_MEDIA
from app.models import experiments, mirrors, users
from app.models.user_data import CLASH_SUFFIX
from app.tests.route_support import RoutesTestCase

SHA = "a" * 64


def doc(name: str, **extra: Any) -> dict[str, Any]:
    return {"name": name, "format_version": 1, **extra}


class ExperimentsUserData(RoutesTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.alice = users.create_user(self.store, "Alice", users.ROLE_USER)
        self.bob = users.create_user(self.store, "Bob", users.ROLE_USER)

    def copy(self, **body: Any) -> tuple[int, Any]:
        cookie = self.owner_cookie
        body = {"from_user_id": self.alice.id, **body, "csrf_token": self.csrf(cookie)}
        return self.call("POST", f"/api/admin/users/{self.bob.id}/copy-from", cookie=cookie, body=body)

    def owned(self, user_id: int) -> dict[str, experiments.Experiment]:
        return {each.name: each for each in experiments.list_for_user(self.store, user_id) if each.owner == user_id}

    def put_media(self, experiment_id: str) -> None:
        self.store.put(BUCKET_MEDIA, SHA, {
            "sha": SHA, "mime": "image/png", "ext": "png", "width": 1, "height": 1, "size": 1,
            "created_at": "2026-01-01T00:00:00+00:00", "experiments": [experiment_id],
        })

    def test_a_copy_carries_owned_experiments_with_their_pictures_and_no_editors(self) -> None:
        mine = experiments.create_experiment(self.store, self.alice.id, doc("Faces", media=[{"id": SHA}]))
        experiments.set_editors(self.store, mine.id, self.alice.id, [self.user.id])
        self.put_media(mine.id)
        # Shared with Alice, owned by someone else: not hers to copy.
        theirs = experiments.create_experiment(self.store, self.user.id, doc("Words"))
        experiments.set_editors(self.store, theirs.id, self.user.id, [self.alice.id])
        experiments.create_experiment(self.store, self.bob.id, doc("Faces"))

        status, reply = self.copy(dry_run=True)
        self.assertEqual(status, 200, reply)
        self.assertEqual(set(self.owned(self.bob.id)), {"Faces"})

        status, reply = self.copy(on_name_clash=CLASH_SUFFIX)
        self.assertEqual(status, 200, reply)
        part = [each for each in reply["parts"] if each["name"] == "experiments"][0]
        self.assertEqual((part["copied"], part["clashes"]), (1, ["Faces"]), reply)
        not_copied = {each["name"] for each in reply["not_copied"]}
        self.assertTrue({"participant_records", "published", "scanner_cards"} <= not_copied, reply)

        copied = self.owned(self.bob.id)["Faces (from Alice)"]
        self.assertNotEqual(copied.id, mine.id)
        self.assertEqual(copied.editors, [])
        self.assertEqual(copied.revision, 1)
        self.assertIn(copied.id, self.store.get(BUCKET_MEDIA, SHA)["experiments"])
        self.assertNotIn("Words", self.owned(self.bob.id))

    def test_a_mirror_keeps_experiments_in_step(self) -> None:
        mine = experiments.create_experiment(self.store, self.alice.id, doc("Faces", notes="one"))
        mirror = mirrors.create_mirror(self.store, self.alice.id, self.bob.id, False, CLASH_SUFFIX, None)
        copy = self.owned(self.bob.id)["Faces"]
        self.assertEqual(copy.doc["notes"], "one")

        # Nothing changed: nothing written.
        before = copy.revision
        mirrors.sync_mirror(self.store, mirror.id)
        self.assertEqual(self.owned(self.bob.id)["Faces"].revision, before)

        experiments.save_doc(self.store, mine.id, self.alice.id, doc("Faces v2", notes="two"), mine.revision)
        mirrors.sync_mirror(self.store, mirror.id)
        copy = self.owned(self.bob.id)["Faces v2"]
        self.assertEqual(copy.doc["notes"], "two")

        experiments.delete_experiment(self.store, mine.id, self.alice.id)
        mirrors.sync_mirror(self.store, mirror.id)
        self.assertNotIn("Faces v2", self.owned(self.bob.id))
        self.assertIsNotNone(self.store.get(BUCKET_EXPERIMENTS, copy.id)["deleted_at"])
