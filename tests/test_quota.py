import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from host import connector as c

CLAUDE = {"type": "control_response", "response": {"subtype": "success", "response": {"subscription_type": "pro", "rate_limits": {"limits": [
    {"kind": "session", "group": "session", "percent": 34, "percent_precise": 33.9, "resets_at": "2026-12-31T07:10:00+00:00", "scope": None},
    {"kind": "weekly_all", "group": "weekly", "percent": 0, "resets_at": None, "scope": None},
    {"kind": "weekly_scoped", "group": "weekly", "percent": 12, "resets_at": "2027-01-02T05:00:00Z", "scope": {"model": {"display_name": "Opus"}}}]}}}}
CODEX = {"id": 2, "result": {
    "rateLimits": {"planType": "plus", "primary": {"usedPercent": 30, "windowDurationMins": 300, "resetsAt": 1798702305}, "secondary": None}}}
AGY = {"command": {"name": "usage", "data": {"groups": [{"name": "Gemini Models", "buckets": [
    {"window": "weekly", "remaining_fraction": 0.9686, "reset_time": "2027-01-05T15:44:31Z"},
    {"window": "5h", "remaining_fraction": 1, "reset_time": None}]}]}}}


@unittest.skipIf(os.name == "nt", "The stand-ins are shell scripts.")
class QuotaTest(unittest.TestCase):
    """The tools of the agents, as scripts that answer like them."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        (self.home / "bin").mkdir()
        for change in (patch.dict(os.environ, HOME=temp.name, PATH=f"{temp.name}/bin:/usr/bin:/bin"),
                       patch.object(c, "TOOLS", ("~/.local/bin",))):
            change.start()
            self.addCleanup(change.stop)
        # What the computer that runs the tests has itself does not count.
        which = c.shutil.which
        found = patch.object(c.shutil, "which", lambda name, path: which(name, path=os.pathsep.join(
            folder for folder in path.split(os.pathsep) if folder.startswith(temp.name))))
        found.start()
        self.addCleanup(found.stop)

    def tool(self, name, script, folder="bin"):
        file = self.home / folder / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("#!/bin/sh\n" + script + "\n")
        file.chmod(0o755)

    def says(self, answer):
        return f"echo '{json.dumps(answer)}'"

    def quota(self):
        return {row["agent"]: row for row in c.handle(dict(op="quota"))["quota"]}

    def test_nothing_installed(self):
        self.assertEqual(self.quota(), {})

    def test_limits(self):
        self.tool("claude", "read line; echo not json; echo '[1]'; " + self.says(CLAUDE) + "; cat > /dev/null")
        # Codex says nothing more when its input ends too early.
        self.tool("codex", "read a; echo '{\"id\": 1}'; read b; read c; " + self.says(CODEX) + "; cat > /dev/null")
        self.tool("agy", self.says(AGY), ".local/bin")
        quota = self.quota()
        self.assertEqual(quota["claude"], dict(agent="claude", plan="pro", limits=[
            dict(used=33.9, minutes=300, reset=1798701000), dict(used=0, minutes=10080), dict(used=12, minutes=10080, reset=1798866000, model="Opus")]))
        self.assertEqual(quota["codex"], dict(agent="codex", plan="plus", limits=[dict(used=30, minutes=300, reset=1798702305)]))
        self.assertEqual(quota["antigravity"], dict(agent="antigravity", limits=[
            dict(used=3.1, minutes=10080, reset=1799163871), dict(used=0, minutes=300)]))

    def test_not_signed_in(self):
        self.tool("claude", self.says({"type": "control_response", "response": {"response": {"rate_limits": None}}}))
        self.tool("codex", self.says({"id": 2, "error": {"message": "authentication required"}}))
        self.tool("agy", "exit 1")
        self.assertEqual(self.quota(), {name: dict(agent=name) for name in ("claude", "codex", "antigravity")})

    def test_strange_answers(self):
        self.tool("claude", self.says({"type": "control_response", "response": {"response": {"rate_limits": {"limits": [{"new": 1}]}}}}))
        self.tool("codex", self.says({"id": 2, "result": {"rateLimits": {"primary": "full"}}}))
        self.assertEqual(self.quota(), {name: dict(agent=name) for name in ("claude", "codex")})

    def test_one_that_hangs(self):
        # What it started keeps the output open, and has to end with it.
        self.tool("codex", "sleep 30 & sleep 30")
        self.tool("agy", self.says(AGY))
        with patch.object(c, "QUOTA_WAIT", 0.5):
            start = c.time.monotonic()
            quota = self.quota()
        self.assertLess(c.time.monotonic() - start, 5)
        self.assertEqual(quota["codex"], dict(agent="codex"))
        self.assertIn("limits", quota["antigravity"])


if __name__ == "__main__":
    unittest.main()
