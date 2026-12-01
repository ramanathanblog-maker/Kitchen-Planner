// Phase 4b Amendment §2/§8 — the meal-pattern wizard's page routes (hub + drill
// levels, real navigable URLs, server-rendered) and its API mutation routes
// (choose / clear-collapsed). Reuses /api/plans' insert+knowledge_events pattern
// (src/routes/plans.js) rather than proxying through it, since the wizard needs
// server-side max-cap enforcement that the plain plans CRUD deliberately doesn't
// have (amendment §9 "stepper caps at max").
const express = require('express');
const { ApiError } = require('./errors');
const { assertRequired, assertInDomain, assertValidDate } = require('./validate');
const { logEvent } = require('./resource');
const { assertPlanEditable } = require('./planLock');
const { readEditorFromCookie } = require('./editor');
const { getSlotPattern } = require('../data/mealPatterns');
const { todayStr } = require('../data/dates');
const {
  rowSlug,
  findRowBySlug,
  candidateItemsForRole,
  groupByClassAndFamily,
  evaluateItemsForLeaf,
  deadEndItem,
  morningGravyCarryover,
  chosenForRole,
  getHubData,
  dishesClearedByCollapse,
} = require('../data/wizard');
const { picksForHub, rankRow, fillSlot, autofillTargets } = require('../data/suggestions');
const { getTodayData } = require('../data/today');
const { withImages } = require('../data/images');
const { addDays } = require('../data/dates');
const { renderWizardHub, renderWizardRole, renderWizardItems, renderKitchenPicker } = require('../views/wizard');

// Where "back"/"Done" should go: the page the household came from (Today or
// the week), carried as ?from=today|week. Anything else falls back to the week.
// "What's in the kitchen?" selection, carried as ?have=12,40,7 (ingredient
// ids). A filter for this visit only — never stored as stock.
function parseHave(raw) {
  const ids = String(raw || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return new Set(ids.slice(0, 40));
}

function backTarget(req) {
  return req.query.from === 'today' ? { href: '/', label: 'Today', key: 'today' } : { href: '/plan', label: 'Week', key: 'week' };
}

function pageRouter(db) {
  const router = express.Router();

  router.get('/:date/:slot', (req, res) => {
    const { date, slot } = req.params;
    assertValidDate(date);
    assertInDomain(slot, 'slot', 'slot');
    const hub = getHubData(db, { date, slot });
    const editor = readEditorFromCookie(req);
    const locked = date < todayStr() && editor !== 'PK';
    const have = parseHave(req.query.have);
    const picks = locked ? new Map() : picksForHub(db, { date, slot, rows: hub.rows, have });
    hub.have = [...have].map((id) => db.prepare('SELECT id, name_en, name_ta FROM ingredients WHERE id = ?').get(id)).filter(Boolean);
    hub.rows.forEach((row) => {
      row.picks = picks.get(row) || [];
      withImages(db, row.chosen, 'dish', 'dish_item_id');
    });
    hub.canAutofill = !locked && autofillTargets(db, { date, slot }).length > 0;
    hub.specialDay = getTodayData(db, date).special_day;
    res.type('html').send(renderWizardHub(hub, { locked, editor, back: backTarget(req) }));
  });

  // "What's in the kitchen?" tile picker for one meal; registered before the
  // :rowSlug route so 'kitchen' never reads as a course.
  router.get('/:date/:slot/kitchen', (req, res) => {
    const { date, slot } = req.params;
    assertValidDate(date);
    assertInDomain(slot, 'slot', 'slot');
    const ingredients = withImages(db, db.prepare('SELECT id, name_en, name_ta, category FROM ingredients ORDER BY name_en').all(), 'ingredient');
    // For the live "Show N dishes" count: which plannable dishes in this meal
    // use each ingredient as their main one.
    const pattern = getSlotPattern(db, slot);
    const dishIds = new Set();
    for (const row of pattern.rows) for (const it of candidateItemsForRole(db, { slot, role: row.role, filterClass: row.filter_class })) if (!it.is_placeholder) dishIds.add(it.id);
    const uses = {};
    for (const r of db.prepare("SELECT dish_item_id, ingredient_id FROM dish_item_ingredients WHERE role = 'primary'").all()) {
      if (!dishIds.has(r.dish_item_id)) continue;
      (uses[r.ingredient_id] ||= []).push(r.dish_item_id);
    }
    res.type('html').send(renderKitchenPicker({ date, slot, ingredients, uses, selected: [...parseHave(req.query.have)], from: req.query.from || '', editor: readEditorFromCookie(req) }));
  });

  router.get('/:date/:slot/:rowSlug', (req, res) => {
    const { date, slot, rowSlug: slug } = req.params;
    const editor = readEditorFromCookie(req);
    assertValidDate(date);
    assertInDomain(slot, 'slot', 'slot');
    const pattern = getSlotPattern(db, slot);
    const row = findRowBySlug(pattern, slug);
    if (!row) throw new ApiError(404, 'unknown row for this slot');

    const items = candidateItemsForRole(db, { slot, role: row.role, filterClass: row.filter_class });
    const groups = groupByClassAndFamily(db, items);
    // Dead-end families (<=1 item, amendment §10.3): mark so the view offers a
    // direct one-tap choose instead of a link to the item-choice level.
    for (const group of groups) {
      for (const fam of group.families) {
        fam.deadEndItemId = fam.items.length === 1 ? fam.items[0].id : null;
      }
    }
    // P2a — single-child drill collapse (generalizes the dead-end rule above): a
    // class with exactly one family (e.g. Rasam, Pachadi, Thogayal — verified
    // against seed data, not assumed) has no real "which family?" choice to make,
    // so skip that screen and render the family's item list inline on this same
    // role-level page instead of a link to the family drill level — regardless of
    // whether that one family also happens to be a dead end (1 item): a lone item
    // still gets the full leaf-item treatment (status chip, block reason, direct
    // Choose) rather than a bare annotated button. Classes with >1 family (e.g.
    // Sambar: Regular / Arachuvitta Pitlai) are unaffected — still shown as links.
    for (const group of groups) {
      if (group.families.length === 1) {
        group.inlineItems = evaluateItemsForLeaf(db, { date, slot, items: group.families[0].items });
        group.inlineFamilyName = group.families[0].name;
      }
    }
    // A full one-dish course (gravy, rasam…) is in swap mode: tapping another
    // dish replaces the chosen one (POST /choose with replace). Evaluating each
    // candidate *alongside* the current choice would flag every one of them
    // "more than one lead dish" — true of an add, false of a swap — so that
    // single composition finding is dropped here, in swap mode only.
    const chosenNow = chosenForRole(db, { date, slot, role: row.role, filterClass: row.filter_class });
    const swapMode = row.max === 1 && chosenNow.length === 1;
    const chosenIds = new Set(chosenNow.map((c) => c.dish_item_id));
    const forSwap = (list) => (swapMode ? list.filter((i) => !chosenIds.has(i.dishItemId)).map(withoutCompositionFinding) : list);
    // 2026-12 (DECISIONS revisit #2): every family's items are evaluated and
    // rendered on this one searchable page, instead of a link per family into a
    // third drill level. inlineItems above is kept for single-family classes;
    // multi-family classes get per-family `evaluated` lists.
    for (const group of groups) {
      for (const fam of group.families) {
        fam.evaluated = forSwap(group.inlineItems && group.families.length === 1
          ? group.inlineItems
          : evaluateItemsForLeaf(db, { date, slot, items: fam.items }));
      }
    }
    let carryover = null;
    if (row.offer_morning_carryover) {
      carryover = morningGravyCarryover(db, date);
    }
    const chosen = withImages(db, chosenNow, 'dish', 'dish_item_id');
    for (const g of groups) for (const fam of g.families) withImages(db, fam.evaluated, 'dish', 'dishItemId');
    if (carryover) withImages(db, carryover, 'dish');
    const locked = date < todayStr() && editor !== 'PK';
    const picks = locked || (chosen.length >= row.max && !swapMode)
      ? []
      : rankRow(db, { date, slot, row, exclude: new Set(db.prepare('SELECT dish_item_id FROM plans WHERE date = ? AND slot = ?').all(date, slot).map((r) => r.dish_item_id)), limit: 3 });
    res.type('html').send(renderWizardRole({ date, slot, row, rowSlug: slug, groups, carryover, chosen, editor, picks, locked, swapMode, from: req.query.from || '' }));
  });

  router.get('/:date/:slot/:rowSlug/:familyId', (req, res) => {
    const { date, slot, rowSlug: slug } = req.params;
    const familyId = Number(req.params.familyId);
    const editor = readEditorFromCookie(req);
    assertValidDate(date);
    assertInDomain(slot, 'slot', 'slot');
    const pattern = getSlotPattern(db, slot);
    const row = findRowBySlug(pattern, slug);
    if (!row) throw new ApiError(404, 'unknown row for this slot');
    if (!Number.isInteger(familyId)) throw new ApiError(400, 'familyId must be an integer');

    const allItems = candidateItemsForRole(db, { slot, role: row.role, filterClass: row.filter_class });
    const items = allItems.filter((i) => i.family_id === familyId);
    if (items.length === 0) throw new ApiError(404, 'no items for this family/role/slot combination');
    const evaluated = withImages(db, evaluateItemsForLeaf(db, { date, slot, items }), 'dish', 'dishItemId');
    const locked = date < todayStr() && editor !== 'PK';
    res.type('html').send(renderWizardItems({ date, slot, row, rowSlug: slug, familyId, familyName: items[0].family_name, familyNameTa: items[0].family_name_ta, items: evaluated, editor, locked }));
  });

  return router;
}

// API mutation routes, mounted under /api/wizard (behind editorMiddleware like
// the rest of /api) — choose enforces the row's `max` cap server-side; clear-
// collapsed implements the "variety rice hides & clears other rows" behavior
// (amendment §4), both driven entirely by the meal_patterns settings data, no
// hard-coded role names.
function withoutCompositionFinding(item) {
  const findings = (item.findings || []).filter((f) => f.step !== 'meal_composition');
  if (findings.length === (item.findings || []).length) return item;
  const status = findings.some((f) => f.severity === 'block') ? 'blocked'
    : findings.some((f) => f.severity === 'warn') ? 'warn'
    : item.status === 'preferred' ? 'preferred' : 'allowed';
  return { ...item, findings, status };
}

// Rows a chosen collapses_pattern dish (variety rice) hides, cleared inside the
// caller's transaction. Used by /choose itself (Audit 2026-07-18 code #10: the
// client used to sequence choose -> clear-collapsed as two calls, so a dropped
// connection between them left invisible plans feeding shopping and the engine)
// and by the legacy /clear-collapsed endpoint, kept for idempotent retries.
function clearCollapsedRows(db, editor, date, slot) {
  const pattern = getSlotPattern(db, slot);
  const collapseRow = pattern.rows.find((r) => r.collapses_pattern);
  if (!collapseRow) return [];
  const allowed = new Set(collapseRow.collapsed_allows || []);
  const hiddenRows = pattern.rows.filter((r) => r !== collapseRow && !allowed.has(r.role));
  const removed = [];
  for (const r of hiddenRows) {
    const chosen = chosenForRole(db, { date, slot, role: r.role, filterClass: r.filter_class });
    for (const c of chosen) {
      const current = db.prepare('SELECT * FROM plans WHERE id = ?').get(c.plan_id);
      db.prepare('DELETE FROM plans WHERE id = ?').run(c.plan_id);
      logEvent(db, { who: editor, tableName: 'plans', rowId: c.plan_id, oldValue: current, newValue: null, source: 'manual_edit' });
      removed.push(c.plan_id);
    }
  }
  return removed;
}

// Inserts one chosen dish into a hub row, enforcing the row's max cap, and --
// for a collapses_pattern row -- clearing the rows it hides, all in the
// caller's transaction. Shared by /choose and /fill.
function insertChoice(db, editor, { date, slot, row, dishItemId, drafted = false, replace = false }) {
  // A person choosing a dish "touches" the meal: its drafted tags clear.
  if (!drafted) db.prepare('UPDATE plans SET drafted = 0 WHERE date = ? AND slot = ? AND drafted = 1').run(date, slot);
  let chosen = chosenForRole(db, { date, slot, role: row.role, filterClass: row.filter_class });
  // Swap: a full one-dish course replaces its dish in the same transaction.
  if (replace && row.max === 1 && chosen.length === 1) {
    const current = db.prepare('SELECT * FROM plans WHERE id = ?').get(chosen[0].plan_id);
    db.prepare('DELETE FROM plans WHERE id = ?').run(current.id);
    logEvent(db, { who: editor, tableName: 'plans', rowId: current.id, oldValue: current, newValue: null, source: 'manual_edit' });
    chosen = [];
  }
  if (chosen.length >= row.max) {
    throw new ApiError(409, `row "${row.label}" is already at its max of ${row.max}`);
  }
  const nextOrdering = chosen.length === 0 ? 0 : Math.max(...chosen.map((c) => c.ordering)) + 1;
  const info = db
    .prepare('INSERT INTO plans (date, slot, dish_item_id, ordering, drafted) VALUES (?, ?, ?, ?, ?)')
    .run(date, slot, dishItemId, nextOrdering, drafted ? 1 : 0);
  const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(info.lastInsertRowid);
  logEvent(db, { who: editor, tableName: 'plans', rowId: plan.id, oldValue: null, newValue: plan, source: 'manual_edit' });
  const cleared = row.collapses_pattern ? clearCollapsedRows(db, editor, date, slot) : [];
  return { plan, cleared };
}

// Drafts every completely empty morning and noon from `from` for `days` days
// (skipping past days) and tags the new plans drafted = 1. Used by "Draft the
// week" and by the Friday auto-draft job (src/jobs/autoDraft.js).
function draftDays(db, editor, { from, days = 7 }) {
  const today = todayStr();
  return db.transaction(() => {
    const out = [];
    for (let i = 0; i < days; i += 1) {
      const date = addDays(from, i);
      if (date < today) continue;
      for (const slot of ['morning', 'noon']) {
        if (db.prepare('SELECT 1 FROM plans WHERE date = ? AND slot = ? LIMIT 1').get(date, slot)) continue;
        const filled = fillSlot(db, { date, slot }, (row, dishItemId) =>
          insertChoice(db, editor, { date, slot, row, dishItemId, drafted: true })
        );
        if (filled.length) out.push({ date, slot, dishes: filled.length });
      }
    }
    return out;
  })();
}

function apiRouter(db) {
  const router = express.Router();

  // "Looks good": accept every drafted dish in [from, to] (clears the tags).
  router.post('/accept-drafts', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['from', 'to']);
    const info = db.prepare('UPDATE plans SET drafted = 0 WHERE drafted = 1 AND date BETWEEN ? AND ?').run(body.from, body.to);
    res.status(200).json({ accepted: info.changes });
  });

  // P2c — read-only preview for the confirm sheet: which named dishes a
  // collapses_pattern choice (variety rice) would clear, so the UI can list them
  // before the destructive clear-collapsed call.
  router.get('/collapse-preview', (req, res) => {
    const { date, slot } = req.query;
    assertRequired(req.query, ['date', 'slot']);
    assertInDomain(slot, 'slot', 'slot');
    res.status(200).json({ dishes: dishesClearedByCollapse(db, { date, slot }) });
  });

  router.post('/choose', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['date', 'slot', 'rowSlug', 'dishItemId']);
    assertInDomain(body.slot, 'slot', 'slot');
    const pattern = getSlotPattern(db, body.slot);
    const row = findRowBySlug(pattern, body.rowSlug);
    if (!row) throw new ApiError(400, 'unknown rowSlug for this slot');

    const dishItemId = Number(body.dishItemId);
    if (!Number.isInteger(dishItemId)) throw new ApiError(400, 'dishItemId must be an integer');
    assertPlanEditable(req.editor, body.date);

    const created = db.transaction(() => {
      const { plan, cleared } = insertChoice(db, req.editor, { date: body.date, slot: body.slot, row, dishItemId, replace: body.replace === true });
      return { ...plan, cleared };
    })();

    res.status(201).json(created);
  });

  // "Suggest a meal": fills the slot's autofill rows (meal_patterns data) with
  // the top-ranked allowed dish each, in one transaction. Never touches a row
  // that already has a dish, never offers a blocked or placeholder dish.
  router.post('/fill', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['date', 'slot']);
    assertInDomain(body.slot, 'slot', 'slot');
    assertPlanEditable(req.editor, body.date);
    const have = parseHave(Array.isArray(body.have) ? body.have.join(',') : body.have);
    const filled = db.transaction(() =>
      fillSlot(db, { date: body.date, slot: body.slot, have }, (row, dishItemId) =>
        insertChoice(db, req.editor, { date: body.date, slot: body.slot, row, dishItemId })
      )
    )();
    res.status(200).json({ filled });
  });

  // "Draft the week": runs the same fill for every *completely empty* morning
  // and noon slot from `from` for `days` days (default 7), skipping past days.
  // Night is free-pick by design and is never drafted. A draft is ordinary
  // plans rows — change or remove any of them like a hand-picked dish.
  router.post('/fill-week', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['from']);
    const days = Math.min(Math.max(Number(body.days) || 7, 1), 14);
    const today = todayStr();
    const result = draftDays(db, req.editor, { from: body.from, days });
    res.status(200).json({ slots: result, meals: result.length });
  });

  // Variety rice (or any collapses_pattern row) chosen: clear plans in rows the
  // collapsed pattern hides, so the hub doesn't keep a now-invisible dish planned.
  router.post('/clear-collapsed', (req, res) => {
    const body = req.body || {};
    assertRequired(body, ['date', 'slot']);
    assertInDomain(body.slot, 'slot', 'slot');
    assertPlanEditable(req.editor, body.date);
    const cleared = db.transaction(() => clearCollapsedRows(db, req.editor, body.date, body.slot))();
    res.status(200).json({ cleared });
  });

  return router;
}

module.exports = { pageRouter, apiRouter, insertChoice, clearCollapsedRows, draftDays };
