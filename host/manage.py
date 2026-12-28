#!/usr/bin/env python3
"""connector: pair phones with this computer, and turn access from them on or off.

On Windows, windows_manage.py takes the place of what differs there."""
import argparse
import getpass
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time

HELPER = Path.home() / ".local/lib/connector/connector.py"
AUTH = Path.home() / ".ssh/authorized_keys"
STATE = Path.home() / ".local/share/connector"
STOPPED = STATE / "stopped.json"  # what `off` switched off
PREFIX = Path(os.environ.get("PREFIX", "/usr"))
TERMUX = str(PREFIX).endswith("/com.termux/files/usr")
HOST_KEY = (PREFIX if TERMUX else Path("/")) / "etc/ssh/ssh_host_ecdsa_key.pub"
TERMUX_HOST = STATE / "termux-address"
TERMUX_PID = STATE / "sshd.pid"
PROC = Path("/proc")
TAILNET = ipaddress.ip_network("100.64.0.0/10")
SSH = ["sshd.service", "ssh.service", "sshd.socket", "ssh.socket"]
TAILSCALE = ["tailscaled.service"]
MINUTES = 5
# No vowels and no letters that Vietnamese keyboards turn into accents, so typing the code is safe.
LETTERS = "BCGHKLMNPQTV3479"
PHONE = re.compile(
    rb'from="([\d.]+)",restrict,pty,command="[^"]*connector\.py" (ssh-rsa \S+) connector-android *(.*)')


def output(*args):
    try:
        p = subprocess.run(args, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return p.stdout.strip()


# Services. Connector has none of its own: the phone needs SSH and Tailscale.

def running(units):
    """The units that run now or start with the computer."""
    found = []
    for unit in units:
        enabled = output("systemctl", "is-enabled", unit)
        if enabled == "alias":  # Debian names one service twice.
            continue
        if enabled.startswith("enabled") or output("systemctl", "is-active", unit) == "active":
            found.append(unit)
    return found


def installed(units):
    return [u for u in units
            if output("systemctl", "is-enabled", u) in ("enabled", "disabled", "enabled-runtime", "indirect")]


def systemctl(*args):
    command = ["systemctl", *args]
    if os.geteuid():
        command.insert(0, "sudo")
    if subprocess.run(command).returncode:
        raise SystemExit("Nothing was changed: systemctl did not succeed.")


def stopped():
    try:
        return [u for u in json.loads(STOPPED.read_text()) if u in SSH + TAILSCALE]
    except (OSError, ValueError, TypeError):
        return []


def processes():
    """This account's processes, each with its command line."""
    for entry in PROC.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if entry.stat().st_uid == os.getuid():
                yield int(entry.name), (entry / "cmdline").read_text(errors="replace")
        except OSError:
            continue


def program(command):
    """Android keeps a command line as it was started, so its first word names the program."""
    return command.partition("\0")[0].rpartition("/")[2]


def connections():
    """Processes of open SSH connections to this account, apart from the one this command runs in."""
    mine, pid = set(), os.getpid()
    while pid > 1:
        mine.add(pid)
        try:
            pid = int((PROC / f"{pid}/stat").read_text().rpartition(")")[2].split()[1])
        except (OSError, ValueError, IndexError):
            break
    title = re.compile(r"sshd(-session)?: " + re.escape(getpass.getuser()) + r"(@|\s|\0|$)")
    return [pid for pid, command in processes() if pid not in mine
            and (program(command) == "sshd-session" if TERMUX else title.match(command))]


def disconnect():
    open_now = connections()
    for pid in open_now:
        try:
            os.kill(pid, 15)
        except OSError:
            pass
    return len(open_now)


def off(args):
    if TERMUX:
        if args.all:
            raise SystemExit("Turn off Tailscale from its Android app.")
        # Written first, so that a boot script which restarts SSH sees it.
        STOPPED.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        STOPPED.write_text("[]")
        # Android has no services: every SSH server of this account ends, whoever started it.
        # That includes the one this command may have come through.
        for pid, command in list(processes()):
            if program(command) == "sshd":
                try:
                    os.kill(pid, 15)
                except OSError:
                    pass
        TERMUX_PID.unlink(missing_ok=True)
        closed = disconnect()
        print("Off. No phone can connect until you run, on this phone: connector on")
        if closed:
            print(f"Closed {closed} SSH connection process{'es' * (closed > 1)}.")
        return
    units = running(SSH + (TAILSCALE if args.all else []))
    if units:
        before = stopped()
        systemctl("disable", "--now", *units)
        STOPPED.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        STOPPED.write_text(json.dumps(before + [u for u in units if u not in before]))
    closed = disconnect()
    print("Off. No phone can connect, also after a restart, until you run: connector on")
    if closed:
        print(f"Closed {closed} open SSH connection{'s' * (closed > 1)}.")
    if not args.all and running(TAILSCALE):
        print("Tailscale still runs. To stop it as well: connector off --all")
    count = len(output("tmux", "list-sessions").splitlines())
    if count:
        print(f"Your {count} tmux session{'s' * (count > 1)} on this computer keep running.")


def on(args):
    if TERMUX:
        ip = args.ip or address()
        if not tailnet(ip):
            raise SystemExit("Open Tailscale and run connector on --ip with its IPv4 address.")
        if TERMUX_PID.exists() and address() != ip:
            raise SystemExit("Run connector off before changing the Termux address.")
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        STOPPED.unlink(missing_ok=True)
        if not ssh_ready(ip, 8022):
            subprocess.run(["ssh-keygen", "-A"], check=True)
            subprocess.run(["sshd", "-p", "8022", "-o", f"ListenAddress={ip}",
                            "-o", f"PidFile={TERMUX_PID}", "-o", "PasswordAuthentication=no",
                            "-o", "KbdInteractiveAuthentication=no"], check=True)
        TERMUX_HOST.write_text(ip + "\n")
        status(args)
        return
    units = stopped() or installed(["sshd.service", "ssh.service"])[:1]
    units += [u for u in installed(TAILSCALE) if u not in units]
    if not units:
        raise SystemExit("Install an SSH server and Tailscale first.")
    systemctl("enable", "--now", *units)
    STOPPED.unlink(missing_ok=True)
    status(args)


def checks():
    """What a phone needs, line by line."""
    tailnet = address()
    ssh = ssh_ready(tailnet, 8022) if TERMUX else running(SSH)
    yield "SSH        " + ("on" if ssh else "off   → connector on")
    yield "Tailscale  " + (tailnet or "off or signed out   → connector on, then: sudo tailscale up")
    if not shutil.which("tmux"):
        yield "tmux       not installed   → install it with your package manager"


def status(_):
    for line in checks():
        print(line)
    paired = [f"{name} ({ip})" for ip, _, name in phones()]
    print("Phones     " + (", ".join(paired) or "none   → connector pair"))


# Who may log in

def lines():
    if AUTH.is_symlink():
        raise SystemExit(f"{AUTH} is a link. Connector does not edit it.")
    return AUTH.read_bytes().splitlines(keepends=True) if AUTH.exists() else []


def phones():
    found = (PHONE.fullmatch(line.strip()) for line in lines())
    return [(m[1].decode(), m[2], m[3].decode("utf-8", "replace") or "phone") for m in found if m]


def save(kept):
    AUTH.parent.mkdir(mode=0o700, exist_ok=True)
    draft = AUTH.with_name("authorized_keys.connector")
    draft.unlink(missing_ok=True)
    mode = AUTH.stat().st_mode & 0o777 if AUTH.exists() else 0o600
    with os.fdopen(os.open(draft, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
        f.write(b"".join(kept))
    draft.chmod(mode)
    draft.replace(AUTH)


def answering():
    """The command that answers the phone, and the only one its key can start."""
    python = "/usr/bin/python3" if os.path.exists("/usr/bin/python3") else sys.executable
    return f"{python} -I {HELPER}"


def allow(key, ip, name):
    """Lets one key in, from one Tailscale address, and only to run the helper."""
    kept = []
    for line in lines():
        m = PHONE.fullmatch(line.strip())
        if m and m[2] == key:
            continue  # The same phone, paired before.
        if not m and key in line:
            raise SystemExit(f"{AUTH} has another rule for this key. Remove it first.")
        kept.append(line)
    if kept and not kept[-1].endswith(b"\n"):
        kept[-1] += b"\n"
    name = re.sub(r"[^\w .-]", "", name)[:40].strip() or "phone"
    kept.append(f'from="{ip}",restrict,pty,command="{answering()}" '.encode()
                + key + f" connector-android {name}\n".encode())
    save(kept)


def unpair(args):
    paired = phones()
    if not paired:
        print("No phone is paired.")
        return
    chosen = args.phone
    if chosen is None:
        for i, (ip, _, name) in enumerate(paired, 1):
            print(f"{i}. {name} ({ip})")
        answer = input("Remove which phone? Number, or Enter to cancel: ").strip()
        if not answer.isdigit() or not 1 <= int(answer) <= len(paired):
            print("Nothing was changed.")
            return
        gone = [paired[int(answer) - 1]]
    else:
        gone = [p for p in paired if chosen in (p[0], p[2])]
        if not gone:
            raise SystemExit("No paired phone has that name or address.")
    keys = [key for _, key, _ in gone]
    save([line for line in lines()
          if not ((m := PHONE.fullmatch(line.strip())) and m[2] in keys)])
    disconnect()
    print("Removed " + ", ".join(name for _, _, name in gone) + " and closed the open SSH connections.")


# Pairing

def tailnet(ip):
    try:
        return ipaddress.ip_address(ip) in TAILNET
    except ValueError:
        return False


def address():
    if TERMUX:
        try:
            ip = TERMUX_HOST.read_text().strip()
        except FileNotFoundError:
            return ""
    else:
        ip = output("tailscale", "ip", "-4").split("\n")[0]
    return ip if tailnet(ip) else ""


def ssh_ready(ip, port):
    if not ip:
        return False
    try:
        socket.create_connection((ip, port), 3).close()
        return True
    except OSError:
        return False


def device(ip):
    try:
        peers = json.loads(output("tailscale", "status", "--json"))["Peer"].values()
        return next(p["HostName"] for p in peers if ip in (p.get("TailscaleIPs") or []))
    except (ValueError, KeyError, AttributeError, StopIteration):
        return "phone"


def seal(secret, *parts):
    return hmac.new(secret.encode(), "\n".join(parts).encode(), hashlib.sha256).hexdigest()


def receive(server, secret, host, approve, network=TAILNET):
    """Waits for the phone that knows the secret. Both sides prove it before anything is stored."""
    deadline = time.monotonic() + MINUTES * 60
    wrong = 0
    while wrong < 5:
        server.settimeout(max(0.01, deadline - time.monotonic()))
        conn, (ip, _) = server.accept()
        with conn:
            conn.settimeout(10)
            reply = lambda **answer: conn.sendall(json.dumps(answer).encode() + b"\n")
            try:
                if ipaddress.ip_address(ip) not in network:
                    continue
                request = json.loads(conn.makefile("rb").readline(4096))
                key, mac = request["key"], request["mac"]
                if not re.fullmatch(r"ssh-rsa [A-Za-z0-9+/]{500,900}={0,2}", key):
                    continue
                if not hmac.compare_digest(mac, seal(secret, "phone", key)):
                    wrong += 1
                    reply(error="The code is wrong or has expired.")
                    continue
                if not approve(key.encode(), ip):
                    reply(error="The computer refused this phone.")
                    return None
                data = json.dumps(host)
                reply(host=data, mac=seal(secret, "computer", key, data))
                return ip
            except (OSError, ValueError, KeyError, TypeError):
                continue
    raise SystemExit("Too many wrong codes. Run connector pair again.")


def prepared():
    """Stops when something is missing that a phone would need."""
    if not HELPER.is_file():
        raise SystemExit("The helper is missing. Run install.sh again.")
    if not re.fullmatch(r"/[\w./-]+", str(HELPER)):
        raise SystemExit("The path of your home folder has characters that SSH rules cannot hold.")
    if not shutil.which("tmux"):
        raise SystemExit("Install tmux first.")


def about():
    """Which computer this is, for the phone that pairs with it."""
    return dict(user=getpass.getuser(), home=str(Path.home()), platform="termux" if TERMUX else "linux")


def host_key(port):
    """What the phone will know this computer by."""
    if not HOST_KEY.exists():
        raise SystemExit("SSH has no ECDSA host key. Create it with: sudo ssh-keygen -A")
    return " ".join(HOST_KEY.read_text().split()[:2])


def door(ip):
    """Where the phone knocks. Only reachable through Tailscale."""
    return socket.create_server((ip, 0))


def pair(args):
    prepared()
    ip = address()
    if not ip:
        raise SystemExit("Tailscale is off or signed out. Run: connector on, then: sudo tailscale up")
    if not ssh_ready(ip, args.port):
        raise SystemExit(f"SSH does not answer on port {args.port}. Run: connector on")
    host = dict(about(), ip=ip, port=args.port, host=socket.gethostname(),
                key=host_key(args.port))
    secret = "".join(secrets.choice(LETTERS) for _ in range(16))

    def approve(key, phone):
        name = device(phone)
        print(f"\n{name} ({phone}) wants to use the terminals of this computer.")
        if input("Allow it? [y/N] ").strip().lower() not in ("y", "yes"):
            return False
        # From here on the phone can log in, so its answer may already be used.
        allow(key, phone, name)
        return True

    with door(ip) as server:
        code = f"{ip}:{server.getsockname()[1]}/" + "-".join(re.findall("....", secret))
        print("\nOpen Connector and scan or type this code:\n")
        print(draw(qr(("connector:" + code).encode())))
        print(f"\nOr type it:  {code}\n")
        print(f"The code works once, for {MINUTES} minutes. Ctrl+C stops.")
        try:
            phone = receive(server, secret, host, approve)
        except TimeoutError:
            raise SystemExit("The code has expired. Run connector pair again.") from None
    print("Paired. You can use the phone now." if phone else "Refused. Nothing was changed.")


# QR codes, versions 1 to 5 at the lowest error correction: one block, up to 106 bytes.

def qr(data):
    version = next(v for v, size in enumerate((17, 32, 53, 78, 106), 1) if len(data) <= size)
    words, checks = ((19, 7), (34, 10), (55, 15), (80, 20), (108, 26))[version - 1]
    bits = f"0100{len(data):08b}" + "".join(f"{b:08b}" for b in data) + "0000"
    bits += "0" * (-len(bits) % 8)
    body = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    body += [(0xEC, 0x11)[i % 2] for i in range(words - len(body))]

    # Reed-Solomon over GF(256)
    power = [1]
    for _ in range(254):
        power.append(power[-1] << 1 ^ (0x11D if power[-1] & 0x80 else 0))
    log = {v: i for i, v in enumerate(power)}
    times = lambda a, b: power[(log[a] + log[b]) % 255] if a and b else 0
    divisor = [1]
    for i in range(checks):
        divisor = [a ^ times(b, power[i]) for a, b in zip(divisor + [0], [0] + divisor)]
    rest = body + [0] * checks
    for i in range(words):
        lead = rest[i]
        for j, d in enumerate(divisor):
            rest[i + j] ^= times(d, lead)
    stream = "".join(f"{b:08b}" for b in body + rest[words:]) + "0" * 7

    size = 17 + 4 * version
    grid = [[None] * size for _ in range(size)]

    def square(row, col, radius, dark):
        for r in range(-radius, radius + 1):
            for c in range(-radius, radius + 1):
                if 0 <= row + r < size and 0 <= col + c < size:
                    grid[row + r][col + c] = max(abs(r), abs(c)) in dark
    for row, col in (3, 3), (3, size - 4), (size - 4, 3):
        square(row, col, 4, (0, 1, 3))
    if version > 1:
        square(size - 7, size - 7, 2, (0, 2))
    for i in range(8, size - 8):
        grid[6][i] = grid[i][6] = i % 2 == 0
    # Format: lowest correction, mask 0.
    form = 0b111011111000100
    for i in range(15):
        bit = bool(form >> i & 1)
        grid[i if i < 6 else i + 1 if i < 8 else size - 15 + i][8] = bit
        grid[8][size - 1 - i if i < 8 else 7 if i == 8 else 14 - i] = bit
    grid[size - 8][8] = True
    place = iter(stream)
    up = True
    for right in range(size - 1, 0, -2):
        right -= right <= 6
        for step in range(size):
            row = size - 1 - step if up else step
            for col in (right, right - 1):
                if grid[row][col] is None:
                    grid[row][col] = (next(place) == "1") ^ ((row + col) % 2 == 0)
        up = not up
    return grid


def draw(grid):
    """Two rows per line of text, black on white whatever the colours of the terminal."""
    blank = [False] * (len(grid) + 8)
    rows = [blank] * 4 + [[False] * 4 + r + [False] * 4 for r in grid] + [blank] * 4
    rows += [blank] * (len(rows) % 2)
    return "\n".join(
        "\x1b[38;2;0;0;0;48;2;255;255;255m"
        + "".join(" ▀▄█"[a + 2 * b] for a, b in zip(rows[i], rows[i + 1])) + "\x1b[0m"
        for i in range(0, len(rows), 2))


def more(add):
    """Commands that only some systems need."""


if os.name == "nt":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from windows_manage import *  # noqa: F403 Its names take the place of the same ones above.


def main():
    parser = argparse.ArgumentParser(prog="connector", description=__doc__.partition("\n")[0].partition(": ")[2])
    commands = parser.add_subparsers(metavar="command")
    add = lambda run, text: (p := commands.add_parser(run.__name__, help=text, description=text),
                             p.set_defaults(run=run))[0]
    add(pair, "show a code for a Connector client").add_argument(
        "--port", type=int, default=8022 if TERMUX else 22, help="the port of your SSH server")
    add(unpair, "remove a phone").add_argument("phone", nargs="?", help="its name or Tailscale address")
    add(status, "show what is on and which phones are paired")
    add(off, "stop SSH, so that nothing waits for phones in the background").add_argument(
        "--all", action="store_true", help="stop Tailscale too")
    start = add(on, "start SSH and Tailscale again")
    if TERMUX:
        start.add_argument("--ip", help="the IPv4 address shown by the Tailscale Android app")
    more(add)
    args = parser.parse_args()
    sys.stdout.reconfigure(line_buffering=True)  # Show the code at once, also through a pipe.
    if not hasattr(args, "run"):
        parser.print_help()
        return
    try:
        args.run(args)
    except (KeyboardInterrupt, EOFError):
        raise SystemExit("\nStopped.") from None


if __name__ == "__main__":
    main()
