// "Kids want something else" API (PK 2026-12). Logging what was actually
// eaten is allowed for any date (only *plans* are past-locked), same as
// actual_meals elsewhere.
const express = require('express');
const { assertRequired, assertInDomain } = require('./validate');
const { swapOptions, recordSwap } = require('../data/kids');

function kidsRouter(db) {
  const router = express.Router();
  router.get('/options', (req, res) => {
    assertRequired(req.query, ['date', 'slot']);
    assertInDomain(req.query.slot, 'slot', 'slot');
    res.json(swapOptions(db, { date: req.query.date, slot: req.query.slot }));
  });
  router.post('/swap', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['date', 'slot', 'dish_item_id']);
    assertInDomain(body.slot, 'slot', 'slot');
    res.json(recordSwap(db, req.editor, { date: body.date, slot: body.slot, dishItemId: Number(body.dish_item_id), remember: body.remember !== false }));
  });
  return router;
}

module.exports = { kidsRouter };
