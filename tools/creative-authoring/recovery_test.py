"""Exercise the Mac guard and single-job queue in a private test directory."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

DISPATCH = Path(__file__).with_name("dispatch.py").resolve()

# No picture work. The dummy worker signals readiness via a file and asks
# the isolated queue to stop on its first attempt.
NODE = """#!/bin/sh
set -eu
cd "$4"
if [ "$2" = check ]; then
  echo '{"fingerprint":"1234567890abcdef","kind":"comparison","complete":false}'
elif [ -f yield ]; then
  exit 76
elif [ ! -f checkpoint ]; then
  echo saved > checkpoint
  touch "$3/tools/render-queue/HOLD"
  exec sleep 18
else
  test "$(cat checkpoint)" = saved
  echo '{}' > complete.json
fi
"""


class Recovery(unittest.TestCase):
    def test_lease_and_queue(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            queue = root / "tools/render-queue"
            guard = root / "tools/render-guard"
            for folder, name in [(guard, "render_guard.py"), (queue, "run_queue.py")]:
                folder.mkdir(parents=True)
                shutil.copyfile(Path(os.environ["V"]) / folder.relative_to(root) / name, folder / name)
            (guard / "guard-config.json").write_text('{"slots":1}')
            (root / "node").write_text(NODE)
            (root / "node").chmod(0o755)
            env = dict(os.environ, PATH=str(root) + os.pathsep + os.environ["PATH"],
                       RENDER_GUARD_DIR=str(guard))
            direct = [sys.executable, DISPATCH, root, root]

            def attempt(cmd):
                return subprocess.run(cmd, env=env, timeout=25).returncode

            holder = [sys.executable, guard / "render_guard.py", "--chunk", "B", "--",
                      sys.executable, "-u", "-c", "import time; print('ready'); time.sleep(15)"]
            with subprocess.Popen(holder, env=env, stdout=subprocess.PIPE, text=True) as lease:
                try:
                    self.assertEqual(lease.stdout.readline().strip(), "ready")
                    self.assertEqual(attempt(direct), 75)
                    self.assertEqual(attempt(direct), 75)
                finally:
                    lease.terminate()
                    lease.wait(timeout=5)
            job, = (queue / "jobs").glob("*.json")
            run = [sys.executable, queue / "run_queue.py", "run", "--job", job.stem]

            def state():
                return json.loads(job.read_text())["status"]

            self.assertEqual(state(), "pending")
            self.assertFalse((root / "checkpoint").exists())
            (root / "yield").touch()
            self.assertEqual(attempt(run), 76)
            self.assertEqual(state(), "pending")
            (root / "yield").unlink()
            self.assertNotEqual(attempt(run), 0)
            self.assertEqual(state(), "pending")
            self.assertTrue((root / "checkpoint").exists())
            self.assertFalse((root / "complete.json").exists())
            (queue / "HOLD").unlink()
            self.assertEqual(attempt(run), 0)
            self.assertEqual(state(), "done")
            self.assertEqual(len(list((queue / "jobs").glob("*.json"))), 1)
            history = [json.loads(s)["event"] for s in (guard / "slots/history.jsonl").read_text().splitlines()]
            self.assertEqual(history.count("ACQUIRE"), 4)
            self.assertEqual(history.count("RELEASE"), 4)


if __name__ == "__main__":
    unittest.main()
