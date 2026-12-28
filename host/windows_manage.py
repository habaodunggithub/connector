"""What the `connector` command does in its own way on Windows. manage.py takes these in place of its own."""
import ctypes
import getpass
import hashlib
import io
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import zipfile
from ctypes import wintypes
from pathlib import Path

import windows

__all__ = ["HELPER", "AUTH", "about", "address", "answering", "checks", "device", "disconnect", "door", "host_key", "more", "off", "on", "lines", "prepared",
           "save"]

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local") / "Connector"
HELPER = HERE / "connector.py"
AUTH = Path(windows.rules_file())
SHARED = AUTH.name == "administrators_authorized_keys"
# One version that is known to work, so that a new one cannot change the terminals overnight.
PSMUX = "3.4.0"
PSMUX_FILES = {
    "AMD64": ("x64", "a66b6be7c13c6fa0dc3660a267b9e34eaa91a4eb7f07fbd55a0468018bd0f721"),
    "ARM64": ("arm64", "b123398e3b37408032bc268b4da6e7a6eab5b56461e0c3414914513a57a7a5cf"),
}
RULE = "Connector"
DOORS = range(52022, 52032)  # The firewall has to know where phones knock to pair.


def output(*args, seconds=15):
    try:
        p = subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=seconds)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return p.stdout.strip()


def powershell(script, **options):
    program = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), r"System32\WindowsPowerShell\v1.0\powershell.exe")
    return subprocess.run([program, "-NoProfile", "-NonInteractive", "-Command", script], **options)


def raised():
    return bool(ctypes.windll.shell32.IsUserAnAdmin())


def need_rights(command):
    if not raised():
        raise SystemExit(f"Windows asks for an administrator here. Open Terminal with Run as administrator, then: {command}")


# Services

def service(name):
    """running, stopped, or nothing when it is not installed."""
    said = re.search(r"STATE\s*:\s*(\d)", output("sc.exe", "query", name))
    return "" if not said else "running" if said[1] == "4" else "stopped"


def listens():
    """Whether SSH answers. Not every account may ask Windows about its services."""
    try:
        socket.create_connection(("127.0.0.1", 22), 2).close()
        return True
    except OSError:
        return False


def let_in():
    """Whether the firewall has the rule of Connector."""
    return RULE in output("netsh", "advfirewall", "firewall", "show", "rule", f"name={RULE}")


def on(args):
    if not listens() or not let_in():
        need_rights("connector on")
        if not service("sshd"):
            print("Installing the SSH server of Windows. This takes a few minutes.")
            # It comes with a rule that lets in every network. Connector has its own, narrower one below.
            powershell("Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null; "
                       "Disable-NetFirewallRule -Name OpenSSH-Server-In-TCP -ErrorAction SilentlyContinue")
        # Only what comes through Tailscale is let in by this rule, whatever kind of network Windows takes it for.
        done = powershell("$ErrorActionPreference = 'Stop'; Set-Service sshd -StartupType Automatic; Start-Service sshd; "
                          f"if (-not (Get-NetFirewallRule -Name {RULE} -ErrorAction SilentlyContinue)) {{ New-NetFirewallRule "
                          f"-Name {RULE} -DisplayName {RULE} -Direction Inbound -Protocol TCP -LocalPort 22,{DOORS[0]}-{DOORS[-1]} -Action Allow "
                          "-Profile Any -RemoteAddress 100.64.0.0/10 | Out-Null }")
        if done.returncode:
            raise SystemExit("The SSH server could not be started.")
    if service("Tailscale") == "stopped":
        need_rights("connector on")
        powershell("Set-Service Tailscale -StartupType Automatic; Start-Service Tailscale")
    for line in checks():
        print(line)


def off(args):
    names = [n for n in ["sshd", *(["Tailscale"] if args.all else [])] if service(n) == "running"]
    if names:
        need_rights("connector off")
        listed = ", ".join(names)
        if powershell(f"$ErrorActionPreference = 'Stop'; Set-Service {names[0]} -StartupType Manual; Stop-Service {listed}"
                      + ("; Set-Service Tailscale -StartupType Manual" if "Tailscale" in names else "")).returncode:
            raise SystemExit("Nothing was changed: the service did not stop.")
    elif listens():  # A standard account may not ask about the service.
        need_rights("connector off")
    disconnect(everyone=True)
    print("Off. No phone can connect, also after a restart, until you run: connector on")
    if not args.all and service("Tailscale") == "running":
        print("Tailscale still runs. To stop it as well: connector off --all")


def checks():
    yield "SSH        " + ("on" if listens() else "off   → connector on")
    yield "Tailscale  " + (address() or "off or signed out   → open Tailscale and sign in")
    if not os.path.isfile(windows.TMUX[0]):
        yield "psmux      missing   → run install.cmd again"


def address():
    ip = output(windows.TAILSCALE, "ip", "-4").split("\n")[0].strip()
    return ip if re.fullmatch(r"100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+", ip) else ""


def device(ip):
    try:
        peers = json.loads(output(windows.TAILSCALE, "status", "--json"))["Peer"].values()
        return next(p["HostName"] for p in peers if ip in (p.get("TailscaleIPs") or []))
    except (ValueError, KeyError, AttributeError, StopIteration):
        return "phone"


class Process(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("usage", wintypes.DWORD), ("pid", wintypes.DWORD), ("heap", ctypes.c_size_t),
                ("module", wintypes.DWORD), ("threads", wintypes.DWORD), ("parent", wintypes.DWORD), ("priority", wintypes.LONG),
                ("flags", wintypes.DWORD), ("name", wintypes.WCHAR * 260)]


def processes():
    """The parent and the program of every process. WMI does not answer a standard account that came through SSH."""
    kernel = windows.kernel
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    for call in (kernel.Process32FirstW, kernel.Process32NextW):
        call.argtypes = [wintypes.HANDLE, ctypes.POINTER(Process)]
    snapshot = kernel.CreateToolhelp32Snapshot(2, 0)
    entry, found = Process(size=ctypes.sizeof(Process)), {}
    try:
        more = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
        while more:
            found[entry.pid] = entry.parent, entry.name.lower()
            more = kernel.Process32NextW(snapshot, ctypes.byref(entry))
    finally:
        kernel.CloseHandle(wintypes.HANDLE(snapshot))
    return found


def look(pid):
    """Opens a process to end it and to ask about it. Tells when it started and whose it is, or nothing if that is not allowed."""
    kernel = windows.kernel
    kernel.OpenProcess.restype = wintypes.HANDLE
    process = wintypes.HANDLE(kernel.OpenProcess(0x1001, False, pid))
    if not process:
        return None
    times = [ctypes.c_ulonglong() for _ in range(4)]
    kernel.GetProcessTimes(process, *map(ctypes.byref, times))
    try:
        return process, times[0].value, windows.account_number(process)
    except OSError:
        kernel.CloseHandle(process)
        return None


def disconnect(everyone=False):
    """Ends the SSH connections of this account, but not the one this command runs in. An administrator can end those of all."""
    if everyone:  # An administrator may look at the processes of others, but has to say so.
        ctypes.windll.ntdll.RtlAdjustPrivilege(20, True, False, ctypes.byref(ctypes.c_ubyte()))
    known, me = processes(), windows.account_number()
    mine, pid = set(), os.getpid()
    while pid in known and pid not in mine:
        mine.add(pid)
        pid = known[pid][0]
    # Each connection has one sshd that runs as the person who logged in. What it started holds the connection open, too.
    seen = {pid: found for pid in known if pid not in mine and (found := look(pid))}
    ends = [pid for pid, (_, _, owner) in seen.items()
            if known[pid][1] in ("sshd.exe", "sshd-session.exe") and (everyone or owner == me)]
    count = len(ends)
    for parent in ends:  # Grows while it is read.
        # Windows uses numbers again. A child that is older than its parent is a stranger, perhaps somebody's terminals.
        ends += [pid for pid, (_, born, _) in seen.items() if known[pid][0] == parent and pid not in ends and born >= seen[parent][1]]
    for pid in ends:
        windows.kernel.TerminateProcess(seen[pid][0], 1)
    for process, _, _ in seen.values():
        windows.kernel.CloseHandle(process)
    return count


# Who may log in

def lines():
    try:
        return AUTH.read_bytes().splitlines(keepends=True) if AUTH.exists() else []
    except PermissionError:
        raise SystemExit("Only an administrator can see the phones of this account. Open Terminal with Run as administrator.") from None


def save(kept):
    AUTH.parent.mkdir(exist_ok=True)
    draft = AUTH.with_name(AUTH.name + ".connector")
    try:
        draft.unlink(missing_ok=True)
        draft.write_bytes(b"".join(kept))
        if SHARED:  # sshd ignores this file when anybody else may read it.
            subprocess.run(["icacls", str(draft), "/inheritance:r", "/grant", "*S-1-5-32-544:F", "/grant", "*S-1-5-18:F"],
                           check=True, capture_output=True)
        draft.replace(AUTH)
    except PermissionError:
        raise SystemExit("Windows asks for an administrator here. Open Terminal with Run as administrator and try again.") from None


def plain(path):
    """A path without spaces or accents, because the shell of sshd may be cmd or PowerShell, which quote differently."""
    path = str(path)
    if not re.fullmatch(r"[A-Za-z]:[\w.\\~-]+", path, re.A):
        short = ctypes.create_unicode_buffer(1024)
        ctypes.windll.kernel32.GetShortPathNameW(path, short, 1024)
        path = short.value
    if not re.fullmatch(r"[A-Za-z]:[\w.\\~-]+", path, re.A):
        raise SystemExit(f"The path of {path or 'Connector'} has characters that SSH rules cannot hold.")
    return path


def answering():
    # A short name would shorten the file too, and the rule is known by it.
    return f"{plain(sys.executable)} -I {plain(HELPER.parent)}\\{HELPER.name}"


def prepared():
    if not os.path.isfile(windows.TMUX[0]):
        raise SystemExit("psmux is missing. Run install.cmd again.")
    answering()
    if not let_in():
        raise SystemExit("The firewall does not let phones in yet. In a Terminal opened with Run as administrator, run: connector on")
    if SHARED:
        need_rights("connector pair")
        print("This account is an administrator, so a paired phone can change everything on this computer.\n"
              "With an account that is not one, it can change only what belongs to that account.")


def about():
    user, domain = getpass.getuser(), output("whoami").partition("\\")[0]
    if domain and domain.lower() != socket.gethostname().lower():  # An account of a company network
        user = domain + "\\" + user
    return dict(user=user, home=windows.wire(str(Path.home())), platform="windows")


def door(ip):
    for port in DOORS:
        try:
            # Without this another program could listen at the same place, and hear the phone instead.
            server = socket.socket()
            server.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            server.bind((ip, port))
            server.listen()
            return server
        except OSError:
            server.close()
    raise SystemExit("All ports for pairing are taken. Try again in a minute.")


def host_key(port):
    # Only an administrator may read its file, so the server on this computer is asked.
    said = re.search(r"ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+", output(
        windows.tool("ssh-keyscan.exe", os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), r"System32\OpenSSH\ssh-keyscan.exe")),
        "-T", "5", "-p", str(port), "-t", "ecdsa", "127.0.0.1"))
    if not said:
        raise SystemExit("SSH did not tell its ECDSA host key. Run: connector on")
    return said[0]


# Installing

def install(_):
    """Puts Connector on this computer, for this account only. Run it again to update."""
    if sys.version_info < (3, 12) or "WindowsApps" in sys.executable:
        raise SystemExit("Install Python 3.12 or newer from python.org first. The one from the Microsoft Store does not work with SSH.")
    HOME.mkdir(parents=True, exist_ok=True)
    for name in ("connector.py", "manage.py", "windows.py", "windows_machine.py", "windows_manage.py"):
        if HERE != HOME:
            shutil.copyfile(HERE / name, HOME / name)
    (HOME / "connector.cmd").write_text(f'@"{sys.executable}" -I "%~dp0manage.py" %*\n', "mbcs")
    note = HOME / "psmux.version"
    if not (HOME / "psmux.exe").is_file() or not note.is_file() or note.read_text() != PSMUX:
        kind, expected = PSMUX_FILES.get(platform.machine(), ("", ""))
        if not kind:
            raise SystemExit("There is no psmux for this processor.")
        near = HERE / f"psmux-v{PSMUX}-windows-{kind}.zip"
        if near.is_file():
            data = near.read_bytes()
        else:
            print(f"Getting psmux {PSMUX}, which keeps the terminals.")
            # Not with Python: a new Windows gets the certificates it trusts only when one of its own programs asks for them.
            got = subprocess.run([os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), r"System32\curl.exe"), "-fsSL", "--max-time", "120",
                                  f"https://github.com/psmux/psmux/releases/download/v{PSMUX}/{near.name}"], stdout=subprocess.PIPE)
            if got.returncode:
                raise SystemExit("psmux could not be downloaded. Check the network, then run install.cmd again.")
            data = got.stdout
        if hashlib.sha256(data).hexdigest() != expected:
            raise SystemExit("psmux did not arrive as it was published. Run install.cmd again.")
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for name in ("psmux.exe", "LICENSE"):
                target = HOME / ("psmux.LICENSE" if name == "LICENSE" else name)
                if target.exists():  # A program that runs cannot be replaced, but it can be renamed.
                    old = target.with_name(target.name + ".old")
                    try:
                        old.unlink(missing_ok=True)
                        target.rename(old)
                    except OSError:
                        raise SystemExit("End the sessions on this computer first, then run install.cmd again.") from None
                target.write_bytes(z.read(name))
        note.write_text(PSMUX)
    print(f"Installed in {HOME}.\n\nNext:\n  1. In a Terminal opened with Run as administrator:  \"{HOME}\\connector.cmd\" on"
          f"\n  2. To pair a phone:                                  \"{HOME}\\connector.cmd\" pair")


def more(add):
    add(install, "put Connector on this computer, or update it")


for stream in (sys.stdout, sys.stderr):
    if stream:
        stream.reconfigure(encoding="utf-8", errors="replace")
os.system("")  # Lets an old console show the colours of the QR code.
