// Kitchen → Updates and its API (PK only). See src/data/updates.js.
const express = require('express');
const { resolveEditor } = require('./editor');
const updates = require('../data/updates');
const { renderUpdates } = require('../views/updates');

function updatesRouter() {
  const router = express.Router();
  const view = () => ({
    status: updates.readStatus(),
    running: updates.running(),
    installed: updates.installed(),
    pending_request: updates.pendingRequest(),
  });
  router.get('/kitchen/updates', (req, res) => {
    const v = view();
    res.type('html').send(renderUpdates({ editor: resolveEditor(req), status: v.status, running: v.running, installed: v.installed, pendingRequest: v.pending_request }));
  });

  const api = express.Router();
  api.use((req, res, next) => (resolveEditor(req) === 'PK' ? next() : res.status(403).json({ error: 'Only PK can do this.' })));
  api.get('/status', (req, res) => res.json(view()));
  const ask = (action) => (req, res) => {
    try {
      res.status(202).json(updates.requestAction({ action, target: (req.body || {}).target, who: 'PK' }));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  };
  api.post('/check', ask('check'));
  api.post('/start', ask('update'));
  api.post('/rollback', ask('rollback'));
  router.use('/api/updates', api);
  return router;
}

module.exports = { updatesRouter };
