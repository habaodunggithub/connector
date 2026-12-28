"""The host on Windows. Most of it needs Windows; what does not is tested everywhere."""
import ast
import base64
import hashlib
import json
import os
import re
import shutil
import socket
import struct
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
import windows_database as wd  # noqa: E402
import windows_machine as wm  # noqa: E402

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


    def test_sticks(self):
        def slot(size, more=0, kind=0x22, speed=5600, now=4800, maker=1):
            part = bytearray(0x28)
            part[0], part[1], part[0x12], part[0x17] = 17, 0x28, kind, maker
            for at, form, value in ((0x0C, "<H", size), (0x15, "<H", speed), (0x1C, "<I", more), (0x20, "<H", now)):
                struct.pack_into(form, part, at, value)
            return bytes(part) + (b"Samsung \0DIMM\0\0" if maker else b"\0\0")
        other = bytes([4, 6, 0, 0, 1, 1]) + b"CPU\0\0"
        found = wm.sticks(other + slot(8192) + slot(0, maker=0) + slot(0x7FFF, 65536, 0x1A, 3200, 0) + slot(0xFFFF) + bytes([127, 4, 0, 0, 0, 0]))
        self.assertEqual(found, [dict(size=8 * 2**30, type="DDR5", maker="Samsung", speed=4800), None,
                                 dict(size=64 * 2**30, type="DDR4", maker="Samsung", speed=3200), None])
        self.assertEqual(wm.sticks(b"\x11\x28short"), [])


    def test_parts_of_postgresql(self):
        for name in ("bin/postgres.exe", "bin/libpq.dll", "lib/plpgsql.dll", "share/extension/plpgsql.control", "share/timezone/Asia/"):
            self.assertTrue(wd.NEEDED.fullmatch("pgsql/" + name), name)
        for name in ("pgAdmin 4/bin/a.exe", "bin/stackbuilder.exe", "bin/wxbase.dll", "lib/libpq.lib", "lib/libpq.a", "lib/pgxs/a", "doc/a.html"):
            self.assertFalse(wd.NEEDED.fullmatch("pgsql/" + name), name)

    def test_every_part_is_installed(self):
        files = re.search(r"^FILES = (\(.+\))$", (HOST / "windows_manage.py").read_text(encoding="utf-8"), re.M)[1]
        self.assertEqual(sorted(ast.literal_eval(files)), sorted(p.name for p in HOST.glob("*.py")))


@unittest.skipUnless(ON, "needs Windows")
class Helper(unittest.TestCase):
    """Runs the helper the way sshd does."""

    command = "connector -"
    helper = HOST / "connector.py"

    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=os.path.expanduser("~"), ignore_cleanup_errors=True)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.at = w.wire(str(self.root))

    def raw(self, data=b"", **req):
        # The command of an earlier request, or of an app that knows no better, must not count.
        line = b"connector " + base64.urlsafe_b64encode(json.dumps(req).encode()) + b"\n"
        env = dict(os.environ, SSH_ORIGINAL_COMMAND=self.command)
        return subprocess.run([sys.executable, "-I", self.helper], input=line + data, env=env, capture_output=True, timeout=40).stdout

    def ask(self, data=b"", **req):
        return json.loads(self.raw(data, **req))


PROGRAMS = Path(os.environ.get("LOCALAPPDATA", ""), "Connector/postgresql", wd.VERSION)


@unittest.skipUnless(ON and PROGRAMS.is_dir(), "needs Windows, and connector-db setup")
class DatabaseTest(Helper):
    """With a database of its own, at another port, in a folder PostgreSQL cannot spell."""

    def setUp(self):
        super().setUp()
        # PostgreSQL gives up the rights of an administrator, and Python made this folder for those only.
        subprocess.run(["icacls", self.root, "/grant", f"*{w.account_number()}:(OI)(CI)F"], check=True, capture_output=True)
        self.host = self.root / "Dữ liệu của tôi"
        shutil.copytree(HOST, self.host, ignore=shutil.ignore_patterns("*.zip", "__pycache__", "postgresql"))
        with socket.create_server(("127.0.0.1", 0)) as free:
            self.port = free.getsockname()[1]
        for name in ("windows_database.py", "connector.py"):
            text = (self.host / name).read_text(encoding="utf-8")
            (self.host / name).write_text(text.replace("PORT = 5432", f"PORT = {self.port}"), encoding="utf-8")
        self.helper = self.host / "connector.py"
        self.addCleanup(self.db, "stop")

    def db(self, action, **options):
        return subprocess.run([sys.executable, "-I", self.host / "windows_database.py", action], stdin=subprocess.DEVNULL, capture_output=True,
                              encoding="utf-8", timeout=80, **options)

    def test_all(self):
        self.assertEqual(self.ask(op="database")["database"]["state"], "uninitialized")
        self.assertEqual(self.ask(op="databaseStart")["error"], "Run connector-db setup first.")
        (self.host / "postgresql").mkdir()
        subprocess.run(["cmd", "/c", "mklink", "/j", self.host / "postgresql" / wd.VERSION, PROGRAMS], check=True, capture_output=True)
        done = self.db("setup")
        self.assertEqual(done.returncode, 0, done.stderr)
        ready = self.ask(op="database")["database"]
        self.assertEqual([ready[k] for k in ("state", "port", "database", "user")], ["ready", self.port, "personal", "connector_user"])
        self.assertEqual(self.db("setup").returncode, 0)  # Again changes nothing.
        saved = self.ask(op="databaseBackup")["saved"]
        entries = self.ask(op="database")["database"]["backups"]["entries"]
        self.assertEqual([e["path"] for e in entries], [saved])
        self.assertTrue(self.raw(op="get", path=saved).partition(b"\n")[2].startswith(b"PGDMP"))
        self.assertEqual(self.db("stop").returncode, 0)
        self.assertEqual(self.ask(op="database")["database"]["state"], "stopped")
        with socket.create_server(("127.0.0.1", self.port)):
            self.assertIn("Another program uses port", self.ask(op="databaseStart")["error"])
        self.assertEqual(self.ask(op="databaseStart")["database"]["state"], "ready")
        self.assertEqual(list((self.host / "postgresql/backups").glob(".*")), [])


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
        for _ in range(10):  # Its folder is free again once the shells are gone.
            time.sleep(0.5)
            if "error" not in (gone := self.ask(op="trash", path=self.at + "/Thư mục $1")):
                break
        self.assertNotIn("error", gone)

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

    def test_interrupt(self):
        """Ctrl+C has to reach a program, although sshd starts everything deaf to it."""
        self.ask(op="launch", path=self.at, name=self.name)
        keys = lambda *k: subprocess.run([*w.TMUX, "send-keys", "-t", self.name, *k], check=True)
        def until(text):
            for _ in range(60):
                shown = subprocess.run([*w.TMUX, "capture-pane", "-p", "-t", self.name], capture_output=True, encoding="utf-8").stdout
                if text in shown:
                    return
                time.sleep(0.25)
            self.fail(f"{text} never came: {shown}")
        until("PS ")
        keys("ping -n 60 127.0.0.1", "Enter")
        until("Reply from")
        keys("C-c")
        until("Control-C")
        keys('echo "now $(6 * 7)"', "Enter")
        until("now 42")

    def test_status(self):
        said = self.ask(op="status")
        self.assertIn("memory", said["system"])
        self.assertIn("disk", said["system"])
        self.assertIn("net", said)


@unittest.skipUnless(ON, "needs Windows")
class MachineTest(Helper):
    def setUp(self):
        super().setUp()
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]

    def start(self, *command, **options):
        p = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=self.root, **options)
        self.addCleanup(p.wait)
        self.addCleanup(p.kill)
        return p

    def shown(self, tries=40):
        for _ in range(tries):
            if found := next((p for p in self.ask(op="ports")["ports"] if p["port"] == self.port), None):
                return found
            time.sleep(0.25)
        self.fail("The server never came up")

    def test_overview(self):
        said = self.ask(op="usage")
        m = said["machine"]
        self.assertIn("Windows", m["os"])
        self.assertEqual(len(m["cpu"]["threads"]), os.cpu_count())
        self.assertTrue(all(0 <= v <= 100 for v in m["cpu"]["threads"]))
        self.assertTrue(m["cpu"]["name"])
        self.assertGreater(m["memory"]["total"], m["memory"]["used"])
        self.assertIn("(C:)", m["disks"]["places"][0]["name"])
        self.assertGreater(m["disks"]["size"], 2**30)
        self.assertGreater(m["up"], 0)
        self.assertGreater(len(said["programs"]), 9)
        self.assertNotIn("System", [p["name"] for p in said["programs"]])

    def test_stop_program(self):
        p = self.start("powershell", "-NoProfile", "-Command", "while (1) {}", creationflags=subprocess.CREATE_NEW_CONSOLE)
        for _ in range(12):
            time.sleep(1)
            shown = next((q for q in self.ask(op="usage")["programs"] if q["pid"] == p.pid), None)
            if shown and shown["cpu"] > 1:
                break
        self.assertTrue(shown)
        self.assertEqual((shown["name"], shown["stop"], shown["folder"]), ("powershell", True, self.root.name))
        self.assertGreater(shown["cpu"], 1)
        self.assertIn("already ended", self.ask(op="stopProgram", pid=p.pid, start=shown["start"] + 1)["error"])
        self.assertTrue(self.ask(op="stopProgram", pid=p.pid, start=shown["start"])["stopped"])
        self.assertIsNotNone(p.wait(2))

    def test_stop_by_force(self):
        p = self.start(sys.executable, "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(60)",
                       creationflags=subprocess.CREATE_NEW_CONSOLE)
        time.sleep(2)
        shown = wm.processes()[p.pid]
        self.assertFalse(self.ask(op="stopProgram", pid=p.pid, start=shown["start"])["stopped"])
        self.assertIsNone(p.poll())
        self.assertTrue(self.ask(op="stopProgram", pid=p.pid, start=shown["start"], force=True)["stopped"])

    def test_not_to_be_stopped(self):
        now = wm.processes()
        for pid, start in ((os.getpid(), None), (next(n for n, p in now.items() if p["name"] == "lsass"), None), (4, 0)):
            said = self.ask(op="stopProgram", pid=pid, start=start or now.get(pid, {}).get("start"), force=True)
            self.assertRegex(said["error"], "cannot be stopped|already ended")

    def test_serve(self):
        (self.root / "hello.txt").write_text("xin chào", "utf-8")
        for wrong in (dict(port=80), dict(command="a\nb"), dict(path="/C:/none")):
            self.assertIn("error", self.ask(**{**dict(op="serve", port=self.port, path=self.at), **wrong}))
        for command, after in ((None, 0), ('python -m http.server $PORT --bind 127.0.0.1 # "it\'s"; $env:PORT', 0)):
            said = self.ask(op="serve", port=self.port, path=self.at, **(dict(command=command) if command else {}))
            self.addCleanup(lambda: subprocess.run([*w.TMUX, "kill-session", "-t", f"localhost {self.port}"], capture_output=True))
            self.assertTrue(said["opened"], said)
            item = self.shown()
            self.assertEqual((item["name"], item["folder"]), ("python", self.root.name))
            self.assertIn("in use", self.ask(op="serve", port=self.port, path=self.at)["error"])
            page = self.raw(b"GET /hello.txt HTTP/1.0\r\n\r\n", op="tunnel", port=self.port)
            self.assertTrue(page == b"" or page.endswith("xin chào".encode()), page)  # It ends when the phone hangs up.
            self.assertIn("uses this port now", self.ask(op="stopPort", port=self.port, pid=os.getpid())["error"])
            done = self.ask(op="stopPort", port=self.port, pid=item["pid"])
            self.assertNotIn("error", done)
            self.assertNotIn(self.port, [p["port"] for p in done["ports"]])
            self.assertNotIn(f"localhost {self.port}", [s["name"] for s in done["sessions"]])

    def test_port_of_a_program(self):
        """One in a terminal gets Ctrl+C. One without is not killed behind the back of its owner."""
        command = (sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1")
        p = self.start(*command, creationflags=subprocess.CREATE_NEW_CONSOLE)
        self.assertEqual(self.shown()["pid"], p.pid)
        self.assertNotIn("error", self.ask(op="stopPort", port=self.port, pid=p.pid))
        p = self.start(*command, creationflags=subprocess.DETACHED_PROCESS)
        self.shown()
        self.assertIn("does not run in a terminal", self.ask(op="stopPort", port=self.port, pid=p.pid)["error"])
        self.assertIsNone(p.poll())

    def test_reach(self):
        for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
            with socket.socket(family) as s:
                s.bind((address, 0))
                s.listen()
                at = time.monotonic()
                wm.reach(s.getsockname()[1], 5).close()
                self.assertLess(time.monotonic() - at, 0.5)


if __name__ == "__main__":
    unittest.main()
