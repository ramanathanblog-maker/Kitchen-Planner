// Step 2 (2026-12): ranked picks, "Suggest a meal", drafting, and the Friday
// auto-draft job.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { rankRow, picksForHub } = require('../src/data/suggestions');
const { getSlotPattern } = require('../src/data/mealPatterns');
const { getHubData } = require('../src/data/wizard');
const { dueWeek, runAutoDraftIfDue, istParts } = require('../src/jobs/autoDraft');
const { todayStr, addDays } = require('../src/data/dates');

const FUTURE = '2099-03-02'; // a Monday

test('rankRow never offers a blocked or placeholder dish, and is stable across calls', async () => {
  const ctx = await startServer();
  try {
    const row = getSlotPattern(ctx.db, 'morning').rows.find((r) => r.role === 'main_gravy');
    const all = rankRow(ctx.db, { date: FUTURE, slot: 'morning', row, limit: 100 });
    assert.ok(all.length > 3);
    assert.ok(all.every((p) => p.status !== 'blocked'));
    const placeholders = new Set(ctx.db.prepare('SELECT id FROM dish_items WHERE is_placeholder = 1').all().map((r) => r.id));
    assert.ok(all.every((p) => !placeholders.has(p.dishItemId)));
    assert.deepEqual(rankRow(ctx.db, { date: FUTURE, slot: 'morning', row }), rankRow(ctx.db, { date: FUTURE, slot: 'morning', row }));
  } finally {
    await ctx.close();
  }
});

test('rankRow pushes a dish eaten yesterday below one never eaten', async () => {
  const ctx = await startServer();
  try {
    const row = getSlotPattern(ctx.db, 'morning').rows.find((r) => r.role === 'secondary_gravy');
    const [top] = rankRow(ctx.db, { date: FUTURE, slot: 'morning', row, limit: 1 });
    ctx.db.prepare("INSERT INTO actual_meals (date, slot, dish_item_id) VALUES (?, 'morning', ?)").run(addDays(FUTURE, -1), top.dishItemId);
    const after = rankRow(ctx.db, { date: FUTURE, slot: 'morning', row, limit: 3 }).map((p) => p.dishItemId);
    assert.notEqual(after[0], top.dishItemId, "yesterday's rasam no longer leads");
  } finally {
    await ctx.close();
  }
});

test('meal screen shows picks for the everyday courses and tucks the rest under "Add more"', async () => {
  const ctx = await startServer();
  try {
    const html = await (await ctx.get(`/plan/${FUTURE}/morning`)).text();
    assert.match(html, /Suggest a meal/);
    assert.match(html, /class="pick"/);
    assert.match(html, /Add more/);
    assert.match(html, /\+ <span>Salad<\/span>/);
    const hub = getHubData(ctx.db, { date: FUTURE, slot: 'morning' });
    const picks = picksForHub(ctx.db, { date: FUTURE, slot: 'morning', rows: hub.rows });
    for (const [row, list] of picks) if (row.autofill) assert.ok(list.length > 0, `${row.label} has picks`);
  } finally {
    await ctx.close();
  }
});

test('POST /api/wizard/fill fills exactly the autofill rows, once, with allowed dishes', async () => {
  const ctx = await startServer();
  try {
    const res = await ctx.post('/api/wizard/fill', { date: FUTURE, slot: 'morning' }, 'RP');
    assert.equal(res.status, 200);
    const { filled } = await res.json();
    assert.deepEqual(filled.map((f) => f.row), ['Gravy', 'Rasam', 'Kootu', 'Kari']);
    const again = await (await ctx.post('/api/wizard/fill', { date: FUTURE, slot: 'morning' }, 'RP')).json();
    assert.deepEqual(again.filled, [], 'filling twice adds nothing');
    const rows = ctx.db.prepare('SELECT drafted FROM plans WHERE date = ?').all(FUTURE);
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.drafted === 0), 'a person asked for it, so it is not a draft');
    assert.ok(!(await (await ctx.get(`/plan/${FUTURE}/morning`)).text()).includes('Suggest a meal'), 'nothing left to suggest');
  } finally {
    await ctx.close();
  }
});

test('draft-the-week tags dishes drafted; touching a meal or "Looks good" clears the tags', async () => {
  const ctx = await startServer();
  try {
    const res = await ctx.post('/api/wizard/fill-week', { from: FUTURE }, 'RP');
    assert.equal((await res.json()).meals, 14, 'seven mornings and seven noons; never night');
    assert.equal(ctx.db.prepare("SELECT COUNT(*) c FROM plans WHERE slot = 'night'").get().c, 0);
    assert.ok(ctx.db.prepare('SELECT COUNT(*) c FROM plans WHERE drafted = 0').get().c === 0);

    const one = ctx.db.prepare("SELECT * FROM plans WHERE date = ? AND slot = 'morning' LIMIT 1").get(FUTURE);
    assert.equal((await fetch(`${ctx.base}/api/plans/${one.id}`, { method: 'DELETE', headers: ctx.as('RP') })).status, 204);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) c FROM plans WHERE date = ? AND slot = 'morning' AND drafted = 1").get(FUTURE).c, 0, 'touched meal is no longer a draft');
    assert.ok(ctx.db.prepare("SELECT COUNT(*) c FROM plans WHERE date = ? AND slot = 'noon' AND drafted = 1").get(FUTURE).c > 0, 'untouched meals stay drafted');

    const acc = await (await ctx.post('/api/wizard/accept-drafts', { from: FUTURE, to: addDays(FUTURE, 6) }, 'RP')).json();
    assert.ok(acc.accepted > 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM plans WHERE drafted = 1').get().c, 0);
  } finally {
    await ctx.close();
  }
});

// Instants in UTC; IST = UTC + 5:30.
const at = (iso) => new Date(iso);

test('dueWeek: Friday 19:00 IST drafts next Monday–Sunday, once; earlier in the week does nothing', () => {
  const cfg = { enabled: true, weekday: 5, hour: 19 };
  assert.equal(istParts(at('2026-12-04T13:30:00Z')).isoWeekday, 5, '4 Dec 2026 is a Friday');
  assert.equal(dueWeek(cfg, null, at('2026-12-04T13:29:00Z')), null, 'Fri 18:59 IST: not yet');
  assert.equal(dueWeek(cfg, null, at('2026-12-04T13:30:00Z')), '2026-12-07', 'Fri 19:00 IST: next Monday');
  assert.equal(dueWeek(cfg, null, at('2026-12-06T04:00:00Z')), '2026-12-07', 'Sunday catch-up after downtime');
  assert.equal(dueWeek(cfg, '2026-12-07', at('2026-12-05T10:00:00Z')), null, 'already drafted');
  assert.equal(dueWeek(cfg, null, at('2026-12-02T10:00:00Z')), null, 'Wednesday: not due');
  assert.equal(dueWeek({ ...cfg, enabled: false }, null, at('2026-12-04T15:00:00Z')), null);
});

test('runAutoDraftIfDue drafts the next week tagged drafted, attributed to auto-draft, and never twice', async () => {
  const ctx = await startServer();
  try {
    // A Friday evening far enough ahead that its next week is in the future.
    const friday = at('2099-03-06T14:00:00Z');
    assert.equal(istParts(friday).isoWeekday, 5);
    const result = runAutoDraftIfDue(ctx.db, friday);
    assert.equal(result.week, '2099-03-09');
    assert.equal(result.meals, 14);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM plans WHERE drafted = 1 AND date BETWEEN ? AND ?').get('2099-03-09', '2099-03-15').c > 0, true);
    assert.ok(ctx.db.prepare("SELECT COUNT(*) c FROM knowledge_events WHERE who = 'auto-draft'").get().c > 0);
    assert.equal(runAutoDraftIfDue(ctx.db, at('2099-03-07T10:00:00Z')), null, 'Saturday re-check: already done');
  } finally {
    await ctx.close();
  }
});

test('past days stay locked on the meal screen for RP: no picks, no fill', async () => {
  const ctx = await startServer();
  try {
    const past = addDays(todayStr(), -3);
    const html = await (await ctx.get(`/plan/${past}/morning`, 'RP')).text();
    assert.match(html, /past days are locked/);
    assert.doesNotMatch(html, /class="pick"/);
    assert.equal((await ctx.post('/api/wizard/fill', { date: past, slot: 'morning' }, 'RP')).status, 403);
  } finally {
    await ctx.close();
  }
});

test('a full one-dish course is in swap mode: no "more than one lead" noise, and choosing replaces in one save', async () => {
  const ctx = await startServer();
  try {
    const [g1, g2] = ctx.db.prepare("SELECT di.id FROM dish_items di JOIN dish_families f ON f.id = di.family_id WHERE di.meal_role = 'main_gravy' AND f.slot_fit LIKE '%morning%' LIMIT 2").all();
    assert.equal((await ctx.post('/api/wizard/choose', { date: FUTURE, slot: 'morning', rowSlug: 'main_gravy', dishItemId: g1.id })).status, 201);
    const html = await (await ctx.get(`/plan/${FUTURE}/morning/main_gravy`)).text();
    assert.doesNotMatch(html, /More than one lead dish/);
    assert.match(html, /Tap another to swap it in/);
    assert.equal((await ctx.post('/api/wizard/choose', { date: FUTURE, slot: 'morning', rowSlug: 'main_gravy', dishItemId: g2.id })).status, 409, 'without replace, a full course still refuses');
    assert.equal((await ctx.post('/api/wizard/choose', { date: FUTURE, slot: 'morning', rowSlug: 'main_gravy', dishItemId: g2.id, replace: true })).status, 201);
    const now = ctx.db.prepare("SELECT dish_item_id FROM plans WHERE date = ? AND slot = 'morning'").all(FUTURE).map((r) => r.dish_item_id);
    assert.deepEqual(now, [g2.id]);
  } finally {
    await ctx.close();
  }
});
