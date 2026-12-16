// In-app restore (docs/HOMELAB_BACKUP_PATTERN.md §6; PK 2026-12-15). Order:
//   1. decrypt (`age -d -i -`, the key piped in — never on disk) and unpack
//      into a private folder inside the data dir
//   2. verify: format, every checksum, every database's integrity, row counts
//      against the MANIFEST, and the version guard (a bundle whose databases
//      are on a NEWER migration than this release knows is refused)
//   3. a "before restore" bundle of the current state (so this is undoable)
//   4. close the databases, move what will be replaced aside into
//      data/.before-restore-<time>/ (never deleted), move the bundle's in
//   5. the caller restarts the app (Docker brings it back on the new data)
// Any failure before step 4 changes nothing.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { dataDir } = require('../db/households');
const { MIGRATIONS_DIR, SYSTEM_MIGRATIONS_DIR } = require('../db/migrate');
const { FORMAT, dbFacts, sha256, createBundle } = require('./bundle');

class RestoreError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

function decryptToDir(bundlePath, identity, dir) {
  return new Promise((resolve, reject) => {
    const age = spawn('age', ['-d', '-i', '-', bundlePath], { stdio: ['pipe', 'pipe', 'pipe'] });
    const tar = spawn('tar', ['-C', dir, '-xf', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    age.stderr.on('data', (d) => { err += d; });
    tar.stderr.on('data', (d) => { err += d; });
    age.stdout.pipe(tar.stdin);
    // Wait for BOTH to exit: tar can finish before age has reported its code
    // (a race the 2026-12-15 tests caught — it read as "decryption failed").
    const exit = (p) => new Promise((res) => p.on('close', res));
    age.on('error', reject);
    tar.on('error', reject);
    Promise.all([exit(age), exit(tar)]).then(([ageCode, tarCode]) => {
      if (ageCode === 0 && tarCode === 0) resolve();
      else if (/no identity matched/.test(err)) reject(new RestoreError('This backup was made with a different key than the passphrase unlocked.'));
      else reject(new RestoreError(`Could not open the backup: ${err.trim().split('\n').pop() || 'decryption failed'}`));
    });
    age.stdin.end(`${identity}\n`);
  });
}

function parseManifest(text) {
  const m = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) m[line.slice(0, i)] = line.slice(i + 1);
  }
  return m;
}

function newestKnown(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().pop();
}

// Decrypt + verify. Returns { stage, bundleDir, manifest, summary }; the
// caller must apply() or discard() it.
async function stageRestore(bundlePath, identity) {
  const data = dataDir();
  const stage = fs.mkdtempSync(path.join(data, '.restore-work-'));
  fs.chmodSync(stage, 0o700);
  try {
    await decryptToDir(bundlePath, identity, stage);
    const mf = path.join(stage, 'MANIFEST');
    const sums = path.join(stage, 'SHA256SUMS');
    if (!fs.existsSync(mf) || !fs.existsSync(sums)) throw new RestoreError('The backup has no MANIFEST/SHA256SUMS.');
    const manifest = parseManifest(fs.readFileSync(mf, 'utf8'));
    if (manifest.format !== FORMAT) throw new RestoreError(`Unknown backup format "${manifest.format}".`);
    for (const line of fs.readFileSync(sums, 'utf8').split('\n').filter(Boolean)) {
      const [hash, rel] = [line.slice(0, 64), line.slice(66)];
      const file = path.join(stage, rel);
      if (!file.startsWith(stage + path.sep) || !fs.existsSync(file) || sha256(file) !== hash) throw new RestoreError(`Checksum mismatch for ${rel} — the backup is damaged.`);
    }
    const known = { main: newestKnown(MIGRATIONS_DIR), system: newestKnown(SYSTEM_MIGRATIONS_DIR) };
    const dbs = fs.readdirSync(path.join(stage, 'data')).filter((f) => f.endsWith('.db'));
    if (!dbs.length) throw new RestoreError('The backup holds no databases.');
    const summary = { created: manifest.created_utc, git: manifest.git_commit, release: manifest.release || 'unknown', households: {} };
    for (const f of dbs) {
      const key = f.replace(/\.db$/, '');
      const facts = dbFacts(path.join(stage, 'data', f));
      if (facts.migration !== manifest[`db.${key}.migration`]) throw new RestoreError(`${f}: version differs from the backup's manifest.`);
      const newest = key === 'system' ? known.system : known.main;
      if (facts.migration > newest) {
        throw new RestoreError(`This backup is from a newer version of the app (${f} is on ${facts.migration}; this app knows up to ${newest}). Install the newer release first.`);
      }
      for (const [k, v] of Object.entries(manifest)) {
        if (!k.startsWith(`db.${key}.rows.`)) continue;
        const t = k.slice(`db.${key}.rows.`.length);
        if (String(facts.rows[t]) !== v) throw new RestoreError(`${f}: table ${t} has ${facts.rows[t]} rows, the manifest says ${v}.`);
      }
      summary.households[key] = {
        migration: facts.migration,
        plans: facts.rows.plans, meals: facts.rows.actual_meals, history: facts.rows.knowledge_events,
      };
    }
    summary.photos = Number(manifest.photos || 0);
    summary.config = manifest.config === '1';
    return { stage, bundleDir: path.join(stage, 'data'), manifest, summary };
  } catch (err) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw err;
  }
}

function discard(staged) {
  if (staged) fs.rmSync(staged.stage, { recursive: true, force: true });
}

// What the bundle replaces: its databases (+ -wal/-shm), photos, edited dish
// lists, and config/ only if the bundle has one (an older bundle without
// settings must not wipe the current HA token).
//
// The backup KEY is not part of what goes back in time (review 2026-12-16):
// the current backup-recipient.txt, restore-key.age, archived
// restore-key-*.age and backup-state.json are kept over the bundle's, so a
// restore of a bundle made before a key change never makes new backups use
// the old key while OneDrive / Supertower hold the new one.
const KEEP_CONFIG = (f) => f === 'backup-recipient.txt' || f === 'backup-state.json' || /^restore-key(-\d{8}T\d{6}Z)?\.age$/.test(f);

// Once the databases are closed the app must restart whatever happens; an
// error thrown from here carries databasesClosed = true so the caller knows.
function apply(staged, { closeDatabases }) {
  const data = dataDir();
  const aside = path.join(data, `.before-restore-${stamp()}`);
  fs.mkdirSync(aside, { mode: 0o700 });
  const incoming = fs.readdirSync(staged.bundleDir);
  const moved = []; // [from, to] — undone in reverse if a step fails
  const move = (from, to) => { fs.renameSync(from, to); moved.push([from, to]); };
  closeDatabases();
  try {
    const moveAside = (name) => {
      const p = path.join(data, name);
      if (fs.existsSync(p)) move(p, path.join(aside, name));
    };
    for (const f of fs.readdirSync(data)) {
      if (/\.db(-wal|-shm)?$/.test(f) || /^taxonomy-comprehensive.*\.json$/.test(f)) moveAside(f);
    }
    if (incoming.includes('photos')) moveAside('photos');
    if (incoming.includes('config')) moveAside('config');
    for (const f of incoming) move(path.join(staged.bundleDir, f), path.join(data, f));
    // keep the current key (see KEEP_CONFIG)
    const oldConfig = path.join(aside, 'config');
    if (incoming.includes('config') && fs.existsSync(oldConfig)) {
      const newConfig = path.join(data, 'config');
      for (const f of fs.readdirSync(oldConfig).filter(KEEP_CONFIG)) {
        fs.copyFileSync(path.join(oldConfig, f), path.join(newConfig, f));
      }
    }
  } catch (err) {
    // put back what was moved, newest first, so the restart finds the old data
    for (const [from, to] of moved.reverse()) {
      try { if (fs.existsSync(from)) fs.rmSync(from, { recursive: true, force: true }); fs.renameSync(to, from); } catch (e) { /* best effort; aside keeps the rest */ }
    }
    throw Object.assign(new RestoreError(`The restore failed while swapping files, and the old data was put back: ${err.message}`, 500), { databasesClosed: true });
  }
  fs.rmSync(staged.stage, { recursive: true, force: true });
  return { aside };
}

// The whole thing, for routes and tests. dbs: { 'rp.db': handle, … }
async function restoreBundle({ bundlePath, identity, dbs, closeDatabases, beforeRestore = true }) {
  const staged = await stageRestore(bundlePath, identity);
  let before = null;
  try {
    // wait: an hourly backup that happens to be running finishes first
    if (beforeRestore) before = await createBundle(dbs, { prefix: 'kitchen-before-restore-', wait: true });
  } catch (err) {
    discard(staged);
    throw new RestoreError(`Could not make the safety backup first, so nothing was changed: ${err.message}`, 500);
  }
  const { aside } = apply(staged, { closeDatabases });
  return { summary: staged.summary, before: before && before.name, aside };
}

module.exports = { stageRestore, apply, discard, restoreBundle, RestoreError, parseManifest };
