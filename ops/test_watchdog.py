"""Local watchdog checks. Never send messages or read the live Compose state."""
import io
import json
from pathlib import Path
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import urllib.request

script = Path(__file__).with_name("watchdog.sh")
rows = [dict(Service=s, State="running", Health="healthy") for s in
        ("db", "db-backup", "redis", "cloudflared", "backend", "frontend")]


class WatchdogTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "test.dump").write_bytes(b"test")
        self.env = {**os.environ, "WATCHDOG_BACKUP_DIR": tmp.name, "PATH": tmp.name + ":" + os.environ["PATH"]}
        self.fake("docker", json.dumps(rows))
        self.fake("free", "total available\nMem: 8000 1024")
        self.fake("df", "Filesystem\ndisk 100 85 15 85% /")
        self.fake("curl", '{"status":"ok"}\n200')

    def fake(self, name, output):
        path = self.root / name
        path.write_text("#!/bin/sh\ncat <<'END'\n" + output + "\nEND\n")
        path.chmod(0o700)

    def dry(self):
        return subprocess.run([str(script), "--dry-run"], env=self.env, capture_output=True, text=True)

    def test_sql_gz_only(self):
        (self.root / "test.dump").rename(self.root / "daily.sql.gz")
        self.assertIn("backup OK", self.dry().stdout)

    def test_newest_nonempty_backup(self):
        dump = self.root / "test.dump"
        gzip = self.root / "daily.sql.gz"
        for newer, older in ((gzip, dump), (dump, gzip)):
            with self.subTest(newer=newer.name):
                older.write_bytes(b"old")
                os.utime(older, (0, 0))
                newer.write_bytes(b"new")
                self.assertIn("backup OK", self.dry().stdout)
                newer.write_bytes(b"")
                self.assertIn("backup ALERT", self.dry().stdout)

    def test_no_matching_backup(self):
        (self.root / "test.dump").rename(self.root / "partial.sql.gz.tmp")
        self.assertIn("backup ALERT", self.dry().stdout)

    def test_thresholds(self):
        result = self.dry()
        self.assertEqual(result.stdout.count("OK"), 5, result.stderr)
        self.assertEqual(result.returncode, 0)
        self.fake("docker", json.dumps(rows[:-1]))
        self.fake("curl", '{"status":"ok"}\n500')
        self.fake("free", "total available\nMem: 8000 1023")
        self.fake("df", "Filesystem\ndisk 100 86 14 86% /")
        os.utime(self.root / "test.dump", (0, 0))
        result = self.dry()
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout.count("ALERT"), 5)

    def test_recovery(self):
        code = script.read_text().split("<<'PY'\n")[1].rsplit("\nPY", 1)[0]
        code = code.replace("/tmp/omnibook-watchdog", str(self.root / "state"))
        self.env.update(WATCHDOG_TELEGRAM_TOKEN="fake", WATCHDOG_TELEGRAM_CHAT_ID="1")
        with patch.dict(os.environ, self.env), patch("sys.argv", ["watchdog"]), \
                patch.object(urllib.request, "urlopen", side_effect=lambda *a, **k: io.BytesIO(b'{"ok":true}')) as send:
            self.fake("curl", '{}\n200')
            for ok, count in [(False, 1), (False, 1), (True, 2), (True, 2)]:
                if ok:
                    self.fake("curl", '{"status":"ok"}\n200')
                scope = {}
                with patch("os.umask"), self.assertRaises(SystemExit):
                    exec(code, scope)
                scope["lock"].close()
                self.assertEqual(send.call_count, count)
            self.assertIn(b"RECOVERY", send.call_args.args[1])


if __name__ == "__main__":
    unittest.main()
