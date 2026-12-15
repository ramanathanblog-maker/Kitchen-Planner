// Backups page, first-run Welcome, and their API (PK 2026-12-15; docs/
// HOMELAB_BACKUP_PATTERN.md §6). App-level: a backup or restore spans every
// household's database.
//
// Rules: PK only. Anything that needs the passphrase (setting up the key,
// restoring) is accepted only over Tailscale or on Predator itself — never
// over plain home-LAN http (PK 2026-12-09). The passphrase is used in memory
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
// Tailscale (100.64.0.0/10), this machine (loopback), and the Docker bridge
// gateway that requests made ON Predator arrive from (172.16.0.0/12).
const DEFAULT_SECURE = '100.64.0.0/10,127.0.0.0/8,::1,172.16.0.0/12';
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
// Nothing anyone entered yet, and nobody chose "Start fresh".
function isFresh(dbByHousehold) {
  if (readAppState().first_run_done) return false;
  return Object.values(dbByHousehold).every((db) => {
    try {
      return db.prepare("SELECT (SELECT COUNT(*) FROM plans) + (SELECT COUNT(*) FROM actual_meals) + (SELECT COUNT(*) FROM knowledge_events WHERE source != 'seed')").pluck().get() === 0;
    } catch (e) {
      return false;
    }
  });
}

// ---- uploads waiting to be restored -----------------------------------------
function inboxDir() { return path.join(dataDir(), '.restore-inbox'); }
const UPLOAD_RE = /^(bundle|key)-\d{8}T\d{6}Z-[0-9a-f]{8}$/;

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
    : res.status(403).json({ error: 'For safety the passphrase is only accepted over Tailscale (http://100.67.73.122:3010) or on Predator itself — not over home Wi-Fi.' }));

  router.get('/kitchen/backups', (req, res) => {
    res.type('html').send(renderBackups({ status: bundle.status(), editor: resolveEditor(req), secure: isSecure(req) }));
  });
  router.get('/welcome', (req, res) => {
    if (!isFresh(dbByHousehold)) return res.redirect('/');
    res.type('html').send(renderWelcome({ editor: resolveEditor(req), secure: isSecure(req), bundles: bundle.listBundles().filter((b) => !b.before_restore) }));
  });

  const api = express.Router();
  api.use(needPk);
  api.get('/status', (req, res) => res.json({ ...bundle.status(), secure: isSecure(req) }));
  api.post('/now', async (req, res) => {
    try { res.json(await bundle.createBundle(dbs())); } catch (err) { httpError(res, Object.assign(err, { status: err.status || 409 })); }
  });
  api.post('/key', needSecure, async (req, res) => {
    const { passphrase, confirm, existing_identity: existing } = req.body || {};
    try {
      if (passphrase !== confirm) throw Object.assign(new Error('The two passphrases differ.'), { status: 400 });
      res.json(await keys.setUpKey({ passphrase, existingIdentity: existing || null }));
    } catch (err) { httpError(res, err); }
  });
  api.get('/file/:name', (req, res) => {
    const { name } = req.params;
    if (!(bundle.NAME_RE.test(name) || bundle.BEFORE_RE.test(name) || name === 'restore-key.age')) return res.status(400).json({ error: 'bad name' });
    const file = path.join(bundle.backupDir(), name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'not found' });
    res.download(file, name);
  });
  api.post('/upload', express.raw({ type: 'application/octet-stream', limit: '500mb' }), (req, res) => {
    const kind = req.query.kind === 'key' ? 'key' : 'bundle';
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'empty upload' });
    if (!buf.subarray(0, 21).equals(Buffer.from('age-encryption.org/v1'))) return res.status(400).json({ error: `That is not a ${kind === 'key' ? 'restore key' : 'backup'} file (kitchen-….tar.age / restore-key.age).` });
    fs.mkdirSync(inboxDir(), { recursive: true, mode: 0o700 });
    const id = `${kind}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${require('node:crypto').randomBytes(4).toString('hex')}`;
    fs.writeFileSync(path.join(inboxDir(), id), buf, { mode: 0o600 });
    res.status(201).json({ id, size: buf.length });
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
    try {
      const identity = keys.unwrapIdentity(String(passphrase || ''), keyBytes);
      const close = () => { for (const db of Object.values(dbs())) { try { db.close(); } catch (e) { /* already closed */ } } };
      const result = await restoreBundle({ bundlePath, identity, dbs: dbs(), closeDatabases: close, beforeRestore: !isFresh(dbByHousehold) });
      markFirstRunDone();
      fs.rmSync(inboxDir(), { recursive: true, force: true });
      res.json({ ok: true, ...result, restarting: true });
      onRestart();
    } catch (err) {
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
    if (/^\/(api|welcome|pick-editor|health|display|photos|img|icons|fonts|kitchen\/backups)/.test(req.path) || /\.\w+$/.test(req.path)) return next();
    fresh = isFresh(dbByHousehold);
    return fresh ? res.redirect('/welcome') : next();
  };
}

module.exports = { backupsRouter, maintenance, firstRunRedirect, isSecure, inCidr, isFresh };
