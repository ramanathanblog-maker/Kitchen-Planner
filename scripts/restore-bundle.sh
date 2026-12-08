#!/bin/sh
# scripts/restore-bundle.sh — put a backup bundle from backup-bundle.sh back
# into a data folder (disaster recovery: see docs/OPERATIONS.md "Rebuild
# Predator from scratch").
#
#   restore-bundle.sh --identity KEYFILE --data-dir DIR kitchen-YYYYMMDDTHHMMZ.tar.age
#   restore-bundle.sh --data-dir DIR kitchen-….tar      (already decrypted)
#
# KEYFILE is the age private key from PK's password manager, saved to a file
# only for the restore (chmod 600, delete afterwards).
#
# What it does, in order — it stops at the first problem and changes nothing
# before step 4:
#   1. refuses if the app is answering on $KITCHEN_HEALTH_URL (stop it first)
#   2. decrypts and unpacks into a private temp dir
#   3. checks every file against SHA256SUMS and every database's integrity
#   4. moves anything already in DIR aside to DIR.before-restore-<time>
#      (never deletes it), then copies the bundle's data in
#   5. if run as root, gives the files to the container's user (uid 999)
#   6. compares each database's migration and row counts with the MANIFEST
# Then start the app and check /health (the script prints how).
set -eu
umask 077

IDENTITY=""
DATA_DIR=""
FORCE=0
BUNDLE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --identity) IDENTITY="$2"; shift 2 ;;
    --data-dir) DATA_DIR="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) BUNDLE="$1"; shift ;;
  esac
done
HEALTH_URL="${KITCHEN_HEALTH_URL:-http://localhost:3010/health}"
APP_UID="${KITCHEN_APP_UID:-999}"

die() { echo "restore: ERROR: $*" >&2; exit 1; }
say() { echo "restore: $*"; }

[ -n "$BUNDLE" ] && [ -f "$BUNDLE" ] || die "give the bundle file (kitchen-….tar.age)"
[ -n "$DATA_DIR" ] || die "give --data-dir (e.g. ~/homelab/kitchenplanner/data)"
for tool in sqlite3 tar sha256sum; do command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"; done

# 1. the app must not be running on this data
if [ "$FORCE" -eq 0 ] && command -v curl >/dev/null 2>&1 && curl -fs -m 3 "$HEALTH_URL" >/dev/null 2>&1; then
  die "the app is answering on $HEALTH_URL — stop it first (docker compose stop kitchen-planner)"
fi

# 2. decrypt + unpack
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT INT TERM
case "$BUNDLE" in
  *.age)
    command -v age >/dev/null 2>&1 || die "age is not installed"
    [ -n "$IDENTITY" ] && [ -r "$IDENTITY" ] || die "give --identity with the age private key file"
    age -d -i "$IDENTITY" -o "$WORK/bundle.tar" "$BUNDLE" || die "could not decrypt (wrong key?)"
    ;;
  *.tar) cp "$BUNDLE" "$WORK/bundle.tar" ;;
  *) die "expected a .tar.age or .tar bundle" ;;
esac
mkdir "$WORK/b"
tar -C "$WORK/b" -xf "$WORK/bundle.tar" || die "bundle is not a valid tar"
B="$WORK/b"
[ -f "$B/MANIFEST" ] && [ -f "$B/SHA256SUMS" ] || die "bundle has no MANIFEST/SHA256SUMS"
grep -qx 'format=kitchen-planner-backup/1' "$B/MANIFEST" || die "unknown bundle format"

# 3. verify
(cd "$B" && sha256sum -c --quiet SHA256SUMS) || die "checksum mismatch — bundle damaged"
for db in "$B"/data/*.db; do
  check="$(sqlite3 "$db" 'PRAGMA integrity_check;')"
  [ "$check" = "ok" ] || die "$(basename "$db") failed integrity_check: $check"
done
say "bundle OK: $(grep '^created_utc=' "$B/MANIFEST" | cut -d= -f2), code $(grep '^git_commit=' "$B/MANIFEST" | cut -d= -f2)"

# 4. move existing data aside, copy in
mkdir -p "$DATA_DIR"
DATA_DIR="$(cd "$DATA_DIR" && pwd)"
if [ -n "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
  ASIDE="$DATA_DIR.before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
  mv "$DATA_DIR" "$ASIDE"
  mkdir -p "$DATA_DIR"
  say "existing data moved aside to $ASIDE (nothing deleted)"
  # keep earlier local backups available in the new folder
  [ -d "$ASIDE/backups" ] && cp -R "$ASIDE/backups" "$DATA_DIR/backups"
fi
cp -R "$B/data/." "$DATA_DIR/"
chmod 0755 "$DATA_DIR"

# 5. ownership for the container's user
if [ "$(id -u)" = "0" ]; then
  chown -R "$APP_UID:$APP_UID" "$DATA_DIR"
  say "files given to uid $APP_UID (the container's user)"
fi

# 6. compare with the manifest
bad=0
for db in "$DATA_DIR"/*.db; do
  key="$(basename "$db" .db)"
  want="$(grep "^db.$key.migration=" "$B/MANIFEST" | cut -d= -f2)"
  got="$(sqlite3 "$db" "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1;")" || die "cannot read schema_migrations in $key.db"
  [ "$want" = "$got" ] || { echo "restore: $key migration $got, manifest says $want" >&2; bad=1; }
  grep "^db.$key.rows." "$B/MANIFEST" > "$WORK/rows"
  while IFS== read -r k v; do
    t="${k#db.$key.rows.}"
    n="$(sqlite3 "$db" "SELECT COUNT(*) FROM \"$t\";")"
    [ "$n" = "$v" ] || { echo "restore: $key.$t has $n rows, manifest says $v" >&2; bad=1; }
  done < "$WORK/rows"
  if grep -q "^db.$key.rows.plans=" "$B/MANIFEST"; then
    say "$key: $(grep "^db.$key.rows.plans=" "$B/MANIFEST" | cut -d= -f2) plans, $(grep "^db.$key.rows.actual_meals=" "$B/MANIFEST" | cut -d= -f2) meals eaten, $(grep "^db.$key.rows.knowledge_events=" "$B/MANIFEST" | cut -d= -f2) history entries, migration $got"
  else
    say "$key: migration $got"
  fi
done
[ "$bad" -eq 0 ] || die "restored files don't match the manifest"
say "photos: $(grep '^photos=' "$B/MANIFEST" | cut -d= -f2)"
say "done. Next: docker compose up -d kitchen-planner, then curl -s $HEALTH_URL — migration should match the lines above."
