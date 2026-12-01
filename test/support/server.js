// Shared harness for test files added from 2026-12 on (older files keep their
// own copies). Boots a real HTTP server on an ephemeral port against seeded
// temp DBs and returns fetch helpers. Lives outside the *.test.js glob.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { openDb } = require('../../src/db/connection');
const { seed } = require('../../seed/load');
const { createApp } = require('../../src/app');

function tmpDbPath(tag) {
  return path.join(os.tmpdir(), `kp-${tag}-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
}
function cleanup(p) {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(p + suffix)) fs.unlinkSync(p + suffix);
  }
}

async function startServer({ households = ['rp'], opts = {} } = {}) {
  const paths = {};
  const dbs = {};
  for (const h of households) {
    paths[h] = tmpDbPath(h);
    dbs[h] = openDb(paths[h]);
    seed(dbs[h]);
  }
  const app = createApp(dbs, undefined, opts);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://localhost:${server.address().port}`;
  const as = (editor) => ({ 'X-Editor': editor, 'Content-Type': 'application/json', Cookie: `editor=${editor}` });
  return {
    db: dbs.rp,
    dbs,
    base,
    as,
    get: (url, editor = 'PK') => fetch(base + url, { headers: as(editor) }),
    post: (url, body, editor = 'PK') => fetch(base + url, { method: 'POST', headers: as(editor), body: JSON.stringify(body || {}) }),
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          for (const h of households) {
            dbs[h].close();
            cleanup(paths[h]);
          }
          resolve();
        });
      }),
  };
}

module.exports = { startServer, tmpDbPath, cleanup };
