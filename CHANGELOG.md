# Changelog — Kitchen Planner releases

One entry per GitHub release (tag `vYYYY.MM.DD`), newest first. The same text is the release's notes on GitHub. See docs/OPERATIONS.md → "Releases".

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

