#!/usr/bin/env python3
"""Small SSH forced command. No HTTP service or inbound port besides sshd.

Messages are in English; the app translates the ones it knows (ui/vi.js)."""
import base64
import glob
import json
import os
import re
import shutil
import socket
import stat
import subprocess
import time
import zlib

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
# Single keys the phone may press without opening the terminal.
KEYS = ("Enter", "Tab", "Escape", "C-c", "Up", "Down", "y", "n", "1", "2", "3")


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


def wheel(cmd):
    """How many rows a program that scrolls itself moves for one turn of the wheel."""
    return 1 if cmd == "claude" else 3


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
                                    wheel=wheel(unquote(cmd)) if "1" in (alternate, mouse) else 0,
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


def reply(pane, req):
    """Types a line, or presses one key, in a pane that is not open on the phone."""
    text, key = req.get("text"), req.get("key")
    if key is None:
        if not isinstance(text, str) or not text or len(text) > 2000 or re.search(r"[\x00-\x1f\x7f-\x9f]", text):
            raise ValueError("Type one line of text.")
    elif key not in KEYS:
        raise ValueError("Unknown request.")
    if pane["dead"]:
        raise ValueError("This program has ended.")
    target = pane["id"]
    # In a mode tmux takes keys as its own commands, and may wait for an answer to one.
    leave_copy_mode(target, tmux("display-message", "-p", "-t", target, "#{pane_mode}"))
    if tmux("display-message", "-p", "-t", target, "#{pane_in_mode}") != "0":
        raise ValueError("This pane shows a menu of tmux. Open the terminal to close it.")
    seen(target)
    if key is None:
        # A last ; would end the tmux command.
        tmux("send-keys", "-t", target, "-l", "--", text[:-1] + "\\;" if text.endswith(";") else text)
        # Some programs take text and Enter that arrive together as pasted, and do not send it.
        time.sleep(0.15)
    tmux("send-keys", "-t", target, key or "Enter")
    time.sleep(0.25)  # Let the program answer, to show it at once.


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
        return dict(program=True, wheel=wheel(chosen["pane_current_command"]), **place)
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
    # Read a single level. Only stat the entries that fit on the requested page.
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
            items.append((not is_dir, entry.name.casefold(), entry.name, entry))
    items.sort()
    entries = []
    for file_like, _, name, entry in items[offset:offset+100]:
        try:
            info = entry.stat(follow_symlinks=False)
            size, modified = info.st_size, int(info.st_mtime)
        except OSError:
            size = modified = None
        entries.append(dict(name=name, directory=not file_like, link=entry.is_symlink(),
                            size=size, modified=modified))
    return dict(path=path, entries=entries, folders=folders, files=len(items)-folders,
                offset=offset, hidden=hidden, query=req.get("query", ""))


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
    return browse(dict(path=path, hidden=req.get("hidden")))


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
    current = sessions()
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
        elif action in ("peek", "reply"):
            if pane is None:
                raise ValueError("This pane no longer exists.")
            if action == "reply":
                reply(pane, req)
            return dict(sessions=sessions(), text=capture(pane["id"]))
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
        elif action in ("window", "pane", "right", "below", "zoom"):
            win = next((w for w in s["windows"] if w["id"] == req.get("window")), None)
            if not win:
                raise ValueError("This window no longer exists.")
            target = sid + ":" + win["id"]
            if action == "window":
                tmux("select-window", "-t", target)
                seen(target)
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
        result = handle(req)
    except (ValueError, AttributeError, OSError, TypeError, subprocess.TimeoutExpired) as err:
        result = {"error": str(err)[:240]}
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
