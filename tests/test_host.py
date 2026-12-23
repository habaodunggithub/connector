import base64
import os
import socket
import tempfile
import time
import unittest
import urllib.request
import uuid
import zlib
from pathlib import Path
from unittest.mock import patch

from host import connector as c


class TmuxTest(unittest.TestCase):
    def setUp(self):
        # Use a separate tmux socket even when a test assertion fails.
        name = "connector-test-" + uuid.uuid4().hex
        setting = patch.object(c, "TMUX", [*c.TMUX, "-L", name, "-f", "/dev/null"])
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

    def test_close_pane(self):
        s, = c.handle(dict(op="create", name="panes"))["sessions"]
        window, first = s["windows"][0]["id"], s["windows"][0]["panes"][0]["id"]
        def do(op, pane):
            return c.handle(dict(op=op, token=s["token"], window=window, pane=pane))["sessions"][0]["windows"][0]["panes"]
        self.assertRaises(ValueError, do, "closePane", first)  # That would close the window.
        second = next(p["id"] for p in do("right", first) if p["id"] != first)
        self.assertRaises(ValueError, do, "closePane", "%999")
        self.assertEqual([p["id"] for p in do("closePane", second)], [first])

    def test_locate(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name).resolve() / "tab\there"
        (home / "ui").mkdir(parents=True)
        (home / "ui/main.js").write_text("12345")
        c.tmux("new-session", "-d", "-s", "find", "-c", str(home), "sleep", "60")
        s, = c.sessions()
        def find(name):
            return c.handle(dict(op="locate", token=s["token"], col=0, row=0, names=name if isinstance(name, list) else [name]))["file"]
        for name in ("ui/main.js", "./ui/main.js", "a/ui/main.js", "b/ui/main.js", str(home / "ui/main.js")):
            self.assertEqual((find(name)["path"], find(name)["size"]), (str(home / "ui/main.js"), 5))
        for name in ("ui", "", "main.js", "/", "~", "a/", None, 5, "x" * 5000):
            self.assertIsNone(find(name))
        self.assertEqual(find(["ui/main.jsnext", "ui/main.js"])["name"], "main.js")
        self.assertIsNone(find([]))

    def test_serve_and_stop(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name).resolve()
        (home / "hello.txt").write_text("hi")
        self.assertRaises(ValueError, c.handle, dict(op="serve", port=80, path=str(home)))
        self.assertRaises(ValueError, c.handle, dict(op="serve", port=port, path="/missing"))
        self.assertRaises(ValueError, c.handle, dict(op="serve", port=port, path=str(home), command="a\nb"))
        def running():
            return next((p for p in c.ports() if p["port"] == port), None)
        def start(**kw):
            answer = c.handle(dict(op="serve", port=port, path=str(home), **kw))
            self.assertTrue(answer["opened"])
            for _ in range(100):
                if running():
                    return running(), answer["opened"]
                time.sleep(0.05)
            self.fail("The server never came up")
        item, _ = start()
        self.assertEqual(item["folder"], home.name)
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/hello.txt", timeout=5) as page:
            self.assertEqual(page.read(), b"hi")
        self.assertRaises(ValueError, c.handle, dict(op="serve", port=port, path=str(home)))  # In use.
        for pid in (0, 1, os.getpid(), None, str(item["pid"])):
            self.assertRaises(ValueError, c.handle, dict(op="stopPort", port=port, pid=pid))
        self.assertTrue(running())
        answer = c.handle(dict(op="stopPort", port=port, pid=item["pid"]))
        self.assertNotIn(port, [p["port"] for p in answer["ports"]])
        self.assertEqual(answer["sessions"], [])
        # A command finds the port in $PORT. With more in the session than the server, the session stays.
        item, token = start(command="python3 -m http.server $PORT --bind 127.0.0.1;")
        c.handle(dict(op="newWindow", token=token))
        self.assertEqual(len(c.handle(dict(op="stopPort", port=port, pid=item["pid"]))["sessions"]), 1)
        self.assertIsNone(running())

    def test_step_windows(self):
        s, = c.handle(dict(op="create", name="step"))["sessions"]
        def active(op):
            result, = c.handle(dict(op=op, token=s["token"]))["sessions"]
            return next(w["index"] for w in result["windows"] if w["active"])
        self.assertEqual(active("next"), 0)  # A single window is not an error.
        self.assertEqual(active("newWindow"), 1)
        self.assertEqual(active("next"), 0)
        self.assertEqual(active("previous"), 1)

    def test_close_window(self):
        s, = c.handle(dict(op="create", name="close"))["sessions"]
        def close(window):
            return c.handle(dict(op="closeWindow", token=s["token"], window=window))["sessions"][0]["windows"]
        first = s["windows"][0]["id"]
        with self.assertRaises(ValueError):  # That would end the session.
            close(first)
        c.handle(dict(op="newWindow", token=s["token"]))
        windows = c.handle(dict(op="newWindow", token=s["token"]))["sessions"][0]["windows"]
        second, third = windows[1]["id"], windows[2]["id"]
        for wrong in ("@999", None, "", first + " "):
            with self.assertRaises(ValueError):
                close(wrong)
        self.assertEqual([w["id"] for w in close(second)], [first, third])  # Not the one in front.
        left = close(third)
        self.assertEqual([(w["id"], w["active"]) for w in left], [(first, True)])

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
        self.assertTrue(answer["cmd"])
        self.assertEqual(answer["id"], pane)
        self.assertEqual([p["program"] for p in c.sessions()[0]["windows"][0]["panes"]], [True, False])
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
        c.tmux("send-keys", "-t", pane, "yes", "Enter")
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
