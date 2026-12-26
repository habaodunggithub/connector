"""Who may open this computer, and taking that away. The real `connector unpair` would end the
SSH connections of whoever runs this test, so a stand-in notes what it was asked."""
import json
import unittest

from test_files import Helper

RULE = ('from="{}",restrict,pty,command="/usr/bin/python3 -I /home/test/.local/lib/connector/connector.py" '
        "ssh-rsa " + "A" * 544 + " connector-android {}\n")


class AccessTest(Helper):
    client = "100.64.0.1 50000 100.64.0.2 22"

    def setUp(self):
        super().setUp()
        (self.home / ".ssh").mkdir()
        self.auth = self.home / ".ssh/authorized_keys"
        self.auth.write_text("ssh-ed25519 AAAA someone\n" + RULE.format("100.64.0.3", "Redmi A5") + RULE.format("100.64.0.1", "phone"))
        tool = self.home / ".local/bin/connector"
        tool.parent.mkdir(parents=True)
        tool.write_text("import pathlib, sys\n"
                        "home = pathlib.Path(__file__).parents[2]\n"
                        "(home / 'asked').write_text(' '.join(sys.argv[1:]))\n"
                        "rules = home / '.ssh/authorized_keys'\n"
                        "rules.write_text(''.join(l for l in rules.open() if sys.argv[2] not in l))\n")

    def call(self, **req):
        return json.loads(self.ask(**req))

    def test_only_paired_devices_are_listed(self):
        self.assertEqual(self.call(op="access")["allowed"], [
            dict(ip="100.64.0.3", name="Redmi A5", current=False), dict(ip="100.64.0.1", name="phone", current=True)])

    def test_no_keys_at_all(self):
        self.auth.unlink()
        self.assertEqual(self.call(op="access")["allowed"], [])

    def test_revoke(self):
        self.assertEqual([d["ip"] for d in self.call(op="revoke", ip="100.64.0.3")["allowed"]], ["100.64.0.1"])
        self.assertEqual((self.home / "asked").read_text(), "unpair 100.64.0.3")
        self.assertIn("someone", self.auth.read_text())

    def test_revoke_refuses(self):
        self.assertIn("you are using", self.call(op="revoke", ip="100.64.0.1")["error"])
        for ip in ("100.64.0.9", "phone", "--help", None, ["100.64.0.3"]):
            self.assertIn("error", self.call(op="revoke", ip=ip))
        self.assertFalse((self.home / "asked").exists())


if __name__ == "__main__":
    unittest.main()
