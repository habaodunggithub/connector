"""The host on Windows. Most of it needs Windows; what does not is tested everywhere."""
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path

HOST = Path(__file__).resolve().parent.parent / "host"
sys.path.insert(0, str(HOST))
import windows as w  # noqa: E402

ON = os.name == "nt"


class NamesTest(unittest.TestCase):
    def test_storable(self):
        for name in ("a.txt", "Ảnh 1.png", "console", ".hidden", "a.con"):
            self.assertTrue(w.storable(name), name)
        for name in ("a:b", "CON", "con.txt", "aux ", "LPT1.log", "nul .txt", "x.", "x ", "a?b", "a\\b", 'a"b', "a\nb"):
            self.assertFalse(w.storable(name), name)

    def test_outward(self):
        said = w.outward(dict(path="C:\\", sessions=[dict(activity=5, name="C:\\x", windows=[dict(cwd="C:\\a b\\c")])], saved="D:\\é"))
        self.assertEqual(said, dict(path="/C:", sessions=[dict(name="C:\\x", windows=[dict(cwd="/C:/a b/c")])], saved="/D:/é"))

    def test_quote(self):
        self.assertEqual(w.quote(r"C:\Users\me\a-1.png"), r"C:\Users\me\a-1.png")
        self.assertEqual(w.quote(r"C:\Test User\a.png"), r'"C:\Test User\a.png"')
        self.assertEqual(w.quote(r"C:\it's $5\a.png"), r"'C:\it''s $5\a.png'")


@unittest.skipUnless(ON, "needs Windows")
class Helper(unittest.TestCase):
    """Runs the helper the way sshd does."""

    command = "connector -"

    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=os.path.expanduser("~"), ignore_cleanup_errors=True)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.at = w.wire(str(self.root))

    def raw(self, data=b"", **req):
        # The command of an earlier request, or of an app that knows no better, must not count.
        line = b"connector " + base64.urlsafe_b64encode(json.dumps(req).encode()) + b"\n"
        env = dict(os.environ, SSH_ORIGINAL_COMMAND=self.command)
        return subprocess.run([sys.executable, "-I", HOST / "connector.py"], input=line + data, env=env, capture_output=True, timeout=40).stdout

    def ask(self, data=b"", **req):
        return json.loads(self.raw(data, **req))


@unittest.skipUnless(ON, "needs Windows")
class FilesTest(Helper):
    def test_browse(self):
        self.assertIn("C:", [e["name"] for e in self.ask(op="browse", path="/")["directory"]["entries"]])
        top = self.ask(op="browse", path="/C:")["directory"]
        self.assertEqual(top["path"], "/C:")
        self.assertIn("Users", [e["name"] for e in top["entries"]])
        self.assertNotIn("$Recycle.Bin", [e["name"] for e in top["entries"]])  # Hidden by Windows
        self.assertEqual(self.ask(op="browse", path="~")["directory"]["path"], w.wire(os.path.expanduser("~")))
        made = self.ask(op="mkdir", path=self.at, name="Thư mục 1")["directory"]
        self.assertEqual(made["path"], self.at + "/Thư mục 1")
        for name in ("a:b", "nul", "x."):
            self.assertIn("error", self.ask(op="mkdir", path=self.at, name=name))
        self.assertIn("no longer", self.ask(op="browse", path=self.at + "/none")["error"])
        for path in ("C", "/", "/etc", self.at + "/a:b", "\\\\server\\share"):
            self.assertIn("error", self.ask(op="read", path=path))

    def test_old_app(self):
        self.command = "connector " + base64.urlsafe_b64encode(json.dumps(dict(op="mkdir", path=self.at, name="x")).encode()).decode()
        self.assertIn("Update Connector", self.ask(op="browse", path="~")["error"])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_read_and_write(self):
        file = self.root / "ghi chú.txt"
        file.write_bytes("một\r\nhai\r\n".encode())
        seen = self.ask(op="read", path=self.at + "/ghi chú.txt")["file"]
        self.assertEqual(seen["text"], "một\r\nhai\r\n")
        new = "một\nba\n".encode()
        saved = self.ask(new, op="write", path=self.at + "/ghi chú.txt", size=len(new), stamp=seen["stamp"])
        self.assertEqual(file.read_bytes(), "một\r\nba\r\n".encode())
        self.assertEqual(self.ask(op="read", path=self.at + "/ghi chú.txt")["file"]["stamp"], saved["stamp"])
        self.assertIn("changed", self.ask(b"x\n", op="write", path=self.at + "/ghi chú.txt", size=2, stamp=seen["stamp"])["error"])
        self.assertEqual([p.name for p in self.root.iterdir()], ["ghi chú.txt"])

    def test_save_keeps_rights_and_refuses_open_files(self):
        file = self.root / "a.txt"
        file.write_text("old")
        subprocess.run(["icacls", file, "/grant", "*S-1-5-11:R"], capture_output=True, check=True)
        rights = subprocess.run(["icacls", file], capture_output=True).stdout
        stamp = self.ask(op="read", path=self.at + "/a.txt")["file"]["stamp"]
        body = dict(op="replace", path=self.at + "/a.txt", size=3, sha256=hashlib.sha256(b"new").hexdigest())
        with open(file):  # Python lets others write, but not take the place of the file.
            self.assertIn("Another program", self.ask(b"new", **body, stamp=stamp)["error"])
        self.assertEqual(file.read_text(), "old")
        self.assertIn("stamp", self.ask(b"new", **body, stamp=stamp))
        self.assertEqual(file.read_text(), "new")
        self.assertEqual(subprocess.run(["icacls", file], capture_output=True).stdout, rights)
        self.assertEqual([p.name for p in self.root.iterdir()], ["a.txt"])

    def test_no_right_to_write(self):
        start = time.monotonic()
        if not w.administrator():
            self.assertIn("error", self.ask(b"x", op="putInFolder", directory="/C:/Windows/System32/config", name="x", size=1))
            self.assertIn("error", self.ask(b"x", op="putInFolder", directory="/C:/Windows", name="x.txt", size=1))
            self.assertFalse(os.path.exists(r"C:\Windows\x.txt"))
        self.assertLess(time.monotonic() - start, 15)

    def test_put_and_get(self):
        data = os.urandom(300000) + b"\r\n\x1a\n"
        first = self.ask(data, op="put", name="Ảnh 1.png", size=len(data))
        path = Path(first["saved"][1:])
        self.addCleanup(path.unlink)
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(path.parent.name, "Connector")
        self.assertEqual(Path(first["text"].strip('"')), path)
        head, _, body = self.raw(op="get", path=first["saved"]).partition(b"\n")
        self.assertEqual((json.loads(head)["file"]["size"], body), (len(data), data))
        head, _, body = self.raw(op="fetch", path=first["saved"], offset=1000).partition(b"\n")
        self.assertEqual(body, data[1000:])
        self.assertTrue(json.loads(head)["file"]["stamp"])
        for name in ("con.png", "aux"):
            said = self.ask(b"x", op="put", name=name, size=1)
            Path(said["saved"][1:]).unlink()
            self.assertTrue(w.storable(said["saved"].rpartition("/")[2]), said)

    def test_rename_and_move(self):
        (self.root / "a.txt").write_text("a")
        (self.root / "b").mkdir()
        self.assertEqual(self.ask(op="renameItem", path=self.at + "/a.txt", name="A.txt")["path"], self.at + "/A.txt")
        self.assertIn("taken", self.ask(op="renameItem", path=self.at + "/A.txt", name="B")["error"])
        self.assertIn("cannot be", self.ask(op="renameItem", path=self.at + "/A.txt", name="a:b")["error"])
        self.assertEqual(self.ask(op="moveItem", path=self.at + "/A.txt", to=self.at + "/B")["path"].lower(), self.at.lower() + "/b/a.txt")
        self.assertIn("itself", self.ask(op="moveItem", path=self.at + "/b", to=self.at + "/B")["error"])
        for path in ("/C:", "/C:/Users", "/c:/users", "~"):
            self.assertIn("stay", self.ask(op="trash", path=path)["error"], path)

    def test_trash(self):
        folder = self.root / "Thư mục.d"
        folder.mkdir()
        (folder / "x.txt").write_text("x" * 1000)
        gone = self.ask(op="trash", path=self.at + "/Thư mục.d")
        self.assertFalse(folder.exists())
        # Explorer has to see it too, with its name and its place.
        shown = subprocess.run(["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
                                "(New-Object -ComObject Shell.Application).Namespace(10).Items() | % { $_.Name + '|' + $_.Path + '|' + $_.ExtendedProperty('System.Recycle.DeletedFrom') }"],
                               capture_output=True, encoding="utf-8", timeout=30).stdout
        self.assertIn(f"Thư mục.d|{gone['trashed'][1:]}|{self.root}".replace("/", "\\"), shown)
        folder.mkdir()
        self.assertIn("still in the trash", self.ask(op="untrash", path=gone["trashed"])["error"])
        folder.rmdir()
        self.assertEqual(self.ask(op="untrash", path=gone["trashed"])["path"], self.at + "/Thư mục.d")
        self.assertEqual((folder / "x.txt").read_text(), "x" * 1000)
        self.assertIn("not in the trash", self.ask(op="untrash", path=self.at + "/Thư mục.d")["error"])

    def test_in_use(self):
        (self.root / "d").mkdir()
        inside = subprocess.Popen(["cmd", "/c", "ping -n 30 127.0.0.1 >nul"], cwd=self.root / "d")
        self.addCleanup(lambda: subprocess.run(["taskkill", "/T", "/F", "/PID", str(inside.pid)], capture_output=True))
        time.sleep(0.5)
        for ask in (dict(op="trash"), dict(op="renameItem", name="e")):
            self.assertIn("is using this", self.ask(path=self.at + "/d", **ask)["error"])
        self.assertTrue((self.root / "d").is_dir())

    def copy(self, files):
        """Sends files the way another machine does. Returns the last answer."""
        number = uuid.uuid4().hex
        place = dict(directory=self.at, id=number)
        self.addCleanup(lambda: self.ask(op="discard", **place))
        self.assertIn("have", self.ask(op="stage", **place))
        for path, data in files.items():
            said = self.ask(data, op="deposit", **place, path=path, offset=0, length=len(data))
            if "error" in said:
                return said
        text = json.dumps(dict(name="d", directories=["d"], files=[
            dict(path=p, size=len(b), sha256=hashlib.sha256(b).hexdigest()) for p, b in files.items()])).encode()
        self.have = self.ask(op="stage", **place)["have"]
        return self.ask(text, op="commit", **place, length=len(text))

    def test_copy(self):
        self.assertEqual(self.copy({"d/a.txt": b"a", "d/sub/b.txt": b"bb"}), dict(saved=self.at + "/d"))
        self.assertEqual(self.have, {"d/a.txt": 1, "d/sub/b.txt": 2})
        self.assertEqual((self.root / "d/sub/b.txt").read_bytes(), b"bb")
        self.assertEqual(self.copy({"d/a.txt": b"a"})["saved"], self.at + "/d (2)")
        self.assertIn("d/a:b", self.copy({"d/a": b"1", "d/a:b": b"2"})["error"])
        for files in ({"d/a": b"", "d/A": b""}, {"d/a": b"1", "d/A": b"2"}, {"d/a/x": b"1", "d/A/y": b"2"}):
            self.assertIn("capital letters", self.copy(files)["error"])
        self.assertEqual(sorted(p.name for p in self.root.iterdir() if not p.name.startswith(".")), ["d", "d (2)"])
        subprocess.run(["cmd", "/c", "mklink", "/J", self.root / "d/away", r"C:\Windows"], capture_output=True, check=True)
        tree = self.ask(op="tree", path=self.at + "/d")["tree"]
        self.assertEqual(tree["skipped"], ["d/away"])
        self.assertEqual([e["path"] for e in tree["entries"]], ["d", "d/a.txt", "d/sub", "d/sub/b.txt"])
        os.rmdir(self.root / "d/away")


@unittest.skipUnless(ON, "needs Windows")
class SessionsTest(Helper):
    def setUp(self):
        super().setUp()
        self.name = "t" + uuid.uuid4().hex[:8]
        self.addCleanup(lambda: subprocess.run([*w.TMUX, "kill-session", "-t", self.name], capture_output=True))

    def mine(self, answer):
        self.assertIn("sessions", answer, answer)
        return next((s for s in answer["sessions"] if s["name"] in (self.name, self.name + " x")), None)

    def test_lifecycle(self):
        (self.root / "Thư mục $1").mkdir()
        made = self.ask(op="launch", path=self.at + "/Thư mục $1", name=self.name)
        s = self.mine(made)
        self.assertEqual(made["opened"], s["token"])
        self.assertNotIn("activity", s)
        time.sleep(1)
        s = self.mine(self.ask(op="targets"))
        self.assertEqual(s["token"], made["opened"])  # It must not change from one question to the next.
        window, = s["windows"]
        pane, = window["panes"]
        self.assertEqual(pane["cwd"], self.at + "/Thư mục $1")
        do = lambda op, **kw: self.mine(self.ask(op=op, token=s["token"], **kw))
        self.assertEqual(len(do("right", window=window["id"], pane=pane["id"])["windows"][0]["panes"]), 2)
        self.assertEqual(len(do("below", window=window["id"], pane=pane["id"])["windows"][0]["panes"]), 3)
        do("zoom", window=window["id"], pane=pane["id"])
        self.assertEqual(len(do("closePane", window=window["id"], pane=pane["id"])["windows"][0]["panes"]), 2)
        two = do("newWindow")["windows"]
        self.assertEqual(len(two), 2)
        self.assertTrue(do("window", window=window["id"])["windows"][0]["active"])
        self.assertTrue(do("next")["windows"][1]["active"])
        self.assertEqual(len(do("closeWindow", window=two[1]["id"])["windows"]), 1)
        self.assertEqual(do("rename", name=self.name + " x")["name"], self.name + " x")
        self.assertIsNone(self.mine(self.ask(op="kill", token=s["token"], name=self.name + " x")))

    def test_panes_of_another_session(self):
        """With psmux the panes of all sessions have the same names."""
        other = self.name + "b"
        self.addCleanup(lambda: subprocess.run([*w.TMUX, "kill-session", "-t", other], capture_output=True))
        self.ask(op="launch", path=self.at, name=other)
        s = self.mine(self.ask(op="launch", path=self.at, name=self.name))
        count = lambda said, name: sum(len(v["panes"]) for t in said["sessions"] if t["name"] == name for v in t["windows"])
        for op, mine in (("right", 2), ("closePane", 1), ("below", 2)):
            now = self.mine(self.ask(op="targets"))
            window = now["windows"][0]
            said = self.ask(op=op, token=s["token"], window=window["id"], pane=window["panes"][0]["id"])
            self.assertEqual((count(said, self.name), count(said, other)), (mine, 1), op)

    def test_shell(self):
        self.ask(op="launch", path=self.at, name=self.name)
        time.sleep(2)
        self.assertRegex(self.mine(self.ask(op="targets"))["windows"][0]["panes"][0]["cmd"], "pwsh|powershell")

    def test_history(self):
        s = self.mine(self.ask(op="launch", path=self.at, name=self.name))
        (self.root / "seen.txt").write_text("x")
        time.sleep(3)
        subprocess.run([*w.TMUX, "send-keys", "-t", self.name, "1..60 | % { \"line $_ xin chào\" }", "Enter"], check=True)
        for _ in range(20):
            text = self.ask(op="capture", token=s["token"])["text"]
            if "line 60 xin chào" in text:
                break
            time.sleep(0.5)
        self.assertIn("line 1 xin chào", text)
        past = self.ask(op="history", token=s["token"], col=1, row=1)["history"]
        self.assertFalse(past["program"])
        import zlib
        self.assertIn("line 1 xin chào", zlib.decompress(base64.b64decode(past["data"])).decode())
        found = self.ask(op="locate", token=s["token"], col=1, row=1, names=["seen.txt", ".\\seen.txt"])["file"]
        self.assertEqual(found["path"], self.at + "/seen.txt")
        self.assertIn("sessions", self.ask(op="scrollEnd", token=s["token"]))

    def test_status(self):
        said = self.ask(op="status")
        self.assertIn("memory", said["system"])
        self.assertIn("disk", said["system"])
        self.assertIn("net", said)


if __name__ == "__main__":
    unittest.main()
