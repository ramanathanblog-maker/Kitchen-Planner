# Kitchen Knowledge Planner — Operations Runbook

v2.0 — 2026-12-02 (the redesign: migrations 010–015, photos, in-app dish list, December deploy runbook). v1.0 — 2026-07-18.

This is the single ops runbook (CLAUDE.md A4: exactly one OPERATIONS.md, updated in place, never forked). Audience: PK, operating this as a homelab service on Predator.

## Contents
- **Rebuild Predator from scratch (disaster recovery)** — if the drive is gone
- **Updates from the app** — Kitchen → Updates, one tap (since 2026-12-16)
- Hourly encrypted off-site backups
- **December 2026 deploy (from the July image)**
- What lives in the data folder
- Start / stop
- Migrate
- Deploy / build stamp
- Seed / taxonomy-update procedure
- Backup / restore (incl. the executed drill transcript, and the backup preflight check)
- Fresh-clone drill (proves the repo is self-contained)
- Folder-copy migration to another host
- Troubleshooting
- Predator deployment
- Special days from Home Assistant
- Docs sync (Syncthing) collision risk
- §Smoke-Test (Phase 4, unchanged)

---

## Rebuild Predator from scratch (disaster recovery)

**Since 2026-12-15 the restore is inside the app** (Kitchen → Backups, and a Welcome screen on a brand-new install). Short version, the details follow:

1. New drive: Ubuntu, Docker (Compose ≥ 2.24), git, Tailscale; same LAN address `192.168.78.187` (DHCP reservation).
2. `cd ~/homelab && git clone --branch <newest release, e.g. v2026.12.15> https://github.com/ramanathanblog-maker/Kitchen-Planner.git kitchenplanner`, add the `kitchen-planner:` block from `kitchenplanner/docker-compose.snippet.yml`, and make its folders: `sudo install -d -o 999 -g prakash -m 2750 /srv/backups/kitchenplanner && sudo install -d -o prakash -g prakash -m 0755 /srv/kitchenplanner/status`.
3. `docker compose up -d --build kitchen-planner`.
4. On any device, from OneDrive (`KitchenPlannerBackups`) or Supertower: download the newest `kitchen-….tar.age` **and** `restore-key.age`.
5. Open **http://100.67.73.122:3010** with Tailscale on (the passphrase is refused over plain home Wi-Fi) → pick PK → **Welcome** → choose both files → passphrase → **Restore**. The app checks everything, restores both kitchens, settings (HA token included) and photos, restarts, and shows what it restored.
6. Backups resume by themselves (the key came back with the data). Re-do the OneDrive uploader's sign-in (section "Kitchen's own OneDrive upload") and HA's side (`ha/packages/kitchen.yaml`).

The command-line way below (`scripts/restore.sh`, which asks for the passphrase) is for when the app itself won't start, and for drills.

Added 2026-12-08 (PK: "the entire app with its data must be stored securely in the backup … I must be able to restore the entire history … onto my replacement drive"). Rehearsed end to end with synthetic data on 2026-12-08 (see below). Everything the planner needs comes from three places:

| From | What |
|---|---|
| **GitHub** (`ramanathanblog-maker/Kitchen-Planner`, branch `main`) | code, pictures, migrations, these docs, the compose block (`docker-compose.snippet.yml`), the HA sensors file (`ha/packages/kitchen.yaml`), the HA card YAML (`docs/HOME_ASSISTANT.md` 1b/1c) |
| **OneDrive** (newest `kitchen-*.tar.age`, see next section) | both households' databases (all plans, meals, rules, history, imports, shopping, special days, settings), `system.db`, the households' photos, an edited dish list |
| **PK's password manager** | the **Kitchen Planner age private key** (its own key, not Avantage's — see "Recorded 2026-12-08" below), the **HA long-lived token** ("Kitchen Planner"), the Microsoft/OneDrive and GitHub logins |

Nothing else is needed: the root cron line, the `/home/prakash` ACL and the uploader are rebuilt from the steps below.

1. **New drive:** install Ubuntu Server, Docker (with Compose ≥ 2.24), `git`, `sqlite3`, `age`, `rclone`, `curl`. Same user `prakash`, same LAN address `192.168.78.187` (DHCP reservation) so Home Assistant and phones keep working.
2. **Code:**
   ```bash
   mkdir -p ~/homelab && cd ~/homelab && git clone --branch vYYYY.MM.DD https://github.com/ramanathanblog-maker/Kitchen-Planner.git kitchenplanner
   ```
   (`vYYYY.MM.DD` = the newest release on GitHub → Releases, or at least the release named in the backup's MANIFEST.)
   Add the `kitchen-planner:` block from `kitchenplanner/docker-compose.snippet.yml` to `~/homelab/docker-compose.yml` (with the other services' blocks, which their own repos/runbooks restore).
3. **Newest bundle from OneDrive:** sign rclone in to your OneDrive once (`rclone config`, a remote named `onedrive`; on the old Predator the sign-in lived in clinic-finance's vault, which is gone with the drive), then list and fetch the newest kitchen bundle from the `KitchenPlannerBackups` folder:
   ```bash
   rclone lsf onedrive:KitchenPlannerBackups | sort | tail -3
   rclone copy onedrive:KitchenPlannerBackups/kitchen-YYYYMMDDTHHMMZ.tar.age ~/restore/
   ```
4. **Key, only for the restore:** paste the age private key from the password manager into a file, `chmod 600 ~/restore/owner.key`.
5. **Restore** (app not running yet; as root so the files end up owned by the container's user, uid 999):
   ```bash
   cd ~/homelab && sudo sh kitchenplanner/scripts/restore-bundle.sh --identity ~/restore/owner.key --data-dir ./kitchenplanner/data ~/restore/kitchen-*.tar.age
   ```
   It checks every file's checksum and every database's integrity, moves anything already in `data/` aside (never deletes), and prints plans/meals/history counts and the migration per household. Then **delete the key file**: `shred -u ~/restore/owner.key`.
6. **HA token:** `printf 'KITCHEN_HA_TOKEN=%s\n' 'PASTE_TOKEN_HERE' > ~/homelab/kitchenplanner/.env && chmod 600 ~/homelab/kitchenplanner/.env` (or create a new token in HA if HA itself was rebuilt).
7. **Start and check:**
   ```bash
   export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD) BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
   docker compose up -d --build kitchen-planner && sleep 5 && curl -s localhost:3010/health
   ```
   `migration` must equal what step 5 printed (or be newer, if GitHub has newer code: the app migrates forward on start). Open the app on a phone: Week shows the plans, Kitchen → Recent changes shows the history, Special days shows "Synced …".
8. **Home Assistant side:** copy `kitchenplanner/ha/packages/kitchen.yaml` into HA's `packages/` folder, `check_config`, restart HA; paste the cards from `docs/HOME_ASSISTANT.md` 1b/1c into the Kitchen dashboard if HA's own restore didn't bring them back.
9. **Backups again:** redo "Hourly encrypted off-site backups → On Predator" (ACL, root cron, outbox, uploader — the uploader needs an rclone sign-in again) and confirm a new bundle reaches OneDrive within the hour. Until then nothing new is protected.

**Rehearsal, 2026-12-08 (dev container, synthetic data, not Predator):** app running and being written to during the backup; bundle encrypted (age header, no plaintext SQLite inside); wiped; restored onto an empty "new drive" folder with the private key; RP 6 plans / 6 history entries / 1 shopping item and PS 0/0/0, migration `017_ha_rules_real_feed.sql` on both, before and after; photo served; app healthy on the restored data. Also refused: restore while the app was up, a wrong key, a damaged bundle (existing data untouched each time). **The rehearsal found two real bugs**, both fixed before anything was deployed: the manifest read the migration from a non-existent column and silently wrote "none" (so the restore check compared "none" with "none"), and a row-count mismatch on restore was printed but did not fail. Automated as `test/backup-bundle.test.js` (skips where `sqlite3`/`age` are missing).

---

## Releases (2026-12-15)

Every deploy to Predator is a **GitHub release** of `ramanathanblog-maker/Kitchen-Planner`: a tag named `vYYYY.MM.DD` (a second one that day: `vYYYY.MM.DD-2`), release notes saying what changed and anything PK must do on Predator, and three files attached — `restore.sh`, `restore-bundle.sh` and `docker-compose.snippet.yml` — so a rebuild after a disaster starts from a named release, not "the newest commit on some branch".

- The image knows its release: build with `RELEASE` exported (below); `/health` shows `release`, and every backup's MANIFEST records it, so a restore can tell which release to install first.
- **Deploy a release on Predator:**
  ```bash
  cd ~/homelab && git -C kitchenplanner fetch --tags && git -C kitchenplanner checkout vYYYY.MM.DD
  export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD) BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ) RELEASE=$(git -C kitchenplanner describe --tags --exact-match 2>/dev/null || echo untagged)
  docker compose up -d --build kitchen-planner && curl -s localhost:3010/health
  ```
  `/health` must show that `release`. (Until the shared compose block has the `RELEASE` build arg from `docker-compose.snippet.yml`, it shows `unknown`.)
- **Make a release** (after the tests pass, when PK says to deploy): the dev session adds the entry to `CHANGELOG.md` and pushes it; **PK publishes it on GitHub**: Releases → *Draft a new release* → *Choose a tag* → type `vYYYY.MM.DD` → *Create new tag on publish*, target = the branch Predator deploys → title and the CHANGELOG entry as notes → attach `scripts/restore.sh`, `scripts/restore-bundle.sh`, `docker-compose.snippet.yml` → *Publish release*. (Claude sessions here may not create releases or push tags — HTTP 403 / refused, 2026-12-15.) Releases are never edited after Predator runs them; a fix is a new release.
- **After a disaster:** GitHub → Releases → newest → its tag is what to clone (`git clone --branch vYYYY.MM.DD …`); the attached `restore.sh` works without the app.

## Updates from the app (2026-12-16)

PK: "have easy updates through the UI only without involving CMD". **Kitchen → Updates** shows what Predator runs, what is waiting on GitHub `main` (with the CHANGELOG notes), and **Update now**. A small helper on Predator does the work, so the app never gets Docker or git access:

- `scripts/kitchen-updater.py`, run every minute by `kitchen-updater.timer` (systemd, as prakash), looks at GitHub `main` every 15 minutes and writes `/srv/kitchenplanner/status/update-status.json`, which the app shows.
- **Update now:** the app writes `/srv/kitchenplanner/updates/request.json`. Within a minute the helper does the following:
  - **Checks the request:** an update may only go to the newest `main` commit, and a rollback only to the version that ran before. Anything else is refused, so nothing can make Predator build code that is not on GitHub.
  - **Builds** only the `kitchen-planner` image while the app keeps working. A failed build changes nothing.
  - **Stops** the app, which shuts down cleanly.
  - **Copies** the databases to `data/.before-update-<time>/` (the newest 3 are kept).
  - **Starts** only that container (`--no-deps`) and waits for `/health` to report the new commit.
  - **If the new version doesn't come up healthy,** it goes back by itself: old commit, old image, the database copy, the old version started. Nothing entered is lost, because the copy is taken after the old version stopped.
- **Go back to the version before:** one button. If the last update changed the database (a new migration), the database copy from before that update comes back too, and the page says so first, because anything entered since is lost.
- **Not offered for one click:**
  - an update that changes `docker-compose.snippet.yml` (the shared compose block is PK's, on Predator);
  - a checkout with local changes;
  - a checkout that runs commits not on `main`.

  The page says which one and why.
- Labels: a build from a tagged commit shows its tag (`v2026.12.15`); otherwise `main-<date>-<commit>`.
- **Set up once:** the end of step 3 of the switch-over in the next section (`sudo sh ~/homelab/kitchenplanner/scripts/install-updater.sh`). The helper uses prakash's existing git login for GitHub. If `git fetch` fails, the page shows the error.
- **Check on it:** `systemctl list-timers kitchen-updater.timer`, `journalctl -u kitchen-updater -n 50`, `cat /srv/kitchenplanner/status/update-status.json`. Switch off: `sudo systemctl disable --now kitchen-updater.timer`.
- **Every pushed change** still gets a `CHANGELOG.md` entry; its `## ` heading is what the Updates page shows as the notes. GitHub releases are optional now: tag a commit when it deserves a name.

## In-app backups — switch-over from the host cron (2026-12-15)

The app now makes its own hourly bundles (at :07) once the key is set up on **Kitchen → Backups**: same format and checks as `scripts/backup-bundle.sh`, plus the settings and secrets (`data/config/`), written to `/srv/backups/kitchenplanner` (the app's folder in the shared Syncthing folder, `docs/HOMELAB_BACKUP_PATTERN.md`). The private key is kept only as `restore-key.age`, wrapped with PK's passphrase, next to the bundles. The image now contains `age`.

**Steps on Predator (PK), in order:**
This is also the **last deploy done by hand**: steps 2 and 3 set up "Updates from the app" (below), and from then on every update is a button on Kitchen → Updates.

1. Move the checkout onto `main` (where updates come from, PK 2026-12-16): `cd ~/homelab/kitchenplanner && git fetch origin main && git checkout -B main origin/main`.
2. The new folders: `sudo install -d -o 999 -g prakash -m 2750 /srv/backups/kitchenplanner` (the updater install at the end of step 3 makes `/srv/kitchenplanner/updates`).
3. Merge into the shared compose block from `docker-compose.snippet.yml`: the new `RELEASE` build arg, the three new `volumes:` lines (`/srv/backups/kitchenplanner:/app/backups`, `/srv/kitchenplanner/status:/app/backup-status:ro`, `/srv/kitchenplanner/updates:/app/updates`) and the four new `environment:` lines (`KITCHEN_BACKUP_DIR`, `KITCHEN_UPLOAD_STATUS`, `KITCHEN_UPDATE_DIR`, `KITCHEN_UPDATE_STATUS`). Keep a dated `.bak`. Then the updater, once: `sudo sh ~/homelab/kitchenplanner/scripts/install-updater.sh` (makes `/srv/kitchenplanner/updates` and a systemd timer; it prints the first status).
4. Rebuild (from `~/homelab`): `export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD) BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ) RELEASE=$(git -C kitchenplanner describe --tags --exact-match 2>/dev/null || echo untagged) && docker compose up -d --build kitchen-planner`; with the snippet's `RELEASE` build arg merged (step 3), `/health` shows `"release"` (`untagged` on a plain `main` commit — the updater labels later builds `main-<date>-<commit>`). Then Kitchen → **Updates** shows "Up to date". Check `docker compose logs --tail 20 kitchen-planner`: `settings: copied ha.token … into data/config/settings.json` (once) and `listening on :3010`; `docker compose exec kitchen-planner age --version` prints a version.
5. On a phone or laptop **with Tailscale on**, open `http://100.67.73.122:3010` → Kitchen → **Backups** → *Set up backups*: open **"Keep using a key made earlier on the command line"** and paste the kitchen private key from the password manager (so old and new bundles share one key), type the passphrase twice → **Turn backups on** → **Back up now**. A restore point appears.
   - From home Wi-Fi (`192.168.78.187:3010`) the page must say the passphrase is only accepted over Tailscale — check that it does.
6. Point the OneDrive uploader at the new folder: in prakash's crontab, the `upload-outbox.sh` line gets `KITCHEN_BACKUP_OUTBOX=/srv/backups/kitchenplanner` in front of `RCLONE_CONF_DIR=…`. It now also uploads `restore-key.age`. After the next :12, Kitchen → Backups shows "OneDrive: confirmed …".
7. Remove root's minute-7 `backup-bundle.sh` line (`sudo crontab -e`) once step 5's bundle exists.
8. Optional drill on the real data, at a quiet moment: Backups → **Restore** on the newest restore point → passphrase. It makes a "before restore" bundle first, restores, restarts (~1 min) and shows the counts.
9. Then: `shred -u ~/kitchen-backup-key.txt` (the key is in the password manager and, wrapped, in `restore-key.age`); keep `/srv/kitchenplanner/outbox` until OneDrive shows the new bundles, then it can go.

If Tailscale requests are refused too, the container sees another source address: set `KITCHEN_SECURE_NETS` (comma-separated CIDRs) in the compose block — but never include `192.168.78.0/24`, and never the Docker range `172.16.0.0/12`: docker-proxy hands the app home-Wi-Fi IPv6 visitors (and any tunnel container) from that range (review 2026-12-16). On Predator itself, use its Tailscale address too (`http://100.67.73.122:3010`).

**Changing the passphrase later** (Kitchen → Backups → *Change the passphrase*): needs the current passphrase and keeps the **same key**, so every existing backup opens with the new passphrase. *Make a brand-new key* is only for a leaked key: the old wrapped key stays next to the backups as `restore-key-<date>.age` (and goes to OneDrive), and opens the older backups with the passphrase it had. A restore never changes the key: backups made after a restore keep using the current key.

## Hourly encrypted off-site backups

> **2026-12-10 06:46 IST — the kitchen's own direct OneDrive upload** (PK: an independent off-site route next to Syncthing → Supertower, which counts as the same copy as OneDrive). From 2026-12-08 to 12-10 the upload borrowed clinic-finance's rclone token; that was finance-only and is retired — `upload-outbox.sh` refuses it. The new upload uses a **kitchen-only** rclone sign-in. Setup: "Kitchen's own OneDrive upload" below.

Added 2026-12-08, matching Avantage on the same host (PK chose: same age key, same OneDrive uploader, kitchen bundles in their own folder).

- **What:** `scripts/backup-bundle.sh` makes one bundle per run, `kitchen-YYYYMMDDTHHMMZ.tar.age`: every `data/*.db` (SQLite online backup, safe while the app writes, each `PRAGMA integrity_check`ed), `data/photos/`, any edited dish list, a `MANIFEST` (time, git commit, per-database migration and row count of every table) and `SHA256SUMS`. Encrypted with `age` to the **public** key before it is written anywhere; the plaintext exists only in a private temp folder that is removed on exit. It refuses to run without a key rather than write an unencrypted backup.
- **Not in it, on purpose:** the HA token (`.env`, a secret: password manager), anything in GitHub.
- **When / how long:** hourly. Kept: every bundle of the last 48 h, the newest of each of the last 14 days, the newest of each of the last 8 ISO weeks — in `data/backups/bundles/` and in the outbox alike (about 70 bundles; each is a few hundred KB plus photos).
- **Off-site:** each new bundle is also copied (mode 0640, written as `.part` then renamed, so the uploader never sends half a file) into `$KITCHEN_BACKUP_OUTBOX`, a folder only Avantage's uploader user can read besides the app; that uploader sends it to OneDrive hourly with rclone. If the uploader mirrors the outbox (`rclone sync`), OneDrive keeps exactly the retention above; with `rclone copy` it keeps everything.
- **Watch it:** `tail ~/homelab/kitchenplanner/data/backups/bundle.log`; the newest file in `data/backups/bundles/` should never be more than ~1 h old, and the same name should appear on OneDrive.

### On Predator (PK's setup; the Predator session applies it)
1. `age` and `flock` installed (`sudo apt-get install -y age util-linux`).
2. The **public** key Avantage encrypts to, copied to `/home/prakash/homelab/kitchenplanner/backup-recipients.txt` (readable by uid 999; a public key is not secret).
3. An outbox at **`/srv/kitchenplanner/outbox`**: owner uid 999, group `prakash` (gid 1000), mode `2750` (setgid, so every bundle takes the uploader's group; the script writes them `0640`), with `/srv/kitchenplanner` itself `0755` so the uploader can traverse to it. It is deliberately **outside** `data/`, so the container's `/app/data` mount cannot read the bundles.
   ```
   sudo mkdir -p /srv/kitchenplanner/outbox
   sudo chown 999:1000 /srv/kitchenplanner/outbox
   sudo chmod 0755 /srv/kitchenplanner && sudo chmod 2750 /srv/kitchenplanner/outbox
   ```
4. Root's crontab (replaces the 3 AM `backup.sh` line once a bundle has reached OneDrive), same `setpriv` + ACL pattern as before:
   ```
   7 * * * * cd /home/prakash/homelab/kitchenplanner && setpriv --reuid=999 --regid=999 --clear-groups sh -c 'KITCHEN_DATA_DIR=./data KITCHEN_BACKUP_RECIPIENTS=./backup-recipients.txt KITCHEN_BACKUP_OUTBOX=/srv/kitchenplanner/outbox ./scripts/backup-bundle.sh >> ./data/backups/bundle.log 2>&1'
   ```
   The OneDrive copy goes in **prakash's** crontab, not root's:
   ```
   12 * * * * cd /home/prakash/homelab/kitchenplanner && ./scripts/upload-outbox.sh >> /home/prakash/kitchen-upload.log 2>&1
   ```
   (minute 7, so it doesn't start on the same minute as Avantage's run. uid 999 owns the outbox, so `--clear-groups` is fine.)

   **Why the upload is prakash's job and not root's:** it needs the clinic-finance rclone token, which prakash owns (mode 600) inside a gocryptfs mount, plus docker access, which prakash has through the `docker` group. That is the exact identity the 2026-12-08 upload was tested with. Root would have to read that token through a FUSE mount owned by uid 1000 — probably fine, untested, and it needs no privilege it cannot already get. Least privilege and the tested path agree here.
5. Record the actual outbox path, OneDrive remote and folder here, under this heading, with the date.

### Kitchen's own OneDrive upload (2026-12-10)

`scripts/upload-outbox.sh`, hourly at :12 in **prakash's** crontab: `rclone copy` of the outbox (bundles + `restore-key.age`) to OneDrive, then it **confirms the newest bundle arrived with the same size**, trims bundles older than 120 days on OneDrive (OneDrive's recycle bin keeps them ~30 days more), and writes `/srv/kitchenplanner/status/upload-status.json` (`ok`, `last_success_utc`, `newest_confirmed`, `remote_count`, `error`) for the app and Home Assistant. It runs a pinned public rclone image one-shot, as prakash, with only the kitchen's config folder and the outbox (read-only) mounted. Tested against a local stand-in for OneDrive (`test/backup-bundle.test.js`).

**Which Microsoft account:** a **separate free Microsoft account just for backups** makes this copy independent of your main account too (a compromised main account can't touch it). Kitchen bundles with the 120-day trim need roughly 1–2 GB, inside the free 5 GB. Using your main OneDrive works too, but then it shares that one risk with Supertower's copy.

**Setup on Predator (PK):**
1. Kitchen-only rclone config, mode 600, owned by prakash, outside the repo and the data folder:
   ```bash
   install -d -m 700 ~/.config/kitchenplanner-rclone
   ```
2. Sign in once. Predator has no browser, so authorise on Supertower (install rclone there, or use its portable .exe) and paste the result on Predator:
   - on **Supertower**: `rclone authorize "onedrive"` → a browser opens → sign in with the backup Microsoft account → copy the token text it prints.
   - on **Predator**: `RCLONE_CONFIG=~/.config/kitchenplanner-rclone/rclone.conf rclone config` (host rclone, or `docker run --rm -it -v ~/.config/kitchenplanner-rclone:/config/rclone -e RCLONE_CONFIG=/config/rclone/rclone.conf --user $(id -u):$(id -g) rclone/rclone:1.68.2 config`) → *n* new remote, name **`kitchen-onedrive`**, type `onedrive`, leave client id/secret empty, *n* to auto config, paste the token, choose *OneDrive Personal*, accept the drive.
   - `chmod 600 ~/.config/kitchenplanner-rclone/rclone.conf`
3. Status folder the uploader can write and the app can read:
   ```bash
   sudo install -d -o prakash -g prakash -m 0755 /srv/kitchenplanner/status
   ```
4. One run by hand, then check OneDrive and the status file:
   ```bash
   cd ~/homelab/kitchenplanner && RCLONE_CONF_DIR=$HOME/.config/kitchenplanner-rclone ./scripts/upload-outbox.sh && cat /srv/kitchenplanner/status/upload-status.json
   ```
   Expect `"ok": true` and `newest_confirmed` = the newest file in `/srv/kitchenplanner/outbox`; the `KitchenPlannerBackups` folder appears in the backup account's OneDrive.
5. prakash's crontab (`crontab -e`) — replaces the old minute-12 line:
   ```
   12 * * * * cd /home/prakash/homelab/kitchenplanner && RCLONE_CONF_DIR=/home/prakash/.config/kitchenplanner-rclone ./scripts/upload-outbox.sh >> /home/prakash/kitchen-upload.log 2>&1
   ```
6. In the password manager: the backup Microsoft account's login. (The rclone token can always be recreated by signing in again.)

### Recorded 2026-12-08 13:45 IST — what is actually set up, and what the plan above got wrong

| | |
|---|---|
| Outbox | `/srv/kitchenplanner/outbox` (uid 999, group `prakash`, mode 2750) |
| Uploader | clinic-finance's pinned `rclone/rclone:1.68.2` image, run one-shot by `scripts/upload-outbox.sh` |
| rclone config | `/home/prakash/clinic-finance-data/secrets/rclone/rclone.conf` (inside the clinic-finance gocryptfs vault) |
| OneDrive remote | `onedrive:` |
| OneDrive folder | `KitchenPlannerBackups` (created 2026-12-08 08:15 UTC, write access proved) |
| Mode | **`rclone copy`, not `sync`** |

**There is no Avantage uploader on Predator.** Steps 1-4 above were written assuming one. Avantage is uid/gid 2901, has only `avantage.service` and `avantage-push.service`, no timer and no outbox; its off-site design (its own OPERATIONS 10.2) runs the *Windows* OneDrive client on each clinic PC and never touches Predator. The only rclone on this host belongs to **clinic-finance**, and it is not a folder-sync job at all — it runs `rclone serve restic onedrive:ClinicFinanceBackups --append-only` plus a pull loop, as uid 1000. So there was no "uploader's group" (it is just `prakash`) and no rclone job to add a folder to.

**Why a one-shot container instead of extending clinic-finance's rclone service.** That service's compose records decision D-67: "rclone: the OneDrive token (secrets/rclone/) and the queue folder. Nothing else." Adding a kitchen mount would widen it, and recreating the container would briefly drop the restic endpoint its `backup` service depends on. Running the same pinned image on demand reuses the same token and remote without editing another service, and a failure lands in `data/backups/upload.log` instead of in clinic-finance's log.

**Why `copy` and not `sync`.** `sync` would mirror the outbox, so anything that deleted or encrypted bundles on Predator — ransomware, a bug in the retention code — would delete the off-site copies on the next run. `copy` makes the off-site set append-only from Predator's side, which is the same reasoning behind clinic-finance's `--append-only` restic repo. The cost is that OneDrive accumulates every bundle while the local outbox is pruned to ~70; prune OneDrive by hand if it ever matters.

**Shared failure mode to know about:** the rclone token lives inside the clinic-finance gocryptfs vault (`/srv/clinic-finance/vault` → `/home/prakash/clinic-finance-data`). **While that vault is locked, kitchen bundles are still made and still land in the outbox, but nothing reaches OneDrive.** `upload-outbox.sh` exits non-zero and says so in `upload.log` rather than failing silently. Reusing Avantage's/finance's key and token was PK's choice (2026-12-08); the same age private key therefore decrypts both the kitchen bundles and the clinic backups.

**The kitchen has its own age key, not Avantage's** (PK 2026-12-08, reversing the earlier "same age key"). Avantage's Predator `.env` turned out to have no `BACKUP_RECIPIENT` at all (`new-site-env.mjs` writes it empty, and the Predator install used `--init-env --site predator`), so there was nothing here to share; its real keys belong to the Windows clinic sites. The deciding reason is this runbook's own restore drill: it needs the **private** key in a file on Predator, and Avantage's design keeps that key in the password manager and off this unencrypted disk. A kitchen-only key means a drill risks menus and photos, never patient backups, and the two keys rotate independently. Made with `age-keygen` (same X25519 format as Avantage's `backup-key.mjs`); the public half is in `backup-recipients.txt` (gitignored), the private half in the password manager only.

### Verified end to end 2026-12-08 14:10 IST

- `age` 1.2.1-1build1 installed; outbox created `drwxr-s--- 999 prakash` (2750) under `/srv/kitchenplanner` (0755), so uid 1000 can traverse.
- First bundle `kitchen-20261208T0835Z.tar.age`, 522,552 bytes, written by the `setpriv` line as uid 999 and copied to the outbox `0640 999:prakash`.
- `scripts/upload-outbox.sh` copied it to `onedrive:KitchenPlannerBackups`; `rclone check --checksum` against the outbox: **0 differences, 1 matching file**.
- Restore drill into a scratch folder (`--force`, because the live app stays up on :3010 and the guard only protects a live data dir): bundle verified, then every count and migration compared against the live databases — rp 67 plans / 12 meals / 189 history, ps 42 / 0 / 42, all three migrations (`017_ha_rules_real_feed.sql`, `001_init.sql`) **matched live exactly**. The scratch folder was deleted afterwards.
- **Running under cron, verified 2026-12-08 17:44 IST.** Root's crontab (reloaded 11:23:01 UTC, the 3 AM `backup.sh` line removed) fired at 12:07:01 UTC and wrote `kitchen-20261208T1207Z.tar.age` (522,552 bytes, git 463e776); prakash's fired at 12:12:01 and copied both bundles up. OneDrive now lists both. Logs: `data/backups/bundle.log` (uid 999) and `~/kitchen-upload.log` (prakash).
- The upload was also run with `env -i PATH=/usr/bin:/bin` before the first cron fire, since a stripped environment is what usually breaks a cron job; it exited 0. Every binary either line needs is in `/usr/bin`.
- **The photo path is still untested.** `data/photos/` does not exist yet and no `taxonomy-comprehensive*.json` has been saved, so both bundles so far say `photos=0` — correct, not a gap, but the first "Use my own photo" upload will be the first time `cp -R` of the photo tree runs for real. Check `photos=` in `bundle.log` after the first photo is added.
- Before this worked, `upload-outbox.sh` took its lock with `exec 9>$OUTBOX/.upload.lock`, which cannot work: the outbox is 2750 owned by uid 999, so the uploader (uid 1000, via the group) may read it but not create a file in it. The lock is now the outbox **directory opened for reading** (`exec 9<$OUTBOX`); `flock(2)` works on any fd. Worth remembering if the outbox ownership is ever changed.

**What removing the 3 AM line gives up.** `scripts/backup.sh` wrote **unencrypted** daily copies into `data/backups/` — `rp-DATE.db`, `ps-DATE.db`, `system-DATE.db`, `photos-DATE.tar.gz`, `taxonomy-DATE.json`, 14 of each, mode 0644. The bundle covers exactly the same content with better retention (48 hourly / 14 daily / 8 weekly) and off-site, but it needs the age private key, where the old copies needed nothing. That is the trade: lose the password-manager entry and the bundles are unreadable, whereas the plaintext dailies would still have been sitting there. They are also a liability — household data world-readable on an unencrypted disk, swept into any copy of `/home` — which is why the change is still right. **Note that retention only runs when the script runs**, so once the 3 AM line is gone the existing plaintext copies (and `kitchen-2026-07-18.db` from the July build) stay on disk indefinitely; delete them deliberately, as root, once a few hourly bundles have accumulated.

**Still to do:** the two cron lines (step 4 above), removing the old 3 AM `backup.sh` line, clearing out those plaintext copies, and — while it is still true — the private key is in `~/kitchen-backup-key.txt` on Predator until PK has copied it into the password manager and it is shredded.

**After a reboot:** Predator has a pending kernel upgrade (7.0.0-42 running, 7.0.0-44 expected) and a deferred `docker.service` restart. A reboot unmounts the clinic-finance gocryptfs vault, and the rclone token lives inside it, so **bundles keep being written but nothing reaches OneDrive until the vault is unlocked again**. `upload.log` will say so. Unlocking that vault belongs in the post-reboot checklist.

**Re-checked 2026-12-09 16:36 IST (setup is unchanged; the "Still to do" paragraph above is out of date).** Outbox `/srv/kitchenplanner/outbox` (`drwxr-s--- 999 prakash`), OneDrive remote `onedrive:`, folder `KitchenPlannerBackups`, uploader runs `rclone copy` (not `sync`). Both cron lines are live: `bundle.log` has a bundle at :07 every hour through `kitchen-20261209T1007Z.tar.age`, and `~/kitchen-upload.log` has a successful copy at :12 every hour through 10:12 UTC (24 bundles in the outbox). The old 3 AM `backup.sh` line is gone: `backup.log` was last written 2026-12-08 03:00 UTC and nothing was added at 03:00 on 12-09. `age`, `flock`, `sqlite3` and `rclone` are all in `/usr/bin`. The restore drill was not repeated, because the 2026-12-08 drill already matched live counts and repeating it would mean putting the private key in a file on Predator again for no new information. Not checked: root's crontab (needs sudo), so the 3 AM removal is inferred from the log. `ha/packages/kitchen.yaml` matches HA's `packages/kitchen.yaml` except for one inline comment on the `value_template` line, so they behave the same. **Still open:** clearing out the old plaintext dailies in `data/backups/`, and `~/kitchen-backup-key.txt`, which is still on Predator (mode 600) until PK confirms the private key is in the password manager and shreds it.

---

## December 2026 deploy (from the July image)

Predator still runs the July build (pre-Phase-6: one `data/kitchen.db`, no backups). This takes it to the redesign in one sitting. Every step is PK's to run; nothing here has been applied by Claude. Allow 20 minutes. **The shared compose block needs replacing** (corrected after the 2026-12-02 deploy, see the deploy log below): the July block on Predator has no `build.args` (so `/health` can't report `git_commit`) and a dead `KITCHEN_DB` variable. Swap it for this repo's `docker-compose.snippet.yml` block, keeping a dated `.bak`. Port 3010 and the `./kitchenplanner/data` volume are the same.

1. **Check the starting point.**
   ```
   cd ~/homelab
   curl -s localhost:3010/health          # expect migration 0xx from July, taxonomy_version 1.x
   ls -la kitchenplanner/data             # expect kitchen.db (+ -wal/-shm)
   which sqlite3 || sudo apt-get install -y sqlite3
   ```
2. **Stop and back up.** The container must stay stopped until step 5.
   ```
   docker compose stop kitchen-planner
   mkdir -p ~/kp-predeploy-$(date +%F)
   sudo cp -a kitchenplanner/data ~/kp-predeploy-$(date +%F)/
   ```
   (A plain copy is safe here only because the app is stopped; `sudo cp -a` keeps the files owned by the container's `kitchen` user, uid 999.) Keep this folder until the app has run for a week.
3. **Fresh code folder, old one kept** (PK 2026-12-02). The new code goes into a clean clone; the July folder is renamed, not deleted, so it stays a one-command way back.
   ```
   git -C kitchenplanner status --short      # must be empty — commit or copy out anything listed first
   git clone -b claude/jolly-euler-4hnvx9 "$(git -C kitchenplanner remote get-url origin)" kitchenplanner-new   # same remote + login as today's checkout
   sudo cp -a kitchenplanner/data kitchenplanner-new/data
   mv kitchenplanner kitchenplanner-july && mv kitchenplanner-new kitchenplanner
   git -C kitchenplanner log --oneline -1    # the release commit
   ```
   The compose block builds from `./kitchenplanner`, so after the swap nothing in `docker-compose.yml` changes. *Copy*, not move, the data: `kitchenplanner-july/data` stays exactly as July left it. (If the branch has been merged into `main` by then, clone `main` instead.)

   **Syncthing:** `docs/` is a Syncthing folder (see "Docs sync" below). **Pause that folder in Syncthing before the `mv`**, then re-point it at `~/homelab/kitchenplanner/docs` and resume. The fresh clone has no `.stfolder` marker, and a running Syncthing may otherwise treat the old docs as deleted.
4. **Phase 6a rename**, in the new folder — `kitchen.db` becomes RP's household, `rp.db`. PS's `ps.db` and `system.db` are created and seeded on first start.
   ```
   sudo KITCHEN_DATA_DIR=./kitchenplanner/data sh kitchenplanner/scripts/phase6a-migrate-data.sh   # type yes
   ```
   If the July data actually belongs to PS rather than RP, rename to `ps.db` by hand instead and say so in the deploy log.
5. **Build and start**, with the build stamp:
   ```
   export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD)
   export BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
   docker compose up -d --build kitchen-planner
   docker compose logs --tail 30 kitchen-planner    # expect "listening on :3010", no StaleSeedRowReferencedError
   ```
6. **Verify it's the new process**, not a stale one:
   ```
   curl -s localhost:3010/health
   ```
   Expect `ok:true`, `migration:"015_imports.sql"`, `taxonomy_version:"1.8"`, and `git_commit` equal to step 3's hash. Then `ls kitchenplanner/data` should show `rp.db`, `ps.db`, `system.db`.
7. **Click through on a phone** (LAN, `http://192.168.78.x:3010`): pick PK; Today shows the three meal cards; open Morning → *Suggest a meal* fills it; Week shows the strip; Shopping lists tomorrow; Kitchen shows *For PK*; switch household to PS and see an empty but working Today. Then pick RP and PS on their own phones once (the name is remembered per phone).
8. **Backups** — the one-time ACL, root's cron line and the preflight, exactly as in "Backup / restore" below (as `prakash` the backup can't work: `data/` belongs to uid 999).
9. **Home Assistant** — add the REST sensor and card from `docs/HOME_ASSISTANT.md`.
10. **Optional, PK:** import PS's archive (Kitchen → For PK → Import past meals, switched to PS's household), then look at Rules from history.

**Rehearsed 2026-12-02 (in the dev container, not on Predator):** a database built by the July code (`f2e3f4b`, taxonomy 1.7) with a plan *and* an eaten meal for every one of its 199 dishes plus 78 PK rules, renamed to `rp.db` as in step 4, then started with this release: boot clean, `/health` → `015_imports.sql` / `1.8`; all 199 plans and 199 meals kept; the merged tomato/cucumber entries gone, their rules folded into Thakkali/Vellarikkai (76 rules); `ps.db` created empty. Real July data may differ, so step 2's copy still matters.

**Roll back** (if steps 5–7 fail and can't be fixed on the spot): swap the folders back — the July folder still has its own untouched code *and* data.
```
docker compose stop kitchen-planner
mv kitchenplanner kitchenplanner-failed && mv kitchenplanner-july kitchenplanner
docker compose up -d --build kitchen-planner
curl -s localhost:3010/health            # the July migration/taxonomy again
```
(Re-point Syncthing back too.) If the July folder is already gone, restore from the step-2 copy instead (`sudo cp -a ~/kp-predeploy-<date>/data kitchenplanner/` over a July checkout). Migrations are forward-only, so running the July *code* on the *new* data is not supported — always roll code and data back together.

**Clean up — after a week of normal use** and at least one nightly backup run from the new folder (`ls kitchenplanner/data/backups`):
```
sudo rm -rf ~/homelab/kitchenplanner-july ~/kp-predeploy-<date>
```

**Not part of this deploy:** the Cloudflare tunnel / Access (6c) stays off — LAN only, as decided. Nothing on Predator is exposed to the internet by this release.

**Deploy log — 2026-12-02 23:05 IST (run on Predator; PK ran the sudo lines, Claude the rest).** Findings that correct the steps above:
- *Compose did need an edit.* Predator's `~/homelab/docker-compose.yml` still had the July block, which had no `build.args` (so `GIT_COMMIT`/`BUILD_TIME` never reached the image and `/health` said `"unknown"`) and a dead `KITCHEN_DB=/app/data/kitchen.db` (the new `server.js` opens `rp.db`/`ps.db`/`system.db` by explicit path via `src/db/households.js` and ignores it). Replaced with this repo's `docker-compose.snippet.yml` block; the old file was kept as `docker-compose.yml.bak-20261202-1733`. For a **rollback**, restore that .bak too. The July code works either way, but the .bak is the exact July state.
- *Step 3 ordering used:* clone into `kitchenplanner-new` → stop → backup → `sudo cp -a` data into the new folder → phase6a rename **inside `kitchenplanner-new/data`** → `mv` swap. The July folder's git tree was not clean (one modified and four untracked docs). It was left as-is by PK's decision; its untracked docs are superseded.
- `docker compose stop` hit the 10 s timeout (exit 137). That was harmless here because the July WAL had not been written since 2026-07-18.
- Result: `/health` → `015_imports.sql`, taxonomy `1.8`, `git_commit` `9375590` (2bced23 + two docs-only commits). RP row counts matched the July backup: plans 25, actual_meals 12, ingredient/dish-repeat/compat rules 3/2/1, knowledge_events 147. `special_day_dates` went 2 → 1 because `010_data_integrity.sql` deleted the blank-date Amavasai row on purpose (known bug from the 2026-12-01 handover).
- *Syncthing:* the `syncthing` container bind-mounts `/home/prakash/homelab/kitchenplanner/docs` → `/sync/kitchenplanner-docs`. A bind mount is resolved when the container starts, so after the `mv` it keeps syncing `kitchenplanner-july/docs` until restarted. "Re-point" here means: create `docs/.stfolder` in the new folder, `docker compose restart syncthing`, then resume the folder in the GUI. The path in the GUI is unchanged.

---

## What lives in the data folder

`~/homelab/kitchenplanner/data` (mounted at `/app/data`) holds everything the household has entered; the image holds none of it.

| Path | What | Written by |
|---|---|---|
| `rp.db`, `ps.db` | one SQLite database per household (plans, meals eaten, rules, history, imports, shopping ticks) | the app |
| `system.db` | Cloudflare Access user mapping (unused until 6c) | the app |
| `photos/rp/`, `photos/ps/` | "Use my own photo" uploads (≤ 1200 px JPEGs) | the app |
| `taxonomy-comprehensive.json` | PK's edited dish list — only if saved from Kitchen → Dish list | the app |
| `taxonomy-comprehensive.previous.json` | the edited list before the latest save / restore | the app |
| `backups/bundles/` | hourly encrypted bundles (`scripts/backup-bundle.sh`); a copy of each goes to the off-site outbox | cron (root → uid 999) |
| `backups/*.db`, `photos-*.tar.gz` | older daily plaintext copies (`scripts/backup.sh`), same drive; superseded by the bundles | — |

Bundled illustrations (`public/img/library/`) ship in the image, not here.

---

## Start / stop

**Local (no Docker), for development or a quick check:**
```
npm ci
node src/db/migrate.js     # applies any unapplied migrations, safe to re-run
node seed/load.js          # loads/updates seed-origin taxonomy rows, safe to re-run
node server.js              # listens on $KITCHEN_PORT (default 3010)
```
Stop with Ctrl-C, or `kill` the process — there's no separate stop script. Since 2026-12-02 (after the deploy's `docker compose stop` timed out at 10 s and was killed, exit 137) `server.js` handles SIGTERM/SIGINT: it stops taking requests, closes every database (SQLite checkpoints its WAL) and exits, normally within ~2 s; it gives up after 8 s or on a second signal.

**Docker (production, on Predator):**
```
docker compose up -d kitchen-planner      # start
docker compose restart kitchen-planner    # restart
docker compose stop kitchen-planner       # stop, keeps the container
docker compose logs -f kitchen-planner    # tail logs
```
The container migrates **and seeds** every household database on every boot (`server.js` calls `seed()`, which calls `migrate()` first, for `rp.db` and `ps.db`, then migrates `system.db`), so a restart after a code update applies new migrations and any taxonomy change automatically. The seed is an upsert of seed-origin rows only and is safe to repeat; if it would have to drop a retired dish that's still referenced, it stops with `StaleSeedRowReferencedError` and the container won't start — see the taxonomy procedure below. The weekly auto-draft (Fridays 19:00 IST, settings key `auto_draft`) runs inside the same process; there is no separate cron for it.

---

## Migrate

Migrations live in `/migrations/*.sql`, applied in filename order, tracked in the `schema_migrations` table (one row per applied file, never re-applied). They are append-only — once a migration file has been applied anywhere, it is never edited; a schema change ships as a new numbered file.

```
node src/db/migrate.js
```
Safe to run any number of times — already-applied files are skipped. `GET /health`'s `migration` field reports the most recently applied filename, so after a deploy you can confirm the new migration actually landed without opening the DB by hand.

---

## Deploy / build stamp

`migration` and `taxonomy_json_sha256` in `GET /health` prove the *data* a running process is serving from, but a deploy that changes only application code — no new migration file, no reseed — used to be indistinguishable from the old process still answering requests (this caused a real stale-build misdiagnosis; see Troubleshooting below). `git_commit` and `built_at` close that gap.

Both fields are baked into the image at **build time** via Dockerfile `ARG`s (`GIT_COMMIT`, `BUILD_TIME`), never computed by running `git` inside the running container — the container has no git installed and the build context may not even include `.git`. `git` only needs to exist on the **host**, at the moment `docker compose build` runs:

```
cd ~/homelab
export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD)
export BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
docker compose build kitchen-planner
docker compose up -d kitchen-planner
curl -s localhost:3010/health
```
Both env vars default to `"unknown"` in the Dockerfile if not exported before the build — a plain `docker compose build` (or `docker build .`) never fails for lacking them, `/health` just can't prove which commit is running until you set them.

**Local (no Docker):** `git_commit`/`built_at` are also just `process.env.GIT_COMMIT`/`process.env.BUILD_TIME` — `node server.js` alone won't have them set (no Dockerfile ARG involved), so they'll read `"unknown"` locally. That's expected and not a bug; the stale-process problem this closes is specifically a Docker-redeploy scenario.

To confirm a deploy actually replaced the running process, compare `git_commit` against `git log --oneline -1` on the host **before and after** the redeploy — if they don't change after a deploy that should have shipped new code, the old process (or an old image) is still the one answering.

---

## Seed / taxonomy-update procedure

The taxonomy (ingredients, dish families, dish items) is authored as JSON, never edited directly in the DB. The loader reads exactly one file: `data/taxonomy-comprehensive.json` if it exists, otherwise `seed/taxonomy-comprehensive.json` from the image (`seed/load.js` `currentJsonPath()`; `KITCHEN_TAXONOMY_JSON` overrides both, for tests). Prose docs are never consulted by the loader (CLAUDE.md A1).

**Preferred since 2026-12: in the app.** Kitchen → For PK → **Dish list** (PK only). *Check* runs the real loader against in-memory copies of both household databases and reports every change and any blocker (e.g. `StaleSeedRowReferencedError` for a retired dish still in a plan) without writing anything. *Save* refuses if the file changed since it was opened (sha check), writes `data/taxonomy-comprehensive.json` atomically, keeps the prior edited copy as `data/taxonomy-comprehensive.previous.json`, and reseeds both households in the running process — no restart needed. *Go back to the app's copy* deletes the data-folder file (after checking the built-in one loads) and reseeds. Because the edited file lives in the data volume, it survives image rebuilds and is covered by `scripts/backup.sh`. **Note:** while a data-folder copy exists, a newer `seed/` JSON shipped in a later image is *ignored* — compare `/health`'s `taxonomy_version` with the repo's after a deploy, and either fold the edits into the repo copy and use *Go back to the app's copy*, or keep editing in the app.

**By hand (repo copy), as before:**

1. **Edit the canonical JSON** — the source of truth lives outside this repo in the taxonomy design docs' companion working copy; make your edits there first (family/item additions, ingredient changes, rule tweaks), bump the top-level `"version"` field.
2. **Copy it into `seed/`** — overwrite `seed/taxonomy-comprehensive.json` with the edited file.
3. **Load it**:
   ```
   node seed/load.js
   ```
   This is an upsert: seed-origin rows (`origin='seed'`) are updated/inserted keyed on the JSON's stable `external_id`; a family/item/ingredient a household member has since hand-edited (`origin='user'`) is never touched. Rows retired from the JSON (a family/item that used to exist and no longer does) are removed if they're still seed-origin and have no user data hanging off them — see `seed/load.js`'s `StaleRowError` handling if that check fails, it means something needs manual attention before the row can be dropped.
4. **Verify**:
   ```
   node seed/verify.js --summary
   ```
   Re-reads the JSON and the DB and reports any divergence (missing/extra/mismatched seed-origin rows), keyed on `external_id`. `No divergence found.` is the expected clean result; `--summary` additionally prints the full family tree with item counts per family, useful for eyeballing that a reseed did what you expected.
5. **Confirm via `/health`** — `taxonomy_version` and `taxonomy_json_sha256` reflect exactly what's loaded, so after a deploy you can `curl localhost:3010/health` and confirm the running container actually picked up the new JSON (both fields are written by `seed/load.js`'s `upsertSetting` calls, from the JSON's own `version` field and a SHA-256 of the raw file).

---

## Backup / restore

### Backup

`scripts/backup.sh` backs up every `*.db` file (plus, since 2026-12, `photos/` as `photos-DATE.tar.gz` and an edited dish list as `taxonomy-DATE.json`, same 14-copy retention) in the data directory (not hard-coded to `kitchen.db` — Phase 6 splits this into `rp.db`/`ps.db`/`system.db`, see `docs/ROADMAP_V2.md`, and this script doesn't need to change when that lands).

```
KITCHEN_DATA_DIR=./data ./scripts/backup.sh
```
(`KITCHEN_DATA_DIR` defaults to `<script dir>/../data` if unset — in the Docker deployment that's `/app/data`, matching the compose volume mount, so inside the container you can just run `./scripts/backup.sh` with no env var.)

Each `<name>.db` in the data dir is backed up to `data/backups/<name>-YYYY-MM-DD.db` via `sqlite3 <db> ".backup <dest>"` — SQLite's online backup API, safe to run against a live WAL-mode DB while the app is still writing to it (unlike `cp`, which can copy a torn snapshot mid-write). The last 14 backups per source db are kept; older ones are pruned automatically on every run.

**Requires the `sqlite3` CLI** to be installed on the host (or inside the container, if run via `docker compose exec`). It is not bundled in the app's own `node_modules` — `apt-get install sqlite3` on Predator if it's not already present.

**Cron (PK's manual step — not installed by this script or by Claude).** Daily at 3 am, log appended so a failed run is visible without cron mail. The plain-user line this section used to show (`crontab -e` as the data owner, or `docker compose exec`) does **not** work on Predator — see below; what follows is what runs there.

**2026-12-02 23:05 IST: a cron as `prakash` cannot work on Predator.** `data/` and `data/backups/` are owned by uid 999 (the container's `kitchen` user), and the image has no `sqlite3` CLI, so `docker compose exec … backup.sh` fails as well. What runs on Predator instead is **root's** crontab (`sudo crontab -e`), which drops to uid 999 so the backup files and `backup.log` stay owned by the app user and a restore needs no `chown`:
```
0 3 * * * cd /home/prakash/homelab/kitchenplanner && setpriv --reuid=999 --regid=999 --clear-groups sh -c 'KITCHEN_DATA_DIR=./data ./scripts/backup.sh >> ./data/backups/backup.log 2>&1'
```
Run the preflight with `sudo` (`sudo KITCHEN_DATA_DIR=./data ./scripts/backup-preflight.sh`). It checks the crontab of the user running it, so a run as `prakash` reports "no crontab entry" even though root's entry exists.

**2026-12-02 23:11 IST — this cron needs a one-time ACL on Predator:** `sudo setfacl -m u:999:x /home/prakash`. `/home/prakash` is mode 750, so uid 999 has no right to pass through it. SQLite resolves each database's full path even when started from inside `kitchenplanner/`, so without the ACL the run stops with `unable to open database "./data/ps.db"`. The ACL grants traverse only, not list or read, and everyone else still sees 750. First run after the fix: `rp-`, `ps-` and `system-2026-12-02.db` written to `data/backups/`, owned by 999.

### Backup preflight — run this before trusting the cron

`scripts/backup-preflight.sh` is a read-only check that the pieces above are actually in place: the `sqlite3` CLI is on `PATH`, the backup dir exists and is writable *by the user the cron job will run as*, at least one `*.db` file exists to back up, and a crontab entry referencing `backup.sh` exists and has a plausible field count (a cheap sanity check, not a full cron-syntax validator). It never installs, edits, or removes a crontab entry — only PK does that, per the Cron block above.

```
KITCHEN_DATA_DIR=./data ./scripts/backup-preflight.sh
```
Exits `0` if every check passes, `1` otherwise, so it's usable as a cron precondition or a monitoring check, not just an interactive read. Run it once right after setting up the cron line above, and again anytime `/health` or a restore surprises you — a `FAIL` on the writability check specifically is worth checking against `ls -la data/backups` first: the data directory is owned by the container's `kitchen` user (uid 999 in the image), so a host user outside that container (e.g. running this script directly on Predator, not via `docker compose exec`) may correctly and expectedly fail the writability check even though the *cron job itself* (running via `docker compose exec kitchen-planner`, i.e. as uid 999) would pass.

### Restore

Since Phase 6 the databases are `rp.db`, `ps.db` and `system.db` (the July-era `kitchen.db` drill below predates that; the steps are the same per file). Restore only the household that needs it:
```
cd ~/homelab
docker compose stop kitchen-planner        # nothing may write while you swap
cp kitchenplanner/data/backups/rp-<date>.db kitchenplanner/data/rp.db
rm -f kitchenplanner/data/rp.db-wal kitchenplanner/data/rp.db-shm   # stale WAL/SHM
# photos, if needed (restores both households' photos):
#   tar -xzf kitchenplanner/data/backups/photos-<date>.tar.gz -C kitchenplanner/data
# edited dish list, if needed:
#   cp kitchenplanner/data/backups/taxonomy-<date>.json kitchenplanner/data/taxonomy-comprehensive.json
docker compose start kitchen-planner
curl -s localhost:3010/health              # db:"ready", migration 015_imports.sql
```
A restored file copied in as root may not be writable by the container's `kitchen` user (uid 999); if `/health` is fine but saves fail, `sudo chown 999:999 kitchenplanner/data/*.db`.

### Restore drill — actually executed, 2026-07-18

Run against a scratch copy (`/tmp/kp-drill`, outside the repo, deleted after) seeded with real data — the full 78-ingredient/199-item/58-family taxonomy plus one manually-inserted `plans` row, so the drill also proves user data (not just seed data) survives.

```
$ node -e "
const { openDb } = require('./src/db/connection');
const { migrate } = require('./src/db/migrate');
const { seed } = require('./seed/load');
const db = openDb();  // KITCHEN_DB=/tmp/kp-drill/data/kitchen.db
migrate(db);
seed(db);
db.close();
console.log('scratch db seeded');
"
scratch db seeded

$ sqlite3 /tmp/kp-drill/data/kitchen.db \
    "INSERT INTO plans (date, slot, dish_item_id, ordering) SELECT '2026-07-20', 'morning', id, 0 FROM dish_items WHERE external_id='dish_001';"

=== 1. Baseline row counts (before backup) ===
$ sqlite3 data/kitchen.db "SELECT 'ingredients', COUNT(*) FROM ingredients UNION ALL SELECT 'dish_items', COUNT(*) FROM dish_items UNION ALL SELECT 'dish_families', COUNT(*) FROM dish_families UNION ALL SELECT 'dish_item_ingredients', COUNT(*) FROM dish_item_ingredients;"
ingredients|78
dish_items|199
dish_families|58
dish_item_ingredients|199

=== spot-check query (before) ===
$ sqlite3 data/kitchen.db "SELECT external_id, name_en FROM dish_items WHERE external_id = 'dish_001';"
dish_001|Murungakkai Vathakozhambu

=== 2. Run backup.sh against scratch data dir ===
$ KITCHEN_DATA_DIR=/tmp/kp-drill/data ./scripts/backup.sh
backed up /tmp/kp-drill/data/kitchen.db -> /tmp/kp-drill/data/backups/kitchen-2026-07-18.db

=== 3. Simulate disaster: delete the live db (+ wal/shm) ===
$ rm -f data/kitchen.db data/kitchen.db-wal data/kitchen.db-shm
$ sqlite3 data/kitchen.db "SELECT COUNT(*) FROM ingredients;"
Error: in prepare, no such table: ingredients      # confirms data is actually gone, not just locked

=== 4. Restore from the most recent backup ===
$ rm -f data/kitchen.db
$ cp data/backups/kitchen-2026-07-18.db data/kitchen.db

=== 5. Verify: row counts after restore ===
$ sqlite3 data/kitchen.db "SELECT 'ingredients', COUNT(*) FROM ingredients UNION ALL SELECT 'dish_items', COUNT(*) FROM dish_items UNION ALL SELECT 'dish_families', COUNT(*) FROM dish_families UNION ALL SELECT 'dish_item_ingredients', COUNT(*) FROM dish_item_ingredients UNION ALL SELECT 'plans', COUNT(*) FROM plans;"
ingredients|78
dish_items|199
dish_families|58
dish_item_ingredients|199
plans|1                                             # the manually-inserted user row survived too

=== 6. Spot-check query after restore (matches step 1) ===
$ sqlite3 data/kitchen.db "SELECT external_id, name_en FROM dish_items WHERE external_id = 'dish_001';"
dish_001|Murungakkai Vathakozhambu

=== 7. Verify the user-entered plans row survived the backup/restore ===
$ sqlite3 data/kitchen.db "SELECT date, slot FROM plans;"
2026-07-20|morning

=== 8. App boots against the restored db and /health confirms it ===
$ KITCHEN_DB=/tmp/kp-drill/data/kitchen.db KITCHEN_PORT=13011 node server.js &
Kitchen Knowledge Planner listening on :13011
$ curl -s http://localhost:13011/health
{"ok":true,"db":"ready","migration":"006_meal_patterns.sql","taxonomy_version":"1.7","taxonomy_json_sha256":"1d7b6bfd96fc7b477cb4b4f06e0b6be086d042a245858b86777c595e55a8986f"}
```

All row counts, the spot-check query, and the user-entered `plans` row matched exactly before and after. **Restore verified working end-to-end**, including the running app confirming a healthy DB via `/health` against the restored file.

(Note: this sandbox had no `sqlite3` CLI preinstalled and no root to `apt install` it — the drill above used `apt-get download sqlite3 && dpkg-deb -x ... ` to extract the binary into a user-local path without root, purely to run this drill. Predator, a full Ubuntu Server install, should have `sqlite3` available via a normal `apt-get install sqlite3` as PK, or may already have it.)

---

## Fresh-clone drill — actually executed, 2026-07-18

Proves the repo is self-contained: nothing beyond `git clone` + the documented commands is needed to get a working, tested, containerized instance. Run against commit `46cb23c` (this phase's own commit) cloned to a scratch directory outside the repo.

```
=== 1. git clone ===
$ git clone /home/prakash/homelab/kitchenplanner /tmp/kp-fresh-clone
Cloning into '/tmp/kp-fresh-clone'...
done.
$ git log --oneline -1
46cb23c Phase 5: packaging, backup/restore, docs

=== 2. npm ci ===
$ npm ci
added 105 packages, and audited 106 packages in 1s
(4 vulnerabilities reported by npm audit — pre-existing in upstream deps, not
introduced by this phase; not blocking, noted for a future dependency-bump pass)

=== 3. migrate ===
$ node src/db/migrate.js
Applied 6 migration(s): [
  '001_init.sql', '002_special_day_flags.sql', '003_taxonomy_v14.sql',
  '004_api_support.sql', '005_undo_source.sql', '006_meal_patterns.sql'
]

=== 4. seed ===
$ node seed/load.js
Seed complete: { families: 58, items: 199, links: 199 }
$ node seed/verify.js
No divergence found.

=== 5. npm test ===
$ npm test
...
1..143
# tests 148
# suites 0
# pass 148
# fail 0
# cancelled 0
# skipped 0
# todo 0

=== 6. docker build ===
$ docker build -t kp-fresh-clone-test .
...
#11 naming to docker.io/library/kp-fresh-clone-test:latest done
#11 DONE 1.2s

=== 7. docker run (named volume, to test persistence across a restart) ===
$ docker run -d --name kp-fresh-test -p 13012:3010 -v kp-fresh-data:/app/data kp-fresh-clone-test
$ docker ps --filter name=kp-fresh-test
CONTAINER ID   IMAGE                 STATUS                            PORTS
62523afc65e4   kp-fresh-clone-test   Up 2 seconds (health: starting)   0.0.0.0:13012->3010/tcp

=== 8. curl /health (before seeding, then after) ===
$ curl -s http://localhost:13012/health
{"ok":true,"db":"ready","migration":"006_meal_patterns.sql","taxonomy_version":null,"taxonomy_json_sha256":null}
$ docker exec kp-fresh-test node seed/load.js
Seed complete: { families: 58, items: 199, links: 199 }
$ curl -s http://localhost:13012/health
{"ok":true,"db":"ready","migration":"006_meal_patterns.sql","taxonomy_version":"1.7","taxonomy_json_sha256":"1d7b6bfd96fc7b477cb4b4f06e0b6be086d042a245858b86777c595e55a8986f"}

=== 9. smoke test: plan a meal and read it back through the running container ===
$ curl -s -X POST http://localhost:13012/api/plans -H "X-Editor: PK" -H "Content-Type: application/json" \
    -d '{"date":"2026-07-25","slot":"morning","dish_item_id":1}'
{"id":1,"date":"2026-07-25","slot":"morning","dish_item_id":1,"note":null,"ordering":0,"headcount":null,"created_at":"2026-07-18 00:23:32"}
$ curl -s "http://localhost:13012/api/plans?date=2026-07-25" -H "X-Editor: PK"
[{"id":1,"date":"2026-07-25","slot":"morning","dish_item_id":1,...}]

=== 10. restart the container, confirm the plan + taxonomy survive (volume persistence) ===
$ docker restart kp-fresh-test
kp-fresh-test
$ curl -s http://localhost:13012/health
{"ok":true,"db":"ready","migration":"006_meal_patterns.sql","taxonomy_version":"1.7","taxonomy_json_sha256":"1d7b6bfd96fc7b477cb4b4f06e0b6be086d042a245858b86777c595e55a8986f"}
$ curl -s "http://localhost:13012/api/plans?date=2026-07-25" -H "X-Editor: PK"
[{"id":1,"date":"2026-07-25","slot":"morning","dish_item_id":1,...}]     # survived the restart
```

**Result: repo is self-contained.** A fresh clone with no prior state builds, tests green (148/148), containerizes, boots, seeds, serves real API traffic, and persists that data across a container restart via the compose-documented volume mount — closing the previously-unverified "runs inside Docker Compose; data persists across container restarts" acceptance-criteria bullet from the Phase 4 smoke test below.

(Scratch container, image, and volume were removed after this drill — `docker rm -f kp-fresh-test && docker volume rm kp-fresh-data && docker rmi kp-fresh-clone-test`.)

---

## Folder-copy migration to another host

The whole app is one directory + one SQLite file (well, `*.db` files, plural after Phase 6) — no external DB server, no separate config store beyond `.env`/`KITCHEN_DB`/`KITCHEN_PORT`. To move it:

1. On the old host: stop the container (`docker compose stop kitchen-planner`), then `./scripts/backup.sh` for a clean snapshot (or just `cp` the `.db` files once the process is confirmed stopped and not writing).
2. `rsync -a` (or `scp -r`) the whole `~/homelab/kitchenplanner/` directory — code and `data/` both — to the new host at the same relative path under its own `~/homelab/`.
3. On the new host: `docker compose build kitchen-planner && docker compose up -d kitchen-planner` (merge the `kitchen-planner:` block from `docker-compose.snippet.yml` into the new host's compose file first, same as the initial Predator deploy below).
4. `curl localhost:${KITCHEN_PORT:-3010}/health` — confirm `db:"ready"`, and that `migration`/`taxonomy_version` match what the old host reported before the move (nothing should have changed in transit; if `migration` is *older* than expected, the new host's image predates a migration file that was already applied on the old host's data — rebuild the image from the same commit as the old host was running).

No database export/import step, no schema translation — the `.db` file *is* the portable unit.

---

## Troubleshooting

**`/health` shows `db: "pending"`, `migration: null`** — this was the Phase 0 stub's *only* possible response, returned unconditionally regardless of actual DB state. If you ever see this shape again on a build that should have Phase 5's real `/health` (this file's §Real `/health`), it means a stale process from before the Phase 5 deploy is still the one answering requests on that port — most likely an old `node server.js` process, or an old Docker image, that never got restarted after the code update. This exact symptom caused a stale-build misdiagnosis earlier in this project (debugging a "DB not connecting" ghost that was actually just an old process still listening). Fix: `docker compose up -d --build kitchen-planner` (forces a rebuild + restart) or, locally, find and kill the stale `node server.js`/`node src/db/migrate.js` process (`pgrep -af server.js`) and restart it.

**`/health` returns HTTP 503, `{"ok":false,"db":"error",...}`** — the DB connection itself is broken (e.g., the file is missing, corrupted, or the container's volume mount didn't land). Check `docker compose logs kitchen-planner` for the underlying SQLite error in `error`, and confirm the `./data` bind mount exists and is writable by the `kitchen` user the container runs as (Dockerfile creates it non-root — a host-side permission mismatch on `./data` after a fresh `git clone` is the most common cause).

**A taxonomy edit doesn't show up after `node seed/load.js`** — check `node seed/verify.js --summary` for divergence first; if it reports `No divergence found.` but the app still looks stale, you're hitting the same "stale process" symptom above — the load script updated the DB file correctly, but the running server process (or an old container) never picked it up. Restart it.

**`backup.sh` as uid 999 fails with `Error: unable to open database "./data/ps.db": unable to open database file`** (2026-12-02 23:11 IST, first backup after the December deploy). Cause: uid 999 couldn't traverse `/home/prakash` (mode 750). The file permissions were fine, but SQLite resolves the database's absolute path and hit EACCES on the home directory. Check with `getfacl -p /home/prakash | grep 999`. Fix: `sudo setfacl -m u:999:x /home/prakash` (traverse only). Don't fix it by running the backup as plain root: if root opens a database while the app is stopped, the new `-wal`/`-shm` files are owned by root and the app's next write fails.

**A household member's manual taxonomy edit got overwritten by a reseed** — shouldn't happen: `seed/load.js` only touches `origin='seed'` rows, never `origin='user'`. If it did, that's a bug, not expected behavior — check the row's `origin` column and file it.

---

## Predator deployment

**Environment:** Dell OptiPlex 7060, bare-metal Ubuntu Server + Docker. LAN `192.168.78.x`. Kitchen Planner is reserved port **3010** (3000 and 5433 are taken by NeoTrack dev on the same host — see the root `CLAUDE.md`).

**Compose merge (PK's manual step):** copy the `kitchen-planner:` service block from this repo's `docker-compose.snippet.yml` into `~/homelab/docker-compose.yml`'s existing `services:` section (do not paste a second top-level `services:` key). The build context (`build.context: ./kitchenplanner`) assumes this repo is checked out at `~/homelab/kitchenplanner/` (no hyphen — the service/container *name* is `kitchen-planner`, hyphenated, but the directory on disk is not; an earlier version of this snippet had `./kitchen-planner` here and would fail to build against a real checkout) — adjust the path if it lives elsewhere. Then, to also populate `GET /health`'s `git_commit`/`built_at` fields (see "Deploy / build stamp" below):
```
cd ~/homelab
export GIT_COMMIT=$(git -C kitchenplanner rev-parse --short HEAD)
export BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
docker compose up -d --build kitchen-planner
curl localhost:3010/health
```

**Phone access:** any phone on the same LAN reaches it at `http://<predator-LAN-IP>:3010` (find Predator's current LAN IP with `ip addr show` on Predator, or its usual DHCP-assigned address — not the Tailscale IP, which is for PK's own remote access, not RP/PS's day-to-day phone use). Install-to-home-screen works from there — see `MANUAL.md` for the PWA install steps.

**Homepage widget:** point a custom-API widget at `http://<predator-LAN-IP>:3010/api/display/today` and `/api/display/shopping` — both are deliberately mounted outside `editorMiddleware` (no `X-Editor` header required), since the dashboard has no household member sitting at a keyboard to pick an identity. `/api/display/today` returns the day's planned/actual/none status per slot; `/api/display/shopping` returns the tomorrow/week ingredient roll-up (today's date is never included in either — see `MANUAL.md`'s shopping-list note).

**Home Assistant dashboard:** see `docs/HOME_ASSISTANT.md` (2026-12) — a RESTful sensor on `/api/display/ha` with a Markdown card (recommended), or the compact display `…/display?compact=1&theme=dark` in a Webpage card (LAN/http only).

**Kiosk display:** `http://<predator-LAN-IP>:3010/display` is the full-page, auto-refreshing kiosk view (same underlying data as the Homepage widgets, rendered as a standalone page) — point the dashboard monitor's browser at this URL directly rather than embedding it, if a full-screen view is preferred over the Homepage widget tiles.

---

## Special days from Home Assistant

Added 2026-12-02. The planner fills **Special days** (Kitchen → Special days) from HA's panchangam calendar, so nobody types Amavasai dates by hand. Read-only towards HA.

- **Source:** `calendar.tmilll_kamakoti_drik_panchangam` (HA's Google Calendar integration), with one all-day event per day; its description lists each tithi/nakshatra with end times. The `binary_sensor.*_today` and `sensor.pn_*` templates are *not* used: they only describe today, and the planner needs dates ahead (Friday's auto-draft plans the next week).
- **What it does:** every 6 h, at boot, and on PK's **Sync now**, it calls `GET /api/calendars/<calendar>?start=…&end=…` for yesterday → +60 days, and works out which tithi/nakshatra/paksha runs at sunrise, noon, the afternoon period (*அபராஹ்ண-காலம்*), sunset or moonrise (*சந்த்ரோதயம்*), all taken from the event description (format checked against real samples, `test/fixtures/ha-panchangam-samples.json`). Each kind of day has a rule (`special_day_types.ha_rule`, migration 016). If a tithi slips between two days' check times, the day it covers most daylight is used, so no occurrence is ever skipped.
- **Kinds (PK 2026-12-02):** **Amavasai** = no onion, no garlic (amavasya in the afternoon period). Labels only: Pournami (sunset), Ekadasi (sunrise), Pradosham (trayodashi at sunset), Sashti (noon), Krithigai (nakshatra at sunrise), Sankatahara Chaturthi (chaturthi at moonrise, waning half; paksha read from the feed). Each is editable on the Special days page: onion/garlic on or off, and which time of day counts.
- **Only its own dates:** rows it adds have `special_day_dates.source = 'ha'`; hand-typed dates (`manual`) are never touched. Removing an HA date in the app stops it coming back (`settings.ha_suppressed`). If HA is down or refuses the token, the existing dates stay and the page shows the error; the last result is in `settings.ha_sync` per household.

**Setup on Predator (PK):**
1. In HA: Profile → Security → **Long-lived access tokens** → create "Kitchen Planner" (under a non-admin HA user if HA allows it to read calendars; otherwise your own).
2. Put it **only** in `~/homelab/kitchenplanner/.env` (git- and docker-ignored, never in the compose file or these docs):
   ```bash
   printf 'KITCHEN_HA_TOKEN=%s\n' 'PASTE_TOKEN_HERE' > ~/homelab/kitchenplanner/.env && chmod 600 ~/homelab/kitchenplanner/.env
   ```
3. Merge the `env_file:` and the two `KITCHEN_HA_*` lines from `docker-compose.snippet.yml` into the shared compose block (`env_file` with `required: false` needs Compose ≥ 2.24 — check `docker compose version`; on older Compose use a plain `env_file: [./kitchenplanner/.env]` and make sure the file exists).
4. Rebuild: `docker compose up -d --build kitchen-planner`, then `docker compose logs --tail 20 kitchen-planner` should show `[ha-sync] rp: N special dates (+N −0)`. Kitchen → Special days shows "Synced just now" and dates marked *from Home Assistant*.

**Troubleshooting:** *"refused the token (401)"*: the token is wrong or revoked (or the HA user can't read calendars). *"has no calendar"*: check `KITCHEN_HA_CALENDAR` against HA → Developer tools → States. *"no tithi line the planner can read"*: the feed's description format changed; compare one event's description with `parseDay` in `src/data/haSync.js`. *"did not answer in 15 s"*: HA down, or the container can't reach `192.168.78.187:8123`. Test with `docker compose exec kitchen-planner node -e "fetch('http://192.168.78.187:8123/api/').then(r=>console.log(r.status))"`; it should print 401.


**Predator, 2026-12-02 23:44 IST:** set up as above. The `.env` was written as `prakash`, mode 600: Compose reads it on the host, so the container user never needs to read the file. Compose was v5.4.0, so `required: false` works. Old compose saved as `docker-compose.yml.bak-20261202-1812`. First boot: `[ha-sync] rp: 14 special dates (+14 −0)` and the same for `ps`. The feed has **one all-day event per day** (summary `DD-Month-YYYY (காஞ்சீ)`), and the tithi, paksha and nakshatra lines carry ASCII `'` inside words (`க்ரு'ஷ்ணபக்ஷம்`, `க்ரு'த்திகா`). See Known bugs in STATUS.md for what that currently misses.
---

## Docs sync (Syncthing) collision risk

`~/homelab/docker-compose.yml` also syncs this repo's `docs/` directory to another device via Syncthing (`docs/.stfolder/` is Syncthing's own per-folder marker directory, git-ignored per this repo's `.gitignore`, never committed). That means `docs/` is simultaneously a tracked directory inside a git repo *and* a Syncthing sync folder — two independent change-propagation mechanisms over the same files, which is a real collision surface, not just a theoretical one (Audit 2026-07-18, code #12):

- A remote device editing or deleting a synced doc propagates into this repo's working tree as an ordinary filesystem change — indistinguishable from a local edit to `git status`. A careless `git add -A` / `git commit` after that will happily commit (or commit-as-deleted) someone else's Syncthing-side change as if it were intentional local work.
- A sync conflict (two devices editing the same file while offline from each other) produces a `*.sync-conflict-<date>-<device>.<ext>` file *inside* the repo directory — an untracked file that `git status` will show and that a broad `git add -A` will happily stage and commit if not noticed.

**Mitigation, not full elimination:** always run `git status` before staging anything in `docs/`, and treat any unfamiliar file matching `*.sync-conflict-*` as a signal to resolve the Syncthing conflict first (on whichever device has the intended content), not to blindly `git add` it. This is the same "investigate before committing" discipline the root `CLAUDE.md` already requires for unfamiliar files generally — called out explicitly here because `docs/` is the one directory in this repo where it's structurally likely to happen, not just possible.

---

## §Smoke-Test

12-step manual click-through script mirroring the day-one acceptance criteria (`kitchen-planner-counter-spec.md` §6). Executed here via a scripted HTTP run against a freshly seeded temp DB (`src/app.js`'s `createApp(db)`, same code path the real server uses) rather than by hand in a browser, since this session has no browser available — each step calls the exact API route the corresponding UI page calls, so a pass here means the page's own fetch call would have succeeded identically. Result: **12/12 passed.**

| # | Step | Result | Evidence |
|---|------|--------|----------|
| 1 | Add an ingredient | PASS | `POST /api/ingredients` → 201, new row id assigned |
| 2 | Add a dish family | PASS | `POST /api/families` → 201 |
| 3 | Add a named dish | PASS | `POST /api/items` → 201 |
| 4 | Teach a suitability verdict with one tap; see it reflected in future suggestions immediately | PASS | `POST /api/teach` → 200, then `GET /api/suggest` for the same slot immediately shows an `ingredient_suitability` info finding for the taught verdict — no caching layer to invalidate, no delay |
| 5 | Plan morning for today | PASS | `POST /api/plans` → 201 |
| 6 | Plan noon for today | PASS | `POST /api/plans` → 201 |
| 7 | Plan the next 7 days, with a manual exception | PASS | 7 consecutive days planned via `POST /api/plans`; at least one day's chosen dish had `status: 'warn'` and was planned anyway (the "manual exception") |
| 8 | Get warned/blocked on a repeat-gap violation | PASS | Onion Sambar served, then `GET /api/explain` 5 days later shows the seeded 20-day `repeat_gap` warning, precedence-correct over the 14-day ingredient default |
| 9 | See morning → noon compatibility reflected in noon suggestions | PASS | Vengaya Morkuzhambu (mor kuzhambu family) served in the morning; `GET /api/suggest` for noon shows Plain Adai with a `directional_compatibility` info finding |
| 10 | Mark a day's meals as served with one tap | PASS | `POST /api/plans/:date/serve` → 200, copies both planned slots into `actual_meals` |
| 11 | Override with what was actually eaten | PASS | `POST /api/actual_meals` for a slot with nothing planned; `GET /api/display/today` immediately reports that slot's `source` as `'actual'` |
| 12 | See tomorrow's and the week's missing ingredients | PASS | `GET /api/shopping?from=<tomorrow>&to=<+7d>` returns both `tomorrow.to_buy` and `week.to_buy` arrays |

Phase 5's fresh-clone drill (below, this file's companion section is the drill transcript itself, pasted into the Phase 5 completion report and this file's git history) covers the previously-unverified "runs inside Docker Compose, data persists across restarts" bullet. Real-device/browser items (375px layout, dark mode, PWA installability) remain unverified by this session — no browser or phone available here; verify by hand on a real device before relying on them.
