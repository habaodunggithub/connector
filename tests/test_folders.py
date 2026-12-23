import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from host import connector as c


class FolderTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.child = self.root / "Dự án #1 #{session_name} ' & <test>"
        self.child.mkdir()

    def test_browse(self):
        (self.root / "a.txt").write_text("hello")
        (self.root / ".hidden").mkdir()
        (self.root / "alias").symlink_to(self.child)
        (self.root / "broken").symlink_to(self.root / "missing")
        result = c.handle(dict(op="browse", path=str(self.root)))["directory"]
        self.assertEqual((result["folders"], result["files"]), (2, 2))
        self.assertEqual([i["directory"] for i in result["entries"]], [True, True, False, False])
        self.assertEqual(result["entries"][2]["size"], 5)
        self.assertEqual(c.browse(dict(path=str(self.root / "alias")))["path"], str(self.child))
        self.assertEqual(c.browse(dict(path=str(self.root), hidden=True))["folders"], 3)
        self.assertEqual(c.browse(dict(path=str(self.root), query="DỰ"))["folders"], 1)

    def test_page(self):
        for i in range(107):
            (self.root / f"entry{i:03}").touch()
        first = c.browse(dict(path=str(self.root)))
        second = c.browse(dict(path=str(self.root), offset=100))
        self.assertEqual(len(first["entries"]), 100)
        self.assertEqual(len(second["entries"]), 8)
        self.assertEqual(second["entries"][0]["name"], "entry099")

    def test_mkdir(self):
        req = dict(op="mkdir", path=str(self.root), name="Bài tập")
        self.assertEqual(c.handle(req)["directory"]["path"], str(self.root / req["name"]))
        for name in ["", ".", "..", "../file", "/tmp", "abc/xyz", "Bài tập"]:
            with self.assertRaises(ValueError):
                c.handle({**req, "name":name})

    def test_unavailable(self):
        for path in ["relative", str(self.child / "missing"), None]:
            with self.assertRaises(ValueError):
                c.handle(dict(op="browse", path=path))
        with patch.object(c.os, "access", return_value=False), self.assertRaises(ValueError):
            c.browse(dict(path=str(self.root)))

    def test_read(self):
        def read(name):
            return c.handle(dict(op="read", path=str(self.root / name)))["file"]
        (self.root / "a.md").write_text("Xin chào\n")
        (self.root / "b.bin").write_bytes(b"\x00\x01")
        (self.root / "big.log").write_text("x" + "ế" * 40000)
        self.assertEqual({**read("a.md"), "stamp": 1}, dict(text="Xin chào\n", truncated=False, stamp=1))
        self.assertIsNone(read("b.bin")["text"])
        big = read("big.log")
        self.assertTrue(big["truncated"])
        self.assertNotIn("\ufffd", big["text"])
        os.mkfifo(self.root / "pipe")
        for name in ["pipe", "missing", ""]:
            with self.assertRaises(ValueError):
                read(name)

    def test_launch(self):
        tmux = [*c.TMUX, "-L", "connector-test-" + uuid.uuid4().hex, "-f", "/dev/null"]
        with patch.object(c, "TMUX", tmux):
            try:
                req = dict(op="launch", path=str(self.child), name="Mobile")
                result = c.handle(req)
                token = result["opened"]
                self.assertEqual(result["sessions"][0]["token"], token)
                self.assertEqual(c.tmux("display-message","-p","#{pane_current_path}"), str(self.child))
                self.assertEqual(result["sessions"][0]["windows"][0]["panes"][0]["cwd"], str(self.child))
                with self.assertRaises(ValueError):
                    c.handle(req)
                with self.assertRaises(ValueError):
                    c.handle(dict(op="launch",path=str(self.root),token="expired"))
                opened = c.handle(dict(op="launch",path=str(self.root),token=token))
                self.assertEqual(opened["opened"], token)
                self.assertEqual(len(opened["sessions"][0]["windows"]), 2)
                self.assertEqual(c.tmux("display-message","-p","#{pane_current_path}"), str(self.root))
                c.handle(dict(op="previous", token=token))
                c.handle(dict(op="newWindow", token=token))
                self.assertEqual(c.tmux("display-message","-p","#{pane_current_path}"), str(self.child))
                odd = self.root / "tab\there\nand 'more'\\"
                odd.mkdir()
                result = c.handle(dict(op="launch",path=str(odd),name="Odd"))
                self.assertEqual(len(result["sessions"]), 2)
                cwds = [w["panes"][0]["cwd"] for s in result["sessions"] for w in s["windows"]]
                self.assertIn(str(odd), cwds)
            finally:
                c.run(*tmux, "kill-server")
