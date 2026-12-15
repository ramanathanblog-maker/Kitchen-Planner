#!/bin/sh
# scripts/restore.sh — restore Kitchen Planner from a backup on the command
# line, with the passphrase (the in-app restore on Kitchen → Backups or the
# first-run Welcome screen is the usual way; this is for when the app can't
# start, and for drills).
#
#   sudo sh scripts/restore.sh <kitchen-….tar.age> [restore-key.age] [data dir]
#
# restore-key.age defaults to the one next to the backup; data dir defaults to
# ./data. age asks for the passphrase on the terminal. The unwrapped private
# key only ever lives in a private folder in RAM (/dev/shm) and is shredded on
# exit. Then scripts/restore-bundle.sh does the checks and the restore (stop
# the app first: docker compose stop kitchen-planner).
set -eu
umask 077

BUNDLE="${1:-}"
[ -n "$BUNDLE" ] && [ -f "$BUNDLE" ] || { echo "usage: restore.sh <kitchen-….tar.age> [restore-key.age] [data dir]" >&2; exit 1; }
KEY="${2:-$(dirname "$BUNDLE")/restore-key.age}"
DATA="${3:-$(cd "$(dirname "$0")/.." && pwd)/data}"
[ -f "$KEY" ] || { echo "restore.sh: no restore key at $KEY — it sits next to the backups on OneDrive / Supertower" >&2; exit 1; }
command -v age >/dev/null 2>&1 || { echo "restore.sh: install age first (sudo apt-get install -y age)" >&2; exit 1; }

TMP="$(mktemp -d /dev/shm/kp-restore-XXXXXX 2>/dev/null || mktemp -d)"
trap 'shred -u "$TMP"/* 2>/dev/null; rm -rf "$TMP"' EXIT INT TERM
echo "Enter the Kitchen Planner backup passphrase:"
age -d -o "$TMP/key.txt" "$KEY" || { echo "restore.sh: that passphrase does not open $KEY" >&2; exit 1; }
sh "$(dirname "$0")/restore-bundle.sh" --identity "$TMP/key.txt" --data-dir "$DATA" "$BUNDLE"
