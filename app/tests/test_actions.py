"""Small edits: each changes only what it says, keeps ids honest, refuses to
leave a reference pointing at nothing, and survives losing a race."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from typing import Any

from app.core import db
from app.apidocs import Reply, route
from app.apidocs import Request as RequestType
from app.mcp.registry import Call, InvalidArguments, Refusal, Tool
from app.models import actions, experiments, users
from app.models.actions import BadActionError
from app.models.experiments import NoSuchExperimentError, RevisionConflictError


class ActionsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.store = db.Store(Path(self.directory.name) / "app.db", "", False)
        self.store.initialise()
        self.alice = users.create_user(self.store, "Alice", users.ROLE_USER)
        self.bob = users.create_user(self.store, "Bob", users.ROLE_USER)
        self.id = experiments.create_experiment(self.store, self.alice.id, {"name": "Study", "format_version": 1}).id

    def tearDown(self) -> None:
        self.directory.cleanup()

    def act(self, action: str, **args: object) -> dict:
        return actions.run_action(self.store, self.id, self.alice.id, action, args)

    def doc(self) -> dict:
        return experiments.experiment_for(self.store, self.id, self.alice.id).doc

    def test_adding_returns_the_new_id_and_a_new_revision(self) -> None:
        row = self.act("trial.add", fields={"name": "Standard"})
        self.assertTrue(row["id"].startswith("tt_"))
        self.assertEqual(row["revision"], 2)
        self.assertEqual(self.doc()["trial_types"], [{"name": "Standard", "id": row["id"]}])

    def test_nested_things_go_in_their_parent(self) -> None:
        trial = self.act("trial.add", fields={"name": "T"})["id"]
        phase = self.act("phase.add", trial=trial, fields={"name": "P"})["id"]
        self.act("phase.update", trial=trial, id=phase, fields={"modelled": True})
        self.assertEqual(self.doc()["trial_types"][0]["phases"], [{"name": "P", "id": phase, "modelled": True}])

    def test_update_changes_only_the_fields_given(self) -> None:
        run = self.act("run.add", fields={"name": "R", "notes": "n"})["id"]
        self.act("run.update", id=run, fields={"name": "S"})
        self.assertEqual(self.doc()["runs"][0], {"name": "S", "notes": "n", "id": run})

    def test_order_set_replaces_the_order_and_the_counts_follow(self) -> None:
        a = self.act("session.add", fields={"name": "A", "count": 7})["id"]
        b = self.act("session.add", fields={"name": "B", "count": 7})["id"]
        self.act("order.set", fields={"ids": [a, b, b]})
        doc = self.doc()
        self.assertEqual(doc["order"], [a, b, b])
        self.assertEqual([s["count"] for s in doc["sessions"]], [1, 2])
        self.act("order.set", fields={"ids": []})
        self.assertEqual(self.doc()["order"], [])
        self.assertEqual([s["count"] for s in self.doc()["sessions"]], [1, 2])

    def test_order_set_refuses_what_is_not_a_session(self) -> None:
        a = self.act("session.add", fields={"name": "A"})["id"]
        with self.assertRaisesRegex(BadActionError, "no such session"):
            self.act("order.set", fields={"ids": [a, "ses_nope"]})
        with self.assertRaisesRegex(BadActionError, "list of session ids"):
            self.act("order.set", fields={"ids": a})
        self.assertNotIn("order", self.doc())

    def test_a_session_in_the_order_cannot_be_deleted(self) -> None:
        a = self.act("session.add", fields={"name": "A"})["id"]
        self.act("order.set", fields={"ids": [a]})
        with self.assertRaisesRegex(BadActionError, "visit order"):
            self.act("session.delete", id=a)
        self.act("order.set", fields={"ids": []})
        self.act("session.delete", id=a)
        self.assertEqual(self.doc()["sessions"], [])

    def test_move_reorders(self) -> None:
        first = self.act("run.add", fields={"name": "A"})["id"]
        self.act("run.add", fields={"name": "B"})
        self.act("run.move", id=first, position=1)
        self.assertEqual([run["name"] for run in self.doc()["runs"]], ["B", "A"])

    def test_something_in_use_cannot_be_deleted(self) -> None:
        list_id = self.act("list.add", fields={"name": "L"})["id"]
        trial = self.act("trial.add", fields={"name": "T", "list": list_id})["id"]
        run = self.act("run.add", fields={"name": "R", "blocks": [{"id": "b", "mix": [{"trial_type": trial, "count": 1}]}]})["id"]
        self.act("session.add", fields={"name": "S", "steps": [{"id": "s", "kind": "run", "run": run}]})
        for action, target in (("list.delete", list_id), ("trial.delete", trial), ("run.delete", run)):
            with self.assertRaisesRegex(BadActionError, "still used"):
                self.act(action, id=target)

    def test_folders_hold_sessions_and_are_kept_while_used(self) -> None:
        folder = self.act("folder.add", fields={"name": "Day 1"})["id"]
        self.assertTrue(folder.startswith("sf_"))
        self.act("folder.update", id=folder, fields={"name": "Day one"})
        other = self.act("folder.add", fields={"name": "Day 2"})["id"]
        self.act("folder.move", id=other, position=0)
        self.assertEqual([f["name"] for f in self.doc()["session_folders"]], ["Day 2", "Day one"])
        session = self.act("session.add", fields={"name": "S"})["id"]
        self.act("session.update", id=session, fields={"folder": folder})
        self.assertEqual(self.doc()["sessions"][0]["folder"], folder)
        with self.assertRaisesRegex(BadActionError, "still used by S"):
            self.act("folder.delete", id=folder)
        self.act("session.update", id=session, fields={"folder": ""})
        self.act("folder.delete", id=folder)
        self.assertEqual([f["id"] for f in self.doc()["session_folders"]], [other])

    def test_a_folder_with_folders_inside_is_kept(self) -> None:
        outer = self.act("folder.add", fields={"name": "Pilot"})["id"]
        inner = self.act("folder.add", fields={"name": "Day 1", "parent": outer})["id"]
        with self.assertRaisesRegex(BadActionError, "still used by Day 1"):
            self.act("folder.delete", id=outer)
        self.act("folder.update", id=inner, fields={"parent": ""})
        self.act("folder.delete", id=outer)
        self.assertEqual([f["id"] for f in self.doc()["session_folders"]], [inner])

    def test_runs_trial_types_and_lists_have_folders_of_their_own(self) -> None:
        for thing, key, prefix, items, add in (
                ("run_folder", "run_folders", "rf_", "runs", "run.add"),
                ("trial_folder", "trial_type_folders", "tf_", "trial_types", "trial.add"),
                ("list_folder", "list_folders", "lf_", "lists", "list.add")):
            folder = self.act(f"{thing}.add", fields={"name": "Aim 1"})["id"]
            self.assertTrue(folder.startswith(prefix))
            item = self.act(add, fields={"name": "X", "folder": folder})["id"]
            with self.assertRaisesRegex(BadActionError, "still used by X"):
                self.act(f"{thing}.delete", id=folder)
            self.act(f"{add.split('.')[0]}.update", id=item, fields={"folder": ""})
            self.act(f"{thing}.delete", id=folder)
            self.assertEqual(self.doc()[key], [])
            self.assertEqual(self.doc()["session_folders"] if "session_folders" in self.doc() else [], [])

    def test_step_groups_hold_steps_and_are_kept_while_used(self) -> None:
        run = self.act("run.add", fields={"name": "R"})["id"]
        group = self.act("step_group.add", fields={"name": "Setup", "steps": []})["id"]
        self.assertTrue(group.startswith("sg_"))
        step = self.act("group_step.add", step_group=group, fields={"kind": "run", "run": run})["id"]
        self.assertTrue(step.startswith("st_"))
        with self.assertRaisesRegex(BadActionError, "still used by Setup"):
            self.act("run.delete", id=run)
        session = self.act("session.add", fields={"name": "S", "steps": [{"id": "g", "kind": "group", "group": group}]})["id"]
        with self.assertRaisesRegex(BadActionError, "still used by S"):
            self.act("step_group.delete", id=group)
        self.act("step.delete", session=session, id="g")
        self.act("step_group.delete", id=group)
        self.assertEqual(self.doc()["step_groups"], [])

    def test_settings_and_the_name(self) -> None:
        self.act("settings.update", section="scanner", fields={"tr": 0.8})
        self.act("experiment.update", fields={"name": "Renamed"})
        self.assertEqual(self.doc()["scanner"], {"tr": 0.8})
        self.assertEqual(self.doc()["name"], "Renamed")

    def test_bad_requests_are_refused_and_change_nothing(self) -> None:
        run = self.act("run.add", fields={"name": "R"})["id"]
        before = self.doc()
        for action, args in (
            ("nonsense.add", {}), ("run.add", {}), ("run.update", {"id": "gone", "fields": {}}),
            ("run.update", {"id": run, "fields": {"id": "x"}}), ("phase.add", {"trial": "gone", "fields": {}}),
            ("run.move", {"id": run, "position": 5}), ("settings.update", {"section": "name", "fields": {}}),
            ("experiment.update", {"fields": {"runs": []}}),
        ):
            with self.subTest(action=action), self.assertRaises(BadActionError):
                self.act(action, **args)
        self.assertEqual(self.doc(), before)

    def test_only_those_who_can_edit_can_act(self) -> None:
        with self.assertRaises(NoSuchExperimentError):
            actions.run_action(self.store, self.id, self.bob.id, "run.add", {"fields": {}})

    def test_losing_a_race_tries_again_on_the_newer_document(self) -> None:
        calls = []

        def racing(store: db.Store, experiment_id: str, user_id: int, doc: dict, revision: int) -> experiments.Experiment:
            if not calls:
                calls.append(1)
                self.act("run.add", fields={"name": "Theirs"})
                raise RevisionConflictError(revision + 1)
            return experiments.save_doc(store, experiment_id, user_id, doc, revision)

        actions.run_action(self.store, self.id, self.alice.id, "run.add", {"fields": {"name": "Mine"}}, save=racing)
        self.assertEqual([run["name"] for run in self.doc()["runs"]], ["Theirs", "Mine"])


class Echo(RequestType):
    a: str
    b: int | None = None


class EchoReply(Reply):
    a: str
    b: int | None


@route("POST /api/test/echo", summary="Echo", tag="Test", mcp="echo")
def echo(request: Any, body: Echo) -> EchoReply:
    return EchoReply(a=body.a, b=body.b)


class ToolArgumentsTest(unittest.TestCase):
    """A tool's arguments are its route's request type, checked strictly:
    every required field present, optional ones allowed, nothing else."""

    def call(self, args: dict) -> dict:
        tool = Tool.for_route(echo, name="echo", title="Echo", description="Echo")
        return tool.call(Call(actor=None, store=None, config=None, request=None, args=args))

    def test_optional_arguments_may_be_left_out(self) -> None:
        self.assertEqual(self.call({"a": "x"}), {"a": "x", "b": None})

    def test_optional_arguments_are_still_checked(self) -> None:
        with self.assertRaises(InvalidArguments):
            self.call({"a": "x", "b": "not a number"})

    def test_a_misspelt_argument_is_still_refused(self) -> None:
        with self.assertRaises(InvalidArguments):
            self.call({"a": "x", "c": 1})

    def test_a_required_argument_is_still_required(self) -> None:
        # The route's own 400 wording, so a Refusal rather than an
        # invalid-params error: the request was well formed, just incomplete.
        with self.assertRaises(Refusal):
            self.call({})


if __name__ == "__main__":
    unittest.main()
