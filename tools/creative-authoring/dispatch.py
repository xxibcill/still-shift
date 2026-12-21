"""One guarded attempt. Queue re-entry returns the lease code to its owner."""
import fcntl
import glob
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent


def dispatch(vault, root, fingerprint, kind, worker, queued=False):
    queue = vault / "tools/render-queue"
    guard = vault / "tools/render-guard/render_guard.py"
    label = "Still-Shift-" + fingerprint[:16]
    for file in (queue / "jobs").glob("*-" + label + ".json"):
        job = json.loads(file.read_text())
        if job["cwd"] == str(root) and job["status"] in ("pending", "running", "held") and not queued:
            print("Already queued", job["id"], job["status"])
            return 75
    result = subprocess.run([sys.executable, guard, "--slots", "1", "--chunk", "A", "--", *worker])
    if queued or result.returncode != 75:
        return result.returncode
    # The shared queue supports EU, Hana and PPRS. Use job 195's standalone convention.
    command = [sys.executable, queue / "run_queue.py", "add", "--project", "EU", "--pending",
               "--label", label, "--title", "Still Shift standalone " + kind,
               "--cwd", root, "--done-glob", glob.escape(str(root / "complete.json")),
               "--done-count", "1", "--estimate", "about 3 min" if kind == "comparison" else "about 12 min",
               "--", "/usr/bin/env", "PATH=" + os.environ["PATH"], sys.executable,
               Path(__file__).resolve(), vault, root, fingerprint]
    subprocess.run(command, check=True)
    return 75


def main():
    vault, root = map(Path.resolve, map(Path, sys.argv[1:3]))
    queued = sys.argv[3:]
    with (root / ".runner.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check = subprocess.run(["node", HERE / "runner.mjs", "check", vault, root, *queued],
                               text=True, stdout=subprocess.PIPE)
        if check.returncode:
            return check.returncode
        info = json.loads(check.stdout)
        if info["complete"]:
            print("Verified cached delivery", info["fingerprint"])
            return 0
        key = info["fingerprint"]
        worker = ["node", HERE / "runner.mjs", "render", vault, root, key]
        return dispatch(vault, root, key, info["kind"], worker, bool(queued))


if __name__ == "__main__":
    sys.exit(main())
