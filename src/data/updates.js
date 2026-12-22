// In-app updates (PK 2026-12-16: "easy updates through the UI only without
// involving CMD"). The app never touches Docker or git. It only:
//   - reads   update-status.json   that scripts/kitchen-updater.py on Predator
//     writes (what runs now, what is waiting on GitHub main, progress, history)
//   - writes  request.json  {action, target} into the shared request folder,
//     which that helper picks up within a minute and checks strictly (an update
//     may only go to the newest commit on main, a rollback only to the version
//     before).
// See docs/OPERATIONS.md "Updates from the app".
const fs = require('node:fs');
const path = require('node:path');

const ACTIONS = new Set(['update', 'rollback', 'check']);
const SHA_RE = /^[0-9a-f]{40}$/;

function requestDir() {
  return process.env.KITCHEN_UPDATE_DIR || '/app/updates';
}
function statusFile() {
  return process.env.KITCHEN_UPDATE_STATUS || '/app/backup-status/update-status.json';
}
function requestFile() {
  return path.join(requestDir(), 'request.json');
}

function readStatus() {
  try {
    const s = JSON.parse(fs.readFileSync(statusFile(), 'utf8'));
    return s && typeof s === 'object' ? s : null;
  } catch (e) {
    return null;
  }
}

function pendingRequest() {
  try {
    return JSON.parse(fs.readFileSync(requestFile(), 'utf8'));
  } catch (e) {
    return null;
  }
}

// Is the helper on Predator set up (has it ever written its status)?
function installed() {
  return readStatus() !== null && fs.existsSync(requestDir());
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function requestAction({ action, target = null, who }) {
  if (!ACTIONS.has(action)) throw fail(400, 'unknown action');
  if (!installed()) throw fail(409, 'The updater is not set up on Predator yet — see the one-time step on this page.');
  if (pendingRequest()) throw fail(409, 'Already asked — the updater picks it up within a minute.');
  const st = readStatus();
  if (st.state === 'updating' || st.state === 'rolling_back') throw fail(409, 'An update is running right now.');
  if (action !== 'check') {
    if (!SHA_RE.test(String(target))) throw fail(400, 'bad version');
    if (action === 'update') {
      if (!st.latest || st.latest.commit !== target || !(st.pending || []).length) throw fail(409, 'That is not the newest version any more — reload the page.');
      if (st.needs_manual) throw fail(409, st.manual_reason || 'This update needs PK on Predator.');
    }
    if (action === 'rollback' && (!st.previous || st.previous.commit !== target)) throw fail(409, 'There is no earlier version to go back to.');
  }
  const req = { action, target: action === 'check' ? null : target, who, requested_utc: new Date().toISOString() };
  const tmp = `${requestFile()}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(req)}\n`, { mode: 0o640 });
  fs.renameSync(tmp, requestFile());
  return req;
}

// How many changes wait that PK can install with one tap (0 when none, when
// one needs PK on Predator, or while an update runs). Used for the dot on
// the Kitchen tab and the line on Today (PK 2026-12-22 "Add update notice").
function updatesWaiting() {
  const st = readStatus();
  if (!st || st.needs_manual || st.state === 'updating' || st.state === 'rolling_back') return 0;
  return Array.isArray(st.pending) ? st.pending.length : 0;
}

// What this running process is (baked in at build time).
function running() {
  return {
    commit: process.env.GIT_COMMIT || 'unknown',
    release: process.env.RELEASE || 'unknown',
    built_at: process.env.BUILD_TIME || 'unknown',
  };
}

module.exports = { readStatus, pendingRequest, requestAction, installed, running, requestDir, statusFile, updatesWaiting };
