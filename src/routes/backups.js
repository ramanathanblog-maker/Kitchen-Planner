// Backups page, first-run Welcome, and their API (PK 2026-12-15; docs/
// HOMELAB_BACKUP_PATTERN.md §6). App-level: a backup or restore spans every
// household's database.
//
// Rules: PK only. Anything that needs the passphrase (setting up the key,
// restoring) is accepted only over Tailscale — never over plain home-LAN
// http (PK 2026-12-09). The passphrase is used in memory
// for that one request and never stored or logged.
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { resolveEditor } = require('./editor');
const { dataDir } = require('../db/households');
const bundle = require('../backup/bundle');
const keys = require('../backup/keys');
const { restoreBundle, RestoreError } = require('../backup/restore');
const { WrongPassphraseError } = require('../backup/ageScrypt');
const { renderBackups, renderWelcome, renderRestoring } = require('../views/backups');

// ---- where the passphrase may be typed ------------------------------------
function ipv4ToInt(ip) {
  const p = ip.split('.').map(Number);
  return p.length === 4 && p.every((n) => n >= 0 && n <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null;
}
function inCidr(ip, cidr) {
  const [base, bits] = cidr.split('/');
  if (ip === base) return true;
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  if (a == null || b == null) return false;
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}
// Tailscale (100.64.0.0/10) and loopback (dev, tests, curl inside the
// container). NOT the Docker bridge range 172.16.0.0/12 (review 2026-12-16):
// docker-proxy relays home-Wi-Fi IPv6 clients from the bridge gateway, and a
// tunnel container (cloudflared) would arrive from it too. Override with
// KITCHEN_SECURE_NETS only with exact addresses.
const DEFAULT_SECURE = '100.64.0.0/10,127.0.0.0/8,::1';
const SECURE_MESSAGE = 'For safety the passphrase is only accepted over Tailscale — open http://100.67.73.122:3010 with Tailscale on, not over home Wi-Fi.';
function clientIp(req) {
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
function isSecure(req) {
  const ip = clientIp(req);
  return (process.env.KITCHEN_SECURE_NETS || DEFAULT_SECURE).split(',').map((s) => s.trim()).filter(Boolean).some((c) => inCidr(ip, c));
}

// ---- first run --------------------------------------------------------------
function stateFile() { return path.join(dataDir(), 'config', 'state.json'); }
function readAppState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; } }
function markFirstRunDone() {
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(stateFile(), `${JSON.stringify({ ...readAppState(), first_run_done: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
}
// Nothing anyone entered yet, and nobody chose "Start fresh". The Friday
// auto-draft runs at boot and may already have drafted next week on a brand-
// new install (review 2026-12-16), so its drafts don't count as use.
function isFresh(dbByHousehold) {
  if (readAppState().first_run_done) return false;
  return Object.values(dbByHousehold).every((db) => {
    try {
      return db.prepare(`SELECT (SELECT COUNT(*) FROM plans WHERE drafted = 0)
        + (SELECT COUNT(*) FROM actual_meals)
        + (SELECT COUNT(*) FROM knowledge_events WHERE source != 'seed' AND who != 'auto-draft')`).pluck().get() === 0;
    } catch (e) {
      return false;
    }
  });
}

// ---- uploads waiting to be restored -----------------------------------------
function inboxDir() { return path.join(dataDir(), '.restore-inbox'); }
const UPLOAD_RE = /^(bundle|key)-\d{8}T\d{6}Z-[0-9a-f]{8}$/;
const MAX_UPLOAD = 500 * 1024 * 1024;
const AGE_MAGIC = Buffer.from('age-encryption.org/v1');

// Streams the request body to `file` (never all of it in memory), up to
// MAX_UPLOAD bytes. Resolves with the size; the file is removed on any error.
function saveUpload(req, file) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file, { mode: 0o600 });
    let size = 0;
    let failed = false;
    const fail = (err) => {
      if (failed) return;
      failed = true;
      req.unpipe(out);
      out.destroy();
      fs.rmSync(file, { force: true });
      reject(err);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_UPLOAD) fail(Object.assign(new Error('That file is too big for a kitchen backup (over 500 MB).'), { status: 413 }));
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!failed) resolve(size); });
    req.pipe(out);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpError(res, err) {
  const status = err instanceof WrongPassphraseError ? 403 : err.status || (err instanceof RestoreError ? err.status : 500);
  const message = err instanceof WrongPassphraseError ? 'That passphrase does not open the restore key.' : err.message;
  if (status >= 500) console.error(`[backups] ${message}`); // never the passphrase: it is not in any message
  res.status(status).json({ error: message });
}

// state shared with the app: { restoring }
function backupsRouter({ dbByHousehold, systemDb, state, onRestart }) {
  const router = express.Router();
  const dbs = () => {
    const out = {};
    for (const db of [...Object.values(dbByHousehold), systemDb].filter(Boolean)) out[path.basename(db.name)] = db;
    return out;
  };
  const isPk = (req) => resolveEditor(req) === 'PK';
  const needPk = (req, res, next) => (isPk(req) ? next() : res.status(403).json({ error: 'Only PK can do this.' }));
  const needSecure = (req, res, next) => (isSecure(req)
    ? next()
    : res.status(403).json({ error: SECURE_MESSAGE }));

  router.get('/kitchen/backups', (req, res) => {
    res.type('html').send(renderBackups({ status: bundle.status(), editor: resolveEditor(req), secure: isSecure(req) }));
  });
  router.get('/welcome', (req, res) => {
    if (!isFresh(dbByHousehold)) return res.redirect('/');
    res.type('html').send(renderWelcome({ editor: resolveEditor(req), secure: isSecure(req), bundles: bundle.listBundles().filter((b) => !b.before_restore) }));
  });

  let keyBusy = false;
  const api = express.Router();
  api.use(needPk);
  api.get('/status', (req, res) => res.json({ ...bundle.status(), secure: isSecure(req) }));
  api.post('/now', async (req, res) => {
    try { res.json(await bundle.createBundle(dbs())); } catch (err) { httpError(res, Object.assign(err, { status: err.status || 409 })); }
  });
  api.post('/key', needSecure, async (req, res) => {
    const { passphrase, confirm, current_passphrase: current, existing_identity: existing, new_key: newKey } = req.body || {};
    if (keyBusy) return res.status(409).json({ error: 'One moment — still checking the last passphrase.' });
    keyBusy = true;
    try {
      if (passphrase !== confirm) throw Object.assign(new Error('The two passphrases differ.'), { status: 400 });
      res.json(await keys.setUpKey({ passphrase, currentPassphrase: current || null, existingIdentity: existing || null, newKey: newKey === true }));
    } catch (err) {
      if (err instanceof WrongPassphraseError) await sleep(2000); // slows down guessing
      httpError(res, err);
    } finally { keyBusy = false; }
  });
  api.get('/file/:name', (req, res) => {
    const { name } = req.params;
    if (!(bundle.NAME_RE.test(name) || bundle.BEFORE_RE.test(name) || /^restore-key(-\d{8}T\d{6}Z)?\.age$/.test(name))) return res.status(400).json({ error: 'bad name' });
    const file = path.join(bundle.backupDir(), name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'not found' });
    res.download(file, name);
  });
  api.post('/upload', async (req, res) => {
    const kind = req.query.kind === 'key' ? 'key' : 'bundle';
    fs.mkdirSync(inboxDir(), { recursive: true, mode: 0o700 });
    // only the newest upload of each kind is kept — nothing piles up
    for (const f of fs.readdirSync(inboxDir())) if (f.startsWith(`${kind}-`)) fs.rmSync(path.join(inboxDir(), f), { force: true });
    const id = `${kind}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${require('node:crypto').randomBytes(4).toString('hex')}`;
    const file = path.join(inboxDir(), id);
    try {
      const size = await saveUpload(req, file);
      const head = Buffer.alloc(AGE_MAGIC.length);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
      if (!size || !head.equals(AGE_MAGIC)) {
        fs.rmSync(file, { force: true });
        return res.status(400).json({ error: `That is not a ${kind === 'key' ? 'restore key' : 'backup'} file (kitchen-….tar.age / restore-key.age).` });
      }
      res.status(201).json({ id, size });
    } catch (err) { httpError(res, err); }
  });
  api.post('/restore', needSecure, async (req, res) => {
    if (state.restoring) return res.status(409).json({ error: 'A restore is already running.' });
    const { name, upload_id: uploadId, key_upload_id: keyUploadId, passphrase } = req.body || {};
    let bundlePath;
    if (name && (bundle.NAME_RE.test(name) || bundle.BEFORE_RE.test(name))) bundlePath = path.join(bundle.backupDir(), name);
    else if (uploadId && UPLOAD_RE.test(uploadId) && uploadId.startsWith('bundle-')) bundlePath = path.join(inboxDir(), uploadId);
    if (!bundlePath || !fs.existsSync(bundlePath)) return res.status(400).json({ error: 'Choose a backup to restore.' });
    let keyBytes = null;
    if (keyUploadId) {
      if (!UPLOAD_RE.test(keyUploadId) || !keyUploadId.startsWith('key-')) return res.status(400).json({ error: 'bad key upload' });
      keyBytes = fs.readFileSync(path.join(inboxDir(), keyUploadId));
    } else if (!fs.existsSync(keys.restoreKeyFile())) {
      const travelled = path.join(bundle.backupDir(), 'restore-key.age');
      if (fs.existsSync(travelled)) keyBytes = fs.readFileSync(travelled);
      else return res.status(400).json({ error: 'This app has no restore key yet — add restore-key.age (it sits next to the backups on OneDrive / Supertower).' });
    }
    state.restoring = true;
    let closed = false;
    try {
      const identity = await keys.unwrapIdentity(String(passphrase || ''), keyBytes);
      const close = () => { closed = true; for (const db of Object.values(dbs())) { try { db.close(); } catch (e) { /* already closed */ } } };
      const result = await restoreBundle({ bundlePath, identity, dbs: dbs(), closeDatabases: close, beforeRestore: !isFresh(dbByHousehold) });
      markFirstRunDone();
      fs.rmSync(inboxDir(), { recursive: true, force: true });
      res.json({ ok: true, ...result, restarting: true });
      onRestart();
    } catch (err) {
      if (err instanceof WrongPassphraseError) await sleep(2000); // slows down guessing; restoring stays set meanwhile
      if (closed) {
        // the databases are closed: the app must restart (on the old data,
        // which apply() put back) — the maintenance page stays up until then
        httpError(res, err);
        onRestart();
        return;
      }
      state.restoring = false;
      httpError(res, err);
    }
  });
  api.post('/fresh-start', (req, res) => {
    markFirstRunDone();
    res.json({ ok: true });
  });
  router.use('/api/backups', api);
  return router;
}

// While a restore swaps the files and the app restarts, everyone sees this.
function maintenance(state) {
  return (req, res, next) => {
    if (!state.restoring) return next();
    if (req.path.startsWith('/api/')) return res.status(503).json({ error: 'Restoring a backup — back in a minute.' });
    res.status(503).type('html').send(renderRestoring());
  };
}

// On a brand-new install, pages go to the Welcome screen.
function firstRunRedirect(dbByHousehold) {
  let fresh = null;
  return (req, res, next) => {
    if (fresh === false || req.method !== 'GET') return next();
    if (/^\/(api|welcome|pick-editor|health|display|photos|img|icons|fonts|kitchen\/backups|kitchen\/updates)/.test(req.path) || /\.\w+$/.test(req.path)) return next();
    fresh = isFresh(dbByHousehold);
    return fresh ? res.redirect('/welcome') : next();
  };
}

module.exports = { backupsRouter, maintenance, firstRunRedirect, isSecure, inCidr, isFresh };
