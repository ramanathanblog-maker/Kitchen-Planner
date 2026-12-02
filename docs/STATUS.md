# STATUS — kitchenplanner (December 2026 redeploy folder)

last_updated: 2026-12-02 23:00 IST

Created in `~/homelab/kitchenplanner-new` (clone of `claude/jolly-euler-4hnvx9` @ 2bced23).
After the runbook swap this folder becomes `~/homelab/kitchenplanner`. Older July-era docs
(STATUS/ROADMAP/Handover/Query in the July folder) are superseded — PK 2026-12-02: only
OPERATIONS.md v2.0 is to be followed. Their open items are carried below, not lost.

## Working
- 2026-12-02 23:00 IST — Live :3010 is still the July build: `/health` → migration
  `009_noon_chutney_fix.sql`, taxonomy 1.7, git_commit "unknown". Data: single `kitchen.db`.
- 2026-12-02 23:00 IST — `kitchenplanner-new` cloned (2bced23, branch not yet merged to main).

## In progress
- 2026-12-02 23:00 IST — December 2026 deploy per OPERATIONS.md, run in full now (PK
  decision). Root steps (backup copy, data copy, rp.db rename, root cron) are pasted by PK;
  Claude runs the rest. Plan: docs/ROADMAP.md "December 2026 cutover".

## Deferred
- 2026-12-02 23:00 IST — Real-data rehearsal on a side port (3011): skipped by PK; relying on
  the dev-container rehearsal recorded in OPERATIONS.md plus the step-2 backup + rollback.
- 2026-12-02 23:00 IST — Cloudflare tunnel / Access (6c): stays off, LAN only (decision
  recorded in OPERATIONS.md).
- (carried from July STATUS.md, 2026-12-01 19:54 IST) Phase 6a/6b/6c deploy not done —
  being addressed by the in-progress item above (6a/6b only).

## Known bugs
- 2026-12-02 23:00 IST — OPERATIONS.md step "compose needs no edit" is wrong for Predator:
  the live `~/homelab/docker-compose.yml` block is the July one — no `GIT_COMMIT`/`BUILD_TIME`
  build args (so `/health` git_commit stays "unknown" and step 6 can't pass) and a dead
  `KITCHEN_DB=/app/data/kitchen.db` env var (new code ignores it; opens rp/ps/system.db by
  path). Repro: `grep -A16 'kitchen-planner:' ~/homelab/docker-compose.yml`. Fix agreed:
  replace the block with this repo's snippet at cutover (dated .bak kept).
- 2026-12-02 23:00 IST — Backup cron as documented can't work as user prakash:
  `data/backups` is owned by uid 999 and the image has no `sqlite3` CLI, so neither the host
  cron line nor `docker compose exec … backup.sh` works. Fix agreed: root crontab added by PK.
- (carried, 2026-12-01 19:54 IST) No backups scheduled; only `data/backups/kitchen-2026-07-18.db`.
- (carried, 2026-12-01 19:54 IST) 6 tests failed at July HEAD from hardcoded past dates —
  re-check `npm test` on the new branch.
- (carried, 2026-12-01 19:54 IST) Live DB has a `special_day_dates` row with date='' (Amavasai)
  — re-check on rp.db after cutover.
