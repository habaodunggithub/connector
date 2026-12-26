import base64
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

HELPER = Path(__file__).resolve().parent.parent / "host/connector.py"


class Helper(unittest.TestCase):
    """Runs the helper the way sshd does, because these requests carry bytes besides JSON."""

    client = ""  # SSH_CONNECTION as sshd sets it

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()

    def ask(self, data=b"", **req):
        env = dict(PATH=os.environ["PATH"], HOME=str(self.home), LC_ALL="C.UTF-8", SSH_CONNECTION=self.client,
                   SSH_ORIGINAL_COMMAND="connector " + base64.urlsafe_b64encode(json.dumps(req).encode()).decode())
        return subprocess.run([sys.executable, "-I", HELPER], input=data, env=env, capture_output=True, timeout=20).stdout


class FilesTest(Helper):
    def put(self, data, name, size=None):
        return json.loads(self.ask(data, op="put", name=name, size=len(data) if size is None else size))

    def test_put(self):
        data = os.urandom(300000)
        first = self.put(data, "Ảnh chụp 1.png")
        path = Path(first["saved"])
        self.assertEqual((path.name, path.parent), ("Anh-chup-1.png", self.home / "Downloads/Connector"))
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(first["text"], str(path))
        self.assertEqual(Path(self.put(b"two", "Ảnh chụp 1.png")["saved"]).name, "Anh-chup-1-2.png")
        self.assertEqual(path.read_bytes(), data)
        for name, saved in {"../../.bashrc": "bashrc", "/etc/passwd": "passwd", "..": "file", "图": "file-2", "đ.JPG": "d.JPG",
                            "a b;$(id)'.txt": "a-b-id-.txt", "x" * 300 + ".jpeg": "x" * 60 + ".jpeg"}.items():
            self.assertEqual(Path(self.put(b"x", name)["saved"]).name, saved)
        self.assertEqual({p.parent for p in self.home.rglob("*") if p.is_file()}, {path.parent})

    def test_put_refused(self):
        self.assertIn("one piece", self.put(b"half", "a.png", size=100)["error"])
        for size in (-1, 1 << 40, "5", True):
            self.assertIn("200 MB", self.put(b"", "a.png", size=size)["error"])
        self.assertEqual([p for p in self.home.rglob("*") if p.is_file()], [])  # Nothing half done stays.

    def test_put_in_folder(self):
        folder = self.home / "Project Files"
        folder.mkdir()
        existing = folder / "notes.txt"
        existing.write_bytes(b"original")
        request = dict(op="putInFolder", directory="~/Project Files", name="notes.txt")
        saved = json.loads(self.ask(b"incoming", size=8, **request))["saved"]
        self.assertEqual(Path(saved), folder / "notes-2.txt")
        self.assertEqual(Path(saved).read_bytes(), b"incoming")
        self.assertEqual(existing.read_bytes(), b"original")
        self.assertIn("one piece", json.loads(self.ask(b"short", size=30, **request))["error"])
        request["directory"] = "~/missing"
        self.assertIn("no longer exists", json.loads(self.ask(b"incoming", size=8, **request))["error"])
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ["notes-2.txt", "notes.txt"])
        self.assertFalse((self.home / "Downloads").exists())

    def test_database_backup_catalog(self):
        folder = self.home / ".local/share/connector/postgresql/backups"
        folder.mkdir(parents=True)
        for entry in range(22):
            path = folder / f"personal-20261226-1200{entry:02d}-ABC123.dump"
            path.write_bytes(b"PGDMP")
            os.utime(path, (1000 + entry, 1000 + entry))
        (folder / ".personal-20261226-120100-INPROG").touch()
        (folder / "personal-20261226-120200-BAD123.dump").symlink_to(path)
        (folder / "personal-20261226-120300-DIR123.dump").mkdir()
        (folder / "manual.txt").touch()
        newest = json.loads(self.ask(op="database"))["database"]["backups"]
        older = json.loads(self.ask(op="database", backupOffset=newest["next"]))["database"]["backups"]
        self.assertEqual((len(newest["entries"]), len(older["entries"])), (20, 2))
        self.assertEqual(newest["entries"][0], dict(name=path.name, path=str(path), size=5, modified=1021, downloadable=True))
        self.assertEqual(older["previous"], 0)
        self.assertIsNone(older["next"])
        self.assertIn("Invalid position", json.loads(self.ask(op="database", backupOffset=-1))["error"])

    def test_get(self):
        data = b"\n\0" + os.urandom(200000)
        (self.home / "Ảnh.png").write_bytes(data)
        about, _, body = self.ask(op="get", path="~/Ảnh.png").partition(b"\n")
        self.assertEqual(json.loads(about)["file"], dict(name="Ảnh.png", size=len(data), type="image/png"))
        self.assertEqual(body, data)
        os.mkfifo(self.home / "pipe")
        for path in ("~/missing", "~/pipe", "~", "relative", None):
            self.assertIn("error", json.loads(self.ask(op="get", path=path)))

    def test_newest_first(self):
        for i, name in enumerate(["b", "c", "a"]):
            (self.home / name).touch()
            os.utime(self.home / name, (1000 + i, 1000 + i))
        names = lambda **kw: [e["name"] for e in json.loads(self.ask(op="browse", path="~", **kw))["directory"]["entries"]]
        self.assertEqual(names(), ["a", "b", "c"])
        self.assertEqual(names(sort="new"), ["a", "c", "b"])


class WebTest(Helper):
    def setUp(self):
        super().setUp()

        class Page(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = b"hello " + self.headers["Host"].encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command == "GET":
                    self.wfile.write(body)
            do_HEAD = do_GET

            def log_message(self, *args):
                pass
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_address[1]

    def test_ports(self):
        found = {p["port"]: p for p in json.loads(self.ask(op="ports"))["ports"]}
        self.assertIn(self.port, found)
        self.assertTrue(found[self.port]["name"])
        self.assertEqual(found[self.port]["folder"], Path.cwd().name)

    def test_tunnel(self):
        request = b"GET / HTTP/1.1\r\nHost: localhost:3000\r\nConnection: close\r\n\r\n"
        env = dict(os.environ, SSH_ORIGINAL_COMMAND="connector " + base64.urlsafe_b64encode(
            json.dumps(dict(op="tunnel", port=self.port)).encode()).decode())
        with subprocess.Popen([sys.executable, "-I", HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env) as p:
            p.stdin.write(request)
            p.stdin.flush()
            self.assertTrue(p.stdout.read().endswith(b"hello localhost:3000"))
            self.assertEqual(p.wait(5), 0)
        # It also ends when the phone goes away and the server has nothing to say.
        with subprocess.Popen([sys.executable, "-I", HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env) as p:
            p.stdin.close()
            self.assertEqual(p.wait(5), 0)
        for port in (0, 70000, "80", None):
            self.assertIn("error", json.loads(self.ask(op="tunnel", port=port)))


if __name__ == "__main__":
    unittest.main()
