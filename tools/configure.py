#!/usr/bin/env python3
import getpass
import json
from pathlib import Path
import socket
import subprocess

key = Path("/etc/ssh/ssh_host_ecdsa_key.pub").read_text().split()
assert key[0] == "ecdsa-sha2-nistp256"
# The folder that holds this checkout becomes a shortcut in the app.
projects = Path.cwd().parent
host = dict(home=str(Path.home()), projects="" if projects == Path.home() else str(projects), ip=subprocess.check_output(["tailscale", "ip", "-4"], text=True).strip(),
            user=getpass.getuser(), host=socket.gethostname(), port=22, key=" ".join(key[:2]))
Path("app/src/main/assets/host.json").write_text(json.dumps(host))
