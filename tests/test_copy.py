"""Copying between machines: two home folders, with the test carrying the bytes as the app does."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path

from test_files import Helper

ID = "0123456789abcdef"


class CopyTest(Helper):
    def setUp(self):
        super().setUp()
        self.source, self.target = self.home / "source", self.home / "target"
        self.source.mkdir()
        self.target.mkdir()

    def call(self, data=b"", **req):
        return json.loads(self.ask(data, **req))

    def fetch(self, path, offset=0):
        header, _, data = self.ask(op="fetch", path=str(path), offset=offset).partition(b"\n")
        return json.loads(header), data

    def deposit(self, path, offset, data, length=None):
        return self.call(data, op="deposit", directory=str(self.target), id=ID, path=path, offset=offset,
                         length=len(data) if length is None else length)

    def commit(self, name, files, directories=()):
        manifest = json.dumps(dict(name=name, directories=list(directories), files=[
            dict(path=p, size=len(d), sha256=hashlib.sha256(d).hexdigest()) for p, d in files.items()])).encode()
        return self.call(manifest, op="commit", directory=str(self.target), id=ID, length=len(manifest))

    def stage(self):
        return self.call(op="stage", directory=str(self.target), id=ID)

    def test_folder(self):
        folder = self.source / "Ảnh 2026"
        (folder / "empty").mkdir(parents=True)
        (folder / "sub").mkdir()
        data = os.urandom(200000)
        (folder / "sub/a b.bin").write_bytes(data)
        (folder / "link").symlink_to("/etc/passwd")
        tree = self.call(op="tree", path=str(folder))["tree"]
        self.assertEqual(tree["skipped"], ["Ảnh 2026/link"])
        self.assertEqual([e["path"] for e in tree["entries"]],
                         ["Ảnh 2026", "Ảnh 2026/empty", "Ảnh 2026/sub", "Ảnh 2026/sub/a b.bin"])
        self.assertEqual(self.call(op="digest", path=str(folder / "sub/a b.bin"))["sha256"],
                         hashlib.sha256(data).hexdigest())
        self.assertEqual(self.stage()["have"], {})
        header, got = self.fetch(folder / "sub/a b.bin")
        self.assertEqual((header["file"]["size"], got), (len(data), data))
        # The network drops half way: what arrived stays, and the rest follows.
        self.assertIn("one piece", self.deposit("Ảnh 2026/sub/a b.bin", 0, data[:70000], len(data))["error"])
        self.assertEqual(self.stage()["have"], {"Ảnh 2026/sub/a b.bin": 70000})
        self.assertFalse((self.target / "Ảnh 2026").exists())
        _, rest = self.fetch(folder / "sub/a b.bin", 70000)
        self.assertEqual(self.deposit("Ảnh 2026/sub/a b.bin", 70000, rest)["size"], len(data))
        saved = self.commit("Ảnh 2026", {"Ảnh 2026/sub/a b.bin": data}, ["Ảnh 2026", "Ảnh 2026/empty"])["saved"]
        self.assertEqual(Path(saved), self.target / "Ảnh 2026")
        self.assertEqual((Path(saved) / "sub/a b.bin").read_bytes(), data)
        self.assertTrue((Path(saved) / "empty").is_dir())
        self.assertEqual([p.name for p in self.target.iterdir()], ["Ảnh 2026"])

    def test_nothing_is_overwritten(self):
        (self.target / "note.txt").write_bytes(b"mine")
        self.stage()
        self.deposit("note.txt", 0, b"theirs")
        saved = self.commit("note.txt", {"note.txt": b"theirs"})["saved"]
        self.assertEqual(Path(saved).name, "note (2).txt")
        self.assertEqual((self.target / "note.txt").read_bytes(), b"mine")

    def test_wrong_bytes_never_arrive(self):
        self.stage()
        self.deposit("a", 0, b"wrong")
        self.assertIn("did not arrive", self.commit("a", {"a": b"right"})["error"])
        self.assertFalse((self.target / "a").exists())
        self.assertEqual(self.stage()["have"], {})  # Sent whole the next time.
        self.assertIn("has changed", self.deposit("a", 3, b"x")["error"])

    def test_cannot_leave_the_staging_folder(self):
        self.stage()
        for path in ("../out", "/etc/out", "a/../../out", "a//b", "", ".", 5):
            self.assertIn("Invalid", self.deposit(path, 0, b"x")["error"], path)
        stage = self.target / f".connector-{ID}"
        (stage / "way").symlink_to(self.source)
        self.assertIn("Invalid", self.deposit("way/out", 0, b"x")["error"])
        (stage / "file").symlink_to(self.source / "out")
        self.assertIn("error", self.deposit("file", 0, b"x"))
        self.assertIn("Invalid", self.commit("a", {"b": b""})["error"])
        self.assertEqual(list(self.source.iterdir()), [])
        for number in ("..", "x" * 16, ID + "/.."):
            self.assertIn("Invalid", self.call(op="discard", directory=str(self.target), id=number)["error"])
        self.assertTrue(self.call(op="discard", directory=str(self.target), id=ID)["discarded"])
        self.assertEqual(list(self.target.iterdir()), [])


del Helper  # Its own tests run from their own file.

if __name__ == "__main__":
    unittest.main()
