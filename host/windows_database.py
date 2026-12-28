"""connector-db: a PostgreSQL of this account's own, the same as database.sh makes on Linux."""
import ctypes
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # -I leaves it out.
import windows  # noqa: E402

PORT = 5432
OWNER = "postgres"
# One version that is known to work. Another 18 can take its place; a 19 could not read what this one wrote.
VERSION = "18.6-3"
PACKAGE = (f"postgresql-{VERSION}-windows-x64-binaries.zip", "https://get.enterprisedb.com/postgresql/",
           "59f8ce701c63c2ed623c665a5e51b3ef6f2e37ccf837b68ffeed0742d0ae6abd")
RUNTIME = ("VC_redist.x64.exe", "https://download.visualstudio.microsoft.com/download/pr/ced55bd0-7b56-4221-832d-ba87f2f40e8c/"
           "CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/",
           "cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b")
# pgAdmin and what only programmers need stay out: 130 MB instead of 1 GB.
NEEDED = re.compile(r"pgsql/(?:(?:bin|lib|share)/(?!pgxs/|pkgconfig/|wx|stackbuilder|test)[^\0]*(?<!\.lib)(?<!\.a)|(?:server|command)\w*\.txt)")


def ascii_path(path):
    """PostgreSQL cannot open a path with letters that the old code page of Windows lacks. Its short name has none."""
    text = str(path)
    if not text.isascii():
        short = ctypes.create_unicode_buffer(1024)
        if windows.kernel.GetShortPathNameW(text, short, 1024) and short.value.isascii():
            return Path(short.value)
        raise ValueError("PostgreSQL cannot use a folder with these letters: " + text)
    return path


STATE = HERE / "postgresql"
PROGRAMS = STATE / VERSION
NOTE = "owner.pgpass"  # The password of OWNER. Windows has no way to ask who is at the other end of a connection.


def call(name, *args, **options):
    at = ascii_path(STATE)
    options = dict(stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace") | options
    return subprocess.run([str(at / VERSION / "bin" / (name + ".exe")), *map(str, args)],
                          env=dict(os.environ, PGPASSFILE=str(at / NOTE), PGCLIENTENCODING="UTF8"), **options)


def server(*args, **options):
    return call("pg_ctl", "-D", ascii_path(STATE) / "data", *args, **options)


def client(name, *args, **options):
    return call(name, "-w", "-h", "127.0.0.1", "-p", PORT, "-U", OWNER, *args, **options)


def checked(done, problem):
    if done.returncode:
        said = (done.stderr or "").strip()
        raise ValueError(said or problem)
    return done


def initialized():
    return (STATE / "data/PG_VERSION").is_file() and PROGRAMS.is_dir()


def on():
    return server("status").returncode == 0


def status():
    if not initialized():
        found = dict(state="uninitialized")
    elif on() and call("pg_isready", "-q", "-h", "127.0.0.1", "-p", PORT, "-d", "postgres").returncode == 0:
        found = dict(state="ready", port=PORT, database="personal", user="connector_user")
    else:
        found = dict(state="stopped")
    print(json.dumps(found))


def start():
    if not initialized():
        raise ValueError("Run connector-db setup first.")
    if on():
        return
    try:
        socket.create_connection(("127.0.0.1", PORT), 1).close()
    except OSError:
        pass
    else:
        raise ValueError("Another program uses port 5432 on this computer. Stop it first.")
    # Without a window of its own it would end with the terminal it was started in. It also keeps what it is
    # given to write to, so whoever waits for the end of that would wait for the end of the database.
    quiet = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, capture_output=False)
    order = ("-w", "-t", "60", "-l", ascii_path(STATE) / "postgresql.log", "-o", f"-h 127.0.0.1 -p {PORT}", "start")
    try:
        done = server(*order, creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_BREAKAWAY_FROM_JOB, **quiet)
    except PermissionError:  # Whoever started this does not let it go.
        done = server(*order, creationflags=subprocess.CREATE_NO_WINDOW, **quiet)
    if done.returncode:
        raise ValueError("PostgreSQL did not start. Look in postgresql.log on the computer.")


def stop():
    if initialized() and on():
        checked(server("-w", "-m", "fast", "stop"), "PostgreSQL did not stop.")


def password():
    if client("psql", "-X", "-d", "postgres", "-c", r"\password connector_user", stdin=None, capture_output=False).returncode:
        raise SystemExit("The password was not changed.")


def backup():
    folder = STATE / "backups"
    folder.mkdir(parents=True, exist_ok=True)
    name = f"personal-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}"
    draft = folder / ("." + name)
    try:
        checked(client("pg_dump", "-Fc", "-f", ascii_path(folder) / draft.name, "personal"), "The backup failed.")
        draft.rename(folder / (name + ".dump"))
    finally:
        draft.unlink(missing_ok=True)
    print(folder / (name + ".dump"))


# Setting up

def get_programs():
    from windows_manage import fetched
    print(f"Getting PostgreSQL {VERSION}, 344 MB. It needs 130 MB later.")
    draft = STATE / "new"
    shutil.rmtree(draft, ignore_errors=True)
    with fetched(*PACKAGE) as package, zipfile.ZipFile(package) as z:
        z.extractall(draft, [name for name in z.namelist() if NEEDED.fullmatch(name)])
    (draft / "pgsql").rename(PROGRAMS)
    draft.rmdir()


def works():
    return call("postgres", "--version").returncode == 0


def get_runtime():
    """PostgreSQL needs a part of Visual C++ that most computers have by now, but a new one does not."""
    from windows_manage import as_administrator, fetched
    print("PostgreSQL needs the Visual C++ runtime of Microsoft. Windows asks once for permission to install it.")
    with fetched(*RUNTIME) as program:
        as_administrator(program, "/install /quiet /norestart", "connector-db setup")
    if not works():
        raise SystemExit("PostgreSQL does not run on this computer.")


def setup():
    (STATE / "backups").mkdir(parents=True, exist_ok=True)
    if not PROGRAMS.is_dir():
        get_programs()
    if not works():
        get_runtime()
    if not initialized():
        print("Making the database.")
        secret, note = secrets.token_urlsafe(24), STATE / "new-password"
        (STATE / NOTE).write_text(f"127.0.0.1:{PORT}:*:{OWNER}:{secret}\n")
        try:
            note.write_text(secret)
            checked(call("initdb", "-D", ascii_path(STATE) / "data", "-U", OWNER, "-A", "scram-sha-256", "--locale=C", "-E", "UTF8",
                         "--pwfile", ascii_path(STATE) / note.name), "The database could not be made.")
        finally:
            note.unlink(missing_ok=True)
    start()
    checked(client("psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", "postgres", stdin=None, input=r"""
SELECT 'CREATE ROLE connector_user LOGIN' WHERE NOT EXISTS
  (SELECT 1 FROM pg_roles WHERE rolname = 'connector_user') \gexec
SELECT 'CREATE DATABASE personal OWNER connector_user' WHERE NOT EXISTS
  (SELECT 1 FROM pg_database WHERE datname = 'personal') \gexec
"""), "The database could not be made.")
    print("PostgreSQL is running. Next, choose a password for it:  connector-db password")


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    windows.kernel.SetErrorMode(1)  # No window about a missing part. It would wait for somebody at the computer.
    commands = dict(setup=setup, start=start, stop=stop, status=status, password=password, backup=backup)
    chosen = commands.get((sys.argv[1:] or ["status"])[0])
    if not chosen:
        raise SystemExit("Usage: connector-db {setup|start|stop|status|password|backup}")
    try:
        chosen()
    except (ValueError, OSError) as err:
        raise SystemExit(str(err)) from None


if __name__ == "__main__":
    main()
