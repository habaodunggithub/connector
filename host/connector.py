#!/usr/bin/env python3
"""Small SSH forced command. No HTTP service or inbound port besides sshd.

Messages are in English; the app translates the ones it knows (ui/vi.js)."""
import base64
import glob
import json
import mimetypes
import os
import re
import shlex
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import zlib
from concurrent.futures import ThreadPoolExecutor

# -u: sshd may start this without a UTF-8 locale, and tmux would then replace tabs and accents.
TMUX = [shutil.which("tmux") or "/usr/bin/tmux", "-u"]
TAILSCALE = shutil.which("tailscale") or "/usr/bin/tailscale"
FMT = "\t".join("#{" + k + "}" for k in (
    "pid", "start_time", "session_id", "session_created", "session_attached",
    "session_activity", "window_id", "window_index", "window_active", "pane_id",
    "pane_index", "pane_active", "window_activity", "window_bell_flag", "@connector-bell",
    "pane_dead", "pane_dead_status", "alternate_on", "mouse_any_flag", "pane_width",
    "q:session_name", "q:window_name", "q:pane_current_command", "q:pane_current_path",
))
LAST = FMT.count("\t")
# tmux drops a bell when its window is open on some screen, even if nobody sits there. This hook
# notes the time of every bell in an option of the window. It lasts as long as the tmux server.
BELL = ("set-hook", "-g", "alert-bell[77]", "set-option -wF @connector-bell '#{window_activity}'")


def run(*args):
    try:
        return subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=6)
    except FileNotFoundError:
        raise ValueError(f"{os.path.basename(args[0])} is not installed on the computer.") from None


def tmux(*args):
    p = run(*TMUX, *args)
    if p.returncode:
        msg = p.stderr.strip()
        if "duplicate session" in msg:
            raise ValueError("A session with this name already exists.")
        raise ValueError(msg[:200] or "tmux could not do that.")
    return p.stdout.strip()


def unquote(value):
    return re.sub(r"\\(.)", r"\1", value, flags=re.S)


def waiting(activity, flag, mark):
    """A bell nobody has answered: no new output came after it, or tmux still flags it as unseen."""
    if mark == "0":  # Seen or answered from the phone.
        return False
    # A program may draw a little more right after it rings.
    return flag == "1" or bool(mark) and int(activity) <= int(mark) + 2


def sessions():
    p = run(*TMUX, "list-panes", "-a", "-F", FMT)
    if p.returncode:
        if any(s in p.stderr for s in ("no server running", "No such file", "no sessions")):
            return []
        raise ValueError(p.stderr.strip()[:200])
    rows = []
    for line in p.stdout.removesuffix("\n").split("\n"):
        fields = line.split("\t", LAST)
        if len(fields) > LAST:
            rows.append(fields)
        elif rows:  # The folder comes last, and its name may hold tabs and line breaks.
            rows[-1][LAST] += "\n" + line
        else:
            raise ValueError("The list of tmux sessions could not be read.")
    result = {}
    for fields in rows:
        (pid, start, sid, created, count, activity, wid, wi, wa, pane, pi, pa,
         output, flag, mark, dead, code, alternate, mouse, width, name, win, cmd, cwd) = fields
        session = result.setdefault(sid, dict(
            id=sid, token=f"{pid}/{start}/{sid}/{created}", name=unquote(name),
            clients=int(count), activity=int(activity), created=int(created), windows={}))
        window = session["windows"].setdefault(wid, dict(
            id=wid, index=int(wi), name=unquote(win), active=wa == "1",
            waiting=waiting(output, flag, mark), panes=[]))
        window["panes"].append(dict(id=pane, index=int(pi), active=pa == "1", cmd=unquote(cmd), cwd=unquote(cwd),
                                    dead=dead == "1", code=int(code) if code else None,
                                    program="1" in (alternate, mouse),  # It scrolls itself.
                                    width=int(width)))
    for session in result.values():
        session["windows"] = list(session["windows"].values())
    return sorted(result.values(), key=lambda s: -s["activity"])


def network():
    ip = os.environ.get("SSH_CONNECTION", "").split(" ")[0]
    try:
        status = json.loads(run(TAILSCALE, "status", "--json").stdout)
        me = status["Self"]
        peers = []
        for item in (status.get("Peer") or {}).values():
            ips = item.get("TailscaleIPs") or [""]
            peers.append(dict(name=item["HostName"], ip=ips[0], os=item.get("OS"),
                              current=ip in ips, online=item.get("Online", False),
                              active=item.get("Active", False),
                              direct=bool(item.get("CurAddr")), relay=item.get("Relay", ""),
                              tx=item.get("TxBytes", 0), rx=item.get("RxBytes", 0)))
        return dict(state=status["BackendState"], host=me["HostName"],
                    ip=me["TailscaleIPs"][0], peers=peers, health=status.get("Health") or [])
    except (OSError, KeyError, IndexError, ValueError, subprocess.TimeoutExpired):
        return dict(state="Unknown", host=socket.gethostname(), peers=[],
                    health=["The computer could not read its Tailscale status."])


def system():
    """Glanceable health of this machine. Anything unreadable is simply left out."""
    info = dict(now=int(time.time()))  # The phone's clock may differ.
    try:
        cpus = os.cpu_count() or 1
        info["load"] = [round(100 * v / cpus) for v in os.getloadavg()]
    except OSError:
        pass
    try:
        with open("/proc/meminfo") as f:
            mem = {k: int(v.split()[0]) for k, v in (line.split(":", 1) for line in f)}
        info["memory"] = round(100 - 100 * mem["MemAvailable"] / mem["MemTotal"])
    except (OSError, KeyError, ValueError, IndexError):
        pass
    try:
        disk = shutil.disk_usage(os.path.expanduser("~"))
        info["disk"] = round(100 * disk.used / (disk.used + disk.free))
    except (OSError, ZeroDivisionError):
        pass
    for path in sorted(glob.glob("/sys/class/power_supply/BAT*")):
        try:
            with open(path + "/capacity") as level, open(path + "/status") as state:
                info.update(battery=int(level.read()), charging=state.read().strip() != "Discharging")
            break
        except (OSError, ValueError):
            continue
    return info


def capture(target, *options):
    """Text on the screen of a pane, for reading and copying on the phone."""
    p = run(*TMUX, "capture-pane", "-p", *options, "-t", target)
    if p.returncode:
        raise ValueError(p.stderr.strip()[:200] or "The pane could not be read.")
    return "\n".join(line.rstrip() for line in p.stdout.splitlines()).strip("\n")[-120000:]


def leave_copy_mode(pane, mode):
    if mode == "copy-mode":
        tmux("send-keys", "-X", "-t", pane, "cancel")


def seen(target):
    tmux("set-option", "-w", "-t", target, "@connector-bell", "0")


PANE = ("pane_id", "pane_left", "pane_top", "pane_width", "pane_height", "pane_active",
        "window_zoomed_flag", "alternate_on", "mouse_any_flag", "pane_in_mode", "status", "status-position",
        "pane_current_command")


def history(sid, req):
    """The pane under the finger with its colours and past output, to scroll on the phone itself.

    Programs that draw their own screen or read the mouse have to scroll themselves."""
    col, row = req.get("col"), req.get("row")
    if type(col) is not int or type(row) is not int:
        raise ValueError("Invalid position.")
    panes = [dict(zip(PANE, line.split("\t"))) for line in
             tmux("list-panes", "-t", sid + ":", "-F", "\t".join("#{" + k + "}" for k in PANE)).splitlines()]
    lines = panes[0]["status"]  # off, on, or 2 to 5 lines
    offset = 0 if panes[0]["status-position"] != "top" or lines == "off" else int(lines) if lines.isdigit() else 1
    for pane in panes:
        for key in PANE[1:10]:
            pane[key] = int(pane[key] or 0)
    chosen = next(p for p in panes if p["pane_active"])
    if not chosen["window_zoomed_flag"]:
        chosen = next((p for p in panes
                       if p["pane_left"] <= col < p["pane_left"] + p["pane_width"]
                       and p["pane_top"] <= row - offset < p["pane_top"] + p["pane_height"]), chosen)
    place = dict(left=chosen["pane_left"], top=chosen["pane_top"] + offset,
                 width=chosen["pane_width"], height=chosen["pane_height"])
    if chosen["alternate_on"] or chosen["mouse_any_flag"]:
        return dict(program=True, id=chosen["pane_id"], cmd=chosen["pane_current_command"], **place)
    p = run(*TMUX, "capture-pane", "-p", "-e", "-N", "-S", "-3000", "-t", chosen["pane_id"])
    if p.returncode:
        raise ValueError(p.stderr.strip()[:200] or "The pane could not be read.")
    return dict(program=False, mode=bool(chosen["pane_in_mode"]), **place,
                data=base64.b64encode(zlib.compress(p.stdout.encode(), 6)).decode())


def absolute(raw):
    if raw == "~" or (isinstance(raw, str) and raw.startswith("~/")):
        raw = os.path.expanduser(raw)
    if not isinstance(raw, str) or not os.path.isabs(raw) or "\x00" in raw:
        raise ValueError("Start the path with / or ~/.")
    return raw


def read_file(req):
    """First 64 KB of a regular text file. Pipes and devices would block, so they are refused."""
    try:
        fd = os.open(absolute(req.get("path")), os.O_RDONLY | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("Only regular files can be shown.")
            data = f.read(65536)
    except PermissionError:
        raise ValueError("You may not read this file.") from None
    except OSError:
        raise ValueError("This file could not be opened.") from None
    if b"\0" in data:
        return dict(text=None, truncated=False)
    truncated = info.st_size > len(data)
    # The cut may fall inside a multi-byte character.
    return dict(text=data.decode("utf-8", "ignore" if truncated else "replace"), truncated=truncated)


def directory_path(raw):
    raw = absolute(raw)
    try:
        path = os.path.realpath(raw, strict=True)
        if not os.path.isdir(path):
            raise ValueError("This path is not a folder.")
        if not os.access(path, os.R_OK | os.X_OK):
            raise PermissionError
    except PermissionError:
        raise ValueError("You may not open this folder.") from None
    except (FileNotFoundError, NotADirectoryError):
        raise ValueError("This folder no longer exists. Refresh the list.") from None
    return path


def browse(req):
    path = directory_path(req.get("path", "~"))
    hidden = req.get("hidden") is True
    query = str(req.get("query", "")).casefold()
    offset = req.get("offset", 0)
    if type(offset) is not int or offset < 0:
        raise ValueError("Invalid position.")
    newest = req.get("sort") == "new"
    # Read a single level. By name, only the entries on the requested page need a stat.
    items = []
    folders = 0
    with os.scandir(path) as listing:
        for entry in listing:
            if (not hidden and entry.name.startswith(".")) or query not in entry.name.casefold():
                continue
            try:
                is_dir = entry.is_dir()
            except OSError:
                is_dir = False
            folders += is_dir
            age = 0
            if newest:
                try:
                    age = -entry.stat().st_mtime
                except OSError:
                    pass
            items.append((not is_dir, age, entry.name.casefold(), entry.name, entry))
    items.sort()
    entries = []
    for file_like, _, _, name, entry in items[offset:offset+100]:
        try:
            info = entry.stat(follow_symlinks=False)
            size, modified = info.st_size, int(info.st_mtime)
        except OSError:
            size = modified = None
        entries.append(dict(name=name, directory=not file_like, link=entry.is_symlink(),
                            size=size, modified=modified))
    return dict(path=path, entries=entries, folders=folders, files=len(items)-folders,
                offset=offset, hidden=hidden, query=req.get("query", ""), sort="new" if newest else "name")


def make_folder(req):
    parent = directory_path(req.get("path"))
    name = req.get("name")
    if not isinstance(name, str) or not name.strip() or name in (".", "..") or "/" in name or "\x00" in name:
        raise ValueError("A folder name cannot be . or .. or contain /.")
    try:
        path = os.path.join(parent, name)
        os.mkdir(path)
    except FileExistsError:
        raise ValueError("This name is already taken in the folder.") from None
    except PermissionError:
        raise ValueError("You may not create folders here.") from None
    return browse(dict(path=path, hidden=req.get("hidden"), sort=req.get("sort")))


# Files between the phone and the computer. Their bytes follow the request, or its answer.
LARGEST = 200 << 20


def inbox():
    """The folder for what the phone sends."""
    try:
        base = run("xdg-user-dir", "DOWNLOAD").stdout.strip()
    except ValueError:
        base = ""
    home = os.path.expanduser("~")
    if not os.path.isabs(base) or os.path.realpath(base) == os.path.realpath(home):
        base = os.path.join(home, "Downloads")
    path = os.path.join(base, "Connector")
    os.makedirs(path, exist_ok=True)
    return path


def put(req, source):
    """Saves a file from the phone under a new name. It never replaces another file."""
    size, name = req.get("size"), req.get("name")
    if type(size) is not int or not 0 <= size <= LARGEST:
        raise ValueError("Files can be up to 200 MB.")
    # In plain letters and without spaces the path can go into any command line as it is.
    name = unicodedata.normalize("NFKD", str(name).rsplit("/", 1)[-1].replace("đ", "d").replace("Đ", "D"))
    name = re.sub(r"[^\w.-]+", "-", name.encode("ascii", "ignore").decode()).strip(".-") or "file"
    stem, ending = os.path.splitext(name)
    stem, ending = stem[:60], ending[:12]
    draft = None
    try:
        folder = inbox()
        fd, draft = tempfile.mkstemp(prefix=".arriving-", dir=folder)
        with os.fdopen(fd, "wb") as f:
            left = size
            while left:
                data = source.read(min(left, 1 << 16))
                if not data:
                    raise ValueError("The file did not arrive in one piece. Send it again.")
                f.write(data)
                left -= len(data)
        for i in range(1, 10000):
            path = os.path.join(folder, stem + (f"-{i}" if i > 1 else "") + ending)
            try:
                os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
            except FileExistsError:
                continue
            os.replace(draft, path)
            draft = None
            return dict(saved=path, text=shlex.quote(path))
        raise OSError
    except OSError:
        raise ValueError("The file could not be saved on the computer.") from None
    finally:
        if draft:
            os.unlink(draft)


def get(req, sink):
    """One line about a file, then the file itself."""
    try:
        fd = os.open(absolute(req.get("path")), os.O_RDONLY | os.O_NONBLOCK)
    except PermissionError:
        raise ValueError("You may not read this file.") from None
    except OSError:
        raise ValueError("This file could not be opened.") from None
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Only regular files can be shown.")
        if info.st_size > LARGEST:
            raise ValueError("Files can be up to 200 MB.")
        name = os.path.basename(req["path"])
        about = dict(name=name, size=info.st_size, type=mimetypes.guess_type(name)[0] or "application/octet-stream")
        sink.write(json.dumps(dict(file=about)).encode() + b"\n")
        left = info.st_size
        while left:
            data = f.read(min(left, 1 << 16))
            if not data:
                break  # It shrank meanwhile. The phone notices.
            sink.write(data)
            left -= len(data)
        sink.flush()


# Web pages that run on this computer, such as a development server.

def listening():
    """Ports open to this computer itself, of this user or of root (containers), as {port: inodes}."""
    # 127.0.0.1, any address, and the same in IPv6, the way the kernel writes them.
    near = ("0100007F", "00000000", "0" * 32, "0" * 24 + "01000000", "0000000000000000FFFF00000100007F")
    found = {}
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            with open(table) as f:
                rows = [line.split() for line in f][1:]
        except OSError:
            continue
        for row in rows:
            address, port = row[1].split(":")
            port = int(port, 16)
            if row[3] == "0A" and address in near and int(row[7]) in (0, os.getuid()) and port >= 1024:
                found.setdefault(port, set()).add(row[9])
    return found


def answers_web(port):
    """True for a web server, False for something else, None when it did not say in time."""
    try:
        with socket.create_connection(("localhost", port), 0.5) as s:
            s.settimeout(1)
            s.sendall(b"HEAD / HTTP/1.1\r\nHost: localhost:%d\r\nConnection: close\r\n\r\n" % port)
            return s.recv(5) == b"HTTP/"
    except TimeoutError:
        return None
    except OSError:
        return False


def holders():
    """Processes of this user that hold a socket open, as {inode: pids}."""
    found = {}
    for link in glob.iglob("/proc/[0-9]*/fd/*"):
        try:
            inode = os.readlink(link)
            if inode.startswith("socket:["):
                found.setdefault(inode[8:-1], set()).add(int(link.split("/")[2]))
        except OSError:
            continue
    return found


def program(pid):
    try:
        with open(f"/proc/{pid}/comm") as f:
            return f.read().strip()
    except OSError:
        return ""


def ports():
    found = listening()
    held = holders()
    result = []
    with ThreadPoolExecutor(16) as pool:
        for (port, inodes), web in zip(sorted(found.items()), pool.map(answers_web, sorted(found))):
            if web is False:
                continue
            pids = sorted(set().union(*(held.get(i, ()) for i in inodes)))
            names = [program(pid) for pid in pids]
            item = dict(port=port, name=names[0] if names else "", folder="", pid=0)
            if pids:
                try:
                    item["folder"] = os.path.basename(os.readlink(f"/proc/{pids[0]}/cwd"))
                except OSError:
                    pass
                # systemd listens for services it has yet to start. Ending it would end the login.
                if "systemd" not in names:
                    item["pid"] = pids[0]
            # What people start themselves comes first; programs take high ports for their own use.
            result.append(((web is None, port >= 32768, port), item))
    return [item for _, item in sorted(result, key=lambda r: r[0])]


def port_number(req, lowest=1):
    port = req.get("port")
    if type(port) is not int or not lowest <= port <= 65535:
        raise ValueError("Invalid port.")
    return port


def serve(req, current):
    """Starts a web server in a tmux session of its own, where its output can be read."""
    port = port_number(req, 1024)
    path = directory_path(req.get("path"))
    command = req.get("command") or f"python3 -m http.server {port} --bind 127.0.0.1"
    if not isinstance(command, str) or len(command) > 1000 or re.search(r"[\x00-\x1f\x7f-\x9f]", command):
        raise ValueError("Type the command on one line.")
    if port in listening():
        raise ValueError("This port is already in use.")
    name = base = f"localhost {port}"
    count = 1
    while any(s["name"] == name for s in current):
        count += 1
        name = f"{base} {count}"
    # The person's own shell runs it, with the PATH they set up, and a prompt follows when it ends.
    # tmux sets SHELL. A last ; would end the tmux command.
    script = 'printf "%s\\n" "$1"; "$SHELL" -ic "$1"; exec "$SHELL"'
    sid = tmux("new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "-c", path.replace("#", "##"),
               "-e", f"PORT={port}", "sh", "-c", script, "sh",
               command[:-1] + "\\;" if command.endswith(";") else command)
    tmux("set-option", "-t", sid, "@connector-port", str(port))
    updated = sessions()
    return dict(sessions=updated, opened=next((s["token"] for s in updated if s["id"] == sid), ""))


def ancestors(pid):
    while pid > 1:
        yield pid
        try:
            with open(f"/proc/{pid}/stat") as f:
                pid = int(f.read().rpartition(")")[2].split()[1])
        except (OSError, ValueError):
            return


def stop_port(req):
    """Ends the program that listens on a port, and the session that serve() made for it."""
    port, pid = port_number(req), req.get("pid")
    def owners():
        held = holders()
        return set().union(*(held.get(i, ()) for i in listening().get(port, ())))
    pids = owners()
    # Only the program that was shown and confirmed.
    if type(pid) is not int or pid not in pids or any(program(p) == "systemd" for p in pids):
        raise ValueError("Another program uses this port now. Check it again.")
    family = set(ancestors(pid))
    panes = {}
    for line in run(*TMUX, "list-panes", "-a", "-F", "#{session_id} #{pane_pid} #{@connector-port}").stdout.splitlines():
        sid, shell, mark = (line.split(" ") + [""])[:3]
        panes.setdefault(sid, []).append((int(shell), mark))
    for sid, inside in panes.items():
        if len(inside) == 1 and inside[0][1] == str(port) and inside[0][0] in family:
            tmux("kill-session", "-t", sid)
    for p in pids:
        try:
            os.kill(p, signal.SIGTERM)
        except ProcessLookupError:
            pass
    for _ in range(30):
        if port not in listening():
            return dict(ports=ports(), sessions=sessions())
        time.sleep(0.1)
    raise ValueError("The port is still open. Stop its program in its terminal.")


def tunnel(req):
    """Joins this SSH channel to a port of this computer. The app opens one for each connection."""
    port = port_number(req)
    link = socket.create_connection(("localhost", port), 5)
    link.settimeout(None)

    def upload():
        try:
            while data := os.read(0, 1 << 16):
                link.sendall(data)
        except OSError:
            pass
        os._exit(0)  # The phone closed the connection.
    threading.Thread(target=upload, daemon=True).start()
    try:
        while data := link.recv(1 << 16):
            while data:
                data = data[os.write(1, data):]
    except OSError:
        pass
    os._exit(0)


def launch(req, current):
    path = directory_path(req.get("path"))
    # tmux -c interprets format strings, even though no shell is involved.
    literal = path.replace("#", "##")
    if "token" in req:
        session = next((s for s in current if s["token"] == req["token"]), None)
        if session is None:
            raise ValueError("The session has ended. Choose again.")
        sid = session["id"]
        tmux("new-window", "-t", sid + ":", "-c", literal)
    else:
        name = req.get("name", "").strip()
        check_name(name)
        sid = tmux("new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "-c", literal)
    updated = sessions()
    target = next((s for s in updated if s["id"] == sid), None)
    if target is None:
        raise ValueError("The new session is not in the list. Refresh it.")
    return dict(sessions=updated, opened=target["token"])


def check_name(name):
    if not re.fullmatch(r"[\w][\w -]{0,39}", name):
        raise ValueError("Use letters, digits, spaces, _ or -. Start with a letter, a digit or _.")


def handle(req):
    action = req.get("op")
    if action == "browse":
        return dict(directory=browse(req))
    if action == "mkdir":
        return dict(directory=make_folder(req))
    if action == "read":
        return dict(file=read_file(req))
    if action == "put":
        return put(req, sys.stdin.buffer)
    if action == "ports":
        return dict(ports=ports())
    if action == "stopPort":
        return stop_port(req)
    current = sessions()
    if action == "serve":
        return serve(req, current)
    if action == "launch":
        return launch(req, current)
    if action in ("windows", "targets"):
        return dict(sessions=current)
    if action == "status":
        if current:
            run(*TMUX, *BELL)  # An old tmux without it still has its own flag.
        return dict(sessions=current, net=network(), system=system())
    if action in ("create", "rename"):
        name = req.get("name", "").strip()
        check_name(name)
    if action == "create":
        tmux("new-session", "-d", "-s", name)
    else:
        s = next((s for s in current if s["token"] == req.get("token")), None)
        if s is None:
            raise ValueError("The session has changed. Refresh the list.")
        sid = s["id"]
        pane = next((p for w in s["windows"] for p in w["panes"] if p["id"] == req.get("pane")), None)
        if action == "attach":
            seen(sid + ":")
            os.execv(TMUX[0], [*TMUX, "attach-session", "-t", sid])
        elif action == "rename":
            tmux("rename-session", "-t", sid, name)
        elif action == "kill":
            if req.get("name") != s["name"]:
                raise ValueError("The session was renamed. Check it again.")
            tmux("kill-session", "-t", sid)
        elif action == "newWindow":
            # Start next to the work in progress instead of in the session's first folder.
            tmux("new-window", "-t", sid + ":", "-c", "#{pane_current_path}")
        elif action == "capture":
            return dict(sessions=current, token=s["token"], text=capture(sid + ":", "-J", "-S", "-1000"))
        elif action == "history":
            return dict(history=history(sid, req), token=s["token"])
        elif action in ("next", "previous"):
            if len(s["windows"]) > 1:
                tmux(action + "-window", "-t", sid + ":")
                seen(sid + ":")
        elif action == "scrollEnd":
            # Swiping on the phone puts panes of the visible window in copy mode.
            for line in tmux("list-panes", "-t", sid, "-F", "#{pane_id} #{pane_mode}").splitlines():
                pane, _, mode = line.partition(" ")
                leave_copy_mode(pane, mode)
        elif action in ("window", "closeWindow", "pane", "right", "below", "zoom"):
            win = next((w for w in s["windows"] if w["id"] == req.get("window")), None)
            if not win:
                raise ValueError("This window no longer exists.")
            target = sid + ":" + win["id"]
            if action == "window":
                tmux("select-window", "-t", target)
                seen(target)
            elif action == "closeWindow":
                if len(s["windows"]) == 1:
                    raise ValueError("This is the only window. End the session instead.")
                tmux("kill-window", "-t", target)
                seen(sid + ":")
            else:
                if pane not in win["panes"]:
                    raise ValueError("This pane no longer exists.")
                pane = pane["id"]
                if action == "pane":
                    tmux("select-window", "-t", target, ";", "select-pane", "-t", pane)
                elif action == "zoom":
                    tmux("resize-pane", "-Z", "-t", pane)
                else:
                    tmux("split-window", "-h" if action == "right" else "-v", "-t", pane,
                         "-c", "#{pane_current_path}")
        else:
            raise ValueError("Unknown request.")
    return dict(sessions=sessions())


def main():
    try:
        command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
        if not re.fullmatch(r"connector [A-Za-z0-9_-]{1,65536}={0,2}", command):
            raise ValueError("Invalid SSH request.")
        req = json.loads(base64.urlsafe_b64decode(command.split()[1]))
        if req.get("op") == "tunnel":
            return tunnel(req)
        if req.get("op") == "get":
            return get(req, sys.stdout.buffer)
        result = handle(req)
    except (ValueError, AttributeError, OSError, TypeError, subprocess.TimeoutExpired) as err:
        result = {"error": str(err)[:240]}
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
