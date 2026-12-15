# STATUS — kitchenplanner (December 2026 redeploy folder)

last_updated: 2026-12-15 23:28 IST

Created in `~/homelab/kitchenplanner-new` (clone of `claude/jolly-euler-4hnvx9` @ 2bced23).
After the runbook swap this folder becomes `~/homelab/kitchenplanner`. Older July-era docs
(STATUS/ROADMAP/Handover/Query in the July folder) are superseded — PK 2026-12-02: only
OPERATIONS.md v2.0 is to be followed. Their open items are carried below, not lost.

## Working
- 2026-12-11 04:44 IST — **Post-deploy cleanup done (PK).** Deleted `~/homelab/kitchenplanner-july`
  (26M, the July code and data kept as the rollback) and `~/kp-predeploy-2026-12-02` (1.6M,
  the pre-swap `kitchen.db` snapshot). The conditions were met first: the new build had run 8 days
  healthy, and backups had run from the new folder since 12-03 (hourly bundles since 12-08). Nothing
  referenced either folder (compose, crontabs, container mounts, Syncthing, systemd). The July
  code is on `origin/main` `b2958f5`. Its Handover/Query docs are identical to the copies in `docs/`,
  and its old STATUS/ROADMAP items were already carried here. **A rollback to the July build is no
  longer possible.** The 12-02 `kitchen.db` snapshot no longer exists as a file. Its data lives
  on in `rp.db`, minus the blank-date Amavasai row that `010` deleted on purpose.
  `~/homelab/docker-compose.yml.bak-20261202-1733` (the July compose) was kept. It is harmless,
  and without the July folder it is only a historical record.
- 2026-12-09 16:36 IST — Off-site backups re-checked, nothing changed: hourly bundles at :07 into
  `/srv/kitchenplanner/outbox`, hourly `rclone copy` at :12 to `onedrive:KitchenPlannerBackups`, every
  run OK through 10:12 UTC today. The 3 AM `backup.sh` job last ran 2026-12-08 03:00 UTC. The HA
  `kitchen.yaml` copies match apart from one inline comment.
- 2026-12-08 17:50 IST — **Hourly encrypted off-site backups are running.** Root's crontab makes a
  bundle at minute 7 as uid 999 (`backup-bundle.sh`, age-encrypted to the kitchen's own key);
  prakash's crontab copies the outbox `/srv/kitchenplanner/outbox` to `onedrive:KitchenPlannerBackups`
  at minute 12 (`upload-outbox.sh`, clinic-finance's rclone image and token, `copy` not `sync`).
  Verified on the first real cycle: bundle at 12:07:01 UTC, upload at 12:12:01, both on OneDrive.
  The old 3 AM `backup.sh` line is gone. Restore was drilled against live counts beforehand.
  Untested: the photo path (`data/photos/` does not exist yet, so bundles say `photos=0`).
  Post-reboot: the clinic-finance gocryptfs vault must be unlocked or uploads stop (noisily).
- 2026-12-02 23:00 IST — Live :3010 is still the July build: `/health` → migration
  `009_noon_chutney_fix.sql`, taxonomy 1.7, git_commit "unknown". Data: single `kitchen.db`.
- 2026-12-02 23:00 IST — `kitchenplanner-new` cloned (2bced23, branch not yet merged to main).

- 2026-12-02 23:05 IST — **Deployed.** Folders swapped (`kitchenplanner-new` → `kitchenplanner`, July kept
  as `kitchenplanner-july`). `/health` on :3010 → `015_imports.sql`, taxonomy 1.8, git_commit
  9375590. rp.db carries RP's July data (counts match backup); ps.db and system.db created.
  `/`, `/api/display/today`, `/api/display/shopping` → 200. Backup: `~/kp-predeploy-2026-12-02`.
- 2026-12-03 00:16 IST — **Today shows today's tithi** (code + tests, committed; NOT yet deployed —
  needs `docker compose up -d --build kitchen-planner`, PK's step). Reads HA's
  `sensor.panchangam_tithis` every 10 min (`src/data/haTithi.js`). Suite 303/303 in the app image;
  throwaway copy on :3097 against live HA rendered `Tithi · தஶமீ` on 2026-12-03, nothing on other dates.

- 2026-12-03 00:21 IST — **HA sensors live** (HOME_ASSISTANT.md Option 1a): new HA package
  `~/homelab/homeassistant/packages/kitchen.yaml` (new file, no HA file edited; HA config uses
  `packages: !include_dir_named`). check_config passed, HA restarted. `sensor.kitchen_menu` state
  `Morning: Nothing planned`, attrs date_label/now_slot/special_day/morning/noon/night/
  shopping_tomorrow; `sensor.kitchen_shopping_tomorrow` state `0` items. Dashboards are all
  storage mode, so cards 1b/1c were handed to PK to paste (not yet confirmed); 1d reminder not added.

## In progress
- 2026-12-09 22:22 IST — One-click disaster restore: design agreed with PK (passphrase-wrapped age
  key; encrypted-only Syncthing copy to Supertower; kitchen `.env`, OneDrive token and Syncthing identity
  inside an encrypted config bundle; merge to `main` + tag). Nothing built yet. Design and open
  questions: ROADMAP.md, "One-click disaster restore".
- 2026-12-09 16:36 IST — Backup leftovers (PK): shred `~/kitchen-backup-key.txt` once the private
  key is confirmed in the password manager; delete the old plaintext dailies in `data/backups/`
  (`rp-/ps-/system-DATE.db`, `kitchen-2026-07-18.db`) as root. Untracked `backup-recipients.txt.save`
  (an editor backup of the public key file) sits in the repo root and isn't gitignored. Don't commit it.
- 2026-12-08 17:50 IST — [done, see Working] Off-site backups proven end to end; only the cron lines were left. First
  bundle `kitchen-20261208T0835Z.tar.age` (522,552 bytes) made as uid 999, copied to
  `onedrive:KitchenPlannerBackups` and checksum-verified there (0 differences). Restore drill into a
  scratch folder matched the live databases exactly on every count and migration (rp 67/12/189,
  ps 42/0/42, `017_ha_rules_real_feed.sql`). The kitchen uses **its own** age key, not Avantage's —
  Avantage's Predator `.env` had no recipient, and the drill needs the private key on this disk.
  Left: the two cron lines and removing the 3 AM `backup.sh` line (root, PK), and shredding
  `~/kitchen-backup-key.txt` once the private half is in the password manager. Details and the
  post-reboot gotcha: OPERATIONS.md, "Hourly encrypted off-site backups".
- 2026-12-08 13:45 IST — [superseded by the entry above] Groundwork:
  `scripts/upload-outbox.sh` (one-shot `rclone/rclone:1.68.2`, `copy` not `sync`, reuses
  clinic-finance's OneDrive token), `/backup-recipients.txt` gitignored, OneDrive folder
  `onedrive:KitchenPlannerBackups` created and write access proved, and the real outbox /
  remote / folder / mode decisions recorded in OPERATIONS.md under "Hourly encrypted off-site
  backups". **No bundle exists yet** — `age` is not installed on Predator and
  `BACKUP_RECIPIENT` has not been read out of Avantage's `.env`, so the backup script still
  refuses to run. Blocked on PK's root steps: install `age`, write the age public key into
  `backup-recipients.txt`, create `/srv/kitchenplanner/outbox` (uid 999, group `prakash`, 2750),
  then the by-hand run, the restore drill, and the two cron lines (which replace the 3 AM
  `backup.sh` line). Sequence and exact commands: OPERATIONS.md, same heading.
- 2026-12-08 13:45 IST — `ha/packages/kitchen.yaml` and the live
  `~/homelab/homeassistant/packages/kitchen.yaml` were diffed and are **structurally identical**
  (parsed both with PyYAML); the repo copy differs only by comments. Neither file was changed.
- 2026-12-02 23:00 IST — December 2026 deploy per OPERATIONS.md, run in full now (PK
  decision). [2026-12-02 23:05 IST: steps 1–6 done; left: step 7 phone click-through (PK), Syncthing
  restart, root backup cron + preflight, step 9 Home Assistant, cleanup after a week.] Root steps (backup copy, data copy, rp.db rename, root cron) are pasted by PK;
  Claude runs the rest. Plan: docs/ROADMAP.md "December 2026 cutover".
- 2026-12-02 23:07 IST — Copied the July Handover Report and Query note into docs/ (untracked, PK
  decision) so the Syncthing restart doesn't propagate them as deletions.
- 2026-12-02 23:11 IST — First post-deploy backup done (rp/ps/system-2026-12-02.db, owned 999)
  after the ACL fix below. Syncthing container restarted and now mounts the new docs/. Still to
  confirm: the folder is resumed in the GUI, the root crontab line passes the preflight, step 7
  phone click-through. Then: step 9 Home Assistant, and cleanup after a week.
  [2026-12-11 04:44 IST: cleanup done, see Working.]
- 2026-12-02 23:14 IST — `claude/jolly-euler-4hnvx9` fast-forwarded into `main` (PK). The live checkout
  stays on the branch name; it's the same commit as `main`.

- 2026-12-02 23:18 IST — `docker compose stop` exit 137 (deploy log): server.js had no SIGTERM handler, so
  every stop/restart/rebuild waited 10 s and SIGKILLed the app. Fixed on the branch (graceful
  close of server + DBs, ~2 s in dev). **Needs on Predator:** pull, then
  `docker compose up -d --build kitchen-planner`; `docker compose stop` should then exit 0.
  Also corrected in OPERATIONS.md: "compose needs no edit", the old plain-user cron line.

- 2026-12-02 23:34 IST — Special days from HA built on the branch (migration 016, `src/data/haSync.js`,
  Special days page; 297 tests). **Waiting on PK:** create the HA token into `.env`, merge the
  snippet's `env_file` + `KITCHEN_HA_*` lines, pull + rebuild; and paste 3–4 real event
  descriptions (an Amavasai day among them) so the parser is checked against the real feed.
  **2026-12-02 23:44 IST — done on Predator:** `.env` written (600, git/docker-ignored); compose merged
  (.bak `docker-compose.yml.bak-20261202-1812`); pulled a75841d + rebuilt. `/health` →
  `016_ha_special_days.sql`, git_commit a75841d. Logs: `[ha-sync] rp: 14 special dates (+14 −0)`,
  same for ps. Real descriptions for 5 days saved to `/home/prakash/kp-ha-samples-2026-12-02.md`
  (not in git) for the dev session.

- 2026-12-02 23:50 IST — HA sync parser rewritten to the real feed format from PK's samples (Pournami,
  Krithigai, Sankatahara were missed); migration 017 corrects the default rules (Amavasai →
  aparahna, Sankatahara → moonrise). 298 tests. Needs on Predator: pull + rebuild.

- 2026-12-08 13:19 IST — **Disaster-recovery backups built on the branch** (PK yes, same age key + uploader as
  Avantage): `scripts/backup-bundle.sh` (hourly, encrypted, 48h/14d/8w), `scripts/restore-bundle.sh`,
  `ha/packages/kitchen.yaml` now in git, OPERATIONS.md "Rebuild Predator from scratch" + "Hourly
  encrypted off-site backups". Rehearsed with synthetic data (2 bugs found and fixed). **Needs on
  Predator:** the setup in OPERATIONS.md → "On Predator", then confirm a bundle reaches OneDrive.

- 2026-12-10 06:30 IST — **Kitchen OneDrive upload retired** at finance's request: it borrowed clinic-finance's
  rclone image + token (finance-only, D-67). `upload-outbox.sh` now refuses that config. PK to
  remove the minute-12 line from prakash's crontab. Off-site gap until Syncthing → Supertower is
  live (or PK chooses a kitchen-only rclone sign-in). Shared spec v1.1 adds Supertower versioning,
  "Always keep on this device", and that Supertower + OneDrive are one copy, not two.

- 2026-12-10 06:46 IST — PK: the kitchen keeps its **own direct OneDrive upload** ("yes. it must."), kitchen-only
  rclone sign-in. `upload-outbox.sh` rewritten: copy, confirm arrival, 120-day trim, status file.
  **Needs PK on Predator:** OPERATIONS.md → "Kitchen's own OneDrive upload" steps 1–6. Until then
  new bundles stay on Predator only.

- 2026-12-15 23:28 IST — **In-app backup and restore built (D6)**: Kitchen → Backups (status, back up now,
  restore points, set up the key), Welcome on a brand-new install, settings + HA token in
  `data/config/`, passphrase-wrapped `restore-key.age`, `scripts/restore.sh`. Rehearsed in a browser
  end to end. **Needs PK on Predator:** OPERATIONS.md → "In-app backups — switch-over" steps 1–9.
  The Docker image build (now with `age`) is first verified there (no Docker daemon in the dev box).

## Deferred
- 2026-12-02 23:00 IST — Real-data rehearsal on a side port (3011): skipped by PK; relying on
  the dev-container rehearsal recorded in OPERATIONS.md plus the step-2 backup + rollback.
- 2026-12-02 23:00 IST — Cloudflare tunnel / Access (6c): stays off, LAN only (decision
  recorded in OPERATIONS.md).
- (carried from July STATUS.md, 2026-12-01 19:54 IST) Phase 6a/6b/6c deploy not done —
  being addressed by the in-progress item above (6a/6b only).

## Known bugs
- 2026-12-02 23:44 IST — HA sync misses three kinds on the real feed (14 dates found: Amavasai, Ekadasi,
  Pradosham, Sashti only). (1) **Pournami** — the feed's tithi is `பௌர்ணமாஸீ` (e.g. 2026-12-24,
  2027-01-22), which is not in the rule's names. (2) **Krithigai** — the feed's nakshatra is `க்ரு'த்திகா`
  with an ASCII apostrophe (2026-12-22, 2027-01-18), but the rule has `க்ருத்திகா`. (3) **Sankatahara
  Chaturthi** — `சதுர்தீ` is in the names, but the paksha line is `க்ரு'ஷ்ணபக்ஷம்` (same apostrophe),
  and on 2026-12-26/27 Chaturthi runs 20:05→17:13, so it holds at neither sunset. Repro: list
  `special_day_dates` in rp.db after a sync. Samples: `/home/prakash/kp-ha-samples-2026-12-02.md`.
  **Fixed on the branch 2026-12-02 23:50 IST (needs pull + rebuild on Predator):** parser rewritten to the
  real feed format, spellings added, paksha read from the feed; migration 017 moves Sankatahara to
  moonrise (→ 26 Dec on the samples) and Amavasai to the afternoon period. The 5 samples are now a
  test fixture; all four kinds come out right on them.
- 2026-12-02 23:00 IST — OPERATIONS.md step "compose needs no edit" is wrong for Predator:
  the live `~/homelab/docker-compose.yml` block is the July one — no `GIT_COMMIT`/`BUILD_TIME`
  build args (so `/health` git_commit stays "unknown" and step 6 can't pass) and a dead
  `KITCHEN_DB=/app/data/kitchen.db` env var (new code ignores it; opens rp/ps/system.db by
  path). Repro: `grep -A16 'kitchen-planner:' ~/homelab/docker-compose.yml`. Fix agreed:
  replace the block with this repo's snippet at cutover (dated .bak kept).
  **Resolved 2026-12-02 23:05 IST** — block replaced; .bak `docker-compose.yml.bak-20261202-1733`.
- 2026-12-02 23:00 IST — Backup cron as documented can't work as user prakash:
  `data/backups` is owned by uid 999 and the image has no `sqlite3` CLI, so neither the host
  cron line nor `docker compose exec … backup.sh` works. Fix agreed: root crontab added by PK.
- 2026-12-02 23:11 IST — Backup as uid 999 failed: `unable to open database "./data/ps.db"`.
  Cause: /home/prakash is 750 and SQLite resolves the absolute path. Repro: the setpriv backup
  line in OPERATIONS.md, without the ACL. **Resolved 2026-12-02 23:11 IST** —
  `sudo setfacl -m u:999:x /home/prakash` (PK); backup then succeeded.
- (carried, 2026-12-01 19:54 IST) No backups scheduled; only `data/backups/kitchen-2026-07-18.db`.
  **Resolved 2026-12-02 23:11 IST** — root cron + ACL; first backup written (see above).
- (carried, 2026-12-01 19:54 IST) 6 tests failed at July HEAD from hardcoded past dates —
  re-check `npm test` on the new branch. **Resolved** — test dates moved to 2099 / today in the
  redesign; `npm test` 288/288 on the branch.
- (carried, 2026-12-01 19:54 IST) Live DB has a `special_day_dates` row with date='' (Amavasai)
  — re-check on rp.db after cutover. **Resolved 2026-12-02 23:05 IST** — `010_data_integrity.sql`
  deleted it on first boot (`special_day_dates` 2 → 1, deploy log). Re-add that Amavasai date
  in Special days if it was meant to be real.
