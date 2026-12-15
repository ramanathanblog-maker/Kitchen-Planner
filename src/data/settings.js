// Per-install settings and secrets, kept in the data folder so that restoring a
// backup brings the whole app back — HA address and token included
// (docs/HOMELAB_BACKUP_PATTERN.md §4, PK 2026-12-15 "go ahead with the in-app
// backup and restore").
//
//   data/config/settings.json   (mode 0600; part of every backup)
//
// An environment variable, when set, still wins (dev, tests, a one-off
// override). On start, adoptEnvironment() copies any of these that are set in
// the environment but missing from the file, so the HA token that used to live
// only in .env gets into the backups without PK doing anything.
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('../db/households');

const ENV = {
  'ha.url': 'KITCHEN_HA_URL',
  'ha.token': 'KITCHEN_HA_TOKEN',
  'ha.calendar': 'KITCHEN_HA_CALENDAR',
  kiosk_household: 'KITCHEN_KIOSK_HOUSEHOLD',
  'cf_access.team_domain': 'CF_ACCESS_TEAM_DOMAIN',
  'cf_access.aud': 'CF_ACCESS_AUD',
};
const SECRET = new Set(['ha.token']);

function settingsPath() {
  return path.join(dataDir(), 'config', 'settings.json');
}

function readFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writeFile(obj) {
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function get(key) {
  const env = ENV[key] && process.env[ENV[key]];
  if (env) return env;
  const v = readFile()[key];
  return v == null ? '' : String(v);
}

function set(key, value) {
  if (!Object.prototype.hasOwnProperty.call(ENV, key)) throw new Error(`unknown setting ${key}`);
  const cur = readFile();
  if (value === '' || value == null) delete cur[key];
  else cur[key] = String(value);
  writeFile(cur);
}

// Copy environment-only settings into the file (once). Returns the keys copied.
function adoptEnvironment() {
  const cur = readFile();
  const copied = [];
  for (const [key, name] of Object.entries(ENV)) {
    if (process.env[name] && cur[key] == null) {
      cur[key] = process.env[name];
      copied.push(key);
    }
  }
  if (copied.length) writeFile(cur);
  return copied;
}

// For display: which settings are set, and where from — never a secret's value.
function describe() {
  const file = readFile();
  return Object.fromEntries(
    Object.entries(ENV).map(([key, name]) => {
      const from = process.env[name] ? 'environment' : file[key] != null ? 'data' : null;
      const value = SECRET.has(key) ? (from ? '(set)' : '') : get(key);
      return [key, { from, value }];
    })
  );
}

module.exports = { get, set, adoptEnvironment, describe, settingsPath, ENV };
