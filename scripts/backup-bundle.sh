#!/bin/sh
# scripts/backup-bundle.sh — hourly, complete, encrypted backup of everything
# Kitchen Planner keeps that GitHub doesn't (PK 2026-12-08: "the entire app with
# its data must be stored securely in the backup … in case of catastrophic
# Predator failure").
#
# One run makes ONE bundle, kitchen-YYYYMMDDTHHMMZ.tar.age, containing:
#   data/*.db            every database, copied with SQLite's online backup API
#                        (safe while the app is writing) and integrity-checked
#   data/photos/         the households' own photos
#   data/taxonomy-*.json an edited dish list, if PK ever saved one
#   MANIFEST             format, time, git commit, per-db migration + row counts
#   SHA256SUMS           checksum of every file above
# The tar is encrypted with `age` to the public key(s) in
# $KITCHEN_BACKUP_RECIPIENTS before it is written anywhere; the plaintext only
# ever exists in a private temp dir that is removed on exit. The private key
# lives in PK's password manager, never on Predator.
#
# Not in the bundle, on purpose: the HA token (.env — a secret; kept in the
# password manager), code / pictures / migrations / HA package YAML (GitHub).
#
# Retention, applied to the bundle dir and to the outbox:
#   every bundle of the last 48 hours, the newest of each of the last 14 days,
#   the newest of each of the last 8 ISO weeks.
#
# Env:
#   KITCHEN_BACKUP_RECIPIENTS  (required) file with age public key(s), one per line
#   KITCHEN_DATA_DIR           default <script dir>/../data
#   KITCHEN_BACKUP_DIR         default $KITCHEN_DATA_DIR/backups/bundles
#   KITCHEN_BACKUP_OUTBOX      optional: folder the off-site uploader reads;
#                              each new bundle is copied there (mode 0640)
#   KEEP_HOURLY / KEEP_DAILY / KEEP_WEEKLY   default 48 / 14 / 8
# Flags:
#   --prune-only   apply retention, make no bundle (used by tests)
#
# Exit 0 = bundle written (and copied to the outbox, if set); anything else =
# no new bundle, with the reason on stderr (the cron log).
set -eu
umask 077

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DATA_DIR="${KITCHEN_DATA_DIR:-$APP_DIR/data}"
BACKUP_DIR="${KITCHEN_BACKUP_DIR:-$DATA_DIR/backups/bundles}"
OUTBOX="${KITCHEN_BACKUP_OUTBOX:-}"
KEEP_HOURLY="${KEEP_HOURLY:-48}"
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup-bundle: $*"; }
die() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup-bundle: ERROR: $*" >&2; exit 1; }

# prune DIR: keep the newest $KEEP_HOURLY bundles, plus the newest bundle of
# each of the newest $KEEP_DAILY days and $KEEP_WEEKLY ISO weeks.
prune() {
  dir="$1"
  [ -d "$dir" ] || return 0
  keep="$(mktemp)"
  # names sort by time: kitchen-YYYYMMDDTHHMMZ.tar.age
  ls -1 "$dir" 2>/dev/null | grep -E '^kitchen-[0-9]{8}T[0-9]{4}Z\.tar\.age$' | sort -r > "$keep.all" || true
  head -n "$KEEP_HOURLY" "$keep.all" > "$keep"
  days=0; last_day=""
  weeks=0; last_week=""
  while IFS= read -r f; do
    day="$(echo "$f" | cut -c9-16)"
    if [ "$day" != "$last_day" ] && [ "$days" -lt "$KEEP_DAILY" ]; then
      echo "$f" >> "$keep"; days=$((days + 1))
    fi
    last_day="$day"
    week="$(date -u -d "$day" +%G-W%V)"
    if [ "$week" != "$last_week" ] && [ "$weeks" -lt "$KEEP_WEEKLY" ]; then
      echo "$f" >> "$keep"; weeks=$((weeks + 1))
    fi
    last_week="$week"
  done < "$keep.all"
  sort -u "$keep" -o "$keep"
  removed=0
  while IFS= read -r f; do
    if ! grep -qxF "$f" "$keep"; then rm -f "$dir/$f"; removed=$((removed + 1)); fi
  done < "$keep.all"
  [ "$removed" -eq 0 ] || log "pruned $removed old bundle(s) in $dir"
  rm -f "$keep" "$keep.all"
}

if [ "${1:-}" = "--prune-only" ]; then
  prune "$BACKUP_DIR"
  [ -z "$OUTBOX" ] || prune "$OUTBOX"
  exit 0
fi

# ---- preflight -------------------------------------------------------------
for tool in sqlite3 age tar sha256sum flock; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"
done
RECIPIENTS="${KITCHEN_BACKUP_RECIPIENTS:-}"
[ -n "$RECIPIENTS" ] || die "KITCHEN_BACKUP_RECIPIENTS is not set — refusing to make an unencrypted backup"
[ -r "$RECIPIENTS" ] || die "cannot read $RECIPIENTS"
grep -q '^age1' "$RECIPIENTS" || die "$RECIPIENTS has no age public key (age1…)"
ls "$DATA_DIR"/*.db >/dev/null 2>&1 || die "no databases in $DATA_DIR"
mkdir -p "$BACKUP_DIR"
if [ -n "$OUTBOX" ]; then [ -d "$OUTBOX" ] && [ -w "$OUTBOX" ] || die "outbox $OUTBOX missing or not writable"; fi

# One run at a time (a slow run must not overlap the next hour's).
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || die "another backup is still running"

STAMP="$(date -u +%Y%m%dT%H%MZ)"
NAME="kitchen-$STAMP.tar.age"
[ ! -e "$BACKUP_DIR/$NAME" ] || die "$NAME already exists (two runs in one minute?)"

WORK="$(mktemp -d "$BACKUP_DIR/.work-XXXXXX")"
trap 'rm -rf "$WORK"' EXIT INT TERM
STAGE="$WORK/bundle"
mkdir -p "$STAGE/data"

# ---- databases ---------------------------------------------------------------
GIT_COMMIT="$(git -c safe.directory='*' -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
{
  echo "format=kitchen-planner-backup/1"
  echo "created_utc=$STAMP"
  echo "host=$(hostname)"
  echo "git_commit=$GIT_COMMIT"
} > "$STAGE/MANIFEST"

for db in "$DATA_DIR"/*.db; do
  name="$(basename "$db")"
  key="$(basename "$db" .db)"
  sqlite3 "$db" ".backup '$STAGE/data/$name'" || die "backup of $name failed"
  check="$(sqlite3 "$STAGE/data/$name" 'PRAGMA integrity_check;')"
  [ "$check" = "ok" ] || die "$name copy failed integrity_check: $check"
  # No silent fallback: a manifest that can't say which migration a database
  # is on would make restore's check meaningless (the 2026-12-08 rehearsal
  # caught exactly that — a wrong column name hidden by "|| echo none").
  migration="$(sqlite3 "$STAGE/data/$name" "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1;")" || die "cannot read schema_migrations in $name"
  [ -n "$migration" ] || die "$name has no applied migrations"
  echo "db.$key.migration=$migration" >> "$STAGE/MANIFEST"
  for t in $(sqlite3 "$STAGE/data/$name" "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"); do
    echo "db.$key.rows.$t=$(sqlite3 "$STAGE/data/$name" "SELECT COUNT(*) FROM \"$t\";")" >> "$STAGE/MANIFEST"
  done
done

# ---- files -------------------------------------------------------------------
if [ -d "$DATA_DIR/photos" ]; then cp -R "$DATA_DIR/photos" "$STAGE/data/photos"; fi
for f in "$DATA_DIR"/taxonomy-comprehensive*.json; do
  [ -e "$f" ] && cp "$f" "$STAGE/data/"
done
photos=0
[ -d "$STAGE/data/photos" ] && photos="$(find "$STAGE/data/photos" -type f | wc -l | tr -d ' ')"
echo "photos=$photos" >> "$STAGE/MANIFEST"

(cd "$STAGE" && find data MANIFEST -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)

# ---- encrypt -----------------------------------------------------------------
tar -C "$STAGE" -cf - data MANIFEST SHA256SUMS | age -R "$RECIPIENTS" -o "$WORK/$NAME" || die "encryption failed"
mv "$WORK/$NAME" "$BACKUP_DIR/$NAME"
chmod 0600 "$BACKUP_DIR/$NAME"
size="$(wc -c < "$BACKUP_DIR/$NAME" | tr -d ' ')"
log "wrote $BACKUP_DIR/$NAME ($size bytes, git $GIT_COMMIT, $photos photo(s))"

if [ -n "$OUTBOX" ]; then
  cp "$BACKUP_DIR/$NAME" "$OUTBOX/.$NAME.part"
  chmod 0640 "$OUTBOX/.$NAME.part"
  mv "$OUTBOX/.$NAME.part" "$OUTBOX/$NAME"   # the uploader never sees a half-written file
  log "copied to outbox $OUTBOX"
fi

prune "$BACKUP_DIR"
[ -z "$OUTBOX" ] || prune "$OUTBOX"
