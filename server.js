const { openDb } = require('./src/db/connection');
const { migrate, SYSTEM_MIGRATIONS_DIR } = require('./src/db/migrate');
const { seed } = require('./seed/load');
const { HOUSEHOLDS, householdDbPath, systemDbPath } = require('./src/db/households');
const { createApp } = require('./src/app');
const { startAutoDraft } = require('./src/jobs/autoDraft');
const { startHaSync } = require('./src/data/haSync');
const { startBackupSchedule } = require('./src/backup/bundle');
const { startTithiRefresh } = require('./src/data/haTithi');

const PORT = process.env.KITCHEN_PORT || 3010;

// Phase 6a: one DB per household, migrated and seeded from the manifest
// (seed() calls migrate() internally and only upserts seed-origin rows, so
// this is safe to run against rp.db's existing data on every boot — see
// seed/load.js's header comment). Plus system.db for cross-household user/
// login data (Phase 6c: now read by the Cloudflare Access identity path).
// Settings and secrets live in data/config/settings.json so backups carry
// them; copy any that are still only in the environment (.env) into it.
const adopted = require('./src/data/settings').adoptEnvironment();
if (adopted.length) console.log(`settings: copied ${adopted.join(', ')} from the environment into data/config/settings.json`);

const dbByHousehold = {};
for (const key of HOUSEHOLDS) {
  const db = openDb(householdDbPath(key));
  seed(db);
  dbByHousehold[key] = db;
}
const systemDb = openDb(systemDbPath());
migrate(systemDb, SYSTEM_MIGRATIONS_DIR);

// firstRun: a brand-new install opens on the Welcome screen (restore or start fresh).
const app = createApp(dbByHousehold, systemDb, { firstRun: true });

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`Kitchen Knowledge Planner listening on :${PORT}`);
  });
  // Weekly auto-draft (settings `auto_draft`, default Fri 19:00 IST).
  const draftTimer = startAutoDraft(dbByHousehold);
  // Special days from Home Assistant (no-op until KITCHEN_HA_URL/TOKEN are set).
  const haTimer = startHaSync(dbByHousehold);
  // In-app encrypted backups, hourly at :07, once set up on Kitchen → Backups.
  const backupTimer = startBackupSchedule(() => Object.fromEntries(
    [...Object.values(dbByHousehold), systemDb].map((db) => [require('node:path').basename(db.name), db])
  ));
  // Today's tithi for the Today page (HA's sensor.panchangam_tithis, every 10 min).
  const tithiTimer = startTithiRefresh();

  // Clean stop (2026-12-02 deploy log: `docker compose stop` hit its 10 s
  // timeout and SIGKILLed the app — Node as PID 1 has no default SIGTERM
  // handler). Stop taking requests, then close every database so SQLite
  // checkpoints its WAL. A second signal, or 8 s without finishing, exits anyway.
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`${signal}: shutting down`);
    clearInterval(draftTimer);
    clearInterval(haTimer);
    clearInterval(backupTimer);
    clearInterval(tithiTimer);
    setTimeout(() => process.exit(1), 8000).unref();
    server.close(() => {
      for (const db of [...Object.values(dbByHousehold), systemDb]) {
        try { db.close(); } catch (err) { console.error(err.message); }
      }
      process.exit(0);
    });
    server.closeIdleConnections();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { app, dbByHousehold, systemDb };
