// Step 7 (PK only): the dish-list editor works on both households at once, so
// it is mounted at app level (ahead of the household dispatcher) with direct
// access to every household's db.
const express = require('express');
const { ApiError } = require('./errors');
const { resolveEditor } = require('./editor');
const { current, checkTaxonomy, saveTaxonomy, restoreBuiltIn } = require('../data/dishList');
const { renderDishList } = require('../views/dishList');

function dishListPageRouter() {
  const router = express.Router();
  router.get('/', (req, res) => {
    res.type('html').send(renderDishList(current(), { editor: resolveEditor(req) }));
  });
  router.get('/download', (req, res) => {
    if (resolveEditor(req) !== 'PK') throw new ApiError(403, 'Only PK can do this.');
    const cur = current();
    res.set('Content-Disposition', `attachment; filename="taxonomy-comprehensive-v${String(cur.summary.version).replace(/[^\w.-]/g, '')}.json"`);
    res.type('application/json').send(cur.raw);
  });
  return router;
}

function dishListApiRouter(dbByHousehold) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (resolveEditor(req) !== 'PK') throw new ApiError(403, 'Only PK can do this.');
    next();
  });
  router.post('/check', (req, res) => res.json(checkTaxonomy(dbByHousehold, req.body && req.body.raw)));
  router.post('/save', (req, res) => {
    const { raw, base } = req.body || {};
    res.json(saveTaxonomy(dbByHousehold, raw, base));
  });
  router.post('/restore', (req, res) => res.json(restoreBuiltIn(dbByHousehold, (req.body || {}).base)));
  return router;
}

module.exports = { dishListPageRouter, dishListApiRouter };
