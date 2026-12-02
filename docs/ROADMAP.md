# ROADMAP — kitchenplanner

last_updated: 2026-12-03 00:16 IST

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

## Deferred / needs decision
- Cloudflare Access (6c) — off by decision.
