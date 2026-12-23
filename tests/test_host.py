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
        self.assertEqual(pane["width"], 80)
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
        answer = wait(lambda r: r["program"])
        self.assertNotIn("data", answer)
        self.assertEqual(answer["wheel"], 3)
        self.assertEqual([p["wheel"] for p in c.sessions()[0]["windows"][0]["panes"]].count(3), 1)
        c.tmux("respawn-pane", "-k", "-t", pane, "bash", "-c", "printf '\\033[?1049h'; exec -a claude sleep 30")
        self.assertEqual(wait(lambda r: r["program"] and r["wheel"] != 3)["wheel"], 1)
        with self.assertRaises(ValueError):
            c.handle(dict(op="history", token=s["token"], col="0", row=0))

    def wait(self, ready):
        for _ in range(100):
            s, = c.sessions()
            if ready(s):
                return s
            time.sleep(0.05)
        self.fail("The session never got there")

    def test_bell(self):
        s, = c.handle(dict(op="create", name="bell"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        self.assertFalse(s["windows"][0]["waiting"])
        c.run(*c.TMUX, *c.BELL)
        ring = "printf 'Go on? \\a'; read x; printf \"got <$x>\\a\"; sleep 30"
        c.tmux("respawn-pane", "-k", "-t", pane, ring)
        rung = lambda s: s["windows"][0]["waiting"]
        self.wait(rung)
        # The note alone is enough: tmux keeps no flag when the window is open on a screen.
        self.assertTrue(c.tmux("show-options", "-wv", "-t", pane, "@connector-bell").isdigit())
        c.seen(pane)
        self.assertFalse(rung(c.sessions()[0]))
        answer = c.handle(dict(op="reply", token=s["token"], pane=pane, text="yes;"))
        self.assertIn("got <yes;>", answer["text"])
        self.wait(rung)  # It rang again after the answer.

    def test_bell_on_an_open_screen(self):
        s, = c.handle(dict(op="create", name="desk"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        c.run(*c.TMUX, *c.BELL)
        # A second session whose program is a terminal that shows the first one.
        c.tmux("new-session", "-d", "-s", "screen", "env", "-u", "TMUX", *c.TMUX, "attach", "-t", s["id"])
        desk = lambda: next(v for v in c.sessions() if v["name"] == "desk")
        def wait(ready):
            for _ in range(100):
                if ready():
                    return
                time.sleep(0.05)
            self.fail("It never happened")
        wait(lambda: desk()["clients"] == 1)
        c.tmux("respawn-pane", "-k", "-t", pane, "printf '\\a'; sleep 30")
        wait(lambda: desk()["windows"][0]["waiting"])
        self.assertEqual(c.tmux("display-message", "-p", "-t", pane, "#{window_bell_flag}"), "0")

    def test_waiting(self):
        self.assertFalse(c.waiting("100", "0", ""))
        self.assertTrue(c.waiting("100", "1", ""))
        self.assertTrue(c.waiting("101", "0", "100"))
        self.assertFalse(c.waiting("110", "0", "100"))  # The program went on.
        self.assertTrue(c.waiting("110", "1", "100"))
        self.assertFalse(c.waiting("100", "1", "0"))

    def test_ended_program(self):
        s, = c.handle(dict(op="create", name="ended"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        self.assertEqual((s["windows"][0]["panes"][0]["dead"], s["windows"][0]["panes"][0]["code"]), (False, None))
        c.tmux("set-option", "-g", "remain-on-exit", "on")
        c.tmux("respawn-pane", "-k", "-t", pane, "exit 3")
        s = self.wait(lambda s: s["windows"][0]["panes"][0]["dead"])
        self.assertEqual(s["windows"][0]["panes"][0]["code"], 3)
        with self.assertRaises(ValueError):
            c.handle(dict(op="reply", token=s["token"], pane=pane, key="Enter"))

    def test_reply(self):
        s, = c.handle(dict(op="create", name="reply"))["sessions"]
        pane = s["windows"][0]["panes"][0]["id"]
        c.tmux("respawn-pane", "-k", "-t", pane, "cat")
        def reply(**kw):
            return c.handle(dict(op="reply", token=s["token"], pane=pane, **kw))["text"]
        for text in ("-x $(id) `id` #{pid} 'đỏ' \\", "Enter", "👩‍💻 xong"):  # Always plain text.
            self.assertEqual(reply(text=text).split("\n")[-2:], [text, text])
        # Copy mode would take the text as commands; a t even waits for an answer.
        c.tmux("copy-mode", "-t", pane)
        self.assertEqual(reply(text="total").split("\n")[-2:], ["total", "total"])
        self.assertTrue(reply(key="y").endswith("y"))
        peek = c.handle(dict(op="peek", token=s["token"], pane=pane))
        self.assertTrue(peek["text"].endswith("y"))
        c.tmux("respawn-pane", "-k", "-t", pane, "bash -c 'IFS= read -rsn1 x; printf \"<%q>\" \"$x\"; sleep 30'")
        time.sleep(0.3)
        self.assertIn("<$'\\t'>", reply(key="Tab"))
        c.tmux("clock-mode", "-t", pane)
        for bad in (dict(key="y"), dict(), dict(text=""), dict(text="a\nb"), dict(text="\x1b[A"), dict(text=5),
                    dict(key="C-b"), dict(key=["y"])):
            with self.assertRaises(ValueError):
                reply(**bad)
        with self.assertRaises(ValueError):
            c.handle(dict(op="reply", token=s["token"], pane="%999", key="y"))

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
