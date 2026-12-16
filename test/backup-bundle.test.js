// Disaster-recovery backups (PK 2026-12-08): scripts/backup-bundle.sh makes an
// encrypted bundle of everything GitHub doesn't hold; scripts/restore-bundle.sh
// puts it back. These tests run the real scripts end to end with throwaway
// data and a throwaway age key. Skipped where sqlite3/age aren't installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { openDb } = require('../src/db/connection');
const { seed } = require('../seed/load');
const { migrate, SYSTEM_MIGRATIONS_DIR } = require('../src/db/migrate');

const ROOT = path.join(__dirname, '..');
const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const SKIP = ['sqlite3', 'age', 'age-keygen', 'flock'].filter((c) => !have(c));
const opts = SKIP.length ? { skip: `needs ${SKIP.join(', ')}` } : {};

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-bundle-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  execFileSync('age-keygen', ['-o', path.join(dir, 'owner.key')], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'recipients.txt'), execFileSync('age-keygen', ['-y', path.join(dir, 'owner.key')]));
  for (const h of ['rp', 'ps']) {
    const db = openDb(path.join(data, `${h}.db`));
    seed(db);
    if (h === 'rp') {
      const dish = db.prepare('SELECT id FROM dish_items LIMIT 1').get().id;
      for (let i = 0; i < 5; i += 1) db.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES (?, 'morning', ?)").run(`2099-01-0${i + 1}`, dish);
      db.prepare("INSERT INTO actual_meals (date, slot, dish_item_id) VALUES ('2099-01-01', 'morning', ?)").run(dish);
    }
    db.close();
  }
  const sys = openDb(path.join(data, 'system.db'));
  migrate(sys, SYSTEM_MIGRATIONS_DIR);
  sys.close();
  fs.mkdirSync(path.join(data, 'photos', 'rp'), { recursive: true });
  fs.writeFileSync(path.join(data, 'photos', 'rp', 'dish-1-abcdefabcdef.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  fs.writeFileSync(path.join(data, 'taxonomy-comprehensive.json'), '{"version":"9.9"}');
  return { dir, data, env: { ...process.env, KITCHEN_DATA_DIR: data, KITCHEN_BACKUP_RECIPIENTS: path.join(dir, 'recipients.txt') } };
}

const run = (script, args, env) => spawnSync('sh', [path.join(ROOT, 'scripts', script), ...args], { env, encoding: 'utf8' });
const bundles = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.tar.age')).sort() : []);
const count = (db, sql) => Number(execFileSync('sqlite3', [db, sql], { encoding: 'utf8' }).trim());

test('backup → wipe → restore gives back every database, photo and the edited dish list', opts, () => {
  const s = sandbox();
  try {
    const outbox = path.join(s.dir, 'outbox');
    fs.mkdirSync(outbox);
    const b = run('backup-bundle.sh', [], { ...s.env, KITCHEN_BACKUP_OUTBOX: outbox });
    assert.equal(b.status, 0, b.stderr);
    const [name] = bundles(outbox);
    assert.match(name, /^kitchen-\d{8}T\d{4}Z\.tar\.age$/);
    const raw = fs.readFileSync(path.join(outbox, name));
    assert.ok(raw.subarray(0, 21).toString() === 'age-encryption.org/v1', 'encrypted with age');
    assert.ok(!raw.includes('SQLite format 3'), 'no plaintext database inside');
    assert.equal(fs.statSync(path.join(outbox, name)).mode & 0o777, 0o640, 'uploader group can read the outbox copy');
    assert.deepEqual(fs.readdirSync(path.join(s.data, 'backups', 'bundles')).filter((f) => f.startsWith('.work')), [], 'plaintext work dir removed');

    const fresh = path.join(s.dir, 'newdrive', 'data');
    const r = run('restore-bundle.sh', ['--identity', path.join(s.dir, 'owner.key'), '--data-dir', fresh, path.join(outbox, name)], { ...s.env, KITCHEN_HEALTH_URL: 'http://127.0.0.1:9/health' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /rp: 5 plans, 1 meals eaten/);
    for (const h of ['rp', 'ps']) {
      for (const t of ['plans', 'actual_meals', 'knowledge_events', 'special_day_types', 'dish_items']) {
        assert.equal(count(path.join(fresh, `${h}.db`), `SELECT COUNT(*) FROM ${t}`), count(path.join(s.data, `${h}.db`), `SELECT COUNT(*) FROM ${t}`), `${h}.${t}`);
      }
    }
    assert.equal(count(path.join(fresh, 'system.db'), 'SELECT COUNT(*) FROM schema_migrations'), count(path.join(s.data, 'system.db'), 'SELECT COUNT(*) FROM schema_migrations'));
    assert.deepEqual(fs.readFileSync(path.join(fresh, 'photos', 'rp', 'dish-1-abcdefabcdef.jpg')), fs.readFileSync(path.join(s.data, 'photos', 'rp', 'dish-1-abcdefabcdef.jpg')));
    assert.equal(fs.readFileSync(path.join(fresh, 'taxonomy-comprehensive.json'), 'utf8'), '{"version":"9.9"}');
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('restore never deletes: existing data is moved aside; wrong key and damaged bundle change nothing', opts, () => {
  const s = sandbox();
  try {
    assert.equal(run('backup-bundle.sh', [], s.env).status, 0);
    const dir = path.join(s.data, 'backups', 'bundles');
    const bundle = path.join(dir, bundles(dir)[0]);
    const target = path.join(s.dir, 'target');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'rp.db'), 'precious');
    const env = { ...s.env, KITCHEN_HEALTH_URL: 'http://127.0.0.1:9/health' };

    execFileSync('age-keygen', ['-o', path.join(s.dir, 'wrong.key')], { stdio: 'ignore' });
    const wrong = run('restore-bundle.sh', ['--identity', path.join(s.dir, 'wrong.key'), '--data-dir', target, bundle], env);
    assert.notEqual(wrong.status, 0);
    assert.equal(fs.readFileSync(path.join(target, 'rp.db'), 'utf8'), 'precious', 'untouched after a wrong key');

    const damaged = path.join(s.dir, 'damaged.tar.age');
    const buf = fs.readFileSync(bundle);
    buf[buf.length - 100] ^= 0xff;
    fs.writeFileSync(damaged, buf);
    assert.notEqual(run('restore-bundle.sh', ['--identity', path.join(s.dir, 'owner.key'), '--data-dir', target, damaged], env).status, 0);
    assert.equal(fs.readFileSync(path.join(target, 'rp.db'), 'utf8'), 'precious', 'untouched after a damaged bundle');

    const ok = run('restore-bundle.sh', ['--identity', path.join(s.dir, 'owner.key'), '--data-dir', target, bundle], env);
    assert.equal(ok.status, 0, ok.stderr);
    const aside = fs.readdirSync(s.dir).find((f) => f.startsWith('target.before-restore-'));
    assert.ok(aside, 'old data moved aside');
    assert.equal(fs.readFileSync(path.join(s.dir, aside, 'rp.db'), 'utf8'), 'precious');
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('backup refuses to run unencrypted, and restore refuses while the app is up', opts, () => {
  const s = sandbox();
  try {
    const noKey = run('backup-bundle.sh', [], { ...s.env, KITCHEN_BACKUP_RECIPIENTS: '' });
    assert.notEqual(noKey.status, 0);
    assert.match(noKey.stderr, /refusing to make an unencrypted backup/);
    assert.deepEqual(bundles(path.join(s.data, 'backups', 'bundles')), []);

    // The fake "app" must be its own process: spawnSync blocks this one.
    const app = require('node:child_process').spawn(process.execPath, ['-e', "require('http').createServer((q,r)=>r.end('ok')).listen(0,function(){console.log(this.address().port)})"]);
    return new Promise((resolve) => app.stdout.once('data', (d) => resolve(Number(String(d).trim())))).then((port) => {
      assert.equal(run('backup-bundle.sh', [], s.env).status, 0);
      const dir = path.join(s.data, 'backups', 'bundles');
      const r = run('restore-bundle.sh', ['--identity', path.join(s.dir, 'owner.key'), '--data-dir', s.data, path.join(dir, bundles(dir)[0])], { ...s.env, KITCHEN_HEALTH_URL: `http://127.0.0.1:${port}/health` });
      app.kill();
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /stop it first/);
    });
  } finally {
    setTimeout(() => fs.rmSync(s.dir, { recursive: true, force: true }), 100);
  }
});

test('retention: every bundle of 48 h, newest of each of 14 days, newest of each of 8 weeks', opts, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-prune-'));
  try {
    const start = Date.UTC(2099, 0, 1, 0, 0);
    const names = [];
    for (let h = 0; h < 24 * 90; h += 1) {
      const d = new Date(start + h * 3600e3).toISOString();
      const n = `kitchen-${d.slice(0, 4)}${d.slice(5, 7)}${d.slice(8, 10)}T${d.slice(11, 13)}${d.slice(14, 16)}Z.tar.age`;
      fs.writeFileSync(path.join(dir, n), '');
      names.push(n);
    }
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a bundle');
    const r = run('backup-bundle.sh', ['--prune-only'], { ...process.env, KITCHEN_DATA_DIR: dir, KITCHEN_BACKUP_DIR: dir });
    assert.equal(r.status, 0, r.stderr);
    const kept = bundles(dir);
    const newest = names.slice(-48);
    for (const n of newest) assert.ok(kept.includes(n), `keeps ${n}`);
    const days = new Set(kept.map((n) => n.slice(8, 16)));
    assert.ok(days.size >= 14, `${days.size} days`);
    const extra = kept.filter((n) => !newest.includes(n));
    assert.ok(extra.length <= 14 + 8, `${extra.length} older bundles kept`);
    // 90 days of hourly bundles end on 31 Mar 2099 (a Tuesday): the 8th ISO
    // week back is 9–15 Feb, whose newest bundle is 15 Feb 23:00 — nothing older.
    assert.equal(kept[0], 'kitchen-20990215T2300Z.tar.age');
    assert.ok(fs.existsSync(path.join(dir, 'notes.txt')), 'other files untouched');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The kitchen's own direct OneDrive upload (PK 2026-12-10), tested against a
// local rclone remote standing in for OneDrive.
const RCLONE = have('rclone') ? {} : { skip: 'needs rclone' };
test('upload: copies bundles + restore key, confirms arrival, trims > KEEP_REMOTE_DAYS, writes status; refuses finance\'s token', RCLONE, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-upload-'));
  try {
    const outbox = path.join(dir, 'outbox');
    const remote = path.join(dir, 'remote');
    const conf = path.join(dir, 'conf');
    for (const d of [outbox, remote, conf]) fs.mkdirSync(d);
    fs.writeFileSync(path.join(conf, 'rclone.conf'), '[kitchen-onedrive]\ntype = local\n', { mode: 0o600 });
    fs.writeFileSync(path.join(outbox, 'kitchen-20991201T0107Z.tar.age'), Buffer.alloc(5000, 1));
    fs.writeFileSync(path.join(outbox, 'kitchen-20991201T0207Z.tar.age'), Buffer.alloc(7000, 2));
    fs.writeFileSync(path.join(outbox, 'restore-key.age'), 'wrapped');
    fs.writeFileSync(path.join(outbox, 'restore-key-20991115T100000Z.age'), 'old wrapped key');
    // sorts after every hourly bundle, but is not the newest (review 2026-12-16)
    fs.writeFileSync(path.join(outbox, 'kitchen-before-restore-20991101T000000Z.tar.age'), Buffer.alloc(100, 3));
    fs.writeFileSync(path.join(outbox, 'notes.txt'), 'not mine to upload');
    const old = path.join(remote, 'kitchen-20990101T0007Z.tar.age');
    fs.writeFileSync(old, 'old');
    fs.utimesSync(old, new Date('2099-01-01'), new Date(Date.now() - 200 * 864e5));
    const status = path.join(dir, 'status.json');
    const env = { ...process.env, RCLONE_RUNNER: 'host', RCLONE_CONF_DIR: conf, KITCHEN_BACKUP_OUTBOX: outbox, ONEDRIVE_PATH: `kitchen-onedrive:${remote}`, STATUS_FILE: status };

    const r = run('upload-outbox.sh', [], env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(remote).sort(), ['kitchen-20991201T0107Z.tar.age', 'kitchen-20991201T0207Z.tar.age', 'kitchen-before-restore-20991101T000000Z.tar.age', 'restore-key-20991115T100000Z.age', 'restore-key.age'], 'old one trimmed, archived key uploaded, notes.txt not uploaded');
    const s = JSON.parse(fs.readFileSync(status, 'utf8'));
    assert.equal(s.ok, true);
    assert.equal(s.newest_confirmed, 'kitchen-20991201T0207Z.tar.age');
    assert.equal(s.remote_count, 3);
    assert.equal(s.trimmed, 1);

    const bad = run('upload-outbox.sh', [], { ...env, RCLONE_CONF_DIR: '/home/prakash/clinic-finance-data/secrets/rclone' });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /finance-only/);
    const s2 = JSON.parse(fs.readFileSync(status, 'utf8'));
    assert.equal(s2.ok, false);
    assert.equal(s2.last_success_utc, s.last_success_utc, 'last good upload time kept');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
