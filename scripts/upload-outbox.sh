#!/bin/sh
# scripts/upload-outbox.sh — copies the encrypted kitchen bundles from the outbox
# to OneDrive, reusing clinic-finance's rclone image and its OneDrive token
# (PK 2026-12-08: "same rclone/OneDrive uploader as Avantage" — Avantage has no
# uploader on Predator, so clinic-finance's is the one that exists).
#
# Why a one-shot container and not a third loop inside clinic-finance's rclone
# service: that service's compose documents "rclone: the OneDrive token and the
# queue folder. Nothing else." (D-67). Adding a mount and recreating it would
# widen that container's view and briefly drop the restic endpoint its `backup`
# service depends on. Running the same pinned image on demand reuses the token
# without touching another service, and a failure lands in this log instead of
# in clinic-finance's.
#
# `copy`, never `sync`: the off-site copies must not be deletable from Predator.
# The local outbox is pruned by backup-bundle.sh; OneDrive accumulates. This is
# the same reasoning that made clinic-finance's restic repo --append-only.
#
# Needs: docker access (prakash is in the docker group; root also works) and the
# clinic-finance vault unlocked, because the rclone token lives inside it. With
# the vault locked this exits non-zero and says so.
#
# Env (all have defaults for Predator):
#   KITCHEN_BACKUP_OUTBOX  default /srv/kitchenplanner/outbox
#   RCLONE_CONF_DIR        default /home/prakash/clinic-finance-data/secrets/rclone
#   ONEDRIVE_PATH          default onedrive:KitchenPlannerBackups
set -eu

OUTBOX="${KITCHEN_BACKUP_OUTBOX:-/srv/kitchenplanner/outbox}"
CONF_DIR="${RCLONE_CONF_DIR:-/home/prakash/clinic-finance-data/secrets/rclone}"
DEST="${ONEDRIVE_PATH:-onedrive:KitchenPlannerBackups}"
IMAGE="rclone/rclone:1.68.2@sha256:74c51b8817e5431bd6d7ed27cb2a50d8ee78d77f6807b72a41ef6f898845942b"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) upload-outbox: $*"; }
die() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) upload-outbox: ERROR: $*" >&2; exit 1; }

[ -d "$OUTBOX" ] || die "outbox $OUTBOX does not exist"
[ -r "$CONF_DIR/rclone.conf" ] || die "cannot read $CONF_DIR/rclone.conf — is the clinic-finance vault unlocked?"
command -v docker >/dev/null 2>&1 || die "docker is not available"

# One upload at a time; a slow hour must not overlap the next. The lock is the
# outbox directory opened for READING: the outbox is mode 2750 owned by uid 999,
# so the uploader (uid 1000, via the group) cannot create a lock file in it, but
# it can open it for reading, and flock(2) works on any fd.
exec 9<"$OUTBOX"
flock -n 9 || die "another upload is still running"

n="$(find "$OUTBOX" -maxdepth 1 -name 'kitchen-*.tar.age' -type f | wc -l | tr -d ' ')"
[ "$n" -gt 0 ] || { log "nothing to upload"; exit 0; }

docker run --rm \
  --user 1000:1000 \
  --network bridge \
  -e RCLONE_CONFIG=/config/rclone/rclone.conf \
  -e HOME=/tmp \
  -v "$CONF_DIR:/config/rclone:ro" \
  -v "$OUTBOX:/outbox:ro" \
  "$IMAGE" \
  copy /outbox "$DEST" --include 'kitchen-*.tar.age' --no-traverse --stats-one-line \
  || die "rclone copy failed"

log "copied $n bundle(s) from $OUTBOX to $DEST"
