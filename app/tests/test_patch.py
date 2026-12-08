"""Partial reads and writes of an experiment: JSON Patch (app/models/patch.py)
and its route, get_experiment's sections, the outline, experiment_action's
base_revision, and the browser's diff (patch_checks.js, under Node)."""
from __future__ import annotations

import shutil
import subprocess
import unittest
from pathlib import Path

from app.models import experiments, patch
from app.models.patch import BadPatchError
from app.tests.route_support import RoutesTestCase

CHECKS = Path(__file__).with_name("patch_checks.js")


def sample() -> dict:
    return {
        "name": "Study",
        "format_version": 3,
        "notes": "",
        "runs": [{"id": "run_a", "name": "Q-run A", "blocks": [{"id": "b_1", "mix": [{"trial_type": "tt_1"}]}]}],
        "trial_types": [{"id": "tt_1", "name": "Question", "notes": "n", "phases": [{"id": "ph_1", "name": "Ask"}]}],
        "lists": [{"id": "list_1", "name": "Words", "columns": ["text"], "items": [{"id": "i_1"}, {"id": "i_2"}]}],
        "sessions": [
            {"id": "ses_a", "name": "C01", "count": 1, "folder": "", "steps": [{"id": "st_1", "kind": "run", "run": "run_a", "repeat": 2}]},
            {"id": "ses_b", "name": "C02", "count": 1, "folder": "", "steps": []},
        ],
        "session_folders": [],
        "order": ["ses_a", "ses_b"],
        "figures": [],
        "a/b~c": 1,
    }


class ApplyTest(unittest.TestCase):
    def test_pointer_escapes(self) -> None:
        self.assertEqual(patch.parse_pointer("/a~1b~0c"), ["a/b~c"])
        self.assertEqual(patch.parse_pointer(""), [])
        with self.assertRaises(BadPatchError):
            patch.parse_pointer("sessions")
        self.assertEqual(patch.apply_ops(sample(), [{"op": "replace", "path": "/a~1b~0c", "value": 2}])["a/b~c"], 2)

    def test_each_op(self) -> None:
        doc = sample()
        out = patch.apply_ops(doc, [
            {"op": "replace", "path": "/sessions/1/name", "value": "C02 renamed"},
            {"op": "add", "path": "/sessions/0/steps/-", "value": {"id": "st_2", "kind": "break"}},
            {"op": "add", "path": "/lists/0/items/0", "value": {"id": "i_0"}},
            {"op": "remove", "path": "/lists/0/items/2"},
            {"op": "move", "from": "/order/0", "path": "/order/1"},
            {"op": "copy", "from": "/notes", "path": "/meta"},
            {"op": "test", "path": "/sessions/1/name", "value": "C02 renamed"},
        ])
        self.assertEqual(out["sessions"][1]["name"], "C02 renamed")
        self.assertEqual([step["id"] for step in out["sessions"][0]["steps"]], ["st_1", "st_2"])
        self.assertEqual([item["id"] for item in out["lists"][0]["items"]], ["i_0", "i_1"])
        self.assertEqual(out["order"], ["ses_b", "ses_a"])
        self.assertEqual(out["meta"], "")
        self.assertEqual(doc["sessions"][1]["name"], "C02", "the original is untouched")

    def test_by_id_segments(self) -> None:
        out = patch.apply_ops(sample(), [
            {"op": "replace", "path": "/sessions/[id=ses_b]/name", "value": "Visit 2"},
            {"op": "replace", "path": "/sessions/[id=ses_a]/steps/[id=st_1]/repeat", "value": 3},
            {"op": "remove", "path": "/lists/[id=list_1]/items/[id=i_1]"},
        ])
        self.assertEqual(out["sessions"][1]["name"], "Visit 2")
        self.assertEqual(out["sessions"][0]["steps"][0]["repeat"], 3)
        self.assertEqual([item["id"] for item in out["lists"][0]["items"]], ["i_2"])

    def test_refusals_name_the_op(self) -> None:
        cases = [
            [{"op": "replace", "path": "/sessions/5/name", "value": "x"}],
            [{"op": "replace", "path": "/sessions/[id=ses_zz]/name", "value": "x"}],
            [{"op": "replace", "path": "/nope", "value": 1}],
            [{"op": "remove", "path": "/name/x"}],
            [{"op": "add", "path": "/sessions/0/name"}],
            [{"op": "frob", "path": "/name"}],
            [{"op": "test", "path": "/name", "value": "Other"}],
            [{"op": "replace", "path": "", "value": {}}],
            [{"op": "move", "from": "/sessions", "path": "/sessions/0/x"}],
            [],
        ]
        for ops in cases:
            with self.subTest(ops=ops), self.assertRaises(BadPatchError):
                patch.apply_ops(sample(), ops)
        with self.assertRaisesRegex(BadPatchError, r"^op 1 \(replace /sessions/9/name\)"):
            patch.apply_ops(sample(), [{"op": "test", "path": "/name", "value": "Study"},
                                       {"op": "replace", "path": "/sessions/9/name", "value": "x"}])


class PatchRoutesTest(RoutesTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.experiment = experiments.create_experiment(self.store, self.owner.id, sample())
        self.base = f"/api/experiments/{self.experiment.id}"

    def test_patch_saves_and_checks_the_revision(self) -> None:
        ops = [{"op": "replace", "path": "/sessions/[id=ses_b]/name", "value": "C02 new"}]
        status, reply = self.call("POST", self.base + "/patch", key=self.user_key, body={"ops": ops, "base_revision": 1})
        self.assertEqual(status, 200, reply)
        self.assertEqual(reply["revision"], 2)
        stored = experiments.get_experiment(self.store, self.experiment.id)
        self.assertEqual(stored.doc["sessions"][1]["name"], "C02 new")
        status, reply = self.call("POST", self.base + "/patch", key=self.user_key, body={"ops": ops, "base_revision": 1})
        self.assertEqual(status, 409)
        self.assertEqual(reply["revision"], 2)

    def test_bad_patches_are_400_and_change_nothing(self) -> None:
        for ops in ([{"op": "replace", "path": "/sessions/9/name", "value": "x"}],
                    [{"op": "replace", "path": "/name", "value": ""}]):
            status, _ = self.call("POST", self.base + "/patch", key=self.user_key, body={"ops": ops, "base_revision": 1})
            self.assertEqual(status, 400)
        self.assertEqual(experiments.get_experiment(self.store, self.experiment.id).revision, 1)

    def test_patch_from_the_browser_session(self) -> None:
        body = {"ops": [{"op": "replace", "path": "/name", "value": "Renamed"}], "base_revision": 1,
                "csrf_token": self.csrf(self.owner_cookie)}
        status, _ = self.call("POST", self.base + "/patch", cookie=self.owner_cookie, body=body)
        self.assertEqual(status, 200)

    def test_sections(self) -> None:
        status, reply = self.call("GET", self.base + "?sections=sessions,order", key=self.user_key)
        self.assertEqual(status, 200)
        self.assertEqual(set(reply["doc"]), {"sessions", "order"})
        self.assertEqual(reply["revision"], 1)
        status, reply = self.call("GET", self.base + "?sections=nope", key=self.user_key)
        self.assertEqual(status, 400)
        status, reply = self.call("GET", self.base, key=self.user_key)
        self.assertIn("runs", reply["doc"])

    def test_outline(self) -> None:
        status, reply = self.call("GET", self.base + "/outline", key=self.user_key)
        self.assertEqual(status, 200)
        self.assertEqual(reply["revision"], 1)
        self.assertEqual([row["name"] for row in reply["sessions"]], ["C01", "C02"])
        self.assertEqual(reply["sessions"][0]["steps"][0]["run_name"], "Q-run A")
        self.assertEqual(reply["runs"][0]["blocks"][0]["trial_types"], ["Question"])
        self.assertEqual(reply["trial_types"][0]["phases"], ["Ask"])
        self.assertEqual(reply["lists"][0]["items"], 2)
        self.assertEqual(reply["order"], ["ses_a", "ses_b"])
        status, _ = self.call("GET", self.base + "/outline", cookie=self.user_cookie)
        self.assertEqual(status, 404)

    def test_action_base_revision(self) -> None:
        body = {"action": "session.update", "id": "ses_b", "fields": {"name": "C02 x"}, "base_revision": 1}
        status, reply = self.call("POST", self.base + "/action", key=self.user_key, body=body)
        self.assertEqual(status, 200, reply)
        status, reply = self.call("POST", self.base + "/action", key=self.user_key, body=body)
        self.assertEqual(status, 409)
        del body["base_revision"]
        status, _ = self.call("POST", self.base + "/action", key=self.user_key, body=body)
        self.assertEqual(status, 200)

    def test_tools_over_mcp(self) -> None:
        def tool(name: str, arguments: dict) -> dict:
            status, reply = self.call("POST", "/mcp", key=self.user_key, body={
                "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
            self.assertEqual(status, 200, reply)
            return reply["result"]

        outline = tool("experiment_outline", {"experiment_id": self.experiment.id})["structuredContent"]
        self.assertEqual(outline["sessions"][1]["id"], "ses_b")
        part = tool("get_experiment", {"experiment_id": self.experiment.id, "sections": "sessions"})["structuredContent"]
        self.assertEqual(list(part["doc"]), ["sessions"])
        saved = tool("patch_experiment", {"experiment_id": self.experiment.id, "base_revision": outline["revision"],
                                          "ops": [{"op": "replace", "path": "/sessions/[id=ses_b]/name", "value": "C02 mcp"}]})
        self.assertEqual(saved["structuredContent"]["revision"], 2)
        stale = tool("patch_experiment", {"experiment_id": self.experiment.id, "base_revision": 1,
                                          "ops": [{"op": "replace", "path": "/name", "value": "x"}]})
        self.assertTrue(stale["isError"])


@unittest.skipUnless(shutil.which("node"), "needs node")
class BrowserDiffTest(unittest.TestCase):
    def test_diff_keeps_its_promises(self) -> None:
        result = subprocess.run(["node", str(CHECKS)], capture_output=True, text=True, timeout=60, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
