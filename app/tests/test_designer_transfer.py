"""The designer's own parts of an account move (app/models/experiments_transfer.py):
experiments, the seen items and run results of the experiments that move, and
the pictures' files. An experiment the account owns alone moves; one shared
with editors is copied and its original stays; one someone else owns stays.
Uses the harness of test_transfer.py and test_account_move.py."""
from __future__ import annotations

import base64
import io
import json
import wave
from typing import Any

from PIL import Image

from app.core import db
from app.core.db import BUCKET_EXPERIMENTS, BUCKET_MEDIA, BUCKET_RESULTS, BUCKET_SEEN
from app.models import experiments, media, users
from app.tests.test_transfer import TransferCase, pack, unpack


def png(color: tuple[int, int, int] = (200, 0, 0)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (40, 20), color).save(buffer, format="PNG")
    return buffer.getvalue()


def doc(name: str, **extra: Any) -> dict[str, Any]:
    return {"name": name, "format_version": 1, **extra}


def wav(seconds: float) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as sound:
        sound.setparams((1, 2, 48_000, 0, "NONE", ""))
        sound.writeframes(bytes(int(seconds * 48_000) * 2))
    return buffer.getvalue()


def run_summary(experiment_id: str, name: str = "run-1@2026-01-01") -> dict[str, Any]:
    return {
        "experiment": experiment_id, "run": name, "label": "run-1", "participant": "p1", "started": "2026-01-01T10:00:00",
        "error": "", "aborted": False, "pauses": 0, "pulses_seen": None, "pulses_expected": None, "frame_ms": None,
        "worst_onset_ms": None, "onset_error_ms": None, "dropped_frames": 0, "pulse_gaps": 0,
    }


class DesignerTransfer(TransferCase):
    def setUp(self) -> None:
        super().setUp()
        target, self.target_store, _ = self.second_instance("Target")
        self.make_tables(self.target_store)
        self.to_iid = target.iid
        # What the source holds: Faces moves (no editors, a picture, a seen
        # record and results), Words is shared with Bob, Old is deleted,
        # Bobs is Bob's and Alice only edits it.
        self.picture = png()
        self.faces = experiments.create_experiment(self.store, self.alice.id, doc("Faces", media=[]))
        self.row = media.add_media(self.store, self.store.storage_dir, self.picture, self.faces.id).row()
        experiments.save_doc(self.store, self.faces.id, self.alice.id, doc("Faces", media=[self.row]), 1)
        self.words = experiments.create_experiment(self.store, self.alice.id, doc("Words", media=[]))
        experiments.set_editors(self.store, self.words.id, self.alice.id, [self.bob.id])
        media.attach(self.store, [self.row["id"]], self.faces.id, self.words.id)
        old = experiments.create_experiment(self.store, self.alice.id, doc("Old"))
        experiments.delete_experiment(self.store, old.id, self.alice.id)
        self.old = old
        self.bobs = experiments.create_experiment(self.store, self.bob.id, doc("Bobs"))
        experiments.set_editors(self.store, self.bobs.id, self.bob.id, [self.alice.id])
        for experiment in (self.faces, self.words):
            self.store.put(BUCKET_SEEN, f"{experiment.id}:p1", {
                "experiment_id": experiment.id, "participant": "p1", "items": ["a", "b"], "runs": ["run-1@x"], "highest_visit": 2,
            })
            self.store.put(BUCKET_RESULTS, experiment.id, {"experiment_id": experiment.id, "runs": [run_summary(experiment.id)]})

    def move(self, **body: Any) -> tuple[int, Any]:
        path = f"/api/owner/instances/{self.iid}/users/{self.alice.id}/move"
        cookie = self.control_cookie
        return self.call("POST", path, cookie=cookie, body={"to_iid": self.to_iid, **body, "csrf_token": self.csrf(cookie)})

    def owned(self, store: Any, user_id: int) -> dict[str, dict[str, Any]]:
        return {
            record["doc"]["name"]: record for _, record in store.all(BUCKET_EXPERIMENTS)
            if record["owner"] == user_id and record.get("deleted_at") is None
        }

    def picture_file(self, store: Any) -> Any:
        return store.storage_dir / media.MEDIA_DIR_NAME / f"{self.row['id']}.png"

    def test_a_sound_moves_with_its_length(self) -> None:
        sound = media.add_media(self.store, self.store.storage_dir, wav(0.25), self.faces.id).row()
        status, reply = self.move()
        self.assertEqual(status, 200, reply)
        new = self.owned(self.target_store, reply["user_id"])["Faces"]["id"]
        self.assertEqual(media.media_in(self.target_store, sound["id"], new).row(), sound)

    def test_a_move_takes_what_the_account_owns_alone_and_copies_the_rest(self) -> None:
        self.assertTrue(self.picture_file(self.store).is_file())
        status, reply = self.move()
        self.assertEqual(status, 200, reply)
        self.assertTrue(reply["source_deleted"])
        names = [each["name"] for each in reply["parts"]]
        self.assertEqual(names[3:], ["experiments", "participant_records", "experiment_pictures"])
        self.assertEqual(self.part(reply, "experiments")["imported"], 2)
        self.assertEqual(self.part(reply, "participant_records")["imported"], 2)
        self.assertEqual(self.part(reply, "experiment_pictures")["imported"], 1)
        self.assertEqual([each["name"] for each in reply["not_transferred"]], ["published", "scanner_cards"])

        # The target: both experiments, owned by the new account, no editors,
        # revision kept; only Faces' records, remapped; the picture and file.
        made = reply["user_id"]
        there = self.owned(self.target_store, made)
        self.assertEqual(set(there), {"Faces", "Words"})
        self.assertEqual(there["Words"]["editors"], [])
        self.assertEqual(there["Faces"]["revision"], 2)
        self.assertEqual(there["Faces"]["doc"]["media"], [self.row])
        self.assertNotEqual(there["Faces"]["id"], self.faces.id)
        new = there["Faces"]["id"]
        [(_, seen)] = self.target_store.all(BUCKET_SEEN)
        self.assertEqual((seen["experiment_id"], seen["items"], seen["highest_visit"]), (new, ["a", "b"], 2))
        [(key, results)] = self.target_store.all(BUCKET_RESULTS)
        self.assertEqual((key, results["experiment_id"], results["runs"][0]["experiment"]), (new, new, new))
        [(_, picture)] = self.target_store.all(BUCKET_MEDIA)
        self.assertEqual(sorted(picture["experiments"]), sorted([new, there["Words"]["id"]]))
        self.assertEqual(self.picture_file(self.target_store).read_bytes(), self.picture)
        self.assertIsNotNone(media.media_in(self.target_store, self.row["id"], new))
        self.assertEqual(experiments.list_for_user(self.target_store, made)[0].owner, made)

        # The source: Faces and all that hung off it are gone; Words stays
        # for Bob as it was, with its own records and the picture it uses;
        # a deleted one and Bob's own are not touched.
        self.assertIsNone(users.get_user(self.store, self.alice.id))
        here = {record["doc"]["name"]: record for _, record in self.store.all(BUCKET_EXPERIMENTS)}
        self.assertEqual(set(here), {"Words", "Old", "Bobs"})
        self.assertEqual(here["Words"]["editors"], [self.bob.id])
        self.assertEqual(here["Words"]["owner"], self.alice.id)
        self.assertEqual([record["experiment_id"] for _, record in self.store.all(BUCKET_SEEN)], [self.words.id])
        self.assertEqual([key for key, _ in self.store.all(BUCKET_RESULTS)], [self.words.id])
        [(_, still)] = self.store.all(BUCKET_MEDIA)
        self.assertEqual(still["experiments"], [self.words.id])
        self.assertTrue(self.picture_file(self.store).is_file())

    def test_a_picture_nobody_else_uses_leaves_the_source(self) -> None:
        with self.store.transaction() as tx:
            record = tx.get(BUCKET_MEDIA, self.row["id"])
            record["experiments"] = [self.faces.id]
            tx.put(BUCKET_MEDIA, self.row["id"], record)
        self.assertEqual(self.move()[0], 200)
        self.assertEqual(self.store.all(BUCKET_MEDIA), [])
        self.assertFalse(self.picture_file(self.store).exists())

    def test_a_dry_run_and_a_kept_source_write_nothing_they_should_not(self) -> None:
        status, reply = self.move(dry_run=True)
        self.assertEqual((status, self.part(reply, "experiment_pictures")["imported"]), (200, 1), reply)
        self.assertEqual(self.target_store.all(BUCKET_EXPERIMENTS), [])
        self.assertEqual(self.target_store.all(BUCKET_MEDIA), [])
        self.assertFalse(self.picture_file(self.target_store).exists())
        self.assertEqual(len(self.store.all(BUCKET_EXPERIMENTS)), 4)
        status, reply = self.move(keep_source=True)
        self.assertEqual((status, reply["source_deleted"]), (200, False), reply)
        self.assertEqual(len(self.store.all(BUCKET_EXPERIMENTS)), 4)
        self.assertTrue(self.picture_file(self.target_store).is_file())

    def test_the_clash_rule_is_the_copy_s_and_takes_the_records_with_it(self) -> None:
        there = users.create_user(self.target_store, "Alice too", users.ROLE_USER)
        theirs = experiments.create_experiment(self.target_store, there.id, doc("Faces"))
        status, reply = self.move(into_user_id=there.id, on_name_clash="skip", keep_source=True)
        self.assertEqual(status, 200, reply)
        part = self.part(reply, "experiments")
        self.assertEqual((part["imported"], part["skipped"], part["clashes"]), (1, 1, ["Faces"]))
        # Faces was skipped, so its seen item, results and picture are too.
        records = self.part(reply, "participant_records")
        self.assertEqual((records["imported"], records["skipped"]), (0, 2))
        self.assertEqual(self.part(reply, "experiment_pictures")["skipped"], 0)
        self.assertEqual(set(self.owned(self.target_store, there.id)), {"Faces", "Words"})
        self.assertEqual(self.owned(self.target_store, there.id)["Faces"]["id"], theirs.id)
        status, reply = self.move(into_user_id=there.id, keep_source=True)
        self.assertEqual(status, 200, reply)
        self.assertIn("Faces (from Alice)", self.owned(self.target_store, there.id))

    def test_a_malformed_record_is_a_bad_bundle_and_nothing_is_kept(self) -> None:
        bundle = self.exported(self.alice.id)
        entries = unpack(bundle)

        def changed(path: str, change: Any) -> bytes:
            lines = [json.loads(line) for line in entries[path].splitlines()]
            change(lines)
            rebuilt = []
            for name, data in entries.items():
                if name == path:
                    rebuilt.append({"path": name, "jsonl": lines})
                elif name == "manifest.json":
                    rebuilt.append({"path": name, "json": json.loads(data)})
                else:
                    rebuilt.append({"path": name, "jsonl": [json.loads(line) for line in data.splitlines()]})
            return pack(rebuilt)

        def no_name(lines: list[dict[str, Any]]) -> None:
            del lines[0]["doc"]["name"]

        def wrong_hash(lines: list[dict[str, Any]]) -> None:
            lines[0]["data"] = base64.b64encode(png((1, 2, 3))).decode()

        def results_without_verdict(lines: list[dict[str, Any]]) -> None:
            lines[-1]["runs"][0].pop("aborted")

        def a_seen_twice(lines: list[dict[str, Any]]) -> None:
            lines.append(dict(lines[0]))

        receiver = users.create_user(self.target_store, "Alice", users.ROLE_USER)
        cookie = self.session(users.get_owner_id(self.target_store), self.target_store)
        for path, change in [
            ("parts/experiments.jsonl", no_name),
            ("parts/experiment_pictures.jsonl", wrong_hash),
            ("parts/participant_records.jsonl", results_without_verdict),
            ("parts/participant_records.jsonl", a_seen_twice),
        ]:
            status, reply = self.import_(receiver.id, changed(path, change), cookie)
            self.assertEqual((status, reply.get("code")), (400, "bad_bundle"), (path, reply))
            self.assertEqual(self.target_store.all(BUCKET_EXPERIMENTS), [])
            self.assertEqual(self.target_store.all(BUCKET_MEDIA), [])
            self.assertFalse(self.picture_file(self.target_store).exists())

    def test_a_picture_over_several_chunks_arrives_whole(self) -> None:
        from app.models import experiments_transfer

        original = experiments_transfer.PICTURE_CHUNK
        experiments_transfer.PICTURE_CHUNK = 40
        self.addCleanup(setattr, experiments_transfer, "PICTURE_CHUNK", original)
        self.assertGreater(len(self.picture), 40)
        bundle = self.exported(self.alice.id)
        lines = unpack(bundle)["parts/experiment_pictures.jsonl"].splitlines()
        self.assertGreater(len(lines), 1)
        receiver = users.create_user(self.target_store, "Alice", users.ROLE_USER)
        cookie = self.session(users.get_owner_id(self.target_store), self.target_store)
        status, reply = self.import_(receiver.id, bundle, cookie)
        self.assertEqual(status, 200, reply)
        self.assertEqual(self.picture_file(self.target_store).read_bytes(), self.picture)
        # Chunks out of order, or cut short, are refused.
        entries = unpack(bundle)
        broken = [json.loads(line) for line in lines]
        broken[0], broken[1] = broken[1], broken[0]
        rebuilt = []
        for name, data in entries.items():
            if name == "manifest.json":
                rebuilt.append({"path": name, "json": json.loads(data)})
            elif name == "parts/experiment_pictures.jsonl":
                rebuilt.append({"path": name, "jsonl": broken})
            else:
                rebuilt.append({"path": name, "jsonl": [json.loads(line) for line in data.splitlines()]})
        other = users.create_user(self.target_store, "Alice", users.ROLE_USER)
        status, reply = self.import_(other.id, pack(rebuilt), cookie)
        self.assertEqual((status, reply.get("code")), (400, "bad_bundle"), reply)

    def test_copying_inside_one_instance_still_leaves_these_parts_behind(self) -> None:
        cookie = self.owner_cookie
        status, reply = self.call(
            "POST", f"/api/admin/users/{self.bob.id}/copy-from", cookie=cookie,
            body={"from_user_id": self.alice.id, "csrf_token": self.csrf(cookie)},
        )
        self.assertEqual(status, 200, reply)
        not_copied = {each["name"] for each in reply["not_copied"]}
        self.assertTrue({"participant_records", "experiment_pictures", "published", "scanner_cards"} <= not_copied, reply)
        self.assertEqual(self.part(reply, "experiments")["copied"], 2)
        self.assertEqual(len(self.store.all(BUCKET_SEEN)), 2)
        self.assertEqual(db.BUCKET_SEEN, BUCKET_SEEN)
