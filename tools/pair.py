#!/usr/bin/env python3
"""Run explicitly on the target host after opening Connector on the trusted USB device."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("phone_ip", type=ipaddress.IPv4Address)
args = parser.parse_args()
phone = str(args.phone_ip)
if args.phone_ip not in ipaddress.ip_network("100.64.0.0/10"):
    raise SystemExit("Expected a Tailscale IPv4 address")
addresses = subprocess.check_output(["adb","shell","ip","-o","-4","addr","show","tun0"],text=True)
status = json.loads(subprocess.check_output(["tailscale","status","--json"]))
if not re.search(r"\binet "+re.escape(phone)+"/",addresses) or not any(
    phone in (peer.get("TailscaleIPs") or []) and peer.get("OS") == "android"
    for peer in status["Peer"].values()):
    raise SystemExit("Phone IP mismatch. Check USB and Tailscale.")
key = subprocess.check_output(["adb","exec-out","cat",
    "/sdcard/Android/data/vn.habao.connector/files/connector.pub"]).strip()
if not re.fullmatch(rb"ssh-rsa [A-Za-z0-9+/]{500,900}={0,2}", key):
    raise SystemExit("Unexpected public key format")
subprocess.run(["ssh-keygen","-lf","-"],input=key+b"\n",check=True)
helper = Path.home()/".local/lib/connector/connector.py"
if not helper.is_file() or not re.fullmatch(r"/[\w./-]+",str(helper)):
    raise SystemExit("Install the host helper first")
folder = Path.home()/".ssh"
folder.mkdir(mode=0o700,exist_ok=True)
auth = folder/"authorized_keys"
line = (f'from="{phone}",restrict,pty,command="/usr/bin/python3 -I {helper}" '.encode()
        + key + b" connector-android\n")
if auth.is_symlink():
    raise SystemExit("Refusing to edit a symlink")
old = auth.read_bytes() if auth.exists() else b""
if line in old.splitlines(keepends=True):
    print("Already paired")
elif key in old:
    raise SystemExit("This key has another access rule. Review it before pairing.")
else:
    with os.fdopen(os.open(auth,os.O_CREAT|os.O_APPEND|os.O_WRONLY|os.O_NOFOLLOW,0o600),"ab") as f:
        f.write((b"\n" if old and not old.endswith(b"\n") else b"")+line)
    print("Paired",phone)
