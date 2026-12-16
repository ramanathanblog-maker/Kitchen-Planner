#!/bin/sh
# scripts/upload-outbox.sh — the kitchen planner's OWN direct upload of its
# encrypted bundles to OneDrive (PK 2026-12-10: "yes. it must." — an
# independent off-site route next to Syncthing → Supertower, because
# Supertower and OneDrive sync both ways and so count as one copy).
#
# History: 2026-12-08 → 12-10 this script borrowed clinic-finance's rclone image
# and OneDrive token. That is finance-only (finance D-67) and retired; this
# version uses a kitchen-only rclone sign-in and refuses finance's.
#
# What it does each run:
#   1. `rclone copy` every kitchen-*.tar.age (and restore-key.age, if present)
#      from the outbox to $ONEDRIVE_PATH. `copy`, never `sync`: Predator can
#      add but never delete off-site copies — except step 3's age limit.
#   2. Confirms arrival: lists the remote and checks the newest local bundle is
#      there with the same size. Only then is the run a success.
#   3. Trims bundles older than $KEEP_REMOTE_DAYS on OneDrive (default 120;
#      0 = keep forever) so a free 5 GB account doesn't fill up. OneDrive's
#      recycle bin keeps removed files ~30 more days.
#   4. Writes $STATUS_FILE (JSON: last success, newest bundle confirmed, files
#      on OneDrive) so the app and Home Assistant can show "reached OneDrive".
#
# Needs: the kitchen-only rclone config (RCLONE_CONF_DIR/rclone.conf, mode 600,
# owned by the uploader user) and either Docker (default: a pinned public
# rclone image, run one-shot) or rclone on the host (RCLONE_RUNNER=host).
#
# Env:
#   RCLONE_CONF_DIR        (required) folder holding the kitchen's rclone.conf
#   ONEDRIVE_PATH          default kitchen-onedrive:KitchenPlannerBackups
#   KITCHEN_BACKUP_OUTBOX  default /srv/backups/kitchenplanner (the in-app backup folder)
#   STATUS_FILE            default /srv/kitchenplanner/status/upload-status.json
#   KEEP_REMOTE_DAYS       default 120
#   RCLONE_RUNNER          docker (default) | host
set -eu

OUTBOX="${KITCHEN_BACKUP_OUTBOX:-/srv/backups/kitchenplanner}"
CONF_DIR="${RCLONE_CONF_DIR:-}"
DEST="${ONEDRIVE_PATH:-kitchen-onedrive:KitchenPlannerBackups}"
STATUS_FILE="${STATUS_FILE:-/srv/kitchenplanner/status/upload-status.json}"
KEEP_REMOTE_DAYS="${KEEP_REMOTE_DAYS:-120}"
RUNNER="${RCLONE_RUNNER:-docker}"
IMAGE="rclone/rclone:1.68.2@sha256:74c51b8817e5431bd6d7ed27cb2a50d8ee78d77f6807b72a41ef6f898845942b"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) upload-outbox: $*"; }
die() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) upload-outbox: ERROR: $*" >&2; status_fail "$*"; exit 1; }

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
status_write() {
  [ -n "$STATUS_FILE" ] || return 0
  tmp="$STATUS_FILE.tmp.$$"
  printf '%s\n' "$1" > "$tmp" 2>/dev/null && chmod 0644 "$tmp" && mv "$tmp" "$STATUS_FILE" 2>/dev/null || rm -f "$tmp"
}
status_fail() {
  last_ok=""
  [ -f "$STATUS_FILE" ] && last_ok="$(sed -n 's/.*"last_success_utc": *"\([^"]*\)".*/\1/p' "$STATUS_FILE" | head -1)"
  status_write "{\"ok\": false, \"tried_utc\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\", \"last_success_utc\": \"$last_ok\", \"error\": \"$(json_escape "$1")\", \"destination\": \"$(json_escape "$DEST")\"}"
}

[ -n "$CONF_DIR" ] || die "RCLONE_CONF_DIR not set — give the kitchen-only rclone config folder"
case "$CONF_DIR" in
  *clinic-finance*) die "refusing clinic-finance's rclone config ($CONF_DIR) — it is finance-only" ;;
esac
[ -r "$CONF_DIR/rclone.conf" ] || die "cannot read $CONF_DIR/rclone.conf"
[ -d "$OUTBOX" ] || die "outbox $OUTBOX does not exist"

rclone_run() {
  if [ "$RUNNER" = "host" ]; then
    RCLONE_CONFIG="$CONF_DIR/rclone.conf" rclone "$@"
  else
    command -v docker >/dev/null 2>&1 || die "docker is not available (or set RCLONE_RUNNER=host)"
    docker run --rm \
      --user "$(id -u):$(id -g)" \
      --network bridge \
      -e RCLONE_CONFIG=/config/rclone/rclone.conf \
      -e HOME=/tmp \
      -v "$CONF_DIR:/config/rclone" \
      -v "$OUTBOX:$OUTBOX:ro" \
      "$IMAGE" "$@"
  fi
}

# One upload at a time. The lock is the outbox directory opened for READING:
# the outbox is 2750 owned by the app's uid, so the uploader (via the group)
# may read it but not create a lock file in it; flock(2) works on any fd.
exec 9<"$OUTBOX"
flock -n 9 || die "another upload is still running"

# the newest HOURLY bundle: kitchen-before-restore-* sorts after every digit
# and would otherwise stay "newest" forever after one restore (review 2026-12-16)
newest="$(find "$OUTBOX" -maxdepth 1 -name 'kitchen-[0-9]*.tar.age' -type f | sort | tail -1)"
[ -n "$newest" ] || { log "nothing to upload"; exit 0; }
newest_name="$(basename "$newest")"
newest_size="$(wc -c < "$newest" | tr -d ' ')"

# 1. copy (the config folder is writable: rclone refreshes the OneDrive token in place)
rclone_run copy "$OUTBOX" "$DEST" --include 'kitchen-*.tar.age' --include 'restore-key*.age' --stats-one-line -q \
  || die "rclone copy failed"

# 2. confirm arrival of the newest bundle, same size
remote_line="$(rclone_run lsl "$DEST" --include "$newest_name" 2>/dev/null | head -1)" || true
remote_size="$(echo "$remote_line" | awk '{print $1}')"
[ "$remote_size" = "$newest_size" ] || die "$newest_name not confirmed on OneDrive (local $newest_size bytes, remote '${remote_size:-missing}')"

# 3. age limit on OneDrive
trimmed=0
if [ "$KEEP_REMOTE_DAYS" -gt 0 ] 2>/dev/null; then
  before="$(rclone_run lsf "$DEST" --include 'kitchen-*.tar.age' | wc -l | tr -d ' ')"
  rclone_run delete "$DEST" --include 'kitchen-*.tar.age' --min-age "${KEEP_REMOTE_DAYS}d" -q || die "trimming old bundles failed"
  after="$(rclone_run lsf "$DEST" --include 'kitchen-*.tar.age' | wc -l | tr -d ' ')"
  trimmed=$((before - after))
fi
count="$(rclone_run lsf "$DEST" --include 'kitchen-*.tar.age' | wc -l | tr -d ' ')"

# 4. status
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
status_write "{\"ok\": true, \"tried_utc\": \"$now\", \"last_success_utc\": \"$now\", \"newest_confirmed\": \"$newest_name\", \"remote_count\": $count, \"trimmed\": $trimmed, \"destination\": \"$(json_escape "$DEST")\", \"error\": null}"
log "confirmed $newest_name on $DEST ($count bundle(s) there, $trimmed trimmed)"
