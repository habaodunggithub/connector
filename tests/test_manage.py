import contextlib
import io
import ipaddress
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from host import manage as m

KEY = "ssh-rsa " + "A" * 544
OTHER = "ssh-rsa " + "B" * 544
SECRET = "ABCDEFGHIJKLMNOP"
HOST = dict(user="test", ip="100.64.0.1", key="ecdsa-sha2-nistp256 AAAA")


class ManageTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.auth = self.root / ".ssh/authorized_keys"
        for name, value in dict(AUTH=self.auth, STOPPED=self.root / "state/stopped.json",
                                HELPER=Path("/home/test/connector.py")).items():
            setting = patch.object(m, name, value)
            setting.start()
            self.addCleanup(setting.stop)
        quiet = contextlib.redirect_stdout(io.StringIO())
        self.printed = quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def test_allow_keeps_other_keys(self):
        self.auth.parent.mkdir()
        self.auth.write_bytes(b"# mine\nssh-ed25519 CCCC laptop")
        self.auth.chmod(0o640)
        m.allow(KEY.encode(), "100.64.0.2", 'Phone "1"\n')
        m.allow(OTHER.encode(), "100.64.0.3", "Tablet")
        self.assertEqual([(p[0], p[2]) for p in m.phones()], [("100.64.0.2", "Phone 1"), ("100.64.0.3", "Tablet")])
        lines = self.auth.read_text().splitlines()
        self.assertEqual(lines[:2], ["# mine", "ssh-ed25519 CCCC laptop"])
        self.assertTrue(lines[2].startswith('from="100.64.0.2",restrict,pty,command="'))
        self.assertEqual(self.auth.stat().st_mode & 0o777, 0o640)
        m.allow(KEY.encode(), "100.64.0.9", "Phone")  # The same phone at a new address replaces its rule.
        self.assertEqual([p[0] for p in m.phones()], ["100.64.0.3", "100.64.0.9"])

        with patch.object(m, "disconnect", return_value=0):
            m.unpair(types.SimpleNamespace(phone="Tablet"))
        self.assertEqual([p[2] for p in m.phones()], ["Phone"])
        self.assertEqual(self.auth.read_text().splitlines()[:2], lines[:2])

    def test_rule_from_version_2(self):
        self.auth.parent.mkdir()
        self.auth.write_text(f'from="100.64.0.2",restrict,pty,command="/usr/bin/python3 -I /home/test/connector.py" {KEY} connector-android\n')
        self.assertEqual(m.phones()[0][2], "phone")
        m.allow(KEY.encode(), "100.64.0.2", "Redmi")
        self.assertEqual([p[2] for p in m.phones()], ["Redmi"])

    def test_foreign_rule_and_link(self):
        self.auth.parent.mkdir()
        self.auth.write_text(KEY + " someone\n")
        with self.assertRaises(SystemExit):
            m.allow(KEY.encode(), "100.64.0.2", "Phone")
        self.assertEqual(self.auth.read_text(), KEY + " someone\n")
        self.auth.rename(self.root / "real")
        self.auth.symlink_to(self.root / "real")
        with self.assertRaises(SystemExit):
            m.allow(OTHER.encode(), "100.64.0.2", "Phone")

    def exchange(self, *requests, approve=lambda key, ip: True, network="127.0.0.0/8"):
        """Plays phones against the pairing listener. Returns its result and their answers."""
        answers = []
        with socket.create_server(("127.0.0.1", 0)) as server:
            def phones():
                for request in requests:
                    with socket.create_connection(server.getsockname(), 5) as s:
                        s.sendall(request if isinstance(request, bytes) else json.dumps(request).encode() + b"\n")
                        try:
                            answers.append(json.loads(s.makefile().readline() or "null"))
                        except ConnectionError:
                            answers.append(None)
            thread = threading.Thread(target=phones)
            thread.start()
            try:
                return m.receive(server, SECRET, HOST, approve, ipaddress.ip_network(network)), answers
            finally:
                server.close()
                thread.join(5)

    def test_pairing(self):
        good = dict(key=KEY, mac=m.seal(SECRET, "phone", KEY))
        seen = []
        phone, answers = self.exchange(b"\n", b"[]\n", dict(key="x", mac=""), dict(good, mac="0" * 64), good,
                                       approve=lambda key, ip: seen.append((key, ip)) or True)
        self.assertEqual(phone, "127.0.0.1")
        self.assertEqual(seen, [(KEY.encode(), "127.0.0.1")])
        self.assertEqual(answers[:3], [None] * 3)
        self.assertIn("error", answers[3])
        self.assertEqual(json.loads(answers[4]["host"]), HOST)
        self.assertEqual(answers[4]["mac"], m.seal(SECRET, "computer", KEY, answers[4]["host"]))

    def test_pairing_refused(self):
        good = dict(key=KEY, mac=m.seal(SECRET, "phone", KEY))
        phone, answers = self.exchange(good, approve=lambda key, ip: False)
        self.assertIsNone(phone)
        self.assertEqual(list(answers[0]), ["error"])
        with self.assertRaises(SystemExit):
            self.exchange(*[dict(good, mac="0" * 64)] * 5)

    def test_pairing_expires_and_ignores_other_networks(self):
        good = dict(key=KEY, mac=m.seal(SECRET, "phone", KEY))
        with patch.object(m, "MINUTES", 0.005), self.assertRaises(TimeoutError):
            self.exchange(good, network="100.64.0.0/10")

    def test_off_and_on(self):
        units = {"sshd.service": "enabled", "ssh.service": "not-found", "sshd.socket": "disabled",
                 "ssh.socket": "not-found", "tailscaled.service": "enabled"}
        def output(*args):
            if args[:2] == ("systemctl", "is-enabled"):
                return units[args[2]]
            if args[:2] == ("systemctl", "is-active"):
                return "active" if units[args[2]] == "enabled" else "inactive"
            return ""
        def systemctl(action, _, *names):
            for name in names:
                units[name] = action + "d"
        with patch.multiple(m, output=output, systemctl=systemctl, connections=list):
            m.off(types.SimpleNamespace(all=False))
            self.assertEqual((units["sshd.service"], units["tailscaled.service"]), ("disabled", "enabled"))
            m.off(types.SimpleNamespace(all=True))
            self.assertEqual(units["tailscaled.service"], "disabled")
            m.off(types.SimpleNamespace(all=True))  # Again, with nothing left to stop.
            m.on(None)
            self.assertEqual((units["sshd.service"], units["tailscaled.service"]), ("enabled", "enabled"))
            self.assertEqual(units["sshd.socket"], "disabled")
            self.assertFalse(m.STOPPED.exists())

    def test_off_and_on_on_termux(self):
        proc, own = self.root / "proc", os.getpid()
        def process(pid, parent, *command):
            (proc / str(pid)).mkdir(parents=True)
            (proc / str(pid) / "stat").write_text(f"{pid} (linker64) S {parent} 0")
            (proc / str(pid) / "cmdline").write_text("\0".join(command) + "\0")
        server, session = "/termux/usr/bin/sshd", "/termux/usr/libexec/sshd-session"
        process(own, 200, "python3", "connector")
        process(200, 300, session, session, "-R")  # The connection this command came through.
        process(300, 1, server, server, "-f", "my_config")  # Not started by `connector on`.
        process(400, 300, session, session, "-R")  # Somebody else's connection.
        process(500, 1, "/termux/usr/bin/postgres", "-D", "sshd")
        ended, started = [], []
        with patch.multiple(m, TERMUX=True, PROC=proc, TERMUX_PID=self.root / "state/sshd.pid",
                            TERMUX_HOST=self.root / "state/address", ssh_ready=lambda *_: False,
                            status=lambda _: None), \
             patch.object(m.os, "kill", lambda pid, _: ended.append(pid)), \
             patch.object(m.subprocess, "run", lambda command, **_: started.append(command[0])):
            m.off(types.SimpleNamespace(all=False))
            self.assertEqual(sorted(ended), [300, 400])
            self.assertTrue(m.STOPPED.exists())
            m.on(types.SimpleNamespace(ip="100.64.0.1"))
            self.assertEqual(started, ["ssh-keygen", "sshd"])
            self.assertFalse(m.STOPPED.exists())

    @unittest.skipUnless(shutil.which("zbarimg"), "needs zbarimg to read the codes back")
    def test_qr(self):
        for size in (1, 17, 18, 32, 40, 53, 54, 78, 79, 106):
            text = ("connector:100.101.102.10:43121/ABCD" * 4)[:size]
            grid = m.qr(text.encode())
            wide = len(grid) + 8
            rows = [[0] * wide] * 4 + [[0] * 4 + [int(v) for v in r] + [0] * 4 for r in grid] + [[0] * wide] * 4
            image = f"P1 {wide * 6} {wide * 6}\n" + "\n".join(
                " ".join(str(v) for v in row for _ in range(6)) for row in rows for _ in range(6))
            path = self.root / "code.pbm"
            path.write_text(image)
            p = subprocess.run(["zbarimg", "-q", "--raw", str(path)], capture_output=True, text=True)
            self.assertEqual(p.stdout.strip(), text, size)


if __name__ == "__main__":
    unittest.main()
