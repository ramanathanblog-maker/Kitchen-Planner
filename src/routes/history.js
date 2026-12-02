// Step 7 (PK only): Import past meals + Rules from history, per household
// (PK switches household as usual). Pages render a "this one is PK's" note for
// anyone else; the API refuses with 403.
const express = require('express');
const { ApiError } = require('./errors');
const { readEditorFromCookie } = require('./editor');
const { createDraft, reviewImport, applyImport, undoImport, listImports } = require('../data/importer');
const { getSuggestions, acceptSuggestion, dismissSuggestion } = require('../data/mining');
const { renderImportStart, renderImportReview, renderLearn } = require('../views/history');

function requirePk(req) {
  if (req.editor !== 'PK') throw new ApiError(403, 'Only PK can do this.');
}

function importId(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(400, 'import id must be a number');
  return id;
}

function pageRouter(db) {
  const router = express.Router();
  router.get('/import', (req, res) => {
    const editor = readEditorFromCookie(req);
    res.type('html').send(renderImportStart({ imports: editor === 'PK' ? listImports(db) : [] }, { editor }));
  });
  router.get('/import/:id', (req, res) => {
    const editor = readEditorFromCookie(req);
    if (editor !== 'PK') return res.type('html').send(renderImportReview(null, { editor }));
    res.type('html').send(renderImportReview(reviewImport(db, importId(req)), { editor }));
  });
  router.get('/learn', (req, res) => {
    const editor = readEditorFromCookie(req);
    const data = editor === 'PK' ? getSuggestions(db) : { stats: {}, enough: false, suggestions: [] };
    res.type('html').send(renderLearn(data, { editor }));
  });
  return router;
}

function importApiRouter(db) {
  const router = express.Router();
  router.use((req, res, next) => { requirePk(req); next(); });
  router.post('/', (req, res) => {
    const raw = req.body && req.body.raw;
    if (typeof raw !== 'string') throw new ApiError(400, 'raw (the pasted text) is required');
    res.status(201).json(createDraft(db, req.editor, { raw, sourceName: req.body.source_name }));
  });
  router.get('/:id', (req, res) => res.json(reviewImport(db, importId(req))));
  router.post('/:id/apply', (req, res) => {
    const mapping = (req.body && req.body.mapping) || {};
    if (typeof mapping !== 'object' || Array.isArray(mapping)) throw new ApiError(400, 'mapping must be an object');
    res.json(applyImport(db, req.editor, importId(req), mapping));
  });
  router.post('/:id/undo', (req, res) => res.json(undoImport(db, req.editor, importId(req))));
  return router;
}

function miningApiRouter(db) {
  const router = express.Router();
  router.use((req, res, next) => { requirePk(req); next(); });
  router.get('/', (req, res) => res.json(getSuggestions(db)));
  router.post('/accept', (req, res) => res.json(acceptSuggestion(db, req.editor, String((req.body && req.body.key) || ''))));
  router.post('/dismiss', (req, res) => res.json(dismissSuggestion(db, req.editor, req.body && req.body.key)));
  return router;
}

module.exports = { pageRouter, importApiRouter, miningApiRouter };
