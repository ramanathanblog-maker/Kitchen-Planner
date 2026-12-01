// "What goes with what" — page routes (/kitchen/pairs…) and the API that sets
// a pairing or adds a dish style. Writes go through the same household
// routing/authorization as every other write (RP/PS edit their own household,
// PK either), and every change lands in knowledge_events (History + undo).
const express = require('express');
const { assertRequired } = require('./validate');
const { ApiError } = require('./errors');
const { readEditorFromCookie } = require('./editor');
const { stylesByClass, gridForStyle, gridForIngredient, setPairing, createStyle, styleName } = require('../data/pairings');
const { withImages } = require('../data/images');
const { renderPairsIndex, renderStyleGrid, renderIngredientPairs } = require('../views/pairings');

function safeBack(raw, fallback) {
  // Only same-site paths, never an absolute URL (no open redirect).
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : fallback;
}

function pageRouter(db) {
  const router = express.Router();
  router.get('/', (req, res) => {
    const ingredients = withImages(db, db.prepare('SELECT id, name_en, name_ta, category FROM ingredients ORDER BY name_en').all(), 'ingredient');
    res.type('html').send(renderPairsIndex({ classes: stylesByClass(db), ingredients, editor: readEditorFromCookie(req), tab: req.query.tab === 'veg' ? 'veg' : 'dish' }));
  });
  router.get('/style/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new ApiError(400, 'style id must be a number');
    if (db.prepare('SELECT 1 FROM dish_families WHERE parent_id = ?').get(id)) throw new ApiError(400, 'pick a specific style, not a whole class');
    res.type('html').send(renderStyleGrid({ ...gridForStyle(db, id), editor: readEditorFromCookie(req), back: safeBack(req.query.back, '/kitchen/pairs') }));
  });
  router.get('/veg/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new ApiError(400, 'ingredient id must be a number');
    res.type('html').send(renderIngredientPairs({ ...gridForIngredient(db, id), editor: readEditorFromCookie(req), back: safeBack(req.query.back, '/kitchen/pairs?tab=veg') }));
  });
  return router;
}

function apiRouter(db) {
  const router = express.Router();
  router.post('/', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['family_id', 'ingredient_id', 'state']);
    const result = setPairing(db, req.editor, { familyId: Number(body.family_id), ingredientId: Number(body.ingredient_id), target: body.state });
    res.status(200).json(result);
  });
  router.post('/styles', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['class_id', 'name_en']);
    const family = createStyle(db, req.editor, { classId: Number(body.class_id), name_en: body.name_en, name_ta: body.name_ta, plain: !!body.plain });
    res.status(201).json({ id: family.id, name: styleName(family) });
  });
  return router;
}

module.exports = { pageRouter, apiRouter };
