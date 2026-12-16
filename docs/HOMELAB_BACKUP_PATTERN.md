# Homelab disaster recovery — the shared pattern

v1.2 — 2026-12-16 (kitchen review: §6 Docker bridge not trusted; passphrase change keeps the key; restore keeps the current key). v1.1 — 2026-12-10 (finance session's review folded in: §2, §2a). v1.0 — 2026-12-09. Written once (kitchen planner session) for every app on
Predator; each app's own session builds its part. PK's goal, in his words:
"from any disaster, I should be able to download the release from GitHub →
download the backup from OneDrive / Supertower → enter passphrase → be back
comprehensively to as close as possible to before the failure event", with the
restore also available **from within the app itself**.

PK's decisions (2026-12-09): **hourly** backups (≤ 1 h lost); **Supertower**
(Windows, OneDrive app) receives every app's backups by Syncthing and carries the
OneDrive upload; the restore **passphrase may only be entered over Tailscale or
on Predator itself**; every app follows this pattern with **its own key and
folder**.

## 1. The recovery promise

A brand-new machine, the app's GitHub release, one backup file and one
passphrase are enough to bring the app back so it looks, feels and works as
before the failure: same data and history, same settings and secrets, same
address, backups running again. Nothing else is needed from the old machine.

## 2. Where backups live (Predator, Supertower, OneDrive — and which copies are really independent)

```
Predator  /srv/backups/<app>/            app writes bundles here (hourly), keeps 48 h + 14 daily + 8 weekly
   │  Syncthing folder "predator-backups" (Predator: Send Only)
   ▼
Supertower  <OneDrive>\HomelabBackups\predator\<app>\   (Receive Only, Ignore Delete)
   │  Windows OneDrive app (the folder is inside OneDrive)
   ▼
OneDrive    HomelabBackups/predator/<app>/
```

- **One Syncthing folder for all apps**: `/srv/backups` on Predator, each app in
  its own subfolder. Predator side **Send Only**; Supertower side **Receive
  Only** with the advanced option **`ignoreDelete: true`**, so Predator's
  pruning, a wiped disk or garbage written by a failing disk can never remove
  Supertower's copies. Supertower and OneDrive therefore keep **every** bundle
  (a few MB/day per app); trim there by hand once a year if wanted.
- Bundle names are unique (UTC time), written as `.part` and renamed, so
  Syncthing never ships half a file and no file is ever modified after it
  appears.
- **Supertower's folder gets Syncthing *staggered file versioning*** as well as
  Ignore Delete: Ignore Delete stops deletions, but a *modified* file (e.g.
  ransomware-encrypted on Predator) would otherwise sync over the good copy.
  Versioning keeps the old one. (Bundles are never modified legitimately, so
  any version kept there is a warning sign.)
- **On Supertower, set that OneDrive folder to "Always keep on this device"**,
  so the files are really on Supertower's disk, not cloud placeholders.
- **Supertower + OneDrive count as ONE copy, not two.** The Windows OneDrive
  app syncs both ways: ransomware or a delete on Supertower, or a compromised
  Microsoft account, reaches both. OneDrive's own version history / recycle
  bin (about 30 days) is the only cushion. An app that needs a truly
  independent second copy adds a **direct upload with its own, app-only rclone
  sign-in** (finance does, see §2a).
- **Never share another app's cloud token.** Each app's credentials are read
  only by that app. (The kitchen planner briefly borrowed finance's rclone
  token, 2026-12-08 → 12-10; retired.)
- Ownership on Predator: `/srv/backups/<app>` owned by the app's container user,
  group = the Syncthing user's group, mode `2750`; files `0640`.

## 2a. Agreed differences per app

Shared and non-negotiable: §2's `/srv/backups/<app>` layout in the one
Syncthing folder, §5's passphrase-wrapped key idea, §6's in-app restore rules
(incl. Tailscale-or-local), §7, §8. Each app may differ in format and cadence
when it meets the same promise:

| App | Format | How often | Direct OneDrive upload |
|---|---|---|---|
| clinic-finance | restic repository (encrypted, write-once, `restic check`; recovery passphrase = a second restic key stored with the backups; restic `locks/` excluded from Syncthing) | every 5 minutes (PK's 5–15 min for the books) | **yes**, own rclone container + finance-only token |
| kitchen planner | `homelab-backup/2` tar.age bundles | hourly | **yes** (PK 2026-12-10), own kitchen-only rclone sign-in, arrival confirmed, 120-day trim; ideally a separate backup-only Microsoft account |
| Avantage | *(its session to report)* | | |

## 3. The bundle (format `homelab-backup/2`)

`<app>-YYYYMMDDTHHMMZ.tar.age` — one tar, encrypted with **age** to the app's
**public** key before it is written anywhere. Inside:

| Path | What |
|---|---|
| `data/…` | everything the app stores: databases as consistent online copies (SQLite backup API / `pg_dump` / …), uploaded files |
| `config/settings.json` | every per-install setting **and secret** (tokens, API keys, addresses) — see §4 |
| `MANIFEST` | `format`, `app`, `created_utc`, `release` (git tag/commit), schema version per database, **row count of every table**, file counts |
| `SHA256SUMS` | checksum of every file above |

Rules: integrity-check every database copy before bundling; **refuse to run
without a public key** (never write an unencrypted backup); plaintext only in a
private temp dir removed on exit; no data, keys or tokens in logs or git.

## 4. Everything per-install lives in the app's data

So that restoring the backup restores the *whole* app, including what used to
be in `.env` or a shared compose file:

- Settings and secrets move into the app's own data folder (a settings file or
  a settings table), backed up with the data. Environment variables may still
  override them (dev/tests), but production needs nothing in `.env`.
- The compose file is fixed and part of the release; it contains no secrets
  and no per-install values.
- The app's address stays the same on a new machine (Predator's DHCP
  reservation `192.168.78.187`, same ports), so phones, bookmarks, cookies and
  Home Assistant reconnect untouched.

## 5. The key and the passphrase

- Each app has its **own** age key pair. Only the public key is on Predator.
- The private key is stored only **encrypted with PK's passphrase**
  (`age -p`, scrypt) as `restore-key.age`, written once into
  `/srv/backups/<app>/` so it travels with the bundles to Supertower and
  OneDrive. Useless without the passphrase.
- PK keeps each app's passphrase in the password manager **and on paper**.
  Use long passphrases (6+ random words). The private key is never left in a
  plaintext file on any disk.
- (Finance already built a "recovery passphrase" this way — keep it; this is
  the same idea.)

## 6. Restore — from inside the app, and from the command line

**In the app** (the main path):
- A fresh install with no data shows **"Start fresh / Restore from a backup"**
  instead of an empty app.
- An admin-only **Backups** page: last backup, whether it reached Supertower
  (Syncthing) and OneDrive, *Back up now*, *Download*, and *Restore to this
  point* for any kept bundle.
- Source: **upload** a bundle in the browser (downloaded from OneDrive or
  Supertower on any device), or pick from a `restore-inbox` folder (USB stick
  or Syncthing).
- **Passphrase only over Tailscale or on Predator itself**: accept the request
  only if the client address is in `100.64.0.0/10` (Tailscale) or loopback;
  on Predator itself, use its Tailscale address. **Do not trust the Docker
  bridge range (`172.16.0.0/12`)**: docker-proxy relays home-Wi-Fi IPv6
  clients from the bridge gateway, and a tunnel container arrives from it too
  (kitchen review, 2026-12-16). Refuse plain-LAN requests with a message
  saying how.
- **Changing the passphrase keeps the key** (unwrap with the current
  passphrase, wrap again). A brand-new key only for a leaked key, and the old
  wrapped key is archived next to the bundles, never overwritten — otherwise
  every older bundle becomes unopenable. A restore never brings back an
  older key: keep the current public key and wrapped key over the bundle's. The passphrase is used
  in memory for that request and never stored.
- Safety, in this order: admin only → decrypt → verify every checksum,
  database integrity and the manifest's row counts in a **new** folder → take
  an automatic **"before restore" bundle** of the current state → **switch
  folders in one step** → restart → show a report ("Back to 09-Dec 16:07 IST;
  RP 67 plans, … all match"). Any failure before the switch changes nothing.
  Other users see "Restoring… back in a minute".
- **Version guard**: refuse a bundle made by a *newer* release than the one
  running ("install release X or newer first"); older bundles are migrated
  forward as usual.

**Command line** (`restore.sh` in every release; same checks, same report) for
when the app can't start, and for drills.

## 7. Releases

Every deploy is a GitHub release (tag + notes + `restore.sh`). The bundle's
MANIFEST names the release that made it.

## 8. Knowing it works

- Each app exposes its backup status (newest bundle time, and Syncthing's
  "Supertower in sync" for its subfolder) to Home Assistant; an HA alert fires
  if the newest bundle on Predator is > 2 h old or Supertower is > 3 h behind.
- **Drill every 3 months**, done by PK (it needs the passphrase): on a
  throwaway machine/VM, release from GitHub → newest bundle from **OneDrive**
  → in-app restore → compare the report with the live app. Alternate the source
  (OneDrive / Supertower / USB). Write the result in the app's STATUS.
- An automated test in each repo runs backup → wipe → restore → compare on
  synthetic data on every change.

## 9. Not covered by any one app (Predator host — one host-level runbook)

Syncthing's identity and folder setup, the `/srv/backups` layout, Docker and
the shared compose root, Tailscale, the DHCP reservation, Home Assistant's own
backups (HA's built-in backups should go to the same Syncthing folder:
`/srv/backups/homeassistant`). Rebuild order after a disaster: OS + Docker +
Tailscale → Syncthing pairing with Supertower → each app (release + in-app
restore) → HA.

## 10. Checklist for each app's session

1. Audit: list everything the app stores and where; anything not in git or
   the data folder must move into it (§4) or be written down in §9.
2. App-side hourly bundles in format `homelab-backup/2` into
   `/srv/backups/<app>/`, retention 48 h / 14 daily / 8 weekly on Predator.
3. Own age key; `restore-key.age` (passphrase-wrapped private key) next to the
   bundles; public key only on Predator.
4. In-app restore (§6) and `restore.sh`, with the Tailscale-or-local rule,
   before-restore bundle, atomic switch, version guard and report.
5. Status for HA (§8).
6. Automated backup→restore test; then a drill from OneDrive on a fresh
   machine with PK. Record results.
7. Change nothing on Predator without PK's yes; never put real data, keys or
   passphrases in git, logs or messages.
