import base64
import time
import unittest
import uuid
import zlib
from unittest.mock import patch

from host import connector as c


class TmuxTest(unittest.TestCase):
    def setUp(self):
        # Use a separate tmux socket even when a test assertion fails.
        socket = "connector-test-" + uuid.uuid4().hex
        setting = patch.object(c, "TMUX", [*c.TMUX, "-L", socket, "-f", "/dev/null"])
        setting.start()
        self.addCleanup(setting.stop)
        self.addCleanup(lambda: c.run(*c.TMUX, "kill-server"))

    def test_lifecycle(self):
        self.assertEqual(c.sessions(), [])
        s, = c.handle(dict(op="create", name="thử nghiệm"))["sessions"]
        self.assertEqual(s["name"], "thử nghiệm")
        def run(op, **kw):
            return c.handle(dict(op=op, token=s["token"], **kw))["sessions"]
        renamed, = run("rename", name="demo")
        self.assertEqual(renamed["name"], "demo")
        first, = renamed["windows"]
        pane, = first["panes"]
        split, = run("right", window=first["id"], pane=pane["id"])
        self.assertEqual(len(split["windows"][0]["panes"]), 2)
        new, = run("newWindow")
        self.assertEqual(len(new["windows"]), 2)
        selected, = run("window", window=first["id"])
        self.assertTrue(selected["windows"][0]["active"])
        picked, = run("pane", window=first["id"], pane=pane["id"])
        self.assertTrue(picked["windows"][0]["panes"][0]["active"])
        with self.assertRaises(ValueError):
            run("kill", name="thử nghiệm")
        self.assertEqual(run("kill", name="demo"), [])

    def test_plain_locale(self):
        with patch.dict(c.os.environ, LC_ALL="C"):
            s, = c.handle(dict(op="create", name="thử nghiệm"))["sessions"]
            self.assertEqual(s["name"], "thử nghiệm")

    def test_scroll_end_leaves_copy_mode(self):
        s, = c.handle(dict(op="create", name="scroll"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        mode = lambda: c.tmux("display-message", "-p", "-t", pane, "#{pane_mode}")
        c.tmux("copy-mode", "-t", pane)
        self.assertEqual(mode(), "copy-mode")
        for _ in range(2):  # Also harmless when the pane is already live.
            c.handle(dict(op="scrollEnd", token=s["token"]))
            self.assertEqual(mode(), "")

    def test_step_windows(self):
        s, = c.handle(dict(op="create", name="step"))["sessions"]
        def active(op):
            result, = c.handle(dict(op=op, token=s["token"]))["sessions"]
            return next(w["index"] for w in result["windows"] if w["active"])
        self.assertEqual(active("next"), 0)  # A single window is not an error.
        self.assertEqual(active("newWindow"), 1)
        self.assertEqual(active("next"), 0)
        self.assertEqual(active("previous"), 1)

    def test_capture(self):
        s, = c.handle(dict(op="create", name="read"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        c.tmux("respawn-pane", "-k", "-t", pane, "printf '  chào\\nxin\\n\\n'; sleep 30")
        for _ in range(50):
            result = c.handle(dict(op="capture", token=s["token"]))
            if result["text"]:
                break
            time.sleep(0.05)
        self.assertEqual(result["text"], "  chào\nxin")
        self.assertEqual(result["token"], s["token"])

    def test_history(self):
        s, = c.handle(dict(op="create", name="history"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        def read(col=0, row=0):
            return c.handle(dict(op="history", token=s["token"], col=col, row=row))["history"]
        def play(script):
            c.tmux("respawn-pane", "-k", "-t", pane, script + "; sleep 30")
        def wait(ready):
            for _ in range(60):
                result = read()
                if ready(result):
                    return result
                time.sleep(0.05)
            self.fail("The pane never got there")
        text = lambda r: "" if r["program"] else zlib.decompress(base64.b64decode(r["data"])).decode()
        play("seq 1 90; printf '\\033[31mđỏ\\033[0m\\n'")
        result = wait(lambda r: "đỏ" in text(r))
        lines = text(result).split("\n")[:-1]
        self.assertEqual(lines[0].strip(), "1")
        self.assertIn("\x1b[31mđỏ", text(result))
        # The last lines are exactly the visible screen, so both views line up.
        self.assertEqual(len(lines), result["height"] + int(c.tmux("display", "-p", "-t", pane, "#{history_size}")))
        c.tmux("split-window", "-h", "-t", pane)
        self.assertGreater(read(col=result["width"] - 1)["left"], 0)
        self.assertEqual(read()["left"], 0)
        play("printf '\\033[?1049h'")
        self.assertNotIn("data", wait(lambda r: r["program"]))
        with self.assertRaises(ValueError):
            c.handle(dict(op="history", token=s["token"], col="0", row=0))

    def test_system(self):
        info = c.system()
        self.assertEqual(len(info["load"]), 3)
        for key in ("memory", "disk"):
            self.assertTrue(0 <= info[key] <= 100)

    def test_reject_invalid(self):
        for name in ["", "-x", "bad:name", "two.names", "$(foo)", "a"*41, "x\ny"]:
            with self.assertRaises(ValueError):
                c.handle(dict(op="create", name=name))
        s, = c.handle(dict(op="create", name="safe"))["sessions"]
        for op in ["kill", "rename", "attach", "capture", "next"]:
            with self.assertRaises(ValueError):
                c.handle(dict(op=op, token="missing", name="safe"))
        for op in ["window", "below", "pane", "invalid"]:
            with self.assertRaises(ValueError):
                c.handle(dict(op=op, token=s["token"], window="@999", pane="%999"))
        self.assertEqual(c.sessions()[0]["name"], "safe")


if __name__ == "__main__":
    unittest.main()
