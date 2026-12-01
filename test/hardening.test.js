// 2026-12 hardening pass: date validation, teach upsert, migration 010 cleanup.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { isValidDate } = require('../src/routes/validate');

test('isValidDate accepts real ISO dates only', () => {
  assert.ok(isValidDate('2026-12-01'));
  assert.ok(isValidDate('2028-02-29'));
  for (const bad of ['', '18-07-2026', '2026-02-30', '2026-7-1', null, 20261201, '2026-12-01T00:00']) {
    assert.ok(!isValidDate(bad), `${JSON.stringify(bad)} must be rejected`);
  }
});

test('malformed dates are rejected with 400 on body, query, and path-segment routes', async () => {
  const ctx = await startServer();
  try {
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE meal_role = 'main_gravy' LIMIT 1").get();
    const type = ctx.db.prepare('SELECT id FROM special_day_types LIMIT 1').get()
      || { id: ctx.db.prepare("INSERT INTO special_day_types (name) VALUES ('T')").run().lastInsertRowid };
    assert.equal((await ctx.post('/api/plans', { date: '01-12-2099', slot: 'morning', dish_item_id: dish.id })).status, 400);
    assert.equal((await ctx.post('/api/actual_meals', { date: '', slot: 'morning', dish_item_id: dish.id })).status, 400);
    assert.equal((await ctx.post('/api/special_day_dates', { date: '', special_day_type_id: type.id })).status, 400);
    assert.equal((await ctx.get('/api/shopping?from=tomorrow&to=2099-01-07')).status, 400);
    assert.equal((await ctx.post('/api/plans/2099-13-01/serve')).status, 400);
    assert.equal((await ctx.get('/plan/not-a-date/morning')).status, 400);
    assert.equal((await ctx.post('/api/plans', { date: '2099-12-01', slot: 'morning', dish_item_id: dish.id })).status, 201);
  } finally {
    await ctx.close();
  }
});

test('teach upserts: teaching the same dish cooldown twice keeps one rule with the newest values', async () => {
  const ctx = await startServer();
  try {
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE meal_role = 'dry_side' LIMIT 1").get();
    const before = ctx.db.prepare('SELECT COUNT(*) c FROM dish_repeat_rules').get().c;
    const first = await ctx.post('/api/teach', { table: 'dish_repeat_rules', dish_item_id: dish.id, min_gap_days: 90, severity: 'soft' }, 'RP');
    assert.equal(first.status, 200);
    const second = await ctx.post('/api/teach', { table: 'dish_repeat_rules', dish_item_id: dish.id, min_gap_days: 30, severity: 'soft' }, 'RP');
    assert.equal(second.status, 200);
    const rows = ctx.db.prepare('SELECT * FROM dish_repeat_rules WHERE dish_item_id = ?').all(dish.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].min_gap_days, 30);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM dish_repeat_rules').get().c, before + 1);
    // The second teach logs an update (old + new), so History can undo just it.
    const ev = ctx.db.prepare('SELECT * FROM knowledge_events WHERE id = ?').get((await second.json()).knowledge_events_id);
    assert.ok(ev.old_value && ev.new_value);
  } finally {
    await ctx.close();
  }
});

test('teach upserts ingredient-family rules on (ingredient, family)', async () => {
  const ctx = await startServer();
  try {
    const seeded = ctx.db.prepare('SELECT * FROM ingredient_family_rules LIMIT 1').get();
    const res = await ctx.post('/api/teach', { table: 'ingredient_family_rules', ingredient_id: seeded.ingredient_id, family_id: seeded.family_id, verdict: 'avoid' });
    assert.equal(res.status, 200);
    const rows = ctx.db.prepare('SELECT * FROM ingredient_family_rules WHERE ingredient_id = ? AND family_id = ?').all(seeded.ingredient_id, seeded.family_id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].verdict, 'avoid');
    assert.equal(rows[0].id, seeded.id);
  } finally {
    await ctx.close();
  }
});

test('unique indexes back the upsert: a raw duplicate rule insert fails', async () => {
  const ctx = await startServer();
  try {
    const seeded = ctx.db.prepare('SELECT * FROM ingredient_family_rules LIMIT 1').get();
    assert.throws(() =>
      ctx.db.prepare("INSERT INTO ingredient_family_rules (ingredient_id, family_id, verdict) VALUES (?, ?, 'avoid')").run(seeded.ingredient_id, seeded.family_id)
    , /UNIQUE/);
  } finally {
    await ctx.close();
  }
});

test('undo of a rule update moves version forward, so a stale client gets 409 instead of silently overwriting', async () => {
  const ctx = await startServer();
  try {
    const rule = ctx.db.prepare('SELECT * FROM ingredient_family_rules LIMIT 1').get();
    const put = await fetch(`${ctx.base}/api/rules/ingredient_family/${rule.id}`, {
      method: 'PUT', headers: ctx.as('PK'), body: JSON.stringify({ version: rule.version, verdict: 'avoid' }),
    });
    assert.equal(put.status, 200);
    const ev = ctx.db.prepare("SELECT id FROM knowledge_events WHERE table_name = 'ingredient_family_rules' AND row_id = ? ORDER BY id DESC").get(rule.id);
    assert.equal((await ctx.post(`/api/knowledge_events/${ev.id}/undo`)).status, 200);
    const after = ctx.db.prepare('SELECT * FROM ingredient_family_rules WHERE id = ?').get(rule.id);
    assert.equal(after.verdict, rule.verdict, 'value restored');
    assert.equal(after.version, rule.version + 2, 'version moves forward, never rewinds');
    const stale = await fetch(`${ctx.base}/api/rules/ingredient_family/${rule.id}`, {
      method: 'PUT', headers: ctx.as('PK'), body: JSON.stringify({ version: rule.version + 1, verdict: 'never' }),
    });
    assert.equal(stale.status, 409);
  } finally {
    await ctx.close();
  }
});
