#!/usr/bin/env python3
"""Kitchen Planner updater: one-click updates from Kitchen -> Updates.

PK 2026-12-16: "have easy updates through the UI only without involving CMD".
Runs on Predator from a systemd timer every minute, as prakash, the user that
owns the git checkout and is in the docker group. Install it once with
scripts/install-updater.sh; see docs/OPERATIONS.md "Updates from the app".

How it works. The app never gets Docker access; it only writes a request file.
  1. The app writes  <request dir>/request.json
     {"action": "update"|"rollback"|"check", "target": <commit>}.
  2. This script reads the request, deletes it, and checks it strictly. An
     update may only go to the newest commit on GitHub `main`. A rollback may
     only go to the commit that ran before the last update. Anything else is
     refused, so the app (or anything that can write that folder) cannot make
     Predator build code that is not on GitHub.
  3. Update: check out the commit and build ONLY the kitchen-planner image
     (the app keeps serving meanwhile; a failed build changes nothing). Stop
     the app (it shuts down cleanly), copy its databases into
     data/.before-update-<time>/, start ONLY that container (--no-deps) and
     wait for /health to report the new commit. If it does not come up
     healthy: back to the old commit and image, the databases from the
     snapshot, and the old version started again. Nothing entered is lost,
     because the snapshot is taken after the old version has stopped.
  4. Everything it knows goes into  update-status.json  (read-only in the
     app), which Kitchen -> Updates shows.

It never touches other services, the shared compose file, the network, or
anything outside the kitchen planner's checkout and its own two folders.
An update that would change the compose block (docker-compose.snippet.yml) is
not offered for one click; the page says that it needs PK on Predator.

Standard library only (Ubuntu Server ships python3). Settings come from the
environment; the defaults are Predator's real paths.
"""
import datetime
import fcntl
import json
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.request

HOMELAB = os.environ.get("KU_HOMELAB", "/home/prakash/homelab")
REPO = os.environ.get("KU_REPO", os.path.join(HOMELAB, "kitchenplanner"))
SERVICE = os.environ.get("KU_SERVICE", "kitchen-planner")
BRANCH = os.environ.get("KU_BRANCH", "main")
REQUEST_DIR = os.environ.get("KU_REQUEST_DIR", "/srv/kitchenplanner/updates")
STATUS_FILE = os.environ.get("KU_STATUS", "/srv/kitchenplanner/status/update-status.json")
HEALTH_URL = os.environ.get("KU_HEALTH_URL", "http://127.0.0.1:3010/health")
COMPOSE = shlex.split(os.environ.get("KU_COMPOSE", "docker compose"))
FETCH_EVERY = int(os.environ.get("KU_FETCH_EVERY", "900"))  # seconds between GitHub checks
HEALTH_WAIT = int(os.environ.get("KU_HEALTH_WAIT", "240"))  # seconds for the new version to come up
HEALTH_POLL = float(os.environ.get("KU_HEALTH_POLL", "3"))

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
SNAPSHOT_RE = re.compile(r"^\.before-update-\d{8}T\d{6}Z$")
SNIPPET = "docker-compose.snippet.yml"
MIGRATION_DIRS = ("migrations", "migrations-system")


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(msg):
    print(f"{now()} kitchen-updater: {msg}", flush=True)


class Fail(Exception):
    pass


# ---- git ---------------------------------------------------------------------
def git(*args, check=True):
    p = subprocess.run(["git", "-C", REPO, *args], capture_output=True, text=True)
    if check and p.returncode != 0:
        raise Fail(f"git {' '.join(args)}: {(p.stderr or p.stdout).strip()[-300:]}")
    return p.stdout.strip() if check else p


def head():
    return git("rev-parse", "HEAD")


def remote_head():
    return git("rev-parse", f"refs/remotes/origin/{BRANCH}")


def describe(commit):
    out = git("show", "-s", "--format=%H%x09%cs%x09%s", commit)
    sha, date, subject = out.split("\t", 2)
    return {"commit": sha, "short": sha[:7], "date": date, "subject": subject}


def release_label(commit):
    tag = git("describe", "--tags", "--exact-match", commit, check=False)
    if tag.returncode == 0 and tag.stdout.strip():
        return tag.stdout.strip()
    date = git("show", "-s", "--format=%cd", "--date=format:%Y.%m.%d", commit)
    return f"main-{date}-{commit[:7]}"


def newest_migrations(commit):
    out = {}
    for d in MIGRATION_DIRS:
        names = git("ls-tree", "--name-only", f"{commit}:{d}", check=False)
        files = sorted(n for n in (names.stdout.split() if names.returncode == 0 else []) if n.endswith(".sql"))
        out[d] = files[-1] if files else None
    return out


def changelog_sections(commit):
    """{heading: text} of each '## ' section of CHANGELOG.md at commit."""
    p = git("show", f"{commit}:CHANGELOG.md", check=False)
    if p.returncode != 0:
        return {}
    sections, current = {}, None
    for line in p.stdout.splitlines():
        if line.startswith("## "):
            current = line[3:].strip()
            sections[current] = []
        elif current is not None:
            sections[current].append(line)
    return {k: "\n".join(v).strip() for k, v in sections.items()}


def is_ancestor(a, b):
    return git("merge-base", "--is-ancestor", a, b, check=False).returncode == 0


# ---- status file ----------------------------------------------------------
def read_status():
    try:
        with open(STATUS_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def write_status(st):
    st["written_utc"] = now()
    tmp = f"{STATUS_FILE}.tmp.{os.getpid()}"
    with open(tmp, "w") as f:
        json.dump(st, f, indent=2)
        f.write("\n")
    os.chmod(tmp, 0o644)
    os.replace(tmp, STATUS_FILE)


def survey(st, fetch):
    """Fill in what runs now and what is waiting on GitHub."""
    if fetch:
        git("fetch", "--quiet", "origin", f"+refs/heads/{BRANCH}:refs/remotes/origin/{BRANCH}")
        st["checked_utc"] = now()
    cur, latest = head(), remote_head()
    st["current"] = {**describe(cur), "release": release_label(cur)}
    st["latest"] = {**describe(latest), "release": release_label(latest)}
    pending = []
    if cur != latest:
        out = git("log", "--format=%H%x09%cs%x09%s", "--max-count=40", f"{cur}..{latest}")
        for line in out.splitlines():
            sha, date, subject = line.split("\t", 2)
            pending.append({"commit": sha, "short": sha[:7], "date": date, "subject": subject})
    st["pending"] = pending
    old_notes = changelog_sections(cur)
    st["notes"] = [{"heading": h, "text": t} for h, t in changelog_sections(latest).items() if h not in old_notes][:10]
    reasons = []
    if pending and not is_ancestor(cur, latest):
        reasons.append(f"Predator runs commits that are not on GitHub {BRANCH}; PK has to bring it onto {BRANCH} once on Predator.")
    if pending and git("diff", "--quiet", cur, latest, "--", SNIPPET, check=False).returncode != 0:
        reasons.append(f"This update changes the compose block ({SNIPPET}); PK merges that on Predator first (OPERATIONS.md).")
    st["needs_manual"] = bool(reasons)
    st["manual_reason"] = " ".join(reasons) or None
    return st


# ---- docker ----------------------------------------------------------------
def compose(*args, env=None):
    p = subprocess.run([*COMPOSE, *args], cwd=HOMELAB, capture_output=True, text=True, env=env)
    if p.returncode != 0:
        raise Fail(f"{' '.join(COMPOSE)} {' '.join(args)}: {(p.stderr or p.stdout).strip()[-400:]}")
    return p.stdout


def build_env(commit):
    return {**os.environ, "GIT_COMMIT": commit[:7], "BUILD_TIME": now(), "RELEASE": release_label(commit)}


def in_container(script):
    """Run a shell snippet in a one-off container of the app's image, as the
    app's user, so the data folder's owners stay right."""
    compose("run", "--rm", "--no-deps", "--entrypoint", "sh", SERVICE, "-c", script)


def take_snapshot(name):
    in_container(
        "set -e; s=/app/data/" + name + "; mkdir -m 700 \"$s\"; "
        "for f in /app/data/*.db /app/data/*.db-wal; do [ -e \"$f\" ] && cp -p \"$f\" \"$s\"/; done; "
        # keep the newest 3 snapshots
        "ls -d /app/data/.before-update-* | sort | head -n -3 | while read d; do rm -rf \"$d\"; done"
    )


def put_back_snapshot(name):
    if not SNAPSHOT_RE.match(name or ""):
        raise Fail(f"bad snapshot name {name!r}")
    in_container(
        "set -e; s=/app/data/" + name + "; test -d \"$s\"; "
        "rm -f /app/data/*.db-wal /app/data/*.db-shm; "
        "for f in \"$s\"/*; do cp -p \"$f\" /app/data/; done"
    )


def snapshot_name():
    return ".before-update-" + datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def wait_healthy(commit):
    deadline = time.time() + HEALTH_WAIT
    seen = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(HEALTH_URL, timeout=5) as r:
                h = json.loads(r.read().decode())
            seen = h.get("git_commit")
            if h.get("ok") and seen and len(seen) >= 7 and commit.startswith(seen):
                return h
        except Exception:  # still starting
            pass
        time.sleep(HEALTH_POLL)
    raise Fail(f"the new version did not report healthy within {HEALTH_WAIT} s (last commit seen: {seen or 'none'})")


# ---- the two actions ---------------------------------------------------------
def switch(st, target, *, action, restore=None):
    """Move Predator to `target`; restore = a snapshot whose databases the
    target needs (rollback over a database change). Returns (old commit,
    snapshot taken). On failure everything goes back, and Fail says so."""
    old = head()
    if git("status", "--porcelain", "--untracked-files=no"):
        raise Fail("the checkout on Predator has local changes; PK has to look at it on Predator")
    st.update(state="updating" if action == "update" else "rolling_back", step="Building the new version (the app keeps working meanwhile)…", message=None, target=describe(target), started_utc=now())
    write_status(st)
    git("checkout", "--quiet", "--detach", target)
    try:
        compose("build", SERVICE, env=build_env(target))
    except Fail as err:
        git("checkout", "--quiet", "--detach", old)
        try:
            compose("build", SERVICE, env=build_env(old))  # usually all cached
        except Fail:
            pass
        raise Fail(f"Building the new version failed, so nothing was changed — the app kept running. ({err})") from None
    snap, taken = snapshot_name(), False
    while snap == restore:  # names have one-second resolution; never reuse the one to put back
        time.sleep(1.05)
        snap = snapshot_name()
    st["step"] = "Restarting on the new version…"
    write_status(st)
    try:
        compose("stop", SERVICE)
        take_snapshot(snap)
        taken = True
        if restore:
            put_back_snapshot(restore)
        compose("up", "-d", "--no-deps", SERVICE, env=build_env(target))
        st["step"] = "Checking that it works…"
        write_status(st)
        wait_healthy(target)
    except Fail as err:
        log(f"{action} to {target[:7]} failed: {err} — going back to {old[:7]}")
        st["step"] = "That did not work — going back to the version before…"
        write_status(st)
        git("checkout", "--quiet", "--detach", old)
        try:
            compose("build", SERVICE, env=build_env(old))
            compose("stop", SERVICE)
            if taken:
                put_back_snapshot(snap)
            compose("up", "-d", "--no-deps", SERVICE, env=build_env(old))
            wait_healthy(old)
            back = "The app is back on the version before, with its data as it was."
        except Fail as err2:
            back = f"Going back ALSO failed ({err2}). PK needs to look at Predator: docker compose logs {SERVICE}."
        raise Fail(f"{err} {back}") from None
    return old, snap


def record(st, action, ok, frm, to, message):
    entry = {"action": action, "ok": ok, "from": frm[:7] if frm else None, "to": to[:7] if to else None, "at": now(), "message": message}
    st["last_result"] = entry
    st["history"] = ([entry] + st.get("history", []))[:15]


def handle(req, st):
    action = req.get("action")
    if action == "check":
        return
    target = str(req.get("target") or "")
    if not SHA_RE.match(target):
        raise Fail("the request names no valid commit")
    if action == "update":
        if target != st["latest"]["commit"] or not st["pending"]:
            raise Fail("that is not the newest version on GitHub any more — reload the page")
        if st["needs_manual"]:
            raise Fail(st["manual_reason"])
        old, snap = switch(st, target, action=action)
        st["previous"] = {**describe(old), "release": release_label(old), "snapshot": snap,
                          "migrations_differ": newest_migrations(old) != newest_migrations(target), "replaced_utc": now()}
        record(st, action, True, old, target, f"Updated to {target[:7]}.")
    elif action == "rollback":
        prev = st.get("previous") or {}
        if target != prev.get("commit"):
            raise Fail("that is not the version that ran before the last update")
        # The update changed the database: the old version needs the database
        # from before the update; what was entered since is lost (the page says so).
        restore = prev.get("snapshot") if prev.get("migrations_differ") else None
        old, _ = switch(st, target, action=action, restore=restore)
        st["previous"] = None
        record(st, action, True, old, target, f"Rolled back to {target[:7]}.")
    else:
        raise Fail(f"unknown action {action!r}")


def main():
    os.makedirs(os.path.dirname(STATUS_FILE), exist_ok=True)
    lock = open(os.path.join(os.path.dirname(STATUS_FILE), ".update.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return 0  # the previous run is still busy (a build)
    st = read_status()
    req, req_file = None, os.path.join(REQUEST_DIR, "request.json")
    if os.path.exists(req_file):
        try:
            with open(req_file) as f:
                req = json.load(f)
        except (OSError, ValueError):
            req = {"action": "invalid"}
        os.remove(req_file)  # one request, handled once
    due = time.time() - _ts(st.get("checked_utc")) >= FETCH_EVERY
    try:
        survey(st, fetch=due or req is not None)
        st.update(state="idle", step=None, message=None)
        if req:
            log(f"request: {req.get('action')} {str(req.get('target') or '')[:7]}")
            handle(req, st)
            survey(st, fetch=False)
    except Fail as err:
        log(f"failed: {err}")
        if req and req.get("action") in ("update", "rollback"):
            record(st, req.get("action"), False, None, str(req.get("target") or "") or None, str(err))
        st.update(state="failed" if req else "idle", step=None, message=str(err))
        try:
            survey(st, fetch=False)
        except Fail:
            pass
    st.update(state="idle" if st.get("state") != "failed" else "failed", step=None)
    write_status(st)
    return 0


def _ts(iso):
    try:
        return datetime.datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
    except (TypeError, ValueError):
        return 0


if __name__ == "__main__":
    sys.exit(main())
