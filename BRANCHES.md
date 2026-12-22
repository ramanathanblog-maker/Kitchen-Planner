# BRANCHES — threads of work

last_updated: 2026-12-15

Status: **open** = being worked on or waiting on someone · **parked** = set aside, to come back to · **done**.
"Waiting on PK" marks what needs PK, on Predator, Supertower or as a decision.

**Current:** D6f — PK's switch-over on Predator (the last manual deploy: it also installs the updater, D7); after that, updates are a button on Kitchen → Updates. Also waiting: D2 (OneDrive upload setup).

- **A. Kitchen Planner redesign** — done
  - A1. Steps 1–8: design system, one-tap planning, Today/Week/Shopping, kids swap, What goes with what, automatic Tamil names, Kitchen admin, import + rules from history + dish-list editor, docs — done
  - A2. Illustrations: 76 ingredients + 38 dish styles (Gemini, PK) — done
  - A3. App icon: curry-leaf sprig — done
    - A3a. "More modern / more Iyer" icon (banana leaf, kolam) — parked (PK: "stick with the sprig for now")
  - A4. Child Bento Box dish: still a placeholder, gets a picture once defined — parked
- **B. Predator deployment (December release)** — done
  - B1. Fresh folder, Phase 6a rename, build, `/health` verified; July data is RP's — done
  - B2. Graceful shutdown fix (exit 137) — done
  - B3. Remove July rollback folder + pre-deploy snapshot — done (PK, 2026-12-11)
  - B4. Phone check: pick a name on RP's and PS's phones, re-add the home-screen icon — open, waiting on PK
  - B5. Syncthing docs folder resumed after the folder swap — open, waiting on PK to confirm
- **C. Home Assistant** — done
  - C1. Dashboard card (`packages/kitchen.yaml` + Markdown/entities cards) — done
  - C2. Special days from HA's panchangam calendar (Amavasai blocks onion/garlic, others labels) — done
    - C2a. Check the synced dates (19) against a printed panchangam — open, waiting on PK
  - C3. Today's tithi on the Today page (Predator session) — done
- **D. Backups & disaster recovery**
  - D1. Hourly encrypted bundles + restore script, rehearsed; real-data restore drill on Predator — done
  - D2. Kitchen's own direct OneDrive upload (kitchen-only rclone sign-in, arrival confirmed, 120-day trim) — open, waiting on PK
    - D2a. Revoke the sign-in that was pasted into chat (account.live.com/consent/Manage), make a new one — open, waiting on PK
    - D2b. Get the `kitchen-onedrive` remote into the kitchen rclone config; `rclone lsd` works — open, waiting on PK
    - D2c. Status folder, one run by hand, crontab line at :12 — open, waiting on PK
  - D3. Clean-up on Predator: shred `~/kitchen-backup-key.txt`; delete the old plaintext dailies in `data/backups/` — open, waiting on PK
  - D4. Shared homelab backup pattern (`docs/HOMELAB_BACKUP_PATTERN.md` v1.1), sent to the other app sessions — done
    - D4a. Paste the pattern into the "Build the Avantage phone app on Predator" session (couldn't be messaged) — open, waiting on PK
  - D5. Host setup: Syncthing Predator → Supertower (`/srv/backups`, Receive Only + ignoreDelete + versioning), HA's own backups — parked, waiting on PK to name an owner session
  - D6. Kitchen's part of the pattern (in-app backup and restore) — open, built 2026-12-15, waiting on PK
    - D6a. Settings and secrets into the app's data (`data/config/settings.json`) — done
    - D6b. Backups inside the app (hourly :07), passphrase-wrapped `restore-key.age` — done
    - D6c. In-app restore: Welcome on a new install, Backups page, safety backup, version guard, Tailscale-or-local passphrase — done
    - D6d. `scripts/restore.sh` — done; release support (`release` on /health and in backups, CHANGELOG.md, runbook) — done
      - D6d1. Publish release v2026.12.15 on GitHub (sessions may not create releases or push tags) — open, waiting on PK
    - D6e. Browser drill: back up → brand-new install → Welcome → restore — done (dev); on Predator = D6f step 8
    - D6g. Code review fixes (2026-12-16): Docker range no longer trusted for the passphrase, passphrase change keeps the key (new key archives the old), restore keeps the current key, uploader picks the newest hourly bundle, Welcome ignores auto-drafts, failed swap rolls back + restarts, safety backup waits for the hourly one, async scrypt + guess delay, streamed uploads — done
  - D7. One-tap updates from Kitchen → Updates (PK 2026-12-16 "easy updates through the UI only"): helper `scripts/kitchen-updater.py` on Predator (systemd timer), follows GitHub `main`, auto-rollback — built and tested; on Predator it arrives with D6f (switch-over steps 1–4 incl. `install-updater.sh`) — open, waiting on PK
    - D7a. Update notice for PK: dot on the Kitchen tab, line on Today (PK 2026-12-22 "Add update notice") — done
    - D6h. `main` fast-forwarded to f0cc1c4 (PK 2026-12-16 "push to main") — done
    - D6f. Switch-over on Predator (OPERATIONS.md "In-app backups — switch-over" steps 1–9; first real image build with `age`) — open, waiting on PK
- **E. Import PS's archive, then look at Rules from history** — parked (optional, PK)
- **F. Two weeks of real use, then review Recent changes for the next round of fixes** — parked (starts once B4 is done)
