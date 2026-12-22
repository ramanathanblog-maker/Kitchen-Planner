// One-click updates (PK 2026-12-16): scripts/kitchen-updater.py against a
// throwaway "GitHub" repo, a fake `docker compose` and a fake data folder.
// The fake compose records what it was asked to do, keeps a fake image and
// container, and writes /health into a file (KU_HEALTH_URL=file://…).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const opts = have('python3') && have('git') ? {} : { skip: 'needs python3 and git' };
const UPDATER = path.join(__dirname, '..', 'scripts', 'kitchen-updater.py');

const FAKE_COMPOSE = `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
cmd="$1"; shift
case "$cmd" in
  build)
    [ "$GIT_COMMIT" = "\${FAIL_BUILD:-none}" ] && { echo "build broke" >&2; exit 1; }
    echo "$GIT_COMMIT" > "$FAKE_STATE/image" ;;
  stop) rm -f "$FAKE_HEALTH" ;;
  up)
    img=$(cat "$FAKE_STATE/image")
    if [ "$img" = "\${FAIL_UP:-none}" ]; then
      echo "broken by the new version" > "$FAKE_DATA/rp.db"     # what a bad migration might do
      printf '{"ok":false}' > "$FAKE_HEALTH"
    else
      printf '{"ok":true,"git_commit":"%s"}' "$img" > "$FAKE_HEALTH"
    fi ;;
  run) for a; do s="$a"; done; sh -c "$(printf '%s' "$s" | sed "s#/app/data#$FAKE_DATA#g")" ;;
esac
`;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).trim();
}
function commit(repo, files, message) {
  for (const [f, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), content);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', message);
  return git(repo, 'rev-parse', 'HEAD');
}

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-updater-'));
  const origin = path.join(dir, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  const v1 = commit(origin, {
    'migrations/001_init.sql': '-- 1',
    'migrations-system/001_system.sql': '-- 1',
    'docker-compose.snippet.yml': 'kitchen-planner: {}\n',
    'CHANGELOG.md': '# Changelog\n\n## v1 — first\n\n- the start\n',
  }, 'v1');
  const homelab = path.join(dir, 'homelab');
  fs.mkdirSync(homelab);
  git(homelab, 'clone', '-q', origin, 'kitchenplanner');
  const repo = path.join(homelab, 'kitchenplanner');
  for (const d of ['req', 'status', 'state', 'data', 'bin']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'data', 'rp.db'), 'v1 data');
  fs.writeFileSync(path.join(dir, 'data', 'system.db'), 'v1 system');
  fs.writeFileSync(path.join(dir, 'state', 'image'), v1.slice(0, 7));
  fs.writeFileSync(path.join(dir, 'bin', 'compose'), FAKE_COMPOSE, { mode: 0o755 });
  const health = path.join(dir, 'state', 'health.json');
  fs.writeFileSync(health, JSON.stringify({ ok: true, git_commit: v1.slice(0, 7) }));
  const env = {
    ...process.env,
    KU_HOMELAB: homelab, KU_REPO: repo, KU_REQUEST_DIR: path.join(dir, 'req'), KU_STATUS: path.join(dir, 'status', 'update-status.json'),
    KU_HEALTH_URL: `file://${health}`, KU_COMPOSE: path.join(dir, 'bin', 'compose'), KU_HEALTH_WAIT: '2', KU_HEALTH_POLL: '0.1', KU_FETCH_EVERY: '0',
    FAKE_LOG: path.join(dir, 'state', 'log'), FAKE_STATE: path.join(dir, 'state'), FAKE_DATA: path.join(dir, 'data'), FAKE_HEALTH: health,
  };
  const run = (extra = {}) => {
    const r = spawnSync('python3', ['-I', UPDATER], { env: { ...env, ...extra }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(env.KU_STATUS, 'utf8'));
  };
  const ask = (action, target) => fs.writeFileSync(path.join(dir, 'req', 'request.json'), JSON.stringify({ action, target }));
  const log = () => (fs.existsSync(env.FAKE_LOG) ? fs.readFileSync(env.FAKE_LOG, 'utf8') : '');
  const data = (f = 'rp.db') => fs.readFileSync(path.join(dir, 'data', f), 'utf8');
  return { dir, origin, repo, v1, run, ask, log, data, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('updater: lists what is waiting on GitHub main, with the new CHANGELOG notes', opts, () => {
  const w = world();
  try {
    let st = w.run();
    assert.equal(st.current.commit, w.v1);
    assert.deepEqual(st.pending, []);
    commit(w.origin, { 'a.txt': '1' }, 'fix the shopping list');
    const v2 = commit(w.origin, { 'CHANGELOG.md': '# Changelog\n\n## 2026-12-16 — fixes\n\n- **better** shopping\n\n## v1 — first\n\n- the start\n' }, 'changelog');
    st = w.run();
    assert.equal(st.latest.commit, v2);
    assert.deepEqual(st.pending.map((p) => p.subject), ['changelog', 'fix the shopping list']);
    assert.deepEqual(st.notes.map((n) => n.heading), ['2026-12-16 — fixes'], 'only sections Predator does not have yet');
    assert.equal(st.needs_manual, false);
    assert.equal(st.state, 'idle');
    assert.equal(w.log(), '', 'looking changes nothing');
  } finally { w.done(); }
});

test('updater: one click — builds, stops, snapshots the data, starts, checks /health', opts, () => {
  const w = world();
  try {
    const v2 = commit(w.origin, { 'migrations/002_more.sql': '-- 2' }, 'new feature');
    w.run();
    w.ask('update', v2);
    const st = w.run();
    assert.equal(st.last_result.ok, true, st.message);
    assert.equal(st.current.commit, v2);
    assert.equal(git(w.repo, 'rev-parse', 'HEAD'), v2);
    assert.deepEqual(w.log().trim().split('\n').map((l) => l.split(' ')[0]), ['build', 'stop', 'run', 'up'], 'build while running, then stop → snapshot → up');
    assert.match(w.log(), /up -d --no-deps kitchen-planner/, 'only the kitchen planner, never its neighbours');
    assert.equal(st.previous.commit, w.v1);
    assert.equal(st.previous.migrations_differ, true);
    const snap = path.join(w.dir, 'data', st.previous.snapshot);
    assert.equal(fs.readFileSync(path.join(snap, 'rp.db'), 'utf8'), 'v1 data', 'data copied after the old version stopped');
    assert.ok(!fs.existsSync(path.join(w.dir, 'req', 'request.json')), 'request handled once');
    assert.deepEqual(st.pending, []);

    // go back: the update changed the database, so the data from before comes back too
    fs.writeFileSync(path.join(w.dir, 'data', 'rp.db'), 'v2 data');
    w.ask('rollback', w.v1);
    const back = w.run();
    assert.equal(back.last_result.ok, true, back.message);
    assert.equal(git(w.repo, 'rev-parse', 'HEAD'), w.v1);
    assert.equal(w.data(), 'v1 data');
    assert.equal(back.previous, null);
    assert.equal(back.pending.length, 1, 'the update is offered again');
  } finally { w.done(); }
});

test('updater: refuses anything but the newest main commit, or the version before', opts, () => {
  const w = world();
  try {
    const v2 = commit(w.origin, { 'a.txt': '1' }, 'two');
    const v3 = commit(w.origin, { 'a.txt': '2' }, 'three');
    w.run();
    for (const [action, target] of [['update', v2], ['update', 'not-a-commit'], ['rollback', w.v1], ['format-disk', v3]]) {
      w.ask(action, target);
      const st = w.run();
      assert.equal(st.state, 'failed', `${action} ${target}`);
      assert.equal(git(w.repo, 'rev-parse', 'HEAD'), w.v1);
    }
    assert.equal(w.log(), '', 'nothing was built or restarted');
  } finally { w.done(); }
});

test('updater: a failed build changes nothing; an unhealthy new version is undone with its data', opts, () => {
  const w = world();
  try {
    const v2 = commit(w.origin, { 'a.txt': '1' }, 'two');
    w.run();
    w.ask('update', v2);
    let st = w.run({ FAIL_BUILD: v2.slice(0, 7) });
    assert.equal(st.last_result.ok, false);
    assert.match(st.last_result.message, /nothing was changed/);
    assert.equal(git(w.repo, 'rev-parse', 'HEAD'), w.v1);
    assert.doesNotMatch(w.log(), /^stop/m, 'the running app was never stopped');

    w.ask('update', v2);
    st = w.run({ FAIL_UP: v2.slice(0, 7) });
    assert.equal(st.last_result.ok, false);
    assert.match(st.last_result.message, /back on the version before/);
    assert.equal(git(w.repo, 'rev-parse', 'HEAD'), w.v1);
    assert.equal(w.data(), 'v1 data', 'the data from before the update is back');
    assert.equal(fs.readFileSync(path.join(w.dir, 'state', 'image'), 'utf8').trim(), w.v1.slice(0, 7), 'old image rebuilt and running');
  } finally { w.done(); }
});

test('updater: an update that changes the compose block is not offered for one click', opts, () => {
  const w = world();
  try {
    const v2 = commit(w.origin, { 'docker-compose.snippet.yml': 'kitchen-planner: {volumes: [new]}\n' }, 'new volume');
    let st = w.run();
    assert.equal(st.needs_manual, true);
    assert.match(st.manual_reason, /compose block/);
    w.ask('update', v2);
    st = w.run();
    assert.equal(st.state, 'failed');
    assert.equal(git(w.repo, 'rev-parse', 'HEAD'), w.v1);
  } finally { w.done(); }
});

test('Updates page and API: setup card until installed; asks the updater; refuses stale targets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-updates-app-'));
  process.env.KITCHEN_UPDATE_DIR = path.join(dir, 'req');
  process.env.KITCHEN_UPDATE_STATUS = path.join(dir, 'status.json');
  const { openDb } = require('../src/db/connection');
  const { seed } = require('../seed/load');
  const { createApp } = require('../src/app');
  const db = openDb(':memory:');
  seed(db);
  const app = createApp({ rp: db, ps: db }, null, {});
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = (who) => ({ 'X-Editor': who, Cookie: `editor=${who}`, 'Content-Type': 'application/json' });
  const post = (u, body, who = 'PK') => fetch(base + u, { method: 'POST', headers: h(who), body: JSON.stringify(body || {}) });
  try {
    let page = await (await fetch(`${base}/kitchen/updates`, { headers: h('PK') })).text();
    assert.match(page, /One-time setup on Predator/);
    assert.match(page, /install-updater\.sh/);
    assert.equal((await post('/api/updates/check', {})).status, 409, 'not installed yet');

    const latest = 'b'.repeat(40);
    fs.mkdirSync(path.join(dir, 'req'));
    fs.writeFileSync(process.env.KITCHEN_UPDATE_STATUS, JSON.stringify({
      state: 'idle', checked_utc: '2026-12-16T05:00:00Z',
      current: { commit: 'a'.repeat(40), short: 'aaaaaaa', date: '2026-12-15', subject: 'old', release: 'v2026.12.15' },
      latest: { commit: latest, short: 'bbbbbbb', date: '2026-12-16', subject: 'new', release: 'main-2026.12.16-bbbbbbb' },
      pending: [{ commit: latest, short: 'bbbbbbb', date: '2026-12-16', subject: 'Fix <script>' }],
      notes: [{ heading: '2026-12-16 — fixes', text: '- **better** backups' }],
      needs_manual: false,
    }));
    page = await (await fetch(`${base}/kitchen/updates`, { headers: h('PK') })).text();
    assert.doesNotMatch(page, /One-time setup/);
    assert.match(page, /1 change waiting/);
    assert.match(page, /<strong>better<\/strong> backups/);
    assert.match(page, /Fix &lt;script&gt;/, 'escaped');
    assert.match(page, /Update now/);
    const kitchen = await (await fetch(`${base}/knowledge`, { headers: h('PK') })).text();
    assert.match(kitchen, /1 change waiting/);
    // the notice (PK 2026-12-22): a dot on the Kitchen tab, a line on Today — for PK only
    const todayPk = await (await fetch(`${base}/`, { headers: h('PK') })).text();
    assert.match(todayPk, /aria-label="update waiting"/);
    assert.match(todayPk, /Update available — 1 change\./);
    for (const u of ['/plan', '/shopping', '/knowledge']) assert.match(await (await fetch(base + u, { headers: h('PK') })).text(), /aria-label="update waiting"/, u);
    const todayRp = await (await fetch(`${base}/`, { headers: h('RP') })).text();
    assert.doesNotMatch(todayRp, /update waiting|Update available/);

    assert.equal((await post('/api/updates/start', { target: latest }, 'RP')).status, 403);
    assert.equal((await post('/api/updates/start', { target: 'c'.repeat(40) })).status, 409, 'not the newest');
    assert.equal((await post('/api/updates/rollback', { target: 'a'.repeat(40) })).status, 409, 'nothing to go back to');
    const ok = await post('/api/updates/start', { target: latest });
    assert.equal(ok.status, 202);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'req', 'request.json'), 'utf8')).target, latest);
    assert.equal((await post('/api/updates/check', {})).status, 409, 'one request at a time');
    const s = await (await fetch(`${base}/api/updates/status`, { headers: h('PK') })).json();
    assert.equal(s.pending_request.action, 'update');
    // no notice while an update runs, or when it needs PK on Predator
    const st = JSON.parse(fs.readFileSync(process.env.KITCHEN_UPDATE_STATUS, 'utf8'));
    for (const patch of [{ state: 'updating' }, { needs_manual: true, manual_reason: 'compose block' }]) {
      fs.writeFileSync(process.env.KITCHEN_UPDATE_STATUS, JSON.stringify({ ...st, ...patch }));
      assert.doesNotMatch(await (await fetch(`${base}/`, { headers: h('PK') })).text(), /update waiting|Update available/, JSON.stringify(patch));
    }
  } finally {
    await new Promise((r) => server.close(r));
    delete process.env.KITCHEN_UPDATE_DIR;
    delete process.env.KITCHEN_UPDATE_STATUS;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
