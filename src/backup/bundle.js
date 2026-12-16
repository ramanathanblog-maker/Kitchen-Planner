// In-app backups (docs/HOMELAB_BACKUP_PATTERN.md; PK 2026-12-15). The app
// itself makes the hourly encrypted bundle — no host cron, setpriv or ACL —
// in the same format as scripts/backup-bundle.sh (kitchen-planner-backup/1),
// so scripts/restore-bundle.sh and older bundles keep working.
//
// One bundle = tar of
//   data/*.db                 SQLite online backup of every open database,
//                             integrity-checked
//   data/photos/, data/taxonomy-comprehensive*.json
//   data/config/              settings + secrets (HA token…), the public key,
//                             the passphrase-wrapped restore key
//   MANIFEST, SHA256SUMS
// encrypted with `age` to the public key in data/config/backup-recipient.txt.
// The plaintext exists only in a private work folder in the data dir (never
// in the backup folder, which Syncthing watches) and is removed afterwards.
// The bundle is written as ".syncthing.<name>.tmp" (a name Syncthing ignores)
// and renamed when complete.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const Database = require('better-sqlite3');
const { dataDir } = require('../db/households');

const FORMAT = 'kitchen-planner-backup/1';
const NAME_RE = /^kitchen-(\d{8})T(\d{4})Z\.tar\.age$/;
const BEFORE_RE = /^kitchen-before-restore-\d{8}T\d{6}Z\.tar\.age$/;

function backupDir() {
  return process.env.KITCHEN_BACKUP_DIR || path.join(dataDir(), 'backups', 'bundles');
}
function configDir() {
  return path.join(dataDir(), 'config');
}
function recipientFile() {
  return path.join(configDir(), 'backup-recipient.txt');
}
function stateFile() {
  return path.join(configDir(), 'backup-state.json');
}

function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; }
}
function writeState(patch) {
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const next = { ...readState(), ...patch };
  fs.writeFileSync(stateFile(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return next;
}

function isConfigured() {
  try { return /^age1[0-9a-z]+$/m.test(fs.readFileSync(recipientFile(), 'utf8')); } catch (e) { return false; }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); // 20261215T120700Z

function run(cmd, args, { input, stdout } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input == null ? 'ignore' : 'pipe', stdout ? 'pipe' : 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    const chunks = [];
    if (stdout) p.stdout.on('data', (d) => chunks.push(d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`${cmd} failed: ${err.trim() || `exit ${code}`}`))));
    if (input != null) p.stdin.end(input);
  });
}

// tar | age, without the plaintext tar ever touching disk.
function tarEncrypt(stageDir, recipients, outFile) {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-C', stageDir, '-cf', '-', 'data', 'MANIFEST', 'SHA256SUMS'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const age = spawn('age', ['-R', recipients, '-o', outFile], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    tar.stderr.on('data', (d) => { err += d; });
    age.stderr.on('data', (d) => { err += d; });
    tar.stdout.pipe(age.stdin);
    const exit = (p) => new Promise((res) => p.on('close', res));
    tar.on('error', reject);
    age.on('error', reject);
    Promise.all([exit(tar), exit(age)]).then(([tarCode, ageCode]) => {
      if (tarCode === 0 && ageCode === 0) resolve();
      else reject(new Error(`encryption failed: ${err.trim() || `tar ${tarCode}, age ${ageCode}`}`));
    });
  });
}

// A fresh backup copy: make it one self-contained file (no -wal/-shm beside
// it) before checking it, so a restore puts back exactly one file per db.
function finaliseCopy(file) {
  const db = new Database(file, { fileMustExist: true });
  try { db.pragma('journal_mode = DELETE'); } finally { db.close(); }
}

function dbFacts(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const check = db.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new Error(`${path.basename(file)} failed integrity_check: ${check}`);
    const migration = db.prepare('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1').pluck().get();
    if (!migration) throw new Error(`${path.basename(file)} has no applied migrations`);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
    const rows = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT COUNT(*) FROM "${t}"`).pluck().get()]));
    return { migration, rows };
  } finally {
    db.close();
  }
}

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : e.isFile() ? [path.relative(base, p)] : [];
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

let running = null;

// dbs: { 'rp.db': handle, … } — every open database, keyed by file name.
// wait: true (the restore's safety bundle) waits for a running backup to
// finish instead of failing (review 2026-12-16: a restore at :07 clashed with
// the hourly bundle).
async function createBundle(dbs, { prefix = 'kitchen-', time = new Date(), wait = false } = {}) {
  while (wait && running) await running.catch(() => {});
  if (running) throw new Error('a backup is already running');
  if (!isConfigured()) throw new Error('backups are not set up yet (no key) — set them up on the Backups page');
  running = (async () => {
    const data = dataDir();
    const out = backupDir();
    fs.mkdirSync(out, { recursive: true });
    const name = prefix === 'kitchen-' ? `kitchen-${stamp(time).slice(0, 13)}Z.tar.age` : `${prefix}${stamp(time)}.tar.age`;
    if (fs.existsSync(path.join(out, name))) throw new Error(`${name} already exists`);
    const work = fs.mkdtempSync(path.join(data, '.backup-work-'));
    try {
      fs.chmodSync(work, 0o700);
      const stage = path.join(work, 'bundle');
      fs.mkdirSync(path.join(stage, 'data'), { recursive: true });
      const manifest = [`format=${FORMAT}`, 'app=kitchenplanner', `created_utc=${stamp(time).slice(0, 13)}Z`, `git_commit=${process.env.GIT_COMMIT || 'unknown'}`, `release=${process.env.RELEASE || 'unknown'}`];
      for (const [file, db] of Object.entries(dbs).sort()) {
        const dest = path.join(stage, 'data', file);
        await db.backup(dest);
        finaliseCopy(dest);
        const facts = dbFacts(dest);
        const key = file.replace(/\.db$/, '');
        manifest.push(`db.${key}.migration=${facts.migration}`);
        for (const [t, n] of Object.entries(facts.rows)) manifest.push(`db.${key}.rows.${t}=${n}`);
      }
      if (fs.existsSync(path.join(data, 'photos'))) fs.cpSync(path.join(data, 'photos'), path.join(stage, 'data', 'photos'), { recursive: true });
      for (const f of fs.readdirSync(data)) {
        if (/^taxonomy-comprehensive.*\.json$/.test(f)) fs.copyFileSync(path.join(data, f), path.join(stage, 'data', f));
      }
      if (fs.existsSync(configDir())) {
        fs.mkdirSync(path.join(stage, 'data', 'config'), { recursive: true });
        for (const f of fs.readdirSync(configDir())) {
          if (f === 'backup-state.json' || f.includes('.tmp-')) continue;
          const src = path.join(configDir(), f);
          if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(stage, 'data', 'config', f));
        }
      }
      manifest.push(`photos=${walk(path.join(stage, 'data', 'photos')).length}`);
      manifest.push(`config=${fs.existsSync(path.join(stage, 'data', 'config', 'settings.json')) ? 1 : 0}`);
      fs.writeFileSync(path.join(stage, 'MANIFEST'), `${manifest.join('\n')}\n`);
      const files = [...walk(path.join(stage, 'data')).map((f) => `data/${f}`), 'MANIFEST'].sort();
      fs.writeFileSync(path.join(stage, 'SHA256SUMS'), files.map((f) => `${sha256(path.join(stage, f))}  ${f}\n`).join(''));

      const tmp = path.join(out, `.syncthing.${name}.tmp`);
      await tarEncrypt(stage, recipientFile(), tmp);
      fs.chmodSync(tmp, 0o640);
      fs.renameSync(tmp, path.join(out, name));
      const size = fs.statSync(path.join(out, name)).size;
      if (prefix === 'kitchen-') {
        writeState({ last: { ok: true, at: time.toISOString(), name, size, error: null } });
        prune(out);
      }
      return { name, size, path: path.join(out, name) };
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      for (const f of fs.existsSync(out) ? fs.readdirSync(out) : []) {
        if (f.startsWith('.syncthing.') && f.endsWith('.tmp') && f.includes(prefix)) {
          try { fs.rmSync(path.join(out, f), { force: true }); } catch (e) { /* ignore */ }
        }
      }
    }
  })();
  try {
    return await running;
  } catch (err) {
    if (prefix === 'kitchen-') writeState({ last: { ...(readState().last || {}), ok: false, tried_at: new Date().toISOString(), error: err.message } });
    throw err;
  } finally {
    running = null;
  }
}

// ISO week key, e.g. "2026-W51"
function isoWeek(yyyymmdd) {
  const d = new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8)));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - yearStart) / 864e5 + 1) / 7)).padStart(2, '0')}`;
}

// Same rule as scripts/backup-bundle.sh: every bundle of the newest 48, plus
// the newest of each of the last 14 days and of each of the last 8 ISO weeks.
function prune(dir = backupDir(), { hourly = 48, daily = 14, weekly = 8 } = {}) {
  const all = fs.readdirSync(dir).filter((f) => NAME_RE.test(f)).sort().reverse();
  const keep = new Set(all.slice(0, hourly));
  const days = new Set();
  const weeks = new Set();
  for (const f of all) {
    const day = f.slice(8, 16);
    if (!days.has(day) && days.size < daily) { days.add(day); keep.add(f); }
    const wk = isoWeek(day);
    if (!weeks.has(wk) && weeks.size < weekly) { weeks.add(wk); keep.add(f); }
  }
  let removed = 0;
  for (const f of all) if (!keep.has(f)) { fs.rmSync(path.join(dir, f), { force: true }); removed += 1; }
  return removed;
}

function listBundles(dir = backupDir()) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => NAME_RE.test(f) || BEFORE_RE.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, before_restore: BEFORE_RE.test(f) };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

function uploadStatus() {
  const file = process.env.KITCHEN_UPLOAD_STATUS || '/app/backup-status/upload-status.json';
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function status() {
  const bundles = listBundles();
  return {
    configured: isConfigured(),
    restoreKey: fs.existsSync(path.join(configDir(), 'restore-key.age')),
    dir: backupDir(),
    last: readState().last || null,
    newest: bundles.find((b) => !b.before_restore) || null,
    bundles,
    upload: uploadStatus(),
  };
}

// Hourly at minute 7 (PK: hourly), only once backups are set up.
function startBackupSchedule(getDbs, { log = console, minute = 7 } = {}) {
  let lastHour = null;
  const tick = () => {
    const now = new Date();
    const hour = now.toISOString().slice(0, 13);
    if (now.getUTCMinutes() !== minute || hour === lastHour || !isConfigured()) return;
    lastHour = hour;
    createBundle(getDbs())
      .then((r) => log.log(`[backup] wrote ${r.name} (${r.size} bytes)`))
      .catch((e) => log.error(`[backup] ${e.message}`));
  };
  const timer = setInterval(tick, 20 * 1000);
  timer.unref();
  return timer;
}

module.exports = {
  FORMAT, NAME_RE, BEFORE_RE, backupDir, configDir, recipientFile, isConfigured, createBundle, prune, listBundles,
  status, startBackupSchedule, readState, writeState, run, dbFacts, sha256, walk, isoWeek,
};
