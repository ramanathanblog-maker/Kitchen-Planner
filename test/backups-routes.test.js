// Backups page, first-run Welcome and the backup/restore API over HTTP
// (PK 2026-12-15). Databases live under their real names in a temp data
// folder, because a restore swaps the actual files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const SKIP = ['age', 'age-keygen', 'tar'].filter((c) => !have(c));
const opts = SKIP.length ? { skip: `needs ${SKIP.join(', ')}` } : {};
const PASS = 'five random words for the kitchen';

async function boot(dir, { withPlans = 0 } = {}) {
  process.env.KITCHEN_DATA_DIR = path.join(dir, 'data');
  process.env.KITCHEN_BACKUP_DIR = path.join(dir, 'backups');
  fs.mkdirSync(process.env.KITCHEN_DATA_DIR, { recursive: true });
  const { openDb } = require('../src/db/connection');
  const { seed } = require('../seed/load');
  const { migrate, SYSTEM_MIGRATIONS_DIR } = require('../src/db/migrate');
  const { createApp } = require('../src/app');
  const dbs = {};
  for (const h of ['rp', 'ps']) { dbs[h] = openDb(path.join(process.env.KITCHEN_DATA_DIR, `${h}.db`)); seed(dbs[h]); }
  const system = openDb(path.join(process.env.KITCHEN_DATA_DIR, 'system.db'));
  migrate(system, SYSTEM_MIGRATIONS_DIR);
  const dish = dbs.rp.prepare('SELECT id FROM dish_items LIMIT 1').pluck().get();
  for (let i = 0; i < withPlans; i += 1) dbs.rp.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES (?, 'morning', ?)").run(`2099-03-${String(i + 1).padStart(2, '0')}`, dish);
  let restarted = 0;
  const app = createApp(dbs, system, { firstRun: true, onRestart: () => { restarted += 1; } });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = (who) => ({ 'X-Editor': who, Cookie: `editor=${who}`, 'Content-Type': 'application/json' });
  return {
    dbs, system, base,
    restarted: () => restarted,
    get: (u, who = 'PK') => fetch(base + u, { headers: h(who), redirect: 'manual' }),
    post: (u, body, who = 'PK') => fetch(base + u, { method: 'POST', headers: h(who), body: JSON.stringify(body || {}) }),
    upload: (kind, buf) => fetch(`${base}/api/backups/upload?kind=${kind}`, { method: 'POST', headers: { ...h('PK'), 'Content-Type': 'application/octet-stream' }, body: buf }),
    close: () => new Promise((r) => server.close(() => { for (const db of [...Object.values(dbs), system]) { try { db.close(); } catch (e) { /* closed by restore */ } } r(); })),
  };
}

test('fresh install opens on Welcome; "Start fresh" ends that; an install with data never sees it', opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-welcome-'));
  const a = await boot(dir);
  try {
    const r = await a.get('/');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/welcome');
    assert.match(await (await a.get('/welcome', 'RP')).text(), /I’m PK/);
    const w = await (await a.get('/welcome')).text();
    assert.match(w, /Restore from a backup/);
    assert.match(w, /Start fresh/);
    assert.equal((await a.post('/api/backups/fresh-start', {})).status, 200);
    assert.equal((await a.get('/')).status, 200);
    assert.equal((await a.get('/welcome')).status, 302, 'Welcome is gone once started');
  } finally { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-welcome2-'));
  const b = await boot(dir2, { withPlans: 2 });
  try {
    assert.equal((await b.get('/')).status, 200, 'existing data: straight to Today');
  } finally { await b.close(); fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('Backups: PK only; the passphrase only over Tailscale; back up now; download; restore over HTTP', opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-broutes-'));
  const a = await boot(dir, { withPlans: 3 });
  const savedNets = process.env.KITCHEN_SECURE_NETS;
  try {
    assert.match(await (await a.get('/kitchen/backups', 'RP')).text(), /This one is PK/);
    assert.equal((await a.post('/api/backups/now', {}, 'RP')).status, 403);
    assert.match(await (await a.get('/kitchen/backups')).text(), /Set up backups/);
    assert.equal((await a.post('/api/backups/now', {})).status, 409, 'no key yet');

    // As if from home Wi-Fi: only Tailscale counts as safe.
    process.env.KITCHEN_SECURE_NETS = '100.64.0.0/10';
    const lan = await a.post('/api/backups/key', { passphrase: PASS, confirm: PASS });
    assert.equal(lan.status, 403);
    assert.match((await lan.json()).error, /Tailscale/);
    assert.match(await (await a.get('/kitchen/backups')).text(), /only accepted over Tailscale/);
    if (savedNets === undefined) delete process.env.KITCHEN_SECURE_NETS; else process.env.KITCHEN_SECURE_NETS = savedNets;

    assert.equal((await a.post('/api/backups/key', { passphrase: PASS, confirm: 'different' })).status, 400);
    assert.equal((await a.post('/api/backups/key', { passphrase: PASS, confirm: PASS })).status, 200);
    const made = await a.post('/api/backups/now', {});
    assert.equal(made.status, 200);
    const { name } = await made.json();
    const page = await (await a.get('/kitchen/backups')).text();
    assert.match(page, /Last backup/);
    assert.match(page, /Restore points/);
    const dl = await a.get(`/api/backups/file/${name}`);
    assert.equal(dl.status, 200);
    assert.equal(Buffer.from(await dl.arrayBuffer()).subarray(0, 21).toString(), 'age-encryption.org/v1');
    assert.equal((await a.get('/api/backups/file/..%2Fdata%2Frp.db')).status, 400);

    // later changes, then restore to the backup
    const dish = a.dbs.rp.prepare('SELECT id FROM dish_items LIMIT 1').pluck().get();
    a.dbs.rp.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES ('2099-04-01', 'morning', ?)").run(dish);
    const wrong = await a.post('/api/backups/restore', { name, passphrase: 'not the right passphrase' });
    assert.equal(wrong.status, 403);
    assert.match((await wrong.json()).error, /does not open/);
    assert.equal(a.dbs.rp.prepare('SELECT COUNT(*) FROM plans').pluck().get(), 4, 'nothing changed');

    const ok = await a.post('/api/backups/restore', { name, passphrase: PASS });
    assert.equal(ok.status, 200, await ok.clone().text());
    const r = await ok.json();
    assert.equal(r.summary.households.rp.plans, 3);
    assert.match(r.before, /^kitchen-before-restore-/);
    assert.equal(a.restarted(), 1, 'asked to restart');
    assert.equal((await a.get('/')).status, 503, 'everyone sees "Restoring…" until the restart');
    const { openDb } = require('../src/db/connection');
    const rp = openDb(path.join(dir, 'data', 'rp.db'));
    assert.equal(rp.prepare('SELECT COUNT(*) FROM plans').pluck().get(), 3);
    rp.close();
  } finally {
    if (savedNets === undefined) delete process.env.KITCHEN_SECURE_NETS; else process.env.KITCHEN_SECURE_NETS = savedNets;
    await a.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('disaster: a brand-new install restores from an uploaded backup + restore-key.age and the passphrase', opts, async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-old-'));
  const a = await boot(old, { withPlans: 5 });
  let bundleBytes;
  let keyBytes;
  try {
    assert.equal((await a.post('/api/backups/key', { passphrase: PASS, confirm: PASS })).status, 200);
    require('../src/data/settings').set('ha.token', 'the-old-machines-token');
    const { name } = await (await a.post('/api/backups/now', {})).json();
    bundleBytes = fs.readFileSync(path.join(old, 'backups', name));
    keyBytes = fs.readFileSync(path.join(old, 'backups', 'restore-key.age'));
  } finally { await a.close(); }

  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-new-'));
  const b = await boot(fresh);
  try {
    assert.equal((await b.get('/')).headers.get('location'), '/welcome');
    assert.equal((await b.upload('bundle', Buffer.from('not a backup'))).status, 400);
    const up = await (await b.upload('bundle', bundleBytes)).json();
    const key = await (await b.upload('key', keyBytes)).json();
    const res = await b.post('/api/backups/restore', { upload_id: up.id, key_upload_id: key.id, passphrase: PASS });
    assert.equal(res.status, 200, await res.clone().text());
    const r = await res.json();
    assert.equal(r.summary.households.rp.plans, 5);
    assert.equal(r.before, null, 'nothing to keep on a brand-new install');
    const { openDb } = require('../src/db/connection');
    const rp = openDb(path.join(fresh, 'data', 'rp.db'));
    assert.equal(rp.prepare('SELECT COUNT(*) FROM plans').pluck().get(), 5);
    rp.close();
    assert.equal(require('../src/data/settings').get('ha.token'), 'the-old-machines-token', 'secrets came back with the data');
    assert.ok(!fs.existsSync(path.join(fresh, 'data', '.restore-inbox')), 'uploads cleared');
  } finally {
    await b.close();
    fs.rmSync(old, { recursive: true, force: true });
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

test('the safe-network check', () => {
  const { inCidr } = require('../src/routes/backups');
  assert.ok(inCidr('100.67.73.122', '100.64.0.0/10'), 'Tailscale');
  assert.ok(!inCidr('192.168.78.20', '100.64.0.0/10'), 'home Wi-Fi is not Tailscale');

  assert.ok(inCidr('127.0.0.1', '127.0.0.0/8'));
  assert.ok(inCidr('::1', '::1'));
  assert.ok(!inCidr('192.168.78.187', '172.16.0.0/12'));
  // review 2026-12-16: the Docker bridge gateway is NOT safe by default —
  // docker-proxy relays home-Wi-Fi IPv6 clients (and a tunnel) from it
  const { isSecure } = require('../src/routes/backups');
  const saved = process.env.KITCHEN_SECURE_NETS;
  delete process.env.KITCHEN_SECURE_NETS;
  try {
    const from = (ip) => ({ socket: { remoteAddress: ip } });
    assert.ok(!isSecure(from('::ffff:172.17.0.1')), 'Docker bridge gateway');
    assert.ok(!isSecure(from('172.18.0.5')), 'another container');
    assert.ok(!isSecure(from('::ffff:192.168.78.20')), 'home Wi-Fi');
    assert.ok(isSecure(from('::ffff:100.67.73.10')), 'Tailscale');
    assert.ok(isSecure(from('::ffff:127.0.0.1')), 'loopback');
  } finally {
    if (saved === undefined) delete process.env.KITCHEN_SECURE_NETS; else process.env.KITCHEN_SECURE_NETS = saved;
  }
});

test('a brand-new install that the Friday auto-draft already filled still opens on Welcome', opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-welcome-draft-'));
  const a = await boot(dir);
  try {
    const { draftDays } = require('../src/routes/wizard');
    const { AUTO_DRAFT_WHO } = require('../src/jobs/autoDraft');
    const drafted = draftDays(a.dbs.rp, AUTO_DRAFT_WHO, { from: '2099-05-04', days: 7 });
    assert.ok(drafted.length > 0, 'the draft wrote plans');
    assert.equal((await a.get('/')).headers.get('location'), '/welcome');
    // a person's own plan does count as use
    const dish = a.dbs.rp.prepare('SELECT id FROM dish_items LIMIT 1').pluck().get();
    a.dbs.rp.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES ('2099-06-01', 'morning', ?)").run(dish);
    assert.equal((await a.get('/welcome')).status, 302);
  } finally { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('uploads are streamed to disk and only the newest of each kind is kept', opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-upload-'));
  const a = await boot(dir);
  try {
    const fake = Buffer.concat([Buffer.from('age-encryption.org/v1\n'), Buffer.alloc(300000, 7)]);
    const first = await (await a.upload('bundle', fake)).json();
    const second = await (await a.upload('bundle', fake)).json();
    const key = await (await a.upload('key', fake)).json();
    assert.equal(second.size, fake.length);
    const inbox = fs.readdirSync(path.join(dir, 'data', '.restore-inbox')).sort();
    assert.deepEqual(inbox, [second.id, key.id].sort(), `older upload ${first.id} removed`);
    assert.equal((await a.upload('key', Buffer.from('nope'))).status, 400);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data', '.restore-inbox')), [second.id], 'a rejected file is not kept');
  } finally { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
