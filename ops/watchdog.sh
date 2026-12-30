#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
exec python3 - "$@" <<'PY'
import argparse
import fcntl
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--dry-run", action="store_true")
dry = parser.parse_args().dry_run
env = os.environ
env["LC_ALL"] = "C"
url = env.get("WATCHDOG_HEALTH_URL", "https://queue.omni-book.site/api/health")
backup = Path(env.get("WATCHDOG_BACKUP_DIR", "backups"))
state = Path("/tmp/omnibook-watchdog")
if not dry:
    token = env["WATCHDOG_TELEGRAM_TOKEN"]
    chat = env["WATCHDOG_TELEGRAM_CHAT_ID"]
    os.umask(0o077)
    state.mkdir(mode=0o700, exist_ok=True)
    if state.is_symlink() or state.stat().st_uid != os.geteuid() or state.stat().st_mode & 0o077:
        sys.exit("Unsafe watchdog state directory")
    lock = (state / "lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(0)


def command(*args):
    return subprocess.check_output(args, timeout=15, text=True, stderr=subprocess.DEVNULL)


def health():
    body, code = command("curl", "-sS", "-m", "10", "-w", "\\n%{http_code}", url).rstrip().rsplit("\n", 1)
    return code.strip() == "200" and json.loads(body).get("status") == "ok"


def containers():
    raw = command("docker", "compose", "-p", "qrqueue", "-f", "docker-compose.yml",
                  "-f", "docker-compose.oracle.yml", "-f", "docker-compose.tunnel.yml",
                  "ps", "--all", "--format", "json")
    rows = json.loads(raw) if raw.lstrip().startswith("[") else [json.loads(s) for s in raw.splitlines()]
    required = {"frontend", "backend", "db", "redis", "cloudflared", "db-backup"}
    return required <= {r["Service"] for r in rows} and all(
        r["State"] == "running" and r.get("Health") in (None, "", "healthy")
        for r in rows if r["Service"] in required)


def disk():
    return int(command("df", "-P", "/").splitlines()[-1].split()[4].strip("%")) <= 85


def memory():
    return int(command("free", "-m").splitlines()[1].split()[-1]) >= 1024


def fresh():
    files = (p for pattern in ("*.dump", "*.sql.gz") for p in backup.glob(pattern))
    latest = max((p.stat().st_mtime for p in files if p.is_file() and p.stat().st_size > 0), default=0)
    return 0 <= time.time() - latest <= 26 * 3600


def notify(message):
    data = urllib.parse.urlencode({"chat_id": chat, "text": "OmniBook Queue · " + message}).encode()
    with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", data, timeout=10) as r:
        if not json.load(r).get("ok"):
            raise RuntimeError("Telegram refused message")


failed = False
for key, check in (("health", health), ("containers", containers), ("disk", disk),
                   ("memory", memory), ("backup", fresh)):
    try:
        ok = check()
    except Exception:
        ok = False
    failed |= not ok
    if dry:
        print(key, "OK" if ok else "ALERT")
        continue
    stamp = state / key
    now = int(time.time())
    try:
        if ok and stamp.exists():
            notify("RECOVERY ✅ " + key)
            stamp.unlink()
        elif not ok and (not stamp.exists() or now - int(stamp.read_text()) >= 1800):
            notify("ALERT 🔴 " + key)
            tmp = state / (key + ".new")
            tmp.write_text(str(now))
            tmp.replace(stamp)
    except Exception:
        print("Notification failed:", key, file=sys.stderr)
        failed = True
sys.exit(int(failed))
PY
