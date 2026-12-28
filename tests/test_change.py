import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from host import connector as c
from tests.test_files import Helper


class ChangeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.home = self.root / "home/me"
        self.home.mkdir(parents=True)
        setting = patch.dict(os.environ, HOME=str(self.home), XDG_DATA_HOME="")
        setting.start()
        self.addCleanup(setting.stop)

    def do(self, op, path, **kw):
        return c.handle(dict(op=op, path=str(path), **kw))

    def refused(self, word, *args, **kw):
        with self.assertRaises(ValueError) as caught:
            self.do(*args, **kw)
        self.assertIn(word, str(caught.exception))

    def test_rename(self):
        (self.home / "a b.txt").write_text("a")
        (self.home / "taken").mkdir()
        self.assertEqual(self.do("renameItem", self.home / "a b.txt", name="Bài #1.txt")["path"], str(self.home / "Bài #1.txt"))
        self.refused("taken", "renameItem", self.home / "Bài #1.txt", name="taken")
        with patch.object(c.ctypes, "CDLL", return_value=object()):  # A system without renameat2.
            self.refused("taken", "renameItem", self.home / "Bài #1.txt", name="taken")
            self.do("renameItem", self.home / "Bài #1.txt", name="b")
        self.assertEqual((self.home / "b").read_text(), "a")
        for name in ("", " ", ".", "..", "x/y", "x\0", None):
            self.refused("cannot be", "renameItem", self.home / "b", name=name)
        self.refused("no longer", "renameItem", self.home / "missing", name="x")
        # A link is renamed itself, not what it points to.
        (self.home / "link").symlink_to(self.home / "taken")
        self.do("renameItem", self.home / "link", name="other")
        self.assertTrue((self.home / "other").is_symlink() and (self.home / "taken").is_dir())

    def test_what_stays(self):
        for path in ("/", "//", "/.", str(self.home) + "/..", str(self.home) + "/.", self.home, self.root / "home", "/proc", str(self.home) + "/"):
            for op, kw in (("renameItem", dict(name="x")), ("moveItem", dict(to="/tmp")), ("trash", {})):
                self.refused("has to stay", op, path, **kw)

    def replace(self, path, data, stamp, **kw):
        req = dict(op="replace", path=str(path), size=len(data), sha256=hashlib.sha256(data).hexdigest(), stamp=stamp) | kw
        return c.replace(req, io.BytesIO(data))["stamp"]

    def fetched(self, path):
        sink = io.BytesIO()
        c.fetch(dict(path=str(path)), sink)
        return json.loads(sink.getvalue().split(b"\n")[0])["file"]

    def test_replace(self):
        file = self.home / "book.xlsx"
        file.write_bytes(b"\0old")
        file.chmod(0o640)
        (self.home / "link").symlink_to(file)
        first = self.fetched(self.home / "link")["stamp"]
        big = bytes(range(256)) * 9000
        second = self.replace(self.home / "link", big, first)
        self.assertEqual((file.read_bytes(), file.stat().st_mode & 0o777), (big, 0o640))
        self.assertTrue((self.home / "link").is_symlink())
        self.assertEqual(self.fetched(file)["stamp"], second)
        with self.assertRaisesRegex(ValueError, "has changed"):
            self.replace(file, b"x", first)
        for wrong in (dict(size=5), dict(sha256="0")):
            with self.assertRaisesRegex(ValueError, "in one piece"):
                self.replace(file, b"abc", second, **wrong)
        with self.assertRaisesRegex(ValueError, "regular"):
            self.replace(self.home, b"", "")
        self.assertEqual(file.read_bytes(), big)
        self.assertEqual(sorted(os.listdir(self.home)), ["book.xlsx", "link"])  # No draft stays behind.
        # A file with two names keeps both.
        os.link(file, self.home / "twin")
        self.replace(file, b"short", self.fetched(file)["stamp"])
        self.assertEqual((self.home / "twin").read_bytes(), b"short")

    @unittest.skipIf(os.getuid() == 0, "root may write everything")
    def test_replace_read_only(self):
        file = self.home / "f"
        file.write_text("a")
        stamp = self.fetched(file)["stamp"]
        file.chmod(0o444)
        self.assertIsNone(self.fetched(file)["stamp"])
        with self.assertRaisesRegex(ValueError, "may not change"):
            self.replace(file, b"b", stamp)

    def test_move(self):
        (self.home / "folder/sub").mkdir(parents=True)
        (self.home / "f").write_text("f")
        self.do("moveItem", self.home / "f", to=str(self.home / "folder"))
        self.assertEqual((self.home / "folder/f").read_text(), "f")
        (self.home / "f").write_text("other")
        self.refused("taken", "moveItem", self.home / "f", to=str(self.home / "folder"))
        self.assertEqual((self.home / "folder/f").read_text(), "f")
        self.refused("into itself", "moveItem", self.home / "folder", to=str(self.home / "folder/sub"))
        self.refused("into itself", "moveItem", self.home / "folder", to=str(self.home / "folder"))

    def test_move_to_another_disk(self):
        shm = Path("/dev/shm")
        if not shm.is_dir() or shm.stat().st_dev == self.home.stat().st_dev:
            self.skipTest("one disk")
        with tempfile.TemporaryDirectory(dir=shm) as other:
            (self.home / "d").mkdir()
            (self.home / "d/x").write_text("x" * 5000)
            (self.home / "d/l").symlink_to("x")
            self.do("moveItem", self.home / "d", to=other)
            self.assertEqual(Path(other, "d/x").read_text(), "x" * 5000)
            self.assertEqual(os.readlink(Path(other, "d/l")), "x")
            self.assertFalse((self.home / "d").exists())
            self.assertEqual(os.listdir(other), ["d"])
            (self.home / "d").mkdir()
            self.refused("taken", "moveItem", self.home / "d", to=other)
            self.assertTrue((self.home / "d").is_dir())
            self.assertEqual(os.listdir(other), ["d"])
            with patch.object(c, "weight", return_value=2 << 30):
                (self.home / "big").touch()
                self.refused("1 GB", "moveItem", self.home / "big", to=other)

    def test_trash(self):
        (self.home / "dự án").mkdir()
        (self.home / "dự án/x").write_text("1")
        first = self.do("trash", self.home / "dự án")
        self.assertFalse((self.home / "dự án").exists())
        self.assertEqual(first["trashed"], str(self.home / ".local/share/Trash/files/dự án"))
        note = (self.home / ".local/share/Trash/info/dự án.trashinfo").read_text()
        self.assertIn("Path=" + c.urllib.parse.quote(str(self.home / "dự án")) + "\n", note)
        (self.home / "dự án").write_text("2")
        second = self.do("trash", self.home / "dự án")
        self.assertNotEqual(first["trashed"], second["trashed"])
        self.assertEqual(self.do("untrash", second["trashed"])["path"], str(self.home / "dự án"))
        self.refused("Something else", "untrash", first["trashed"])
        (self.home / "dự án").unlink()
        self.do("untrash", first["trashed"])
        self.assertEqual((self.home / "dự án/x").read_text(), "1")
        self.assertEqual(os.listdir(self.home / ".local/share/Trash/info"), [])
        self.refused("not in the trash", "untrash", self.home / "dự án/x")
        self.refused("trash itself", "trash", self.home / ".local/share/Trash")
        self.refused("trash itself", "trash", self.home / ".local")

    def test_stop_program(self):
        with subprocess.Popen([sys.executable, "-c", "import signal,time; signal.signal(15, signal.SIG_IGN); print(1, flush=True); time.sleep(60)"],
                              stdout=subprocess.PIPE) as p:
            p.stdout.readline()
            start = c.processes()[p.pid]["start"]
            for bad in (dict(pid=p.pid, start=start + 1), dict(pid=None), dict(pid=os.getpid(), start=c.processes()[os.getpid()]["start"]),
                        dict(pid=1, start=c.processes()[1]["start"])):
                with self.assertRaises(ValueError):
                    c.handle(dict(op="stopProgram", **bad))
            self.assertEqual(c.handle(dict(op="stopProgram", pid=p.pid, start=start)), dict(stopped=False))
            answer = c.handle(dict(op="stopProgram", pid=p.pid, start=start, force=True))
            self.assertTrue(answer["stopped"] and answer["programs"])
            self.assertEqual(p.wait(5), -9)

    def test_usage(self):
        with subprocess.Popen([sys.executable, "-c", "while True: pass"]) as p:
            try:
                time.sleep(0.1)
                mine = [g for g in c.usage() if g["cpu"] > 0 and p.pid in (g["pid"], *(k for k, v in c.processes().items() if v["parent"] == g["pid"]))]
                self.assertTrue(mine)
                self.assertGreater(mine[0]["cpu"], 50 / os.cpu_count())
            finally:
                p.kill()


class EditTest(Helper):
    def edit(self, path, text, stamp):
        import json
        data = text.encode()
        return json.loads(self.ask(data, op="write", path=str(path), size=len(data), stamp=stamp))

    def read(self, path):
        import json
        return json.loads(self.ask(op="read", path=str(path)))["file"]

    def test_edit(self):
        path = self.home / "a.sh"
        path.write_text("một\n")
        path.chmod(0o750)
        file = self.read(path)
        saved = self.edit(path, "hai\nba", file["stamp"])
        self.assertEqual(path.read_text(), "hai\nba")
        self.assertEqual(path.stat().st_mode & 0o777, 0o750)
        self.assertEqual(self.read(path)["stamp"], saved["stamp"])
        self.assertIn("changed", self.edit(path, "lost", file["stamp"])["error"])
        self.assertEqual(self.edit(path, "", saved["stamp"]).keys(), {"stamp"})
        self.assertEqual(path.read_text(), "")
        self.assertEqual([p.name for p in self.home.iterdir()], ["a.sh"])

    def test_edit_keeps_line_ends_and_links(self):
        path, link, twin = self.home / "dos.txt", self.home / "link", self.home / "twin"
        path.write_bytes(b"a\r\nb\r\n")
        link.symlink_to(path)
        os.link(path, twin)
        self.edit(link, "a\nc\n", self.read(link)["stamp"])
        self.assertEqual(path.read_bytes(), b"a\r\nc\r\n")
        self.assertEqual(twin.read_bytes(), b"a\r\nc\r\n")
        self.assertTrue(link.is_symlink())

    def test_not_editable(self):
        for name, data in (("mixed", b"a\r\nb\n"), ("latin", "é".encode("latin-1")), ("big", b"x" * 70000), ("bin", b"\0")):
            (self.home / name).write_bytes(data)
            self.assertNotIn("stamp", self.read(self.home / name))
        (self.home / "locked").write_text("x")
        (self.home / "locked").chmod(0o400)
        self.assertNotIn("stamp", self.read(self.home / "locked"))
        self.assertIn("changed", self.edit(self.home / "big", "x", None)["error"])
        self.assertIn("too long", self.edit(self.home / "big", "x" * (1 << 20) + "x", None)["error"])
