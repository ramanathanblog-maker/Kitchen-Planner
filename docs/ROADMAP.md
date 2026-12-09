# ROADMAP — kitchenplanner

last_updated: 2026-12-09 22:22 IST

Product backlog and deferred design models stay in `docs/ROADMAP_V2.md` (its "2026-12
redesign — status" section lists what the redesign shipped and what's still open). This file
tracks what's next on Predator and decisions taken/needed.

## December 2026 cutover — agreed plan (PK, 2026-12-02 23:00 IST)
Follows OPERATIONS.md v2.0 "December 2026 deploy", with these decisions:
- New folder name `kitchenplanner-new` (runbook name); swapped in as `kitchenplanner`, July
  folder kept as `kitchenplanner-july` for one-command rollback.
- "New version" = the December redeploy of branch `claude/jolly-euler-4hnvx9`, not a rewrite.
- Fresh clone of the existing remote (not a new repo).
- July `kitchen.db` carried over and renamed `rp.db` (PK confirmed 2026-12-02 23:01 IST: July data is RP's household).
- Port stays 3010; no side-by-side test port (rehearsal skipped).
- Stack and scope unchanged from the branch.
- Run the full runbook now. PK pastes the sudo steps; Claude does the rest.
- July folder left dirty and untouched (untracked old docs are superseded).
- Shared compose: replace the July `kitchen-planner:` block with this repo's
  `docker-compose.snippet.yml` block (adds build args, drops dead `KITCHEN_DB`); keep a dated .bak.
- Syncthing pause/re-point and the root backup crontab: PK does both by hand; Claude then
  runs `backup-preflight.sh`.

## Next after cutover
- Week of normal use + one nightly backup from the new folder → clean up `kitchenplanner-july`
  and `~/kp-predeploy-<date>`.
- ~~Merge `claude/jolly-euler-4hnvx9` into `main`~~ — **done 2026-12-02 23:14 IST** (PK asked): fast-forward of
  `main` b2958f5 → branch tip, no merge commit. Future clones and rollbacks use `main`.
- Home Assistant sensor/card (runbook step 9, `docs/HOME_ASSISTANT.md`).
- Optional: import PS's archive (runbook step 10).
- 2026-12-03 00:16 IST — Deploy the Today tithi line (PK: `docker compose up -d --build kitchen-planner`),
  then check `/` shows *Tithi · …* under the date.

## One-click disaster restore — agreed design (PK, 2026-12-09 22:22 IST)

**Goal, PK's words:** "from any disaster, I should be able to download the release from github -> download the backup from one drive/super tower -> enter passphrase -> should be back comprehensively to as close as possible to before the failure event", including "the complete db, settings, env settings, sync". This includes losing Predator's disk. It builds on the hourly age bundles that have run since 2026-12-08 (OPERATIONS.md, "Hourly encrypted off-site backups"). **Scope: Kitchen Planner only for now.** PK will want the same pattern later for Home Assistant, Music Assistant and others, so the scripts should keep the kitchen-specific parts in one place.

**Decisions taken (PK, 2026-12-09):**
1. **Passphrase = a passphrase-wrapped age identity, not `age -p` on each bundle.** Hourly bundles stay encrypted to the kitchen's **public** key, so Predator never holds anything that decrypts them. The private key is stored once, encrypted with a passphrase (`age -p -o kitchen-identity.age`), next to the bundles on OneDrive and Supertower. age reads a passphrase-encrypted identity file natively. *Why not `age -p` per bundle:* cron would then need the passphrase in plaintext on Predator. PK runs the wrapping step and types the passphrase themselves. After that `~/kitchen-backup-key.txt` is shredded, which also closes the STATUS leftover.
2. **The passphrase must be generated, 6+ random words, kept in the password manager.** It is the only thing between an OneDrive or Supertower reader and everything in item 4, because the wrapped key sits beside the bundles. age's scrypt slows guessing; it does not save a weak passphrase. PK accepted this.
3. **Supertower receives encrypted files only.** A new Syncthing folder carries the same `.tar.age` files (plus the wrapped key) as OneDrive, Send Only on Predator and Receive Only on Supertower. Supertower already runs Syncthing; only pairing and sharing are needed. *Why:* keeps both copies identical and Supertower never holds readable household data or secrets.
4. **Secrets inside the encrypted backup so a restore needs only the passphrase:** the kitchen `.env` (HA token); the OneDrive rclone token (`rclone.conf`, which is clinic-finance's, see the risk below); and Predator's Syncthing identity (`cert.pem`, `key.pem`, `config.xml` from `~/homelab/syncthing/config`), so a rebuilt Predator rejoins Supertower and the PCs without re-pairing. **Risk accepted by PK:** these give whoever has the passphrase clinic-finance's OneDrive access, and let them pose as Predator to the Hospital Server, Clinic-PC and RANJANI-PC, including the `clinic-queue-kits` secrets folder. That reach goes well beyond the kitchen, which is why item 2 is a hard requirement.
5. **Releases: merge `claude/jolly-euler-4hnvx9` to `main` and tag (e.g. `v2026.12.0`).** Each bundle's MANIFEST already records the git commit, so the restore checks out exactly the code the data was made with. If that commit can't be found, it falls back to the newest tag. A GitHub Release page is optional: `git clone --branch <tag>` is enough. (`gh` is not installed on Predator.)

**Design (to build):**
- **A second, "config" bundle**, `kitchen-config-YYYYMMDDTHHMMZ.tar.age`, encrypted to the same public key. It is made by **prakash's** :12 job, not root's :07 job. *Why:* every secret in item 4 is mode 600 and owned by prakash (`rclone.conf` sits inside the clinic-finance gocryptfs vault), and the :07 job runs as uid 999, which cannot read them. It is written only when the contents' checksum changes. That happens often for `rclone.conf`, because OneDrive rotates the token (it was rewritten at 16:24 today), and a stale refresh token may not work after restore. Contents: the items in 4; `~/homelab/docker-compose.yml` (whole file, since it is encrypted; extracting the kitchen and Syncthing service blocks from YAML would be fragile); `backup-recipients.txt`; and a MANIFEST.
- **Things that stay in git, not in a bundle:** the root and prakash cron lines and the `setfacl` line (as template files under `deploy/`), the HA package (`ha/packages/kitchen.yaml`), the restore script itself.
- **Outbox layout.** prakash cannot write into `/srv/kitchenplanner/outbox` (999, 2750), so config bundles and `kitchen-identity.age` go to a sibling `/srv/kitchenplanner/config-outbox` owned by prakash. `upload-outbox.sh` copies both folders to `onedrive:KitchenPlannerBackups` (still `copy`, not `sync`). One Syncthing folder shares `/srv/kitchenplanner`, mounted read-only into the Syncthing container. Root creates the `.stfolder` marker once, because the container cannot create it on a read-only mount. **Note:** Syncthing passes deletions along, so Supertower mirrors the local ~70-bundle retention, while OneDrive keeps everything. Turn on staggered file versioning on Supertower's side so a deletion on Predator (a bug or ransomware) does not wipe Supertower's copies outright.
- **`scripts/disaster-restore.sh`, one command on a bare Ubuntu host:** `sudo ./disaster-restore.sh --from <folder holding the bundles and kitchen-identity.age>` (the folder is either `rclone copy`'d from OneDrive or Supertower's Syncthing folder copied over). It checks prerequisites (docker/compose, age, sqlite3, git, rclone). It asks for the passphrase **once**, decrypts the identity into `/dev/shm` (mode 600) and shreds it when it exits, so there is a single prompt for two bundles. It picks the newest data bundle and the newest config bundle. It puts back `.env`, `docker-compose.yml` (keeping any existing one as `.bak`), `backup-recipients.txt`, the Syncthing config and `rclone.conf`. The kitchen's copy of `rclone.conf` goes to a path `upload-outbox.sh` can use through `RCLONE_CONF_DIR`, because on a fresh disk the clinic-finance vault won't exist yet. It restores the data through the existing `restore-bundle.sh`, checks out the MANIFEST commit, runs the ACL and both crontabs from the `deploy/` templates, recreates the outbox, then `docker compose up -d --build kitchen-planner syncthing`. Finally it checks `/health` and the row counts against the MANIFEST.
- **Two copies of one identity must never run at once.** A restored Syncthing identity or OneDrive token running while the old Predator is still alive would cause conflicts, and rotated OneDrive tokens can invalidate each other. The script refuses unless `--old-host-is-gone` is passed.

**Done when:** the script and `deploy/` templates are on `main` and tagged. The Supertower folder is syncing. PK has wrapped the key and shredded the plaintext copy. The restore has been rehearsed end to end on a scratch host or VM (not live Predator) twice: once from bundles fetched from OneDrive, once from Supertower's copy. The app must come back with matching counts, its HA token working and Syncthing configured. Then the procedure goes into OPERATIONS.md ("Rebuild Predator from scratch" is updated by appending).

**Still open (ask PK when building):** which scratch host or VM to rehearse on. Supertower's device ID and the folder path it should receive into. When to do the branch→main merge, since it changes what Predator's checkout tracks.

## Deferred / needs decision
- Cloudflare Access (6c) — off by decision.
