# Changelog — Kitchen Planner releases

One entry per GitHub release (tag `vYYYY.MM.DD`), newest first. The same text is the release's notes on GitHub. See docs/OPERATIONS.md → "Releases".

## 2026-12-22 — update notice

- When an update is waiting, PK sees a green dot on the **Kitchen** tab and a line on **Today**: "Update available — N changes. Have a look →". Nothing shows for RP and PS, while an update runs, or when an update needs PK on Predator.

## 2026-12-16 — one-tap updates (Kitchen → Updates)

- **Kitchen → Updates** shows what Predator runs, what is waiting on GitHub `main` and these notes; **Update now** installs it. The planner is offline for about a minute.
- A copy of the data is taken first. If the new version doesn't start, Predator goes back to the one before by itself. **Go back to the version before** is one tap.
- **Needs PK on Predator once:** the switch-over steps in OPERATIONS.md, including `sudo sh ~/homelab/kitchenplanner/scripts/install-updater.sh`. After that, no more command line for updates.

## 2026-12-16 — backup and restore fixes from the code review

On `main` after v2026.12.15. Fixes found by reviewing the in-app backup and restore before its first deploy.

- **Passphrase:** accepted only over Tailscale (and loopback). The Docker address range is no longer trusted: home-Wi-Fi phones on IPv6 could arrive from it.
- **Changing the passphrase keeps the key**, so every older backup still opens. A brand-new key (only for a leaked key) keeps the old one as `restore-key-<date>.age` next to the backups; the OneDrive upload takes it along.
- **A restore keeps the current key**, so backups made after restoring an older bundle still match the key on OneDrive.
- **Welcome after a rebuild** shows even when the Friday auto-draft has already drafted next week.
- **A restore that fails while swapping files** puts the old data back and restarts the app, instead of leaving it running without its databases.
- **A restore at :07** waits for the hourly backup instead of failing.
- **OneDrive status** checks the newest hourly backup, not an old "before restore" one.
- A wrong passphrase no longer freezes the app for everyone, and guesses are slowed down; uploads go straight to disk and only the newest is kept.

## v2026.12.15 — redesign, Home Assistant, in-app backup & restore

First tagged release of the Kitchen Planner. It covers the December 2026 redesign, the Home Assistant links and in-app backup and restore. Predator ran the redesign from the branch since 2 Dec; from here on each deploy is a tagged release.

### What's in it

- **Redesign (Dec 2026):** one-tap planning with a Friday auto-draft; Today, Week and Shopping rebuilt; "Kids want something else"; "What goes with what"; automatic Tamil names; Kitchen admin; past-meal import, rules from history and the in-app dish-list editor (PK). Watercolour pictures for all 76 ingredients and 38 dish styles, and a new app icon.
- **Home Assistant:** a dashboard card (`ha/packages/kitchen.yaml`); special days from HA's panchangam calendar (Amavasai keeps onion and garlic off the menu; Pournami, Ekadasi, Pradosham, Sashti, Krithigai and Sankatahara Chaturthi show as labels); today's tithi on Today.
- **In-app backup and restore:**
  - **Backups:** Kitchen → Backups encrypts everything the app holds every hour: both kitchens, settings including the HA token, and photos. The page shows the OneDrive copy, has *Back up now*, and offers restore points.
  - **Restore:** a brand-new install opens on **Welcome**. Choose a backup and `restore-key.age` and type the passphrase, and the app comes back as it was.
  - **Passphrase:** only accepted over Tailscale or on Predator itself.
  - **Before any change:** every restore is checked first and makes a safety backup.
- **Ops:** clean shutdown (no more 10-second kill); settings and secrets live in `data/config/`; `/health` reports `release`.

### Deploying this release on Predator

Follow `docs/OPERATIONS.md`:
- **Releases:** check out `v2026.12.15` and build with `RELEASE` exported.
- **In-app backups — switch-over:** steps 1–9. These add a new folder `/srv/backups/kitchenplanner`, merge a new `RELEASE` build arg plus 2 volume lines and 2 environment lines into the compose block, and set up the backup key on Kitchen → Backups over Tailscale.

Afterwards `curl -s localhost:3010/health` shows `"release":"v2026.12.15"` and migration `017_ha_rules_real_feed.sql`.

### After a disaster

`docs/OPERATIONS.md` → "Rebuild Predator from scratch":
1. Clone this tag.
2. Start the app.
3. Open it over Tailscale.
4. On **Welcome**, choose the newest backup and `restore-key.age` from OneDrive, and enter the passphrase.

The attached `restore.sh` and `restore-bundle.sh` do the same on the command line if the app can't start.

