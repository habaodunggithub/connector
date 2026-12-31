#!/usr/bin/env python3
"""Small SSH forced command. No HTTP service or inbound port besides sshd.

This is all of it for Linux and Termux. On Windows, windows.py and windows_machine.py take the place of what differs there.
Messages are in English; the app translates the ones it knows (ui/vi.js)."""
import base64
import ctypes
import errno
import glob
import hashlib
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
import urllib.parse
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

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
# Flags of open() that Windows does not know, and does not need.
PATIENT, NO_LINK = getattr(os, "O_NONBLOCK", 0), getattr(os, "O_NOFOLLOW", 0)
BELL = ("set-hook", "-g", "alert-bell[77]", "set-option -wF @connector-bell '#{window_activity}'")


WAIT = 6  # Seconds for a program to answer


def run(*args):
    try:
        return subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=WAIT)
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
    if not p.stdout.strip():  # psmux says it this way.
        return []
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
    if power := battery():
        info.update(battery=power["level"], charging=power["charging"])
    return info


# What keeps this login, its terminals or this connection alive.
KEEP = re.compile(r"systemd|\(sd-pam\)|tmux|sshd|dbus|login|sddm|gdm|lightdm|agetty|kwin|gnome-s|Xorg|Xwayland|startplasma"
                  r"|ksmserver|Hyprland|sway|mutter|cinnamon-se|xfce4-se|niri|labwc|river|wayfire")
COMMON = ("bin", "sbin")  # Folders that programs share which have nothing to do with each other.
TICKS = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 1  # How a processor's time is counted, per second.


def processes():
    """Every program on this computer but the kernel's own threads, as {pid: facts}."""
    page, me = os.sysconf("SC_PAGE_SIZE"), os.getuid()
    found = {}
    for entry in os.scandir("/proc"):
        if not entry.name.isdigit():
            continue
        try:
            with open(f"/proc/{entry.name}/stat") as f:
                head, _, rest = f.read().rpartition(")")
            with open(f"/proc/{entry.name}/statm") as f:
                _, resident, shared = map(int, f.read().split()[:3])
            fields = rest.split()
            pid, parent = int(entry.name), int(fields[1])
            if 2 in (pid, parent) or fields[0] in "ZX":
                continue
            try:
                source = os.readlink(f"/proc/{pid}/exe")
            except OSError:
                source = ""
            found[pid] = dict(name=head.split("(", 1)[1], source=source, parent=parent, ticks=int(fields[11]) + int(fields[12]),
                              start=int(fields[19]), memory=max(0, resident - shared) * page,
                              mine=entry.stat().st_uid == me)
        except (OSError, ValueError, IndexError):
            continue
    return found


def helps(p, parent):
    """Whether a program is a part of the one that started it, as the many processes of a browser are."""
    if p["mine"] != parent["mine"]:
        return False
    if not p["source"] or p["source"] == parent["source"]:
        return p["name"] == parent["name"] or bool(p["source"])
    folder = os.path.dirname(p["source"])
    return folder == os.path.dirname(parent["source"]) and os.path.basename(folder) not in COMMON


def workplace(pid):
    """The name of the folder a program works in."""
    try:
        return os.path.basename(os.readlink(f"/proc/{pid}/cwd"))
    except OSError:
        return ""


def usage():
    """The programs that use most of the processor and the memory. Helpers count for the one that started them."""
    before, since = processes(), time.monotonic()
    time.sleep(0.5)
    now, spent = processes(), time.monotonic() - since
    whole = spent * TICKS * (os.cpu_count() or 1)
    groups = {}
    for pid, p in now.items():
        top, seen_from = pid, p
        while (up := now.get(seen_from["parent"])) and helps(seen_from, up):
            top, seen_from = seen_from["parent"], up
        group = groups.setdefault(top, dict(pid=top, start=now[top]["start"], name=now[top]["name"], count=0, cpu=0, memory=0,
                                            stop=p["mine"] and not KEEP.match(now[top]["name"])))
        old = before.get(pid)
        ticks = p["ticks"] - (old["ticks"] if old and old["start"] == p["start"] else 0)
        group["count"] += 1
        group["cpu"] += 100 * max(0, ticks) / whole
        group["memory"] += p["memory"]
    chosen = {}
    for key in ("cpu", "memory"):
        # Most programs of an idle computer do nothing, and then the large ones are of more interest.
        for group in sorted(groups.values(), key=lambda g: (-round(g[key], 1), -g["memory"]))[:10]:
            chosen[group["pid"]] = group
    for group in chosen.values():
        group["cpu"] = round(group["cpu"], 1)
        group["folder"] = workplace(group["pid"])
    return list(chosen.values())


SYS, PROC, UDEV = "/sys", "/proc", "/run/udev/data"
ANDROID = hasattr(sys, "getandroidapilevel")  # Termux, where the system hides most of itself.


def read(path):
    """The text of a small file of the kernel, or "" when this computer has none."""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().strip("\0 \n")
    except OSError:
        return ""


def number(path, scale=1):
    try:
        value = int(read(path))
        return value if scale == 1 else value / scale
    except ValueError:
        return None


def known(**facts):
    """Only the facts that could be read. The app leaves out the rest."""
    return {k: v for k, v in facts.items() if v not in (None, "", [])}


def sensors():
    """The folders of the kernel's sensors, as [(chip, folder)]."""
    return [(read(path + "/name"), path) for path in sorted(glob.glob(SYS + "/class/hwmon/hwmon*"))]


def celsius(chips, *names):
    """The highest main temperature of the first of these chips that this computer has."""
    for name in names:
        found = [v for chip, path in chips if chip == name and (v := number(path + "/temp1_input", 1000)) is not None]
        if found:
            return round(max(found))
    return None


def processor_heat(chips):
    heat = celsius(chips, "coretemp", "k10temp", "zenpower", "cpu_thermal", "soc_thermal")
    if heat is None:  # Other boards have only a zone whose name tells what it measures.
        zones = [number(zone + "/temp", 1000) for zone in glob.glob(SYS + "/class/thermal/thermal_zone*")
                 if re.search(r"cpu|pkg|soc", read(zone + "/type"), re.I)]
        heat = round(max(found)) if (found := [v for v in zones if v is not None]) else None
    return heat


def real_disks():
    """Built-in disks, without the ones made of memory, files or other disks."""
    return [path for path in sorted(glob.glob(SYS + "/block/*"))
            if os.path.exists(path + "/device") and read(path + "/removable") != "1" and (number(path + "/size") or 0) > 2**21]


def real_links():
    return [path for path in sorted(glob.glob(SYS + "/class/net/*")) if os.path.exists(path + "/device")]


def counters():
    """Everything that only ever grows. Two of these, a moment apart, tell how fast it goes."""
    threads = {}
    for line in read(PROC + "/stat").splitlines():
        name, *fields = line.split()
        if re.fullmatch(r"cpu\d+", name):
            spent = [int(v) for v in fields[:8]]
            threads[int(name[3:])] = (sum(spent) - sum(spent[3:5]), sum(spent))  # Fields 3 and 4 are idle time.
    moved = [0, 0, 0, 0]
    for path in real_disks():
        fields = read(path + "/stat").split()
        if len(fields) > 6:
            moved[0] += int(fields[2]) * 512
            moved[1] += int(fields[6]) * 512
    for path in real_links():
        moved[2] += number(path + "/statistics/rx_bytes") or 0
        moved[3] += number(path + "/statistics/tx_bytes") or 0
    return dict(threads=threads, moved=moved, at=time.monotonic())


def short_name(name):
    """The part of a chip's name that tells it from others."""
    name = re.sub(r"\((?:R|TM)\)|\bwith .*|\bCPU\b|@.*|\d+th Gen|\d+-Core Processor|\bProcessor\b", " ", name, flags=re.I)
    return re.sub(r"\s+", " ", name).strip()


def numbered(text):
    """The kernel's way to write "0-3,8" as [0, 1, 2, 3, 8]."""
    found = []
    for part in filter(None, text.split(",")):
        first, _, last = part.partition("-")
        found += range(int(first), int(last or first) + 1)
    return found


def slow_threads(threads):
    """Threads of the efficient cores, when a processor has two kinds. Intel names them, ARM rates them."""
    slow = {n for kind in ("atom", "lowpower") for n in numbered(read(f"{SYS}/devices/cpu_{kind}/cpus"))}
    if not slow:
        rated = {n: number(f"{SYS}/devices/system/cpu/cpu{n}/cpu_capacity") for n in threads}
        if None not in rated.values() and len(set(rated.values())) == 2:
            slow = {n for n, rate in rated.items() if rate == min(rated.values())}
    return slow & set(threads) if set(threads) - slow else set()


def chip_name():
    model = re.search(r"^(?:model name|cpu model|cpu)\s*: (.*[A-Za-z].*)$", read(PROC + "/cpuinfo"), re.M)
    return model[1] if model else ""


def core_of(n):
    """What the threads of one core have in common."""
    return read(f"{SYS}/devices/system/cpu/cpu{n}/topology/thread_siblings_list")


def pace(n):
    """How fast a thread runs now, in GHz."""
    return number(f"{SYS}/devices/system/cpu/cpu{n}/cpufreq/scaling_cur_freq", 1e6)


def processor(before, after, chips):
    load = {}
    for n, (busy, whole) in after["threads"].items():
        old = before["threads"].get(n, (0, 0))
        load[n] = min(100, max(0, round(100 * (busy - old[0]) / max(1, whole - old[1]))))
    slow = slow_threads(load)
    order = sorted(load, key=lambda n: (n in slow, n))  # The fast ones come first.
    cores = [set(), set()]
    for n in order:
        cores[n in slow].add(core_of(n) or n)
    speeds = [v for v in map(pace, order) if v]
    return known(name=short_name(chip_name()), threads=[load[n] for n in order],
                 cores=[len(kind) for kind in cores if kind], fast=len(order) - len(slow) if slow else None,
                 clock=round(sum(speeds) / len(speeds), 1) if speeds else None, temp=processor_heat(chips))


def card_name(name):
    """"NVIDIA GeForce RTX 4050 Laptop GPU" or "AD107M [GeForce RTX 4050 Max-Q / Mobile]" as "RTX 4050"."""
    name = (re.findall(r"\[([^]]+)]", name) or [name])[-1].split(" / ")[0]
    return re.sub(r"NVIDIA |AMD |GeForce |Radeon (?=RX|Pro)| Laptop GPU| Max-Q", "", name).strip()


def pci(address):
    """An address on the PCI bus as numbers, since its length differs from tool to tool."""
    return [int(v, 16) for v in re.split("[:.]", address)]


def nvidia(addresses):
    """What the driver of NVIDIA tells about these cards, as {address: facts}."""
    try:
        p = subprocess.run(["nvidia-smi", "-i", ",".join(addresses), "--format=csv,noheader,nounits",
                            "--query-gpu=pci.bus_id,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw"],
                           capture_output=True, text=True, timeout=3)
    except (OSError, subprocess.TimeoutExpired):  # Another driver, or one that hangs.
        return {}
    found = {}
    for line in p.stdout.splitlines():
        fields = [v.strip() for v in line.split(",")]
        if len(fields) != 7:
            continue
        # A card leaves out what it cannot measure: "[N/A]".
        use, used, total, temp, power = (float(v) if re.fullmatch(r"[\d.]+", v) else None for v in fields[2:])
        for address in addresses:
            if pci(address) == pci(fields[0]):
                found[address] = known(name=card_name(fields[1]), use=use, temp=temp, power=power,
                                       memory=None if used is None else used * 2**20, total=total and total * 2**20)
    return found


MAKERS = {"10de": "NVIDIA", "1002": "AMD", "8086": "Intel"}


def cards():
    """Graphics cards of any maker, as (address, maker, name, facts)."""
    for device in sorted(glob.glob(SYS + "/bus/pci/devices/*")):
        if not read(device + "/class").startswith("0x03"):
            continue
        address, maker = os.path.basename(device), MAKERS.get(read(device + "/vendor")[2:], "")
        name = re.search(r"^E:ID_MODEL_FROM_DATABASE=(.+)$", read(f"{UDEV}/+pci:{address}"), re.M)
        facts = {}
        if read(device + "/power/runtime_status") == "suspended":
            facts["asleep"] = True
        elif maker != "NVIDIA":  # Its driver has a tool that knows more.
            chip = (glob.glob(device + "/hwmon/hwmon*") or [""])[0]
            clock = [v for path in ("/drm/card*/gt_cur_freq_mhz", "/tile0/gt0/freq0/cur_freq")
                     for file in glob.glob(device + path) if (v := number(file))]
            power = [v for kind in ("average", "input") if (v := number(f"{chip}/power1_{kind}", 1e6))] if chip else []
            facts = known(use=number(device + "/gpu_busy_percent"), memory=number(device + "/mem_info_vram_used"),
                          total=number(device + "/mem_info_vram_total"), clock=clock[0] if clock else None,
                          temp=number(chip + "/temp1_input", 1000) if chip else None, power=power[0] if power else None)
        yield address, maker, name[1] if name else "", facts


def graphics():
    """Graphics cards of any maker. One that sleeps to save power is left asleep."""
    found, asked = {}, []
    for address, maker, name, facts in cards():
        name = card_name(name) if name else "GPU"
        found[address] = dict(name=f"{maker} {name}".strip() if maker == "Intel" or name == "GPU" else name, **facts)
        if maker == "NVIDIA" and "asleep" not in facts:
            asked.append(address)
    for address, facts in (nvidia(asked) if asked else {}).items():
        found[address].update(facts)
    return list(found.values())


def memory(chips):
    mem = dict(re.findall(r"^(\w+):\s+(\d+)", read(PROC + "/meminfo"), re.M))
    if "MemAvailable" not in mem:
        return None
    size = lambda key: int(mem.get(key, 0)) * 1024
    # What the firmware says about each slot; an empty one has no size.
    slots = {}
    for n, key, value in re.findall(r"^E:MEMORY_DEVICE_(\d+)_(\w+)=(.*)$", read(UDEV + "/+dmi:id"), re.M):
        slots.setdefault(int(n), {})[key] = value
    sticks = [known(size=int(s["SIZE"]), type=s.get("TYPE"), maker=s.get("MANUFACTURER"),
                    speed=next((int(v) for k in ("CONFIGURED_SPEED_MTS", "SPEED_MTS") if (v := s.get(k, "")).isdigit()), None))
              for _, s in sorted(slots.items()) if s.get("SIZE", "").isdigit()]
    temps = sorted((os.path.basename(os.path.realpath(path + "/device")), number(path + "/temp1_input", 1000))
                   for chip, path in chips if chip in ("spd5118", "jc42"))
    if len(temps) == len(sticks):
        for stick, (_, temp) in zip(sticks, temps):
            if temp is not None:
                stick["temp"] = round(temp)
    return known(total=size("MemTotal"), used=size("MemTotal") - size("MemAvailable"), swap=size("SwapTotal"),
                 swapped=size("SwapTotal") - size("SwapFree"), sticks=sticks, slots=len(slots) if sticks else None)


def home_room():
    """The room where this account keeps its files, which is what copying needs to know."""
    try:
        use = shutil.disk_usage(os.path.expanduser("~"))
    except OSError:
        return None
    return dict(used=use.used, free=use.free)


def storage(system_name, chips):
    room = home_room()
    if ANDROID and room:  # Its other partitions hold the system, and are always full.
        return dict(places=[dict(name="Storage", **room)])
    disks = real_disks()
    mounts = {}
    for line in read(PROC + "/self/mounts").splitlines():
        source, place, kind = (re.sub(r"\\(\d{3})", lambda m: chr(int(m[1], 8)), v) for v in line.split()[:3])
        if kind == "zfs":
            source = source.split("/")[0]  # Everything in a pool shares its room.
        elif not source.startswith("/dev/") or source.startswith("/dev/loop") or kind in ("squashfs", "iso9660", "udf"):
            continue
        # One disk may be mounted in many places. The shortest is the one it is known by.
        mounts[source] = min(place, mounts.get(source, place), key=len)
    # Some systems start from an image, and keep the disk behind it here.
    top = "/" if "/" in mounts.values() else "/sysroot"
    places = []
    for place in sorted(mounts.values(), key=lambda v: (v != top, v)):
        try:
            use = shutil.disk_usage(place)
        except OSError:
            continue
        if use.total > 2**30:  # Not the small ones a computer starts from.
            places.append(dict(name=system_name if place == top else os.path.basename(place), used=use.used, free=use.free))
    kinds = {"SSD" if re.match("nvme", name) or name.startswith("sd") and read(path + "/queue/rotational") == "0"
             else "HDD" if name.startswith("sd") else "" for path in disks for name in [os.path.basename(path)]}
    return known(size=sum(number(path + "/size") * 512 for path in disks), count=len(disks),
                 kind=kinds.pop() if len(kinds) == 1 else None, temp=celsius(chips, "nvme", "drivetemp"), places=places)


def battery():
    """The batteries of this computer as one, without those of its mouse or headphones."""
    levels, states, cycles = [], [], []
    room = dict(now=0, full=0, full_design=0)
    whole = True
    for path in sorted(glob.glob(SYS + "/class/power_supply/*")):
        level = number(path + "/capacity")
        if read(path + "/type") != "Battery" or read(path + "/scope") == "Device" or level is None:
            continue
        levels.append(level)
        states.append(read(path + "/status"))
        cycles.append(number(path + "/cycle_count") or 0)
        for kind in ("energy", "charge"):
            sizes = {key: number(f"{path}/{kind}_{key}") for key in room}
            if all(sizes.values()):
                for key in room:
                    room[key] += sizes[key]
                break
        else:
            whole = False
    if not levels:
        return None
    # A small battery next to a large one counts for less.
    level = round(100 * room["now"] / room["full"]) if whole and len(levels) > 1 else round(sum(levels) / len(levels))
    return known(level=min(100, level), charging="Discharging" not in states, cycles=max(cycles) or None,
                 health=min(100, round(100 * room["full"] / room["full_design"])) if whole else None)


def android(name):
    return run("/system/bin/getprop", name).stdout.strip()


def label():
    """What the maker wrote down as the name of this computer."""
    if ANDROID:
        return android("ro.product.marketname") or f'{android("ro.product.brand").capitalize()} {android("ro.product.model")}'.strip()
    dmi = SYS + "/class/dmi/id/"
    # Lenovo puts a number where others put the name.
    name = read(dmi + ("product_version" if read(dmi + "sys_vendor").upper() == "LENOVO" else "product_name"))
    return name or read(PROC + "/device-tree/model")  # Boards such as the Raspberry Pi.


def model_name():
    """What the maker calls this computer, or "" when nobody filled it in."""
    name = label()
    return "" if re.search(r"system (product|version)|to be filled|default string|not (specified|applicable)|^(none|invalid|o\.e\.m\.?)$",
                           name, re.I) else name


def about():
    """The name of the system, and for how many seconds it runs."""
    if ANDROID:
        return "Android " + android("ro.build.version.release"), time.clock_gettime(time.CLOCK_BOOTTIME)
    name = dict(re.findall(r"""^(\w+)=["']?([^"'\n]*)""", read("/etc/os-release"), re.M)).get("PRETTY_NAME") or "Linux"
    return name, float((read(PROC + "/uptime").split() or [0])[0])


def connected():
    """Whether each network card that is in use has no cable."""
    return [any(os.path.exists(f"{path}/{kind}") for kind in ("wireless", "phy80211"))
            for path in real_links() if read(path + "/operstate") in ("up", "unknown")]


def machine(before):
    """The parts of this computer and how busy they are since `before`.

    It reads what the system offers on any computer, without root. No two have the same parts,
    so everything may be missing, and what is missing is left out."""
    after, chips = counters(), sensors()
    spent = max(0.01, after["at"] - before["at"])
    reading, writing, down, up = (max(0, b - a) / spent for a, b in zip(before["moved"], after["moved"]))
    system_name, running = about()
    links = connected()
    fans = [number(path) or 0 for _, chip in chips for path in sorted(glob.glob(chip + "/fan*_input"))]
    return known(model=model_name(), os=system_name, up=running,
                 cpu=processor(before, after, chips), gpus=graphics(), memory=memory(chips),
                 disks=dict(storage(system_name, chips), read=reading, write=writing, **known(home=home_room())),
                 battery=battery(), fans=[f for f in fans if f] or fans[:1],
                 net=dict(wifi=any(links), down=down, up=up) if links else None)


def overview():
    before = counters()
    programs = usage()  # Takes half a second, which is what the speeds need.
    try:
        return dict(programs=programs, machine=machine(before))
    except (OSError, ValueError, ArithmeticError, LookupError, TypeError, AttributeError):  # Strange hardware must not hide the programs.
        return dict(programs=programs)


def finish(pid, force=False):
    """Asks a program to end, or ends it at once. Tells whether that was possible."""
    try:
        os.kill(pid, signal.SIGKILL if force else signal.SIGTERM)
    except ProcessLookupError:
        pass
    return True


def stop_program(req):
    """Asks a program to end, or with `force` ends it and its helpers at once."""
    pid, start = req.get("pid"), req.get("start")
    now = processes()
    p = now.get(pid) if type(pid) is int else None
    # Only the program that was shown and confirmed: its number may belong to another by now.
    if not p or p["start"] != start:
        raise ValueError("This program has already ended.")
    if not p["mine"] or KEEP.match(p["name"]) or pid in ancestors(os.getpid()):
        raise ValueError("This program cannot be stopped from the phone.")
    targets, force = [pid], req.get("force") is True
    if force:
        for other in targets:  # It grows while it is read.
            targets += [n for n, q in now.items() if q["parent"] == other and helps(q, now[other])]
    if not all([finish(target, force) for target in targets]) and not force:
        return dict(stopped=False)
    for _ in range(25):
        q = processes().get(pid)
        if not q or q["start"] != start:
            return dict(stopped=True, programs=usage())
        time.sleep(0.1)
    return dict(stopped=False)


def capture(target, *options):
    """Text on the screen of a pane, for reading and copying on the phone."""
    p = run(*TMUX, "capture-pane", "-p", *options, "-t", target)
    if p.returncode:
        raise ValueError(p.stderr.strip()[:200] or "The pane could not be read.")
    return "\n".join(line.rstrip() for line in p.stdout.splitlines()).strip("\n")[-120000:]


def leave_copy_mode(pane, mode):
    if mode == "copy-mode":
        tmux("send-keys", "-X", "-t", pane, "cancel")


def listen_for_bells():
    run(*TMUX, *BELL)  # An old tmux without it still has its own flag.


def attach(sid):
    os.execv(TMUX[0], [*TMUX, "attach-session", "-t", sid])


def quote(path):
    """A path as one word for the shell in a terminal."""
    return shlex.quote(path)


def seen(target):
    tmux("set-option", "-w", "-t", target, "@connector-bell", "0")


PANE = ("pane_id", "pane_left", "pane_top", "pane_width", "pane_height", "pane_active",
        "window_zoomed_flag", "alternate_on", "mouse_any_flag", "pane_in_mode", "status", "status-position",
        "pane_current_command", "pane_current_path")


def touched(sid, req):
    """The pane under the finger, and its place on the screen."""
    col, row = req.get("col"), req.get("row")
    if type(col) is not int or type(row) is not int:
        raise ValueError("Invalid position.")
    panes = [dict(zip(PANE, line.split("\t", len(PANE) - 1))) for line in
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
    return chosen, dict(left=chosen["pane_left"], top=chosen["pane_top"] + offset,
                        width=chosen["pane_width"], height=chosen["pane_height"])


def locate(sid, req):
    """The file a program wrote about: a name on the screen, seen from the folder of its pane.

    Folders are left out. A prompt is full of them, and a tap there is meant for typing."""
    names = req.get("names")
    if not isinstance(names, list) or not all(isinstance(n, str) and len(n) <= 4096 and "\x00" not in n for n in names):
        return None
    base = touched(sid, req)[0]["pane_current_path"]
    # git writes a/ and b/ before the names in a diff.
    for guess in [g for n in map(os.path.expanduser, names[:8]) for g in (n, n[2:] if n.startswith(("a/", "b/")) else "")]:
        path = os.path.normpath(os.path.join(base, guess))
        try:
            info = os.stat(path)
        except (OSError, ValueError):
            continue
        if guess and stat.S_ISREG(info.st_mode):
            return dict(path=path, name=os.path.basename(path), size=info.st_size, modified=int(info.st_mtime))
    return None


def history(sid, req):
    """The pane under the finger with its colours and past output, to scroll on the phone itself.

    Programs that draw their own screen or read the mouse have to scroll themselves."""
    chosen, place = touched(sid, req)
    if chosen["alternate_on"] or chosen["mouse_any_flag"]:
        return dict(program=True, id=chosen["pane_id"], cmd=chosen["pane_current_command"], **place)
    p = run(*TMUX, "capture-pane", "-p", "-e", "-N", "-S", "-3000", "-t", f"{sid}:.{chosen['pane_id']}")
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
        fd = os.open(absolute(req.get("path")), os.O_RDONLY | PATIENT)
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
    result = dict(truncated=truncated)
    try:
        result["text"] = data.decode()
        # Only what comes back the same can be edited, and only the whole of it.
        if not truncated and line_end(data) and os.access(absolute(req["path"]), os.W_OK):
            result["stamp"] = stamp(info)
    except UnicodeDecodeError:
        # The cut may fall inside a multi-byte character.
        result["text"] = data.decode("utf-8", "ignore" if truncated else "replace")
    return result


def good_name(name):
    """Whether a file here can have this name."""
    return isinstance(name, str) and bool(name.strip()) and name not in (".", "..") and "/" not in name and "\x00" not in name


def storable(name):
    """Whether the disks here can hold a name that comes from another machine."""
    return True


def concealed(entry):
    return entry.name.startswith(".")


def within(path, folder):
    """Whether a path is this folder or something in it."""
    path, folder = os.path.normcase(path), os.path.normcase(folder)
    return path == folder or path.startswith(folder.rstrip(os.sep) + os.sep)


def disks():
    """The disks, where they are not all part of one tree of folders."""
    return []


def real(path, strict=False):
    return os.path.realpath(path, strict=strict)


def directory_path(raw):
    raw = absolute(raw)
    try:
        path = real(raw, strict=True)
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
    if req.get("path") == "/" and (found := disks()):
        entries = [dict(name=name, directory=True, link=False, size=None, modified=None) for name in found]
        return dict(path="/", entries=entries, folders=len(entries), files=0, offset=0, hidden=req.get("hidden") is True,
                    query="", sort="new" if req.get("sort") == "new" else "name", uploadHere=False)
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
            if (not hidden and concealed(entry)) or query not in entry.name.casefold():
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
                offset=offset, hidden=hidden, query=req.get("query", ""), sort="new" if newest else "name",
                uploadHere=True)


def make_folder(req):
    parent = directory_path(req.get("path"))
    name = req.get("name")
    if not good_name(name):
        raise ValueError("A folder name cannot be . or .. or contain /.")
    try:
        path = os.path.join(parent, name)
        os.mkdir(path)
    except FileExistsError:
        raise ValueError("This name is already taken in the folder.") from None
    except PermissionError:
        raise ValueError("You may not create folders here.") from None
    return browse(dict(path=path, hidden=req.get("hidden"), sort=req.get("sort")))


# Changing files. Nothing here replaces or erases anything but the text that was edited.

def stamp(info):
    return f"{info.st_ino}-{info.st_size}-{info.st_mtime_ns}"


def line_end(data):
    """How the lines of a text end, or None when they do not all end the same way."""
    crlf = data.count(b"\r\n")
    if data.count(b"\r") != crlf or crlf and data.count(b"\n") != crlf:
        return None
    return b"\r\n" if crlf else b"\n"


CHANGED = "The file has changed on the computer. Copy your text and open it again."


def editable(path):
    """The file behind a path, which may be a link to it, and what is known of it."""
    path = os.path.realpath(absolute(path))
    info = os.stat(path)
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Only regular files can be shown.")
    return path, info


def own(info):
    return info.st_uid == os.getuid()


def swap(draft, path):
    """Puts a draft in the place of a file, with the rights that file had."""
    shutil.copystat(path, draft)
    os.utime(draft)
    os.replace(draft, path)


def save_over(path, info, fill):
    """Puts what `fill` writes in the place of a file, unless that changed since `info`."""
    # In one step where that is possible: a full disk or a lost connection leaves the old file.
    at_once = info.st_nlink == 1 and own(info) and os.access(os.path.dirname(path), os.W_OK)
    fd, draft = tempfile.mkstemp(prefix=".saving-", dir=os.path.dirname(path) if at_once else None)
    try:
        with os.fdopen(fd, "w+b") as f:
            fill(f)
            f.flush()
            if stamp(os.stat(path)) != stamp(info):
                raise ValueError(CHANGED)
            if at_once:
                os.fsync(f.fileno())
            else:
                f.seek(0)
                with open(path, "r+b") as target:
                    shutil.copyfileobj(f, target)
                    target.truncate()
        if at_once:
            swap(draft, path)
            draft = None
        return stamp(os.stat(path))
    finally:
        if draft:
            os.unlink(draft)


def write_file(req, source):
    """Saves an edited text, unless the file changed since it was read."""
    size = req.get("size")
    if type(size) is not int or not 0 <= size <= 1 << 20:
        raise ValueError("The text is too long to edit on the phone.")
    text = source.read(size)
    if len(text) != size:
        raise ValueError("The text did not arrive in one piece. Save it again.")
    try:
        path, info = editable(req.get("path"))
        with open(path, "rb") as f:
            old = f.read((2 << 20) + 1)
        if line_end(old) == b"\r\n":  # The phone knows only one kind.
            text = text.replace(b"\n", b"\r\n")
        if text == old:  # Perhaps saved before, by a request whose answer was lost with the network.
            return dict(stamp=stamp(info))
        if stamp(info) != req.get("stamp"):
            raise ValueError(CHANGED)
        return dict(stamp=save_over(path, info, lambda f: f.write(text)))
    except OSError:
        raise ValueError("The file could not be saved on the computer.") from None


def replace(req, source):
    """Saves a file of any kind that was edited in Connector Desktop, unless it changed since it was read."""
    size = req.get("size")
    if type(size) is not int or not 0 <= size <= LARGEST:
        raise ValueError("Files can be up to 200 MB.")

    def fill(f):
        left = size
        while left and (data := source.read(min(left, 1 << 16))):
            f.write(data)
            left -= len(data)
        f.seek(0)
        if left or sha256(f) != req.get("sha256"):
            raise ValueError("The file did not arrive in one piece. Send it again.")

    try:
        path, info = editable(req.get("path"))
        if not os.access(path, os.W_OK):
            raise ValueError("You may not change this.")
        if stamp(info) != req.get("stamp"):
            raise ValueError(CHANGED)
        return dict(stamp=save_over(path, info, fill))
    except OSError as err:
        full = err.errno in (errno.ENOSPC, errno.EDQUOT)
        raise ValueError("The disk is full." if full else "The file could not be saved on the computer.") from None


def rename_new(old, new):
    """Renames, but never onto something that exists."""
    libc = ctypes.CDLL(None, use_errno=True)
    here, no_replace = -100, 1
    if hasattr(libc, "renameat2"):
        if libc.renameat2(here, os.fsencode(old), here, os.fsencode(new), no_replace) == 0:
            return
        code = ctypes.get_errno()
        if code not in (errno.EINVAL, errno.ENOSYS):  # Not every file system knows how.
            raise OSError(code, os.strerror(code))
    if os.path.lexists(new):
        raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST))
    os.rename(old, new)


def movable(req):
    """The file, folder or link itself. What the system or the login rests on stays where it is."""
    folder, name = os.path.split(absolute(req.get("path")).rstrip(os.sep))
    if name in ("", ".", ".."):
        raise ValueError("This folder has to stay where it is.")
    path = os.path.join(real(folder or os.sep), name)
    if not os.path.lexists(path):
        raise ValueError("It is no longer there. Refresh the list.")
    home = os.path.realpath(os.path.expanduser("~"))
    if path == os.sep or within(home, path) or os.path.ismount(path):
        raise ValueError("This folder has to stay where it is.")
    return path


def change(action, req):
    """Renames, moves or trashes one item. The answer says where it is now."""
    path = movable(req)
    try:
        if action == "renameItem":
            name = req.get("name")
            if not good_name(name):
                raise ValueError("A name cannot be . or .. or contain /.")
            new = os.path.join(os.path.dirname(path), name)
            if new != path:
                rename_new(path, new)
        elif action == "moveItem":
            new = move(path, directory_path(req.get("to")))
        else:
            return trash(path)
        return dict(old=path, path=new)
    except FileExistsError:
        raise ValueError("This name is already taken in the folder.") from None
    except PermissionError:
        raise ValueError("You may not change this.") from None
    except (OSError, shutil.Error):
        raise ValueError("The computer could not do that.") from None


def weight(path):
    total = 0
    for folder, _, names in os.walk(path):
        total += sum(os.lstat(os.path.join(folder, n)).st_size for n in names)
    return total or os.lstat(path).st_size


def move(path, folder):
    if within(folder, path):
        raise ValueError("A folder cannot go into itself.")
    new = os.path.join(folder, os.path.basename(path))
    try:
        rename_new(path, new)
        return new
    except OSError as err:
        if err.errno != errno.EXDEV:
            raise
    # Another disk: copy, and let go of the original only when the copy is complete.
    if weight(path) > 1 << 30:
        raise ValueError("More than 1 GB cannot go to another disk from the phone.")
    draft = tempfile.mkdtemp(prefix=".moving-", dir=folder)
    try:
        copy = os.path.join(draft, "item")
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.copytree(path, copy, symlinks=True)
        else:
            shutil.copy2(path, copy, follow_symlinks=False)
        rename_new(copy, new)
    finally:
        shutil.rmtree(draft, ignore_errors=True)
    # Not erased: should anything have been missed, it is in the trash.
    trash(path)
    return new


def trash_for(path):
    """The trash folder of the disk an item is on, by the rules file managers share, and that disk's root."""
    base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    os.makedirs(base, exist_ok=True)
    disk = os.lstat(path).st_dev
    if os.stat(base).st_dev == disk:
        return os.path.join(base, "Trash"), None
    top = os.path.dirname(path)
    while not os.path.ismount(top):
        top = os.path.dirname(top)
    return os.path.join(top, f".Trash-{os.getuid()}"), top


def trash(path):
    can, top = trash_for(path)
    if (path + "/").startswith(can + "/") or (can + "/").startswith(path + "/"):
        raise ValueError("This is the trash itself.")
    try:
        for part in ("", "files", "info"):
            os.makedirs(os.path.join(can, part), mode=0o700, exist_ok=True)
    except OSError:
        raise ValueError("This disk has no trash. Delete it in a terminal.") from None
    stem, ending = os.path.splitext(os.path.basename(path))
    said = urllib.parse.quote(os.path.relpath(path, top) if top else path)
    for i in range(1, 10000):
        name = stem + (f".{i}" if i > 1 else "") + ending
        note = os.path.join(can, "info", name + ".trashinfo")
        try:
            fd = os.open(note, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(fd, "w") as f:
            f.write(f"[Trash Info]\nPath={said}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n")
        try:
            rename_new(path, os.path.join(can, "files", name))
        except FileExistsError:
            os.unlink(note)
            continue
        except OSError:
            os.unlink(note)
            raise
        return dict(old=path, trashed=os.path.join(can, "files", name))
    raise OSError


def untrash(req):
    """Puts back what trash() took, to where its note says it was."""
    item = absolute(req.get("path"))
    folder, name = os.path.split(os.path.normpath(item))
    can = os.path.dirname(folder)
    if os.path.basename(folder) != "files" or os.path.basename(can) not in ("Trash", f".Trash-{os.getuid()}"):
        raise ValueError("This is not in the trash.")
    note = os.path.join(can, "info", name + ".trashinfo")
    try:
        with open(note) as f:
            said = next(line[5:].strip() for line in f if line.startswith("Path="))
        path = os.path.join(os.path.dirname(can), urllib.parse.unquote(said))
        rename_new(item, path)
        os.unlink(note)
    except FileExistsError:
        raise ValueError("Something else has this name now. It is still in the trash.") from None
    except (OSError, StopIteration):
        raise ValueError("It could not be put back. Look in the trash on the computer.") from None
    return dict(old=item, path=path)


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
    """Saves a file in the selected folder or Connector's inbox without replacing another file."""
    size, name = req.get("size"), req.get("name")
    if type(size) is not int or not 0 <= size <= LARGEST:
        raise ValueError("Files can be up to 200 MB.")
    # In plain letters and without spaces the path can go into any command line as it is.
    name = unicodedata.normalize("NFKD", str(name).rsplit("/", 1)[-1].replace("đ", "d").replace("Đ", "D"))
    name = re.sub(r"[^\w.-]+", "-", name.encode("ascii", "ignore").decode()).strip(".-") or "file"
    if not storable(name):
        name = "file-" + name
    stem, ending = os.path.splitext(name)
    stem, ending = stem[:60], ending[:12]
    draft = None
    try:
        folder = directory_path(req.get("directory")) if req.get("op") == "putInFolder" else inbox()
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
            return dict(saved=path, text=quote(path))
        raise OSError
    except OSError:
        raise ValueError("The file could not be saved on the computer.") from None
    finally:
        if draft:
            os.unlink(draft)


def get(req, sink):
    """One line about a file, then the file itself."""
    try:
        fd = os.open(absolute(req.get("path")), os.O_RDONLY | PATIENT)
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


# Copying between machines. The app carries the bytes from one to the other: a file of any size in
# pieces, so that a lost network costs nothing, and whole folders. All of it gathers in a hidden
# folder next to where it goes, and appears there only once every byte has been checked.
MANY = 20000


def leads_away(info):
    """Whether what looks like a folder stands for one elsewhere. Links are told apart without this."""
    return False


def tree(req):
    """What a file or folder holds, each path starting with its own name."""
    path = absolute(req.get("path")).rstrip(os.sep)
    name = os.path.basename(path)
    if name in ("", ".", ".."):
        raise ValueError("Choose a file or a folder.")
    entries, skipped = [], []

    def add(full, relative):
        if len(entries) + len(skipped) >= MANY:
            raise ValueError("There are too many files. Copy a smaller folder.")
        try:
            info = os.lstat(full)
        except OSError:
            skipped.append(relative)
            return
        if stat.S_ISREG(info.st_mode) and os.access(full, os.R_OK):
            entries.append(dict(path=relative, size=info.st_size))
        elif stat.S_ISDIR(info.st_mode) and not leads_away(info):
            try:
                names = sorted(os.listdir(full))
            except OSError:
                skipped.append(relative)
                return
            entries.append(dict(path=relative, directory=True))
            for child in names:
                add(os.path.join(full, child), relative + "/" + child)
        else:
            skipped.append(relative)  # A link could lead anywhere, a pipe never ends.

    if not os.path.lexists(path):
        raise ValueError("It is no longer there. Refresh the list.")
    add(path, name)
    return dict(tree=dict(name=name, entries=entries, skipped=skipped))


def regular(raw):
    try:
        fd = os.open(absolute(raw), os.O_RDONLY | PATIENT)
    except PermissionError:
        raise ValueError("You may not read this file.") from None
    except OSError:
        raise ValueError("This file could not be opened.") from None
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("Only regular files can be shown.")
    return os.fdopen(fd, "rb")


def sha256(f):
    total = hashlib.sha256()
    while data := f.read(1 << 20):
        total.update(data)
    return total.hexdigest()


def digest(req):
    with regular(req.get("path")) as f:
        size = os.fstat(f.fileno()).st_size
        return dict(size=size, sha256=sha256(f))


def fetch(req, sink):
    """One line with the size, then the file from the offset on. `stamp` is there when it may be changed."""
    offset = req.get("offset", 0)
    with regular(req.get("path")) as f:
        info = os.fstat(f.fileno())
        size = info.st_size
        if type(offset) is not int or not 0 <= offset <= size:
            raise ValueError("The file has changed. Start the copy again.")
        about = dict(size=size, stamp=stamp(info) if os.access(absolute(req["path"]), os.W_OK) else None)
        sink.write(json.dumps(dict(file=about)).encode() + b"\n")
        f.seek(offset)
        left = size - offset
        while left and (data := f.read(min(left, 1 << 16))):
            sink.write(data)
            left -= len(data)
        sink.flush()


def stage_path(req):
    number = req.get("id")
    if not isinstance(number, str) or not re.fullmatch(r"[0-9a-f]{16,32}", number):
        raise ValueError("Invalid request.")
    return os.path.join(directory_path(req.get("directory")), ".connector-" + number)


def inside(stage, relative):
    """A path below the staging folder, which can lead nowhere else."""
    parts = relative.split("/") if isinstance(relative, str) else []
    if not parts or any(part in ("", ".", "..") or "\0" in part for part in parts):
        raise ValueError("Invalid request.")
    if not all(map(storable, parts)):
        raise ValueError("This computer cannot have files with such a name: " + relative)
    folder = stage
    for part in parts[:-1]:
        folder = os.path.join(folder, part)
        try:
            os.mkdir(folder, 0o700)
        except FileExistsError:
            if not stat.S_ISDIR(os.lstat(folder).st_mode):
                raise ValueError("Invalid request.") from None
    return os.path.join(folder, parts[-1])


ALIKE = "Two names differ only in capital letters, and this computer cannot tell them apart."


def stage(req):
    """Makes the staging folder, or says how much of each file it already holds."""
    path = stage_path(req)
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        if not stat.S_ISDIR(os.lstat(path).st_mode):
            raise ValueError("Invalid request.") from None
    except PermissionError:
        raise ValueError("You may not change this.") from None
    have = {}
    for folder, _, names in os.walk(path):
        for name in names:
            full = os.path.join(folder, name)
            have[os.path.relpath(full, path).replace(os.sep, "/")] = os.lstat(full).st_size
    return dict(have=have, free=shutil.disk_usage(path).free)


def deposit(req, source):
    """Adds a piece to the end of a staged file. What arrived stays, also when the rest did not."""
    path = stage_path(req)
    offset, length = req.get("offset"), req.get("length")
    if type(offset) is not int or type(length) is not int or offset < 0 or length < 0:
        raise ValueError("Invalid request.")
    if not os.path.isdir(path):
        raise ValueError("The copy was discarded. Start it again.")
    try:
        full = inside(path, req.get("path"))
        fd = os.open(full, os.O_WRONLY | os.O_CREAT | NO_LINK, 0o600)
        with os.fdopen(fd, "wb") as f:
            if not real(full).endswith(os.sep + req["path"].replace("/", os.sep)):
                raise ValueError(ALIKE)
            if os.fstat(fd).st_size != offset:
                raise ValueError("The partial copy has changed. Resume it again.")
            f.seek(offset)
            left = length
            while left:
                data = source.read(min(left, 1 << 16))
                if not data:
                    raise ValueError("The file did not arrive in one piece. Send it again.")
                f.write(data)
                left -= len(data)
    except OSError as err:
        full = err.errno in (errno.ENOSPC, errno.EDQUOT)
        raise ValueError("The disk is full." if full else "The file could not be saved on the computer.") from None
    return dict(size=offset + length)


def commit(req, source):
    """Checks every staged file against what was sent, then puts the whole in place."""
    path = stage_path(req)
    length = req.get("length")
    if type(length) is not int or not 0 < length <= 8 << 20:
        raise ValueError("Invalid request.")
    manifest = json.loads(source.read(length))
    name = manifest["name"]
    if not isinstance(name, str) or "/" in name or name in ("", ".", ".."):
        raise ValueError("Invalid request.")
    if not os.path.isdir(path):
        raise ValueError("The copy was discarded. Start it again.")
    folders, files = manifest["directories"], manifest["files"]
    for relative in [*folders, *(f["path"] for f in files)]:
        if relative != name and not relative.startswith(name + "/"):
            raise ValueError("Invalid request.")
    names = {*folders, *(f["path"] for f in files)}
    if len(set(map(os.path.normcase, names))) < len(names):
        raise ValueError(ALIKE)
    for relative in folders:
        full = inside(path, relative)
        os.makedirs(full, mode=0o700, exist_ok=True)
    expected = set()
    for item in files:
        full = inside(path, item["path"])
        expected.add(os.path.normcase(full))
        try:
            with open(full, "rb") as f:
                good = os.fstat(f.fileno()).st_size == item["size"] and sha256(f) == item["sha256"]
        except OSError:
            good = False
        if not good:
            if os.path.isfile(full):
                os.unlink(full)  # So that the next try sends it whole.
            raise ValueError("A file did not arrive as it was sent. Resume the copy.")
    for folder, _, names in os.walk(path):
        for entry in names:  # Left from an earlier try, and since gone at the source.
            if os.path.normcase(os.path.join(folder, entry)) not in expected:
                os.unlink(os.path.join(folder, entry))
    arrived = os.path.join(path, name)
    stem, ending = (name, "") if os.path.isdir(arrived) else os.path.splitext(name)
    for i in range(1, 10000):
        final = os.path.join(os.path.dirname(path), stem + (f" ({i})" if i > 1 else "") + ending)
        try:
            rename_new(arrived, final)
            break
        except FileExistsError:
            continue
        except OSError:
            raise ValueError("The file could not be saved on the computer.") from None
    else:
        raise ValueError("This name is already taken in the folder.")
    shutil.rmtree(path, ignore_errors=True)
    return dict(saved=final)


def discard(req):
    path = stage_path(req)
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    return dict(discarded=True)


# Who may open this computer. `connector pair` writes the rules, and only `connector unpair` takes them away.

PAIRED = re.compile(rb'from="([\d.]+)",restrict,pty,command="[^"]*connector\.py" ssh-rsa \S+ connector-android *(.*)')


def caller():
    return os.environ.get("SSH_CONNECTION", "").split(" ")[0]


def rules_file():
    return os.path.expanduser("~/.ssh/authorized_keys")


def control(*args):
    """The `connector` command of this computer."""
    return run(sys.executable, os.path.expanduser("~/.local/bin/connector"), *args)


def access():
    """The devices that hold a key to this computer, one per address."""
    try:
        with open(rules_file(), "rb") as f:
            rules = [PAIRED.fullmatch(line.strip()) for line in f]
    except FileNotFoundError:
        rules = []
    found = {m[1].decode(): m[2].decode("utf-8", "replace") for m in rules if m}
    return dict(allowed=[dict(ip=ip, name=name, current=ip == caller()) for ip, name in found.items()])


def revoke(req):
    ip = req.get("ip")
    if ip not in [device["ip"] for device in access()["allowed"]]:
        raise ValueError("This device has no access any more.")
    if ip == caller():
        raise ValueError("This is the device you are using now.")
    # Its open connections end too. Those of other devices end with them and come back by themselves.
    done = control("unpair", ip)
    if done.returncode:
        raise ValueError(done.stderr.strip() or "The access could not be removed.")
    return access()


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


def reach(port, patience):
    """A connection to a port of this computer."""
    return socket.create_connection(("localhost", port), patience)


def answers_web(port):
    """True for a web server, False for something else, None when it did not say in time."""
    try:
        with reach(port, 0.5) as s:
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
                item["folder"] = workplace(pids[0])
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


def files_server(port):
    """The command that shows the files of a folder."""
    return f"python3 -m http.server {port} --bind 127.0.0.1"


def server_session(name, path, port, command):
    """A session in which the person's own shell runs a command, with the PATH they set up. A prompt follows when it ends."""
    # tmux sets SHELL. A last ; would end the tmux command.
    script = 'printf "%s\\n" "$1"; "$SHELL" -ic "$1"; exec "$SHELL"'
    return tmux("new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "-c", path.replace("#", "##"),
                "-e", f"PORT={port}", "sh", "-c", script, "sh",
                command[:-1] + "\\;" if command.endswith(";") else command)


def serve(req, current):
    """Starts a web server in a tmux session of its own, where its output can be read."""
    port = port_number(req, 1024)
    path = directory_path(req.get("path"))
    command = req.get("command") or files_server(port)
    if not isinstance(command, str) or len(command) > 1000 or re.search(r"[\x00-\x1f\x7f-\x9f]", command):
        raise ValueError("Type the command on one line.")
    if port in listening():
        raise ValueError("This port is already in use.")
    name = base = f"localhost {port}"
    count = 1
    while any(s["name"] == name for s in current):
        count += 1
        name = f"{base} {count}"
    sid = server_session(name, path, port, command)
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
    if not all([finish(p) for p in pids]):
        raise ValueError("This program does not run in a terminal. Stop it in the list of programs.")
    for _ in range(30):
        if port not in listening():
            return dict(ports=ports(), sessions=sessions())
        time.sleep(0.1)
    raise ValueError("The port is still open. Stop its program in its terminal.")


def tunnel(req):
    """Joins this SSH channel to a port of this computer. The app opens one for each connection."""
    port = port_number(req)
    link = reach(port, 5)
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


def database_folder():
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "connector/postgresql"


def database_helper():
    """The command that looks after PostgreSQL, or nothing when it is not here."""
    program = Path.home() / ".local/bin/connector-db"
    return [program] if program.is_file() else []


def database_backups(offset):
    if type(offset) is not int or offset < 0:
        raise ValueError("Invalid position.")
    folder = database_folder() / "backups"
    entries = []
    try:
        with os.scandir(folder) as listing:
            for item in listing:
                if not re.fullmatch(r"personal-\d{8}-\d{6}-[A-Za-z0-9]{6}\.dump", item.name):
                    continue
                try:
                    info = item.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue
                if stat.S_ISREG(info.st_mode):
                    entries.append((info.st_mtime_ns, item.name, info.st_size))
    except FileNotFoundError:
        pass
    entries.sort(reverse=True)
    limit = 20
    offset = min(offset, max(0, (len(entries) - 1) // limit * limit))
    page = [dict(name=name, path=str(folder / name), size=size, modified=timestamp // 10**9,
                 downloadable=size <= LARGEST)
            for timestamp, name, size in entries[offset:offset + limit]]
    return dict(entries=page, offset=offset, previous=max(0, offset - limit) if offset else None,
                next=offset + limit if offset + limit < len(entries) else None)


def database(action, offset=0):
    helper = database_helper()
    if not helper:
        if action == "status":
            return dict(database=dict(state="missing", backups=database_backups(offset)))
        raise ValueError("Install the Connector database helper on this machine.")
    result = subprocess.run([*helper, action], capture_output=True, encoding="utf-8", errors="replace",
                            timeout={"backup": 120, "start": 75}.get(action, 12))
    if result.returncode:
        raise ValueError((result.stderr.strip() or "PostgreSQL did not respond.")[:240])
    if action == "backup":
        return dict(saved=result.stdout.strip())
    if action == "start":
        return database("status")
    return dict(database=dict(json.loads(result.stdout), backups=database_backups(offset)))


# How much of the plans of the coding agents is used. Each tool is asked itself, so its login is never read here,
# and asking uses nothing of the plan.

QUOTA_WAIT = 17  # The phone gives up after 20.
# A request may come without the settings of a login shell, and then these are not in PATH.
TOOLS = ("~/.local/bin", "~/.npm-global/bin", "~/.bun/bin", "~/.nvm/versions/node/*/bin",
         "~/.local/share/fnm/node-versions/*/installation/bin", "/usr/local/bin", "/opt/homebrew/bin")


def tool_path():
    found = [folder for pattern in TOOLS for folder in sorted(glob.glob(os.path.expanduser(pattern)), reverse=True)]
    return os.pathsep.join([os.environ.get("PATH", os.defpath), *found])


def end_tree(program):
    """Ends a program and what it started, which would otherwise keep its output open."""
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(program.pid)], capture_output=True)
        else:
            os.killpg(program.pid, signal.SIGKILL)
    except OSError:
        pass


def converse(args, *lines):
    """What a program answers in JSON, line by line. Its input stays open meanwhile, because Codex ends with it."""
    program = subprocess.Popen(args, stdin=subprocess.PIPE if lines else subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace", start_new_session=True,
                               cwd=os.path.expanduser("~"), env=dict(os.environ, PATH=tool_path()))
    timer = threading.Timer(QUOTA_WAIT, end_tree, [program])
    timer.start()
    try:
        if lines:
            program.stdin.write("".join(json.dumps(line) + "\n" for line in lines))
            program.stdin.flush()
        for line in program.stdout:
            try:
                answer = json.loads(line)
            except ValueError:
                continue
            if isinstance(answer, dict):
                yield answer
    finally:
        timer.cancel()
        try:
            if lines:
                program.stdin.close()
        except OSError:
            pass
        try:
            program.wait(3)  # It may be writing down a renewed login.
        except subprocess.TimeoutExpired:
            end_tree(program)
            program.wait()
        program.stdout.close()


def moment(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() if text else None


def limit(used, minutes, reset, model=None):
    """One limit: how many percent are used, how long its window is, and when it starts anew."""
    return known(used=round(min(100, max(0, used)), 1), minutes=minutes, reset=reset and int(reset), model=model)


def claude_quota(program):
    ask = dict(type="control_request", request_id="quota", request=dict(subtype="get_usage", skip_behaviors=True))
    # Without hooks, plugins and servers of the person, and without a trace in the list of conversations.
    for answer in converse([program, "-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--verbose",
                            "--input-format", "stream-json", "--output-format", "stream-json"], ask):
        if answer.get("type") == "control_response":
            usage = answer["response"].get("response") or {}
            rows = (usage.get("rate_limits") or {}).get("limits") or []
            return usage.get("subscription_type"), [
                limit(row.get("percent_precise", row["percent"]), 300 if row["group"] == "session" else 10080,
                      moment(row.get("resets_at")), scope_name(row.get("scope"))) for row in rows]
    return None, []


def scope_name(scope):
    """The model that a limit is for, when it is not for all of them."""
    if isinstance(scope, dict):
        return scope.get("display_name") or next(filter(None, map(scope_name, scope.values())), None)
    return None


def codex_quota(program):
    for answer in converse([program, "app-server"],
                           dict(id=1, method="initialize", params=dict(clientInfo=dict(name="connector", version="1"))),
                           dict(method="initialized"), dict(id=2, method="account/rateLimits/read")):
        if answer.get("id") == 2:
            result = answer.get("result") or {}
            main = result.get("rateLimits") or {}
            groups = list((result.get("rateLimitsByLimitId") or {}).values()) or [main]
            return main.get("planType"), [
                limit(row["usedPercent"], row.get("windowDurationMins"), row.get("resetsAt"), group.get("limitName"))
                for group in groups for row in (group.get("primary"), group.get("secondary")) if row]
    return None, []


def antigravity_quota(program):
    windows = dict(weekly=10080, daily=1440, monthly=43200)
    for answer in converse([program, "usage", "--json"]):
        groups = ((answer.get("command") or {}).get("data") or {}).get("groups") or []
        rows = [(group, bucket) for group in groups for bucket in group.get("buckets") or []]
        hours = [re.match(r"(\d+) ?h", str(bucket.get("window"))) for _, bucket in rows]
        return None, [
            limit(100 - 100 * bucket["remaining_fraction"], 60 * int(h[1]) if h else windows.get(bucket.get("window")),
                  moment(bucket.get("reset_time")), group.get("name") if len(groups) > 1 else None)
            for (group, bucket), h in zip(rows, hours) if bucket.get("remaining_fraction") is not None]
    return None, []


AGENTS = dict(claude=("claude", claude_quota), codex=("codex", codex_quota), antigravity=("agy", antigravity_quota))


def quota():
    """The agents that are installed here. One without limits is not signed in, has no plan, or is too old to tell."""
    path = tool_path()

    def ask(agent):
        name, read_quota = AGENTS[agent]
        program = shutil.which(name, path=path)
        if not program:
            return None
        try:
            plan, limits = read_quota(program)
        except (OSError, ValueError, LookupError, TypeError, AttributeError):  # Another version may answer in another way.
            plan, limits = None, []
        return known(agent=agent, plan=plan, limits=limits)

    with ThreadPoolExecutor(len(AGENTS)) as pool:
        return dict(quota=[row for row in pool.map(ask, AGENTS) if row])


def handle(req):
    action = req.get("op")
    if action == "database":
        return database("status", req.get("backupOffset", 0))
    if action == "databaseStart":
        return database("start")
    if action == "databaseBackup":
        return database("backup")
    if action == "browse":
        return dict(directory=browse(req))
    if action == "mkdir":
        return dict(directory=make_folder(req))
    if action == "read":
        return dict(file=read_file(req))
    if action in ("put", "putInFolder"):
        return put(req, sys.stdin.buffer)
    if action == "write":
        return write_file(req, sys.stdin.buffer)
    if action == "replace":
        return replace(req, sys.stdin.buffer)
    if action == "tree":
        return tree(req)
    if action == "digest":
        return digest(req)
    if action == "stage":
        return stage(req)
    if action == "deposit":
        return deposit(req, sys.stdin.buffer)
    if action == "commit":
        return commit(req, sys.stdin.buffer)
    if action == "discard":
        return discard(req)
    if action == "access":
        return access()
    if action == "revoke":
        return revoke(req)
    if action in ("renameItem", "moveItem", "trash"):
        return change(action, req)
    if action == "untrash":
        return untrash(req)
    if action == "usage":
        return overview()
    if action == "quota":
        return quota()
    if action == "stopProgram":
        return stop_program(req)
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
            listen_for_bells()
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
            attach(sid)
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
        elif action == "locate":
            return dict(file=locate(sid, req), token=s["token"])
        elif action in ("next", "previous"):
            if len(s["windows"]) > 1:
                tmux(action + "-window", "-t", sid + ":")
                seen(sid + ":")
        elif action == "scrollEnd":
            # Swiping on the phone puts panes of the visible window in copy mode.
            for line in tmux("list-panes", "-t", sid, "-F", "#{pane_id} #{pane_mode}").splitlines():
                pane, _, mode = line.partition(" ")
                leave_copy_mode(f"{sid}:.{pane}", mode)
        elif action in ("window", "closeWindow", "pane", "closePane", "right", "below", "zoom"):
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
                pane = target + "." + pane["id"]  # In full: with psmux each session counts its panes anew.
                if action == "pane":
                    tmux("select-window", "-t", target, ";", "select-pane", "-t", pane)
                elif action == "closePane":
                    if len(win["panes"]) == 1:
                        raise ValueError("This is the only pane. Close the window instead.")
                    tmux("kill-pane", "-t", pane)
                elif action == "zoom":
                    tmux("resize-pane", "-Z", "-t", pane)
                else:
                    tmux("split-window", "-h" if action == "right" else "-v", "-t", pane,
                         "-c", "#{pane_current_path}")
        else:
            raise ValueError("Unknown request.")
    return dict(sessions=sessions())


def asked():
    """What the phone asks for, as `connector` and its request."""
    return os.environ.get("SSH_ORIGINAL_COMMAND", "")


def outward(answer):
    """An answer the way the apps read it. They know paths only as they are here."""
    return answer


if os.name == "nt":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves it out.
    from windows import *  # noqa: F403 Its functions take the place of those with the same name above.
    from windows_machine import *  # noqa: F403


def main():
    try:
        command = asked()
        if not re.fullmatch(r"connector [A-Za-z0-9_-]{1,65536}={0,2}", command):
            raise ValueError("Invalid SSH request.")
        req = json.loads(base64.urlsafe_b64decode(command.split()[1]))
        if req.get("op") == "tunnel":
            return tunnel(req)
        if req.get("op") == "get":
            return get(req, sys.stdout.buffer)
        if req.get("op") == "fetch":
            return fetch(req, sys.stdout.buffer)
        result = outward(handle(req))
    except (ValueError, KeyError, AttributeError, OSError, TypeError, subprocess.TimeoutExpired) as err:
        result = {"error": str(err)[:240]}
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
