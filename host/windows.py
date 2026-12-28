"""What Windows does in its own way. connector.py takes these functions in place of its own.

The apps know only paths that start with /. Outside this file C:\\Users\\me is /C:/Users/me, and / holds the disks."""
import ctypes
import os
import re
import secrets
import shutil
import signal
import struct
import subprocess
import sys
import time
import uuid
from ctypes import wintypes
from pathlib import Path

__all__ = ["TMUX", "TAILSCALE", "WAIT", "absolute", "asked", "attach", "battery", "concealed", "control", "database_folder", "database_helper", "directory_path", "disks", "good_name",
           "inbox", "leads_away", "listen_for_bells", "outward", "own", "quote", "real", "rename_new",
           "rules_file", "storable", "swap", "system", "trash", "untrash", "waiting"]

HERE = os.path.dirname(os.path.abspath(__file__))
kernel = ctypes.WinDLL("kernel32", use_last_error=True) if os.name == "nt" else None
if kernel:
    # sshd starts everything deaf to Ctrl+C, and whatever that starts is deaf as well. The terminals must not be.
    kernel.SetConsoleCtrlHandler(None, False)


def tool(name, *places):
    """Where a program is: beside this file, in one of these places, or wherever Windows finds it."""
    return next((p for p in (os.path.join(HERE, name), *places) if os.path.isfile(p)), None) or shutil.which(name) or name


# sshd says that cmd is the shell of this account. Without that, psmux takes PowerShell or what its settings name.
os.environ.pop("SHELL", None)
# psmux would keep some shells ready for the next window. They stay when their session ends, and nobody could
# delete or rename its folder then.
os.environ["PSMUX_NO_WARM"] = "1"
# psmux speaks the language of tmux.
TMUX = [tool("psmux.exe"), "-u"]
WAIT = 20  # Now and then psmux is busy for some seconds after it made a pane.
TAILSCALE = tool("tailscale.exe", os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), r"Tailscale\tailscale.exe"))


def asked():
    """The first line that arrives, because sshd on Windows gives every request of a connection the command of the first one.

    An app that knows this sends `connector -` as its command. What another one asks for may be long done, so it is not heard."""
    if os.environ.get("SSH_ORIGINAL_COMMAND") != "connector -":
        raise ValueError("Update Connector on the device you hold first. It is too old for a Windows computer.")
    kernel.GetStdHandle.restype = wintypes.HANDLE
    console, mode = wintypes.HANDLE(kernel.GetStdHandle(-10)), wintypes.DWORD()
    terminal = kernel.GetConsoleMode(console, ctypes.byref(mode))
    if terminal:
        kernel.SetConsoleMode(console, mode.value & ~4)  # Nobody needs to see it.
    line = bytearray()
    # One by one, so that what follows is left for whoever reads it.
    while (letter := os.read(0, 1)) not in (b"", b"\n") and len(line) < 1 << 17:
        line += letter
    if terminal:
        kernel.SetConsoleMode(console, mode.value)
    return line.decode("ascii", "replace").strip()


# Names and paths

RESERVED = re.compile(r"(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\..*)?", re.I | re.S)


def storable(name):
    # After a colon comes a hidden part of the file before it, so the file would seem to vanish.
    return not re.search(r'[\x00-\x1f<>:"/\\|?*]|[ .]$', name) and not RESERVED.fullmatch(name)


def good_name(name):
    return isinstance(name, str) and bool(name.strip()) and storable(name)


def wire(path):
    """C:\\Users\\me as the apps know it."""
    return "/" + path.replace("\\", "/").rstrip("/") if re.match(r"[A-Za-z]:(?:[\\/]|$)", path) else path


def absolute(raw):
    """A path of the apps as Windows knows it."""
    if raw == "~" or isinstance(raw, str) and re.match(r"~[\\/]", raw):
        raw = os.path.expanduser(raw)
    if raw == "/":
        raise ValueError("Choose a folder on one of the disks first.")
    found = re.fullmatch(r"/?([A-Za-z]:)(?:[\\/]([^\x00]*))?", raw) if isinstance(raw, str) else None
    if not found or ":" in (found[2] or ""):
        raise ValueError("Start the path with / or ~/.")
    return os.path.normpath(found[1].upper() + "\\" + (found[2] or ""))


PATHS = {"path", "saved", "old", "trashed", "cwd"}


def outward(answer):
    if isinstance(answer, list):
        return [outward(v) for v in answer]
    if isinstance(answer, dict):
        # psmux does not know when something last happened in a session, so nothing is said about it.
        return {k: wire(v) if k in PATHS and isinstance(v, str) else outward(v) for k, v in answer.items() if k != "activity"}
    return answer


def real(path, strict=False):
    found = os.path.realpath(path, strict=strict)
    return os.path.abspath(path) if found.startswith("\\\\") else found  # A disk on the network keeps its letter.


def directory_path(raw):
    raw = absolute(raw)
    try:
        path = real(raw, strict=True)
        with os.scandir(path):  # Only trying tells whether it may be read.
            return path
    except PermissionError:
        raise ValueError("You may not open this folder.") from None
    except NotADirectoryError:
        raise ValueError("This path is not a folder.") from None
    except OSError:
        raise ValueError("This folder no longer exists. Refresh the list.") from None


def disks():
    return [disk.rstrip("\\") for disk in os.listdrives() if os.path.isdir(disk)]  # Not a reader without a disc.


HIDDEN, SYSTEM = 2, 4


def concealed(entry):
    if entry.name.startswith("."):
        return True
    try:
        return bool(entry.stat(follow_symlinks=False).st_file_attributes & (HIDDEN | SYSTEM))
    except OSError:
        return True  # Such as the file that holds the swapped memory.


def leads_away(info):
    return info.st_reparse_tag == 0xA0000003  # A junction. Files that are still in the cloud have other tags.


def known_folder(number, fallback):
    where = ctypes.c_wchar_p()
    done = ctypes.windll.shell32.SHGetKnownFolderPath(
        ctypes.create_string_buffer(uuid.UUID(number).bytes_le), 0, None, ctypes.byref(where))
    path = where.value if done == 0 else None
    ctypes.windll.ole32.CoTaskMemFree(where)
    return path or os.path.join(os.path.expanduser("~"), fallback)


def inbox():
    path = os.path.join(known_folder("374DE290-123F-4565-9164-39C4925E467B", "Downloads"), "Connector")
    os.makedirs(path, exist_ok=True)
    return path


def quote(path):
    if re.fullmatch(r"[\w.:\\/+=@-]+", path):
        return path
    # PowerShell fills in what follows a $ between double quotes, and cmd knows no single ones.
    return "'" + path.replace("'", "''") + "'" if re.search("[$`]", path) else f'"{path}"'


# Changing files

def own(info):
    return True


def swap(draft, path):
    # Keeps who may read the file, when it was made and where it was downloaded from.
    if kernel.ReplaceFileW(ctypes.c_wchar_p(path), ctypes.c_wchar_p(draft), None, 2 | 4, None, None):
        return
    if ctypes.get_last_error() in (5, 32, 33, 1175):
        raise ValueError("Another program has this file open. Close it there and save again.")
    os.replace(draft, path)  # On disks that cannot do the above.


def rename_new(old, new):
    """Renames, but never onto something that exists."""
    try:
        os.rename(old, new)
    except OSError as err:
        if err.winerror == 32:
            raise ValueError("A program on the computer is using this. Close it there first.") from None
        raise


def account_number(process=None):
    """The number Windows knows this account by, which names its folder in the recycle bin. Or the one of a process."""
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    advapi.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi.GetTokenInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    advapi.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p)]
    token, size, text = wintypes.HANDLE(), wintypes.DWORD(), ctypes.c_wchar_p()
    if not advapi.OpenProcessToken(process or kernel.GetCurrentProcess(), 8, ctypes.byref(token)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        user = ctypes.create_string_buffer(256)
        if not advapi.GetTokenInformation(token, 1, user, 256, ctypes.byref(size)) \
                or not advapi.ConvertSidToStringSidW(ctypes.c_void_p.from_buffer(user).value, ctypes.byref(text)):
            raise ctypes.WinError(ctypes.get_last_error())
        return text.value
    finally:
        kernel.CloseHandle(token)
        kernel.LocalFree(text)


BIN_LOOKS = ("[.ShellClassInfo]\r\nCLSID={645FF040-5081-101B-9F08-00AA002F954E}\r\n"
             "LocalizedResourceName=@%SystemRoot%\\system32\\shell32.dll,-8964\r\n")


def recycle_bin(path):
    """This account's part of the recycle bin on the disk of a path."""
    top = os.path.splitdrive(path)[0] + "\\$Recycle.Bin"
    number = account_number()
    folder = os.path.join(top, number)
    try:
        if not os.path.isdir(top):
            raise OSError
        if not os.path.isdir(folder):  # Nothing was deleted here yet.
            os.mkdir(folder)
            # Explorer takes it for damaged, and offers to empty it, unless the account itself is named here.
            if subprocess.run(["icacls", folder, "/inheritance:r", "/grant:r", *(f"*{who}:(OI)(CI)F" for who in (
                    number, "S-1-5-18", "S-1-5-32-544"))], capture_output=True, timeout=10).returncode:
                os.rmdir(folder)
                raise OSError
            looks = os.path.join(folder, "desktop.ini")
            with open(looks, "w", newline="") as f:
                f.write(BIN_LOOKS)
            for item in (looks, folder):
                kernel.SetFileAttributesW(ctypes.c_wchar_p(item), HIDDEN | SYSTEM)
    except OSError:
        raise ValueError("This disk has no trash. Delete it in a terminal.") from None
    return folder


def weight(path):
    total = 0
    for folder, _, names in os.walk(path):
        total += sum(os.lstat(os.path.join(folder, n)).st_size for n in names)
    return total or os.lstat(path).st_size


def trash(path):
    """Into the recycle bin, the way Explorer writes it down. Asking Windows to do it could erase what is too large."""
    folder = recycle_bin(path)
    if (path + "\\").lower().startswith(os.path.dirname(folder).lower() + "\\"):
        raise ValueError("This is the trash itself.")
    size = weight(path)
    when = time.time_ns() // 100 + 116444736000000000  # Since 1601
    text = path.encode("utf-16-le") + b"\0\0"
    for _ in range(100):
        name = "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") for _ in range(6)) + os.path.splitext(path)[1]
        note, item = os.path.join(folder, "$I" + name), os.path.join(folder, "$R" + name)
        if os.path.lexists(item):
            continue
        try:
            with open(note, "xb") as f:
                f.write(struct.pack("<qqqi", 2, size, when, len(text) // 2) + text)
        except FileExistsError:
            continue
        try:
            rename_new(path, item)
        except (OSError, ValueError):
            os.unlink(note)
            raise
        return dict(old=path, trashed=item)
    raise OSError


def untrash(req):
    item = absolute(req.get("path"))
    folder, name = os.path.split(item)
    if folder.lower() != recycle_bin(item).lower() or not name.startswith("$R"):
        raise ValueError("This is not in the trash.")
    note = os.path.join(folder, "$I" + name[2:])
    try:
        with open(note, "rb") as f:
            data = f.read(1 << 17)
        kind, _, _, length = struct.unpack_from("<qqqi", data)
        if kind != 2:
            raise OSError
        path = data[28:28 + 2 * length].decode("utf-16-le").rstrip("\0")
        os.rename(item, path)
        os.unlink(note)
    except FileExistsError:
        raise ValueError("Something else has this name now. It is still in the trash.") from None
    except (OSError, struct.error, UnicodeDecodeError):
        raise ValueError("It could not be put back. Look in the trash on the computer.") from None
    return dict(old=item, path=path)


# Sessions

def listen_for_bells():
    pass


def waiting(activity, flag, mark):
    return False


def attach(sid):
    # A program here cannot become another one, so this one stays until it ends.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    os._exit(subprocess.call([*TMUX, "attach-session", "-t", sid]) & 0xFF)


# Who may log in

def administrator():
    """Whether this account is one, also in a window that was not opened as such."""
    try:
        groups = subprocess.run(["whoami", "/groups", "/fo", "csv", "/nh"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return False
    return '"S-1-5-32-544"' in groups


def rules_file():
    # sshd reads the keys of all administrators from one file.
    if administrator():
        return os.path.join(os.environ.get("ProgramData", r"C:\ProgramData"), r"ssh\administrators_authorized_keys")
    return os.path.join(os.path.expanduser("~"), r".ssh\authorized_keys")


def control(*args):
    return subprocess.run([sys.executable, os.path.join(HERE, "manage.py"), *args], capture_output=True,
                          encoding="utf-8", errors="replace", timeout=20)


# The database

def database_folder():
    return Path(HERE, "postgresql")


def database_helper():
    return [sys.executable, "-I", os.path.join(HERE, "windows_database.py")]


# This computer

class Memory(ctypes.Structure):
    _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
        (name, ctypes.c_uint64) for name in ("total", "free", "page_total", "page_free", "virtual", "virtual_free", "extended")]


class Power(ctypes.Structure):
    _fields_ = [(name, ctypes.c_ubyte) for name in ("plugged", "flag", "percent", "saver")] + [
        ("left", ctypes.c_uint32), ("whole", ctypes.c_uint32)]


def battery():
    power = Power()
    if not kernel.GetSystemPowerStatus(ctypes.byref(power)) or power.flag & 128 or power.percent > 100:
        return None
    return dict(level=power.percent, charging=power.plugged == 1)


def system():
    info = dict(now=int(time.time()))
    memory = Memory(length=ctypes.sizeof(Memory))
    if kernel.GlobalMemoryStatusEx(ctypes.byref(memory)):
        info["memory"] = memory.load
    try:
        disk = shutil.disk_usage(os.path.expanduser("~"))
        info["disk"] = round(100 * disk.used / (disk.used + disk.free))
    except (OSError, ZeroDivisionError):
        pass
    if power := battery():
        info.update(battery=power["level"], charging=power["charging"])
    return info
