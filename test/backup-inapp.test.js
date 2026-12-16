// In-app backup and restore (PK 2026-12-15; docs/HOMELAB_BACKUP_PATTERN.md).
// Runs the real `age`/`tar` binaries on throwaway data and keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const SKIP = ['age', 'age-keygen', 'tar', 'sqlite3'].filter((c) => !have(c));
const opts = SKIP.length ? { skip: `needs ${SKIP.join(', ')}` } : {};

const ROOT = path.join(__dirname, '..');
const PASS = 'correct horse battery staple kitchen';

// Each test gets its own data + backup folders (modules read the env per call).
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-inapp-'));
  process.env.KITCHEN_DATA_DIR = path.join(dir, 'data');
  process.env.KITCHEN_BACKUP_DIR = path.join(dir, 'backups');
  fs.mkdirSync(process.env.KITCHEN_DATA_DIR);
  const { openDb } = require('../src/db/connection');
  const { seed } = require('../seed/load');
  const { migrate, SYSTEM_MIGRATIONS_DIR } = require('../src/db/migrate');
  const dbs = {};
  for (const h of ['rp', 'ps']) {
    dbs[`${h}.db`] = openDb(path.join(process.env.KITCHEN_DATA_DIR, `${h}.db`));
    seed(dbs[`${h}.db`]);
  }
  dbs['system.db'] = openDb(path.join(process.env.KITCHEN_DATA_DIR, 'system.db'));
  migrate(dbs['system.db'], SYSTEM_MIGRATIONS_DIR);
  const close = () => { for (const db of Object.values(dbs)) { try { db.close(); } catch (e) { /* closed */ } } };
  const done = () => { close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, dbs, close, done };
}

const plans = (db) => db.prepare('SELECT COUNT(*) FROM plans').pluck().get();
const addPlans = (db, n, from = 1) => {
  const dish = db.prepare('SELECT id FROM dish_items LIMIT 1').pluck().get();
  for (let i = 0; i < n; i += 1) db.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES (?, 'morning', ?)").run(`2099-02-${String(from + i).padStart(2, '0')}`, dish);
};

test('passphrase format: the real `age` CLI opens ours, and we open its', { ...opts, skip: opts.skip || (!have('python3') && 'needs python3') }, async () => {
  const { encryptWithPassphrase, decryptWithPassphrase, WrongPassphraseError } = require('../src/backup/ageScrypt');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-age-'));
  try {
    // age reads passphrases only from a terminal: drive it through a pty.
    const pty = path.join(dir, 'pty.py');
    fs.writeFileSync(pty, `import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:-1])
answered = 0
while True:
    try: chunk = os.read(fd, 1024)
    except OSError: break
    if not chunk: break
    if b'assphrase' in chunk or b'onfirm' in chunk:
        os.write(fd, sys.argv[-1].encode() + b'\\n'); answered += 1
_, st = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(st))
`);
    const secret = Buffer.from('AGE-SECRET-KEY-1EXAMPLEEXAMPLE\n');
    fs.writeFileSync(path.join(dir, 'ours.age'), await encryptWithPassphrase(secret, PASS));
    const r1 = spawnSync('python3', ['-I', pty, 'age', '-d', '-o', path.join(dir, 'ours.out'), path.join(dir, 'ours.age'), PASS]);
    assert.equal(r1.status, 0, String(r1.stdout));
    assert.deepEqual(fs.readFileSync(path.join(dir, 'ours.out')), secret, 'age -d opens our file');

    fs.writeFileSync(path.join(dir, 'secret'), secret);
    const r2 = spawnSync('python3', ['-I', pty, 'age', '-p', '-o', path.join(dir, 'cli.age'), path.join(dir, 'secret'), PASS]);
    assert.equal(r2.status, 0, String(r2.stdout));
    assert.deepEqual(await decryptWithPassphrase(fs.readFileSync(path.join(dir, 'cli.age')), PASS), secret, 'we open age -p');
    await assert.rejects(decryptWithPassphrase(fs.readFileSync(path.join(dir, 'cli.age')), 'wrong passphrase here'), WrongPassphraseError);

    const big = require('node:crypto').randomBytes(200000);
    assert.deepEqual(await decryptWithPassphrase(await encryptWithPassphrase(big, PASS, { logN: 10 }), PASS), big, 'multi-chunk round trip');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('key setup keeps only the public key + passphrase-wrapped private key; existing key can be kept', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    await assert.rejects(setUpKey({ passphrase: 'short' }), /at least 16/);
    const { publicKey } = await setUpKey({ passphrase: PASS });
    assert.match(publicKey, /^age1/);
    assert.equal(fs.readFileSync(path.join(process.env.KITCHEN_DATA_DIR, 'config', 'backup-recipient.txt'), 'utf8').trim(), publicKey);
    assert.ok(fs.existsSync(path.join(process.env.KITCHEN_BACKUP_DIR, 'restore-key.age')), 'travels with the bundles');
    const grep = spawnSync('grep', ['-rl', 'AGE-SECRET-KEY', s.dir], { encoding: 'utf8' });
    assert.equal(grep.status, 1, `no plaintext private key anywhere, found in: ${grep.stdout}`);
    assert.match((await unwrapIdentity(PASS)), /^AGE-SECRET-KEY-1/);

    const id = execFileSync('age-keygen', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/AGE-SECRET-KEY-1[0-9A-Z]+/)[0];
    const want = execFileSync('age-keygen', ['-y'], { input: id, encoding: 'utf8' }).trim();
    const kept = await setUpKey({ passphrase: PASS, currentPassphrase: PASS, existingIdentity: `# comment\n${id}\n` });
    assert.equal(kept.publicKey, want, 'keeps the existing key pair');
    assert.equal((await unwrapIdentity(PASS)), id);
    await assert.rejects(setUpKey({ passphrase: PASS, currentPassphrase: PASS, existingIdentity: 'not a key' }), /not an age private key/);
  } finally {
    s.done();
  }
});

test('backup → change → restore: the app is back to the backup; a safety bundle and the old files are kept', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle, status } = require('../src/backup/bundle');
    const { restoreBundle } = require('../src/backup/restore');
    const settings = require('../src/data/settings');
    await setUpKey({ passphrase: PASS });
    addPlans(s.dbs['rp.db'], 3);
    settings.set('ha.token', 'token-at-backup-time');
    fs.mkdirSync(path.join(process.env.KITCHEN_DATA_DIR, 'photos', 'rp'), { recursive: true });
    fs.writeFileSync(path.join(process.env.KITCHEN_DATA_DIR, 'photos', 'rp', 'a.jpg'), 'photo');
    const b = await createBundle(s.dbs);
    assert.match(b.name, /^kitchen-\d{8}T\d{4}Z\.tar\.age$/);
    const raw = fs.readFileSync(b.path);
    assert.equal(raw.subarray(0, 21).toString(), 'age-encryption.org/v1');
    assert.ok(!raw.includes('SQLite format 3') && !raw.includes('token-at-backup-time'), 'nothing readable inside');
    assert.equal(status().last.ok, true);
    assert.deepEqual(fs.readdirSync(process.env.KITCHEN_DATA_DIR).filter((f) => f.startsWith('.backup-work')), [], 'plaintext work folder removed');

    // life goes on, then something goes wrong
    addPlans(s.dbs['rp.db'], 2, 10);
    settings.set('ha.token', 'token-after');
    fs.rmSync(path.join(process.env.KITCHEN_DATA_DIR, 'photos'), { recursive: true });
    assert.equal(plans(s.dbs['rp.db']), 5);

    const r = await restoreBundle({ bundlePath: b.path, identity: (await unwrapIdentity(PASS)), dbs: s.dbs, closeDatabases: s.close });
    assert.equal(r.summary.households.rp.plans, 3);
    assert.match(r.before, /^kitchen-before-restore-/);
    assert.ok(fs.existsSync(path.join(process.env.KITCHEN_BACKUP_DIR, r.before)), 'safety bundle of the state before the restore');
    assert.ok(fs.existsSync(path.join(r.aside, 'rp.db')), 'replaced database moved aside, not deleted');

    const { openDb } = require('../src/db/connection');
    const rp = openDb(path.join(process.env.KITCHEN_DATA_DIR, 'rp.db'));
    assert.equal(plans(rp), 3, 'plans back to the backup');
    rp.close();
    assert.equal(settings.get('ha.token'), 'token-at-backup-time', 'settings and secrets restored');
    assert.equal(fs.readFileSync(path.join(process.env.KITCHEN_DATA_DIR, 'photos', 'rp', 'a.jpg'), 'utf8'), 'photo');
    assert.deepEqual(fs.readdirSync(process.env.KITCHEN_DATA_DIR).filter((f) => f.startsWith('.restore-work')), [], 'plaintext staging removed');
  } finally {
    s.done();
  }
});

test('restore refuses — and changes nothing — on a wrong key, a damaged bundle, or a bundle from a newer version', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    const { restoreBundle, RestoreError } = require('../src/backup/restore');
    const { decryptWithPassphrase, WrongPassphraseError } = require('../src/backup/ageScrypt');
    await setUpKey({ passphrase: PASS });
    addPlans(s.dbs['rp.db'], 1);
    const b = await createBundle(s.dbs);
    addPlans(s.dbs['rp.db'], 1, 10);
    const restoreKey = fs.readFileSync(path.join(process.env.KITCHEN_DATA_DIR, 'config', 'restore-key.age'));
    await assert.rejects(decryptWithPassphrase(restoreKey, 'not the passphrase at all'), WrongPassphraseError);

    const other = execFileSync('age-keygen', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/AGE-SECRET-KEY-1[0-9A-Z]+/)[0];
    await assert.rejects(restoreBundle({ bundlePath: b.path, identity: other, dbs: s.dbs, closeDatabases: s.close }), /different key/);

    const damaged = path.join(s.dir, 'damaged.tar.age');
    const buf = fs.readFileSync(b.path); buf[buf.length - 50] ^= 0xff; fs.writeFileSync(damaged, buf);
    await assert.rejects(restoreBundle({ bundlePath: damaged, identity: (await unwrapIdentity(PASS)), dbs: s.dbs, closeDatabases: s.close }), RestoreError);

    // A bundle made by a newer release: its database knows a migration this code doesn't.
    s.dbs['rp.db'].prepare("INSERT INTO schema_migrations (version) VALUES ('999_from_the_future.sql')").run();
    const future = await createBundle(s.dbs, { time: new Date(Date.now() + 3600e3) });
    s.dbs['rp.db'].prepare("DELETE FROM schema_migrations WHERE version = '999_from_the_future.sql'").run();
    await assert.rejects(restoreBundle({ bundlePath: future.path, identity: (await unwrapIdentity(PASS)), dbs: s.dbs, closeDatabases: s.close }), /newer version of the app/);

    assert.equal(plans(s.dbs['rp.db']), 2, 'live data untouched after every refusal');
    assert.deepEqual(fs.readdirSync(process.env.KITCHEN_DATA_DIR).filter((f) => f.startsWith('.before-restore') || f.startsWith('.restore-work')), []);
  } finally {
    s.done();
  }
});

test('an older bundle without settings does not wipe the current settings', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    const { restoreBundle } = require('../src/backup/restore');
    const settings = require('../src/data/settings');
    await setUpKey({ passphrase: PASS });
    const b = await createBundle(s.dbs);
    // make it look like an old host-made bundle: decrypt, drop config/, re-encrypt
    const work = path.join(s.dir, 'old'); fs.mkdirSync(work);
    execFileSync('sh', ['-c', `age -d -i - "${b.path}" | tar -C "${work}" -xf -`], { input: (await unwrapIdentity(PASS)) });
    fs.rmSync(path.join(work, 'data', 'config'), { recursive: true });
    execFileSync('sh', ['-c', `cd "${work}" && find data MANIFEST -type f | sort | xargs sha256sum > SHA256SUMS && tar -cf - data MANIFEST SHA256SUMS | age -R "${process.env.KITCHEN_DATA_DIR}/config/backup-recipient.txt" -o "${s.dir}/old.tar.age"`]);
    settings.set('ha.token', 'current-token');
    await restoreBundle({ bundlePath: path.join(s.dir, 'old.tar.age'), identity: (await unwrapIdentity(PASS)), dbs: s.dbs, closeDatabases: s.close });
    assert.equal(settings.get('ha.token'), 'current-token');
  } finally {
    s.done();
  }
});

test('the command-line restore script opens an in-app bundle', { ...opts, skip: opts.skip || (!have('flock') && 'needs flock') }, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    await setUpKey({ passphrase: PASS });
    addPlans(s.dbs['rp.db'], 4);
    const b = await createBundle(s.dbs);
    const key = path.join(s.dir, 'id.txt');
    fs.writeFileSync(key, (await unwrapIdentity(PASS)), { mode: 0o600 });
    const target = path.join(s.dir, 'fresh', 'data');
    const r = spawnSync('sh', [path.join(ROOT, 'scripts', 'restore-bundle.sh'), '--identity', key, '--data-dir', target, b.path], {
      env: { ...process.env, KITCHEN_HEALTH_URL: 'http://127.0.0.1:9/health' }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /rp: 4 plans/);
    assert.ok(fs.existsSync(path.join(target, 'config', 'restore-key.age')), 'config folder restored too');
    assert.deepEqual(fs.readdirSync(target).filter((f) => /-(wal|shm)$/.test(f)), [], 'one file per database');
  } finally {
    s.done();
  }
});

test('retention in the app matches the shell script', opts, () => {
  const { prune, isoWeek } = require('../src/backup/bundle');
  assert.equal(isoWeek('20990331'), '2099-W14');
  assert.equal(isoWeek('20261228'), '2026-W53');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-prune2-'));
  try {
    const start = Date.UTC(2099, 0, 1);
    for (let h = 0; h < 24 * 90; h += 1) {
      const d = new Date(start + h * 3600e3).toISOString();
      fs.writeFileSync(path.join(dir, `kitchen-${d.slice(0, 4)}${d.slice(5, 7)}${d.slice(8, 10)}T${d.slice(11, 13)}${d.slice(14, 16)}Z.tar.age`), '');
    }
    fs.writeFileSync(path.join(dir, 'restore-key.age'), 'k');
    prune(dir);
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith('kitchen-')).sort();
    assert.equal(kept[0], 'kitchen-20990215T2300Z.tar.age', 'same oldest bundle as the shell script keeps');
    assert.ok(fs.existsSync(path.join(dir, 'restore-key.age')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- review fixes 2026-12-16 ------------------------------------------------
const PASS2 = 'a different passphrase for the kitchen';

test('changing the passphrase keeps the same key; a new key archives the old one', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { WrongPassphraseError } = require('../src/backup/ageScrypt');
    const first = await setUpKey({ passphrase: PASS });
    const id = await unwrapIdentity(PASS);
    await assert.rejects(setUpKey({ passphrase: PASS2 }), /current passphrase/);
    await assert.rejects(setUpKey({ passphrase: PASS2, currentPassphrase: 'not the current passphrase' }), WrongPassphraseError);

    const changed = await setUpKey({ passphrase: PASS2, currentPassphrase: PASS });
    assert.equal(changed.publicKey, first.publicKey, 'same key, so every older backup still opens');
    assert.equal(changed.archived, null);
    assert.equal(await unwrapIdentity(PASS2), id);
    const travelled = fs.readFileSync(path.join(process.env.KITCHEN_BACKUP_DIR, 'restore-key.age'));
    assert.equal(await unwrapIdentity(PASS2, travelled), id, 'the travelling copy is re-wrapped too');

    const rotated = await setUpKey({ passphrase: PASS, currentPassphrase: PASS2, newKey: true });
    assert.notEqual(rotated.publicKey, first.publicKey);
    assert.match(rotated.archived, /^restore-key-\d{8}T\d{6}Z\.age$/);
    for (const dir of [path.join(process.env.KITCHEN_DATA_DIR, 'config'), process.env.KITCHEN_BACKUP_DIR]) {
      assert.equal(await unwrapIdentity(PASS2, fs.readFileSync(path.join(dir, rotated.archived))), id, `old key kept in ${dir}`);
    }
  } finally {
    s.done();
  }
});

test('restoring a bundle made before a key change keeps the CURRENT key', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    const { restoreBundle } = require('../src/backup/restore');
    await setUpKey({ passphrase: PASS });
    const oldId = await unwrapIdentity(PASS);
    const b = await createBundle(s.dbs);
    const { publicKey } = await setUpKey({ passphrase: PASS2, currentPassphrase: PASS, newKey: true });
    await restoreBundle({ bundlePath: b.path, identity: oldId, dbs: s.dbs, closeDatabases: s.close });
    const config = path.join(process.env.KITCHEN_DATA_DIR, 'config');
    assert.equal(fs.readFileSync(path.join(config, 'backup-recipient.txt'), 'utf8').trim(), publicKey, 'new backups still use the new key');
    assert.notEqual(await unwrapIdentity(PASS2), oldId, 'restore-key.age is the new one');
    assert.ok(fs.readdirSync(config).some((f) => /^restore-key-\d{8}T\d{6}Z\.age$/.test(f)), 'archived key kept');
  } finally {
    s.done();
  }
});

test('a restore that fails while swapping files puts the old data back and says the databases are closed', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    const { restoreBundle } = require('../src/backup/restore');
    await setUpKey({ passphrase: PASS });
    const b = await createBundle(s.dbs);
    addPlans(s.dbs['rp.db'], 4);
    const realRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = (from, to) => {
      // fail on the first move INTO the data folder (after everything was moved aside)
      if (String(from).includes('.restore-work-') && ++calls === 2) throw new Error('disk full (simulated)');
      return realRename(from, to);
    };
    let err;
    try {
      await restoreBundle({ bundlePath: b.path, identity: await unwrapIdentity(PASS), dbs: s.dbs, closeDatabases: s.close, beforeRestore: false });
    } catch (e) { err = e; } finally { fs.renameSync = realRename; }
    assert.ok(err, 'the restore failed');
    assert.equal(err.databasesClosed, true);
    assert.match(err.message, /old data was put back/);
    const { openDb } = require('../src/db/connection');
    const rp = openDb(path.join(process.env.KITCHEN_DATA_DIR, 'rp.db'));
    assert.equal(plans(rp), 4, 'the data from before the attempt is back in place');
    rp.close();
    assert.ok(fs.existsSync(path.join(process.env.KITCHEN_DATA_DIR, 'config', 'restore-key.age')));
  } finally {
    s.done();
  }
});

test('the safety bundle waits for a running hourly backup instead of failing the restore', opts, async () => {
  const s = sandbox();
  try {
    const { setUpKey, unwrapIdentity } = require('../src/backup/keys');
    const { createBundle } = require('../src/backup/bundle');
    const { restoreBundle } = require('../src/backup/restore');
    await setUpKey({ passphrase: PASS });
    const b = await createBundle(s.dbs, { time: new Date('2026-12-16T04:07:00Z') });
    const hourly = createBundle(s.dbs); // still running when the restore starts
    await assert.rejects(createBundle(s.dbs, { prefix: 'kitchen-before-restore-' }), /already running/, 'without wait it still refuses');
    const r = await restoreBundle({ bundlePath: b.path, identity: await unwrapIdentity(PASS), dbs: s.dbs, closeDatabases: s.close });
    await hourly;
    assert.match(r.before, /^kitchen-before-restore-/);
  } finally {
    s.done();
  }
});
