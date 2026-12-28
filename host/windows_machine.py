"""What a Windows computer is made of, and what runs on it. connector.py takes these functions in place of its own.

Windows has a service that knows all of this (WMI), but it does not answer a standard account that came through SSH. So
this asks the system itself, which tells every account. Only how busy a graphics card is, and how fast the processor
runs now, it tells administrators alone. It has no word for fans, nor for the heat of the processor."""
import base64
import ctypes
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import time
import uuid
from ctypes import wintypes
from functools import cache

import windows

__all__ = ["COMMON", "KEEP", "TICKS", "about", "ancestors", "cards", "chip_name", "connected", "core_of", "counters", "files_server",
           "finish", "holders", "label", "listening", "memory", "pace", "processes", "program", "reach", "sensors",
           "server_session", "slow_threads", "storage", "workplace"]

NT = os.name == "nt"
kernel = windows.kernel
native = ctypes.WinDLL("ntdll") if NT else None


def ask(kind, size=1 << 16):
    """An answer of the system about itself, as bytes."""
    needed = wintypes.ULONG(size)
    while True:
        answer = ctypes.create_string_buffer(needed.value)
        status = native.NtQuerySystemInformation(kind, answer, len(answer), ctypes.byref(needed)) & 0xFFFFFFFF
        if status == 0:
            return answer
        if status != 0xC0000004:  # Too little room
            raise OSError(f"Windows did not answer: {status:x}")
        needed.value = max(needed.value, len(answer)) + (1 << 16)


def registry(path, name):
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path) as key:
            return winreg.QueryValueEx(key, name)[0]
    except OSError:
        return None


def only(**facts):
    return {k: v for k, v in facts.items() if v not in (None, "", [])}


# Programs

TICKS = 10**7
COMMON = ("bin", "sbin", "scripts", "system32", "syswow64", "windows")
# What keeps the desktop, the terminals or this connection alive.
KEEP = re.compile(r"(?:psmux|sshd.*|conhost|openconsole|explorer|sihost|ctfmon|taskhostw|runtimebroker|svchost|dllhost|winlogon|dwm|csrss|smss"
                  r"|wininit|services|lsass|fontdrvhost|userinit|logonui|tailscale.*|\w+experiencehost|searchhost|shellhost|textinputhost)$", re.I)


def opened(pid, rights):
    kernel.OpenProcess.restype = wintypes.HANDLE
    process = kernel.OpenProcess(rights, False, pid)
    return wintypes.HANDLE(process) if process else None


@cache
def me():
    return windows.account_number()


def processes():
    """Every program on this computer but the system's own, as {pid: facts}."""
    answer, found, at = ask(5, 1 << 19), {}, 0
    while True:
        following, _, private = struct.unpack_from("<IIq", answer, at)
        born, user, inside, length, _, name = struct.unpack_from("<qqqHHxxxxQ", answer, at + 32)
        pid, parent = struct.unpack_from("<QQ", answer, at + 80)
        name = ctypes.wstring_at(name, length // 2) if name else ""
        if pid > 4 and (parent != 4 or name.lower().endswith(".exe")):
            found[pid] = dict(name=re.sub(r"\.exe$", "", name, flags=re.I), source="", parent=parent, ticks=user + inside,
                              start=born // 10**4, memory=private, mine=False)  # The apps cannot count finer than that.
        if not following:
            break
        at += following
    for pid, p in found.items():
        # Windows uses numbers again, so the parent may be gone and its number belong to a younger program.
        if (up := found.get(p["parent"])) and up["start"] > p["start"]:
            p["parent"] = 0
        if not (process := opened(pid, 0x1000)):
            continue
        try:
            path, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
            if kernel.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size)):
                p["source"] = os.path.normcase(path.value)
            p["mine"] = windows.account_number(process) == me()
        except OSError:
            pass
        finally:
            kernel.CloseHandle(process)
    return found


def ancestors(pid):
    now = processes()
    while pid in now:
        yield pid
        pid = now[pid]["parent"]


def program(pid):
    return processes().get(pid, {}).get("name", "")


def workplace(pid):
    """The name of the folder a program works in, which only its own memory tells."""
    if not (process := opened(pid, 0x410)):
        return ""
    def peek(at, form):
        part = ctypes.create_string_buffer(struct.calcsize(form))
        if not kernel.ReadProcessMemory(process, ctypes.c_void_p(at), part, ctypes.c_size_t(len(part)), None):
            raise OSError
        return struct.unpack(form, part.raw)
    try:
        basics = ctypes.create_string_buffer(48)
        if native.NtQueryInformationProcess(process, 0, basics, 48, None):
            return ""
        settings, = peek(struct.unpack_from("<Q", basics, 8)[0] + 0x20, "<Q")
        length, _, text = peek(settings + 0x38, "<HHxxxxQ")
        folder = peek(text, f"{length}s")[0].decode("utf-16-le", "replace").rstrip("\\")
    except OSError:
        return ""
    finally:
        kernel.CloseHandle(process)
    # Many programs without a place of their own work in the folder of Windows.
    return "" if (folder + "\\").lower().startswith(os.environ.get("SystemRoot", r"C:\Windows").lower() + "\\") else os.path.basename(folder) or folder


def finish(pid, force=False):
    if not (process := opened(pid, 0x100001)):  # To end it, and to wait for it
        return pid not in processes()
    try:
        if force:
            return bool(kernel.TerminateProcess(process, 1))
        # Windows has no way to ask any program. One in a terminal understands Ctrl+C, so press it there. This one is
        # in that terminal too for a moment, and has to live on.
        kernel.SetConsoleCtrlHandler(None, True)
        kernel.FreeConsole()
        if not kernel.AttachConsole(pid):
            return kernel.WaitForSingleObject(process, 500) == 0  # It may have been about to end.
        asked = kernel.GenerateConsoleCtrlEvent(0, 0)
        kernel.FreeConsole()
        return bool(asked)
    finally:
        kernel.CloseHandle(process)


# Web pages that run on this computer

# Windows itself answers there, for printers, for sharing films and for administrators.
OWN_PAGES = {2869, 5357, 5358, 5985, 5986, 10243, 10245, 10246, 47001}
SERVICES = {"svchost", "services", "lsass", "wininit", "spoolsv", "system"}  # They talk to each other there.


def listeners():
    """What listens for this computer itself, as (family, port, pid)."""
    table = ctypes.windll.iphlpapi.GetExtendedTcpTable
    for family, row, near in ((socket.AF_INET, 24, (b"\x7f\0\0\1", bytes(4))), (socket.AF_INET6, 56, (bytes(15) + b"\1", bytes(16)))):
        size = wintypes.DWORD(1 << 16)
        for _ in range(5):
            rows = ctypes.create_string_buffer(size.value)
            if (status := table(rows, ctypes.byref(size), False, int(family), 3, 0)) != 122:  # Too little room
                break
        if status:
            continue
        for at in range(4, 4 + row * struct.unpack_from("<I", rows)[0], row):
            line = rows.raw[at:at + row]
            address, port, pid = (line[4:8], line[8:10], line[20:24]) if row == 24 else (line[:16], line[20:22], line[52:56])
            if address in near:
                yield family, int.from_bytes(port, "big"), int.from_bytes(pid, "little")


def listening():
    now, found = processes(), {}
    for _, port, pid in listeners():
        p = now.get(pid, dict(name="", mine=False))
        name = p["name"].lower()
        if port >= 1024 and name != "psmux" and (port not in OWN_PAGES if pid == 4 else p["mine"] or name not in SERVICES):
            found.setdefault(port, set()).add(pid)
    return found


def holders():
    return {pid: {pid} for pid, p in processes().items() if p["mine"]}


def reach(port, patience):
    # Windows tries for two seconds before it believes that nobody listens, so ask only where somebody does.
    families = {family for family, number, _ in listeners() if number == port}
    return socket.create_connection(("::1" if families == {socket.AF_INET6} else "127.0.0.1", port), patience)


def files_server(port):
    return f'& "{sys.executable}" -m http.server {port} --bind 127.0.0.1'


def server_session(name, path, port, command):
    # In the shell that psmux takes, too. It reads its whole task from one word, so nothing in it can be misread on the way.
    shell = shutil.which("pwsh.exe") or shutil.which("powershell.exe") or "powershell.exe"
    task = f"$PORT = {port}; $env:PORT = '{port}'\nWrite-Host '{command.replace(chr(39), chr(39) * 2)}'\n{command}"
    policy = r"SOFTWARE\Microsoft\PowerShell\1\ShellIds\Microsoft.PowerShell"
    # Where nobody chose otherwise, Windows PowerShell runs no scripts, and npm is one.
    rules = [] if registry(policy, "ExecutionPolicy") or "pwsh" in os.path.basename(shell).lower() else ["-ExecutionPolicy", "RemoteSigned"]
    p = subprocess.run([*windows.TMUX, "new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "-c", path.replace("#", "##"),
                        shell, "-NoLogo", "-NoExit", *rules, "-EncodedCommand", base64.b64encode(task.encode("utf-16-le")).decode()],
                       capture_output=True, encoding="utf-8", errors="replace", timeout=windows.WAIT)
    if p.returncode or not p.stdout.strip():
        raise ValueError(p.stderr.strip()[:200] or "The web server could not be started.")
    return p.stdout.strip()


# The parts of the computer

class Gauge:
    """Counters of Windows that need two looks, and an account that may look."""

    PATHS = dict(pace=r"\Processor Information(_Total)\% Processor Performance", engines=r"\GPU Engine(*)\Utilization Percentage",
                 memory=r"\GPU Adapter Memory(*)\Dedicated Usage")

    def __init__(self):
        self.pdh, self.query, self.all = ctypes.WinDLL("pdh"), wintypes.HANDLE(), {}
        self.pdh.PdhOpenQueryW(None, None, ctypes.byref(self.query))
        for name, path in self.PATHS.items():
            counter = wintypes.HANDLE()
            if self.pdh.PdhAddEnglishCounterW(self.query, path, None, ctypes.byref(counter)) == 0:
                self.all[name] = counter
        self.look()

    def look(self):
        if self.all:
            self.pdh.PdhCollectQueryData(self.query)

    def read(self, name):
        """The values of a counter, as [(what it is of, value)]."""
        if name not in self.all:
            return []
        size, count = wintypes.DWORD(0), wintypes.DWORD(0)
        ask = lambda room: self.pdh.PdhGetFormattedCounterArrayW(self.all[name], 0x200, ctypes.byref(size), ctypes.byref(count), room)
        ask(None)
        items = ctypes.create_string_buffer(max(1, size.value))
        if ask(items):
            return []
        rows = [struct.unpack_from("<QIxxxxd", items, 24 * i) for i in range(count.value)]
        return [(ctypes.wstring_at(text), value) for text, status, value in rows if status in (0, 1)]


gauge = None


class Link(ctypes.Structure):
    """MIB_IF_ROW2"""
    _fields_ = [("luid", ctypes.c_uint64), ("index", ctypes.c_uint32), ("guid", ctypes.c_ubyte * 16), ("alias", ctypes.c_uint16 * 257),
                ("description", ctypes.c_uint16 * 257), ("length", ctypes.c_uint32), ("address", ctypes.c_ubyte * 32),
                ("permanent", ctypes.c_ubyte * 32), *((name, ctypes.c_uint32) for name in (
                    "mtu", "type", "tunnel", "media", "medium", "access", "direction")), ("flags", ctypes.c_ubyte),
                ("state", ctypes.c_uint32), ("admin", ctypes.c_uint32), ("plugged", ctypes.c_uint32), ("network", ctypes.c_ubyte * 16),
                ("connection", ctypes.c_uint32), ("send_speed", ctypes.c_uint64), ("receive_speed", ctypes.c_uint64),
                ("received", ctypes.c_uint64), ("counts", ctypes.c_uint64 * 8), ("sent", ctypes.c_uint64), ("more", ctypes.c_uint64 * 8)]


def links():
    """The network cards, as (type, whether it is in use, bytes received, bytes sent)."""
    api, table = ctypes.windll.iphlpapi, ctypes.c_void_p()
    if api.GetIfTable2(ctypes.byref(table)):
        return []
    try:
        count = ctypes.c_uint32.from_address(table.value).value
        rows = (Link * count).from_address(table.value + 8)
        return [(row.type, row.state == 1, row.received, row.sent) for row in rows if row.flags & 1]  # Not the ones made of software.
    finally:
        api.FreeMibTable(table)


def connected():
    return [kind == 71 for kind, used, _, _ in links() if used]


def tell(drive, code, question=b""):
    """What a disk says about itself. That needs no rights, unlike to read from it."""
    answer, size = ctypes.create_string_buffer(1024), wintypes.DWORD()
    if not kernel.DeviceIoControl(drive, code, question or None, len(question), answer, 1024, ctypes.byref(size), None):
        return b""
    return answer.raw[:size.value]


def drives():
    """The disks in this computer, without those made of software."""
    kernel.CreateFileW.restype = wintypes.HANDLE
    found = []
    for number in range(16):
        drive = kernel.CreateFileW(rf"\\.\PhysicalDrive{number}", 0, 3, None, 3, 0, None)
        if drive in (None, wintypes.HANDLE(-1).value):
            continue
        drive = wintypes.HANDLE(drive)
        try:
            facts = {what: tell(drive, 0x2D1400, struct.pack("<III", number, 0, 0)) for what, number in (("kind", 0), ("spins", 7), ("heat", 52))}
            size, moved, kind, spins, heat = tell(drive, 0x700A0), tell(drive, 0x70020), *facts.values()
            if len(size) < 32 or len(kind) < 32 or kind[10] or struct.unpack_from("<I", kind, 28)[0] in (14, 15, 16):
                continue
            temps = [t for at in range(26, len(heat) - 1, 16) if 0 < (t := struct.unpack_from("<h", heat, at)[0]) < 150]
            found.append(dict(size=struct.unpack_from("<q", size, 24)[0], temp=temps[0] if temps else None,
                              kind=("HDD" if spins[8] else "SSD") if len(spins) > 8 else "",
                              moved=struct.unpack_from("<qq", moved) if len(moved) >= 16 else (0, 0)))
        finally:
            kernel.CloseHandle(drive)
    return found


def counters():
    global gauge
    if gauge is None:
        gauge = Gauge()
    else:
        gauge.look()
    answer = ask(8)
    threads = {}
    for n in range(min(os.cpu_count() or 1, 64)):  # It tells about one group of processors, which has no more.
        idle, inside, user = struct.unpack_from("<qqq", answer, 48 * n)
        threads[n] = (inside + user - idle, inside + user)
    disks, cards = [d["moved"] for d in drives()], links()
    moved = [sum(d[0] for d in disks), sum(d[1] for d in disks), sum(c[2] for c in cards), sum(c[3] for c in cards)]
    return dict(threads=threads, moved=moved, at=time.monotonic())


CHIP = r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"


def chip_name():
    return registry(CHIP, "ProcessorNameString") or ""


@cache
def cores():
    """The core of each thread and its class, where a higher one is faster, as {thread: (core, class)}."""
    size = wintypes.DWORD(0)
    kernel.GetLogicalProcessorInformationEx(0, None, ctypes.byref(size))
    answer, found, at = ctypes.create_string_buffer(size.value), {}, 0
    if not kernel.GetLogicalProcessorInformationEx(0, answer, ctypes.byref(size)):
        return found
    while at < size.value:
        length, = struct.unpack_from("<I", answer, at + 4)
        mask, group = struct.unpack_from("<QH", answer, at + 32)
        if group == 0:
            found.update({n: (at, answer.raw[at + 9]) for n in range(64) if mask >> n & 1})
        at += length
    return found


def core_of(n):
    return str(cores()[n][0]) if n in cores() else ""


def slow_threads(threads):
    best = max((kind for _, kind in cores().values()), default=0)
    return {n for n in threads if n in cores() and cores()[n][1] < best}


def pace(n):
    share, base = gauge.read("pace") if gauge else [], registry(CHIP, "~MHz")
    return share[0][1] * base / 1e5 if share and base else None


def sensors():
    return []


STICKS = {0x12: "DDR", 0x13: "DDR2", 0x18: "DDR3", 0x1A: "DDR4", 0x1B: "LPDDR", 0x1C: "LPDDR2", 0x1D: "LPDDR3", 0x1E: "LPDDR4", 0x22: "DDR5", 0x23: "LPDDR5"}


def sticks(table):
    """The memory in each slot, as the firmware wrote it down. An empty slot is None."""
    found, at = [], 0
    while at + 4 <= len(table):
        kind, length = table[at], table[at + 1]
        end = table.find(b"\0\0", at + length)
        if length < 4 or end < 0:
            break
        part, words = table[at:at + length], table[at + length:end].split(b"\0")
        at = end + 2
        if kind != 17 or length < 0x17:
            continue
        number = lambda place, form="<H": struct.unpack_from(form, part, place)[0] if place + struct.calcsize(form) <= length else 0
        size = number(0x0C)
        size = number(0x1C, "<I") * 2**20 if size == 0x7FFF else (size & 0x7FFF) * 2**10 if size & 0x8000 else size * 2**20
        maker = words[part[0x17] - 1].decode("ascii", "replace").strip() if length > 0x17 and 0 < part[0x17] <= len(words) else ""
        speed = next((v for v in (number(0x20), number(0x15)) if v not in (0, 0xFFFF)), None)
        found.append(only(size=size, type=STICKS.get(part[0x12]), maker=maker, speed=speed) if 0 < size and number(0x0C) != 0xFFFF else None)
    return found


def memory(chips):
    now = windows.Memory(length=ctypes.sizeof(windows.Memory))
    if not kernel.GlobalMemoryStatusEx(ctypes.byref(now)):
        return None
    swap = [0, 0]
    pages, at = ask(18), 0
    while True:
        following, *sizes = struct.unpack_from("<III", pages, at)
        swap = [a + b * 4096 for a, b in zip(swap, sizes)]
        if not following:
            break
        at += following
    size = kernel.GetSystemFirmwareTable(0x52534D42, 0, None, 0)
    table = ctypes.create_string_buffer(max(8, size))
    kernel.GetSystemFirmwareTable(0x52534D42, 0, table, size)
    slots = sticks(table.raw[8:])
    filled = [s for s in slots if s]
    return only(total=now.total, used=now.total - now.free, swap=swap[0], swapped=swap[1], sticks=filled, slots=len(slots) if filled else None)


def storage(system_name, chips):
    places = []
    for disk in windows.disks():
        if kernel.GetDriveTypeW(disk + "\\") != 3:  # Not a stick, a disc or the network
            continue
        name = ctypes.create_unicode_buffer(261)
        kernel.GetVolumeInformationW(disk + "\\", name, 261, None, None, None, None, 0)
        try:
            use = shutil.disk_usage(disk + "\\")
        except OSError:
            continue
        if use.total > 2**30:
            home = disk.lower() == os.environ.get("SystemDrive", "C:").lower()
            places.append((not home, disk, dict(name=f"{name.value or 'Windows'} ({disk})" if name.value or home else disk, used=use.used, free=use.free)))
    found = drives()
    kinds = {d["kind"] for d in found}
    return only(size=sum(d["size"] for d in found), count=len(found), kind=kinds.pop() if len(kinds) == 1 else None,
                temp=max((d["temp"] for d in found if d["temp"]), default=None), places=[p for _, _, p in sorted(places, key=lambda p: p[:2])])


class Key(ctypes.Structure):
    _fields_ = [("group", ctypes.c_ubyte * 16), ("number", ctypes.c_uint32)]


def fact(device, number):
    """Something Windows knows about a device, as bytes."""
    key = Key((ctypes.c_ubyte * 16)(*uuid.UUID("a45c254e-df1c-4efd-8020-67d146a850e0").bytes_le), number)
    kind, size, value = wintypes.ULONG(), wintypes.ULONG(2048), ctypes.create_string_buffer(2048)
    if ctypes.windll.cfgmgr32.CM_Get_DevNode_PropertyW(device, ctypes.byref(key), ctypes.byref(kind), value, ctypes.byref(size), 0):
        return b""
    return value.raw[:size.value]


def adapters():
    """The number under which the counters know each graphics card, as {(bus, device, function): number}."""
    api, room = ctypes.windll.gdi32, ctypes.create_string_buffer(20 * 32)
    question = ctypes.create_string_buffer(struct.pack("<IIQ", 32, 0, ctypes.addressof(room)), 16)
    if api.D3DKMTEnumAdapters2(question):
        return {}
    found = {}
    for i in range(struct.unpack_from("<I", question)[0]):
        handle, low, high = struct.unpack_from("<III", room, 20 * i)
        place = ctypes.create_string_buffer(12)
        if api.D3DKMTQueryAdapterInfo(ctypes.create_string_buffer(struct.pack("<IIQII", handle, 6, ctypes.addressof(place), 12, 0), 24)) == 0:
            found[struct.unpack("<III", place.raw)] = f"luid_0x{high:08x}_0x{low:08x}"
        api.D3DKMTCloseAdapter(ctypes.byref(ctypes.c_uint32(handle)))
    return found


def cards():
    api, group, size = ctypes.windll.cfgmgr32, "{4d36e968-e325-11ce-bfc1-08002be10318}", wintypes.ULONG()
    if api.CM_Get_Device_ID_List_SizeW(ctypes.byref(size), group, 0x300):  # The ones that are there now
        return
    names = ctypes.create_unicode_buffer(size.value)
    if api.CM_Get_Device_ID_ListW(group, names, size, 0x300):
        return
    numbers = adapters()
    for name in names[:].split("\0"):
        maker, device = re.match(r"PCI\\VEN_([0-9A-F]{4})", name, re.I), wintypes.DWORD()
        if not maker or api.CM_Locate_DevNodeW(ctypes.byref(device), name, 0):
            continue
        bus, place, power, driver = (fact(device, n) for n in (23, 30, 32, 11))
        text = lambda value: value.decode("utf-16-le", "replace").rstrip("\0")
        where = (int.from_bytes(bus, "little"), int.from_bytes(place, "little") >> 16, int.from_bytes(place, "little") & 0xFFFF)
        facts = {}
        if len(power) >= 8 and struct.unpack_from("<I", power, 4)[0] == 4:
            facts["asleep"] = True
        elif (number := numbers.get(where)) and gauge:
            engines = {}
            for engine, use in gauge.read("engines"):  # One for each program and each part of the card.
                if number in engine.lower():
                    part = engine[engine.find("_phys_"):]
                    engines[part] = engines.get(part, 0) + use
            used = [value for card, value in gauge.read("memory") if number in card.lower()]
            total = registry(r"SYSTEM\CurrentControlSet\Control\Class" + "\\" + text(driver), "HardwareInformation.qwMemorySize")
            facts = only(use=min(100, max(engines.values())) if engines else None)
            if used and isinstance(total, int) and used[0] <= total:
                facts.update(memory=used[0], total=total)
        brand = {"10DE": "NVIDIA", "1002": "AMD", "8086": "Intel"}.get(maker[1].upper(), "")
        yield "0000:%02x:%02x.%x" % where, brand, re.sub(r"\((?:R|TM)\)|^Intel(?:\(R\))? ", "", text(fact(device, 14) or fact(device, 2))), facts


def label():
    bios = r"HARDWARE\DESCRIPTION\System\BIOS"
    # Lenovo puts a number where others put the name.
    return registry(bios, "SystemVersion" if (registry(bios, "SystemManufacturer") or "").upper() == "LENOVO" else "SystemProductName") or ""


def about():
    path = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion"
    name = registry(path, "ProductName") or "Windows"
    if int(registry(path, "CurrentBuild") or 0) >= 22000:
        name = name.replace("Windows 10", "Windows 11")  # Windows 11 still writes the old name there.
    kernel.GetTickCount64.restype = ctypes.c_uint64
    return f"{name} {registry(path, 'DisplayVersion') or ''}".strip(), kernel.GetTickCount64() / 1000
