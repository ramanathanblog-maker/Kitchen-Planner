// Step 3 (2026-12): Today, kids swap, shopping, "What's in the kitchen?", Week.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { renderToday, nowSlot } = require('../src/views/today');
const { getTodayDetail, slotDetail } = require('../src/data/today');
const { getShoppingData, shareText } = require('../src/data/shopping');
const { rankRow } = require('../src/data/suggestions');
const { getSlotPattern } = require('../src/data/mealPatterns');
const { todayStr, addDays } = require('../src/data/dates');

const D = '2099-03-02';
const dish = (db, where) => db.prepare(`SELECT * FROM dish_items WHERE ${where} LIMIT 1`).get();

test('nowSlot: rice meal until 1 pm, tiffin until 6:30 pm, then night', () => {
  assert.equal(nowSlot(9 * 60), 'morning');
  assert.equal(nowSlot(15 * 60), 'noon');
  assert.equal(nowSlot(18 * 60 + 29), 'noon');
  assert.equal(nowSlot(19 * 60), 'night');
});

test('Today puts the meal happening now first and marks it', async () => {
  const ctx = await startServer();
  try {
    const html = renderToday(getTodayDetail(ctx.db, D), { editor: 'RP', today: D, istMinutes: 15 * 60 });
    const order = [...html.matchAll(/data-slot="(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(order, ['noon', 'morning', 'night']);
    assert.match(html, /class="now">Now</);
  } finally {
    await ctx.close();
  }
});

test('a meal can be half-eaten: one dish swiped to eaten leaves the rest planned', async () => {
  const ctx = await startServer();
  try {
    const a = dish(ctx.db, "meal_role = 'main_gravy'");
    const b = dish(ctx.db, "meal_role = 'dry_side'");
    for (const d of [a, b]) await ctx.post('/api/plans', { date: D, slot: 'morning', dish_item_id: d.id }, 'RP');
    await ctx.post('/api/actual_meals', { date: D, slot: 'morning', dish_item_id: a.id }, 'RP');
    const detail = slotDetail(ctx.db, D, 'morning');
    assert.equal(detail.state, 'partial');
    assert.equal(detail.planned.length, 2, 'both planned dishes still shown');
  } finally {
    await ctx.close();
  }
});

test('past days: RP can still log what was eaten, but not change the plan', async () => {
  const ctx = await startServer();
  try {
    const past = addDays(todayStr(), -2);
    const d = dish(ctx.db, "meal_role = 'tiffin_main'");
    assert.equal((await ctx.post('/api/plans', { date: past, slot: 'noon', dish_item_id: d.id }, 'RP')).status, 403);
    assert.equal((await ctx.post('/api/actual_meals', { date: past, slot: 'noon', dish_item_id: d.id }, 'RP')).status, 201);
    const html = await (await ctx.get(`/?date=${past}`, 'RP')).text();
    assert.match(html, /Past days are locked for plans/);
  } finally {
    await ctx.close();
  }
});

test('kids swap: options skip planned/blocked dishes; one save logs the plan + the swap and remembers the skip', async () => {
  const ctx = await startServer();
  try {
    const upma = dish(ctx.db, "name_en = 'Rava Upma'");
    const chutney = dish(ctx.db, "name_en = 'Thengai Chutney'");
    for (const d of [upma, chutney]) await ctx.post('/api/plans', { date: D, slot: 'noon', dish_item_id: d.id }, 'RP');
    const opts = await (await ctx.get(`/api/kids/options?date=${D}&slot=noon`, 'RP')).json();
    assert.equal(opts.top.length, 5);
    assert.ok(opts.top.filter((o) => o.isSnack).length <= 1, 'leads with quick tiffins, at most one snack');
    assert.ok(opts.top.every((o) => o.dishItemId !== upma.id && o.reason));
    assert.deepEqual(opts.instead.map((d) => d.name_en), ['Rava Upma']);
    const pick = opts.top[0];
    const res = await (await ctx.post('/api/kids/swap', { date: D, slot: 'noon', dish_item_id: pick.dishItemId }, 'RP')).json();
    assert.equal(res.logged, 3, 'upma + chutney (adults) + the kids\' dish');
    assert.deepEqual(res.skipped, [upma.id]);
    const eaten = ctx.db.prepare("SELECT dish_item_id FROM actual_meals WHERE date = ? AND slot = 'noon'").all(D).map((r) => r.dish_item_id).sort();
    assert.deepEqual(eaten, [upma.id, chutney.id, pick.dishItemId].sort());
  } finally {
    await ctx.close();
  }
});

test('a remembered kids skip pushes that tiffin down at noon; unticked "remember" does not', async () => {
  const ctx = await startServer();
  try {
    const row = getSlotPattern(ctx.db, 'noon').rows.find((r) => r.role === 'tiffin_main');
    const later = addDays(D, 1);
    const position = (id) => rankRow(ctx.db, { date: later, slot: 'noon', row, limit: 200 }).findIndex((p) => p.dishItemId === id);
    const target = rankRow(ctx.db, { date: later, slot: 'noon', row, limit: 1 })[0];
    const other = dish(ctx.db, `meal_role = 'tiffin_main' AND id != ${target.dishItemId}`);
    assert.equal(position(target.dishItemId), 0);
    for (let i = 0; i < 3; i += 1) {
      ctx.db.prepare("INSERT INTO kids_swaps (date, slot, skipped_dish_item_id, swapped_dish_item_id, remember) VALUES (?, 'noon', ?, ?, 0)").run(addDays(D, -i - 1), target.dishItemId, other.id);
    }
    // Not remembered: no skip penalty on the target. The kids' swap-in still
    // counts (they did choose it), so only that dish may pass it.
    const p = position(target.dishItemId);
    assert.ok(p === 0 || (p === 1 && position(other.id) === 0), 'not remembered: no penalty on the skipped dish');
    ctx.db.prepare('UPDATE kids_swaps SET remember = 1').run();
    assert.ok(position(target.dishItemId) > 3, 'remembered skips push it down');
    assert.ok(position(other.id) < position(target.dishItemId), "the kids' swap-in now ranks above it");
  } finally {
    await ctx.close();
  }
});

test('"What\'s in the kitchen?": picks favour dishes using what you have', async () => {
  const ctx = await startServer();
  try {
    const row = getSlotPattern(ctx.db, 'morning').rows.find((r) => r.role === 'dry_side');
    const vazhaipoo = ctx.db.prepare("SELECT id FROM ingredients WHERE name_en = 'Vazhaipoo'").get().id;
    const picks = rankRow(ctx.db, { date: D, slot: 'morning', row, limit: 1, have: new Set([vazhaipoo]) });
    assert.match(picks[0].name_en, /Vazhaipoo/);
    assert.equal(picks[0].usesHave, true);
    const page = await (await ctx.get(`/plan/${D}/morning/kitchen`, 'RP')).text();
    assert.match(page, /What’s in the kitchen\?/);
    const hub = await (await ctx.get(`/plan/${D}/morning?have=${vazhaipoo}`, 'RP')).text();
    assert.match(hub, /Using what you have/);
  } finally {
    await ctx.close();
  }
});

test('shopping: tomorrow and the rest of the week never overlap; ticks are shared and lapse after 7 days', async () => {
  const ctx = await startServer();
  try {
    const today = todayStr();
    const kari = dish(ctx.db, "name_en = 'Carrot Kari'");
    const beans = dish(ctx.db, "name_en = 'Beans Kari'");
    await ctx.post('/api/plans', { date: addDays(today, 1), slot: 'morning', dish_item_id: kari.id }, 'RP');
    await ctx.post('/api/plans', { date: addDays(today, 3), slot: 'morning', dish_item_id: beans.id }, 'RP');
    const names = (data) => data.aisles.flatMap((a) => a.items.map((e) => e.name_en));
    const tom = getShoppingData(ctx.db, { today, view: 'tomorrow' });
    const week = getShoppingData(ctx.db, { today, view: 'week' });
    assert.ok(names(tom).includes('Carrot') && !names(tom).includes('Beans'));
    assert.ok(names(week).includes('Beans') && !names(week).includes('Carrot'));
    const carrot = ctx.db.prepare("SELECT id FROM ingredients WHERE name_en = 'Carrot'").get().id;
    assert.equal((await ctx.post('/api/shopping/ticks', { ingredient_id: carrot, ticked: true }, 'PK')).status, 200);
    assert.equal(getShoppingData(ctx.db, { today, view: 'tomorrow' }).aisles[0].items.find((e) => e.id === carrot).ticked, true, 'a tick by anyone shows for everyone');
    ctx.db.prepare("UPDATE shopping_ticks SET ticked_at = datetime('now', '-8 days')").run();
    assert.equal(getShoppingData(ctx.db, { today, view: 'tomorrow' }).aisles[0].items.find((e) => e.id === carrot).ticked, false, 'lapsed after 7 days');
  } finally {
    await ctx.close();
  }
});

test('shopping: hand-added items get Tamil automatically, show who/when, and share text lists only what is left', async () => {
  const ctx = await startServer();
  try {
    const item = await (await ctx.post('/api/shopping/items', { name_en: 'Coffee powder' }, 'RP')).json();
    assert.equal(item.name_ta, 'காபி பொடி');
    assert.equal(item.added_by, 'RP');
    await ctx.post('/api/shopping/items', { name_en: 'Milk' }, 'RP');
    await ctx.post(`/api/shopping/items/${item.id}/done`, { done: true }, 'PK');
    const data = getShoppingData(ctx.db, { today: todayStr(), view: 'tomorrow' });
    const text = shareText(data, { title: 'Shopping for tomorrow' });
    assert.match(text, /பால் \(Milk\)/);
    assert.doesNotMatch(text, /Coffee powder/, 'got it, so not in the share');
    assert.equal((await ctx.post('/api/shopping/items', { name_en: '   ' }, 'RP')).status, 400);
  } finally {
    await ctx.close();
  }
});

test('Week: drafted dishes show the banner; "Looks good" clears it; ?start moves the week', async () => {
  const ctx = await startServer();
  try {
    const start = addDays(todayStr(), 7);
    await ctx.post('/api/wizard/fill-week', { from: start }, 'RP');
    const html = await (await ctx.get(`/plan?start=${start}`, 'RP')).text();
    assert.match(html, /Drafted for you/);
    assert.match(html, /class="drafted"/);
    await ctx.post('/api/wizard/accept-drafts', { from: start, to: addDays(start, 6) }, 'RP');
    assert.doesNotMatch(await (await ctx.get(`/plan?start=${start}`, 'RP')).text(), /Drafted for you/);
  } finally {
    await ctx.close();
  }
});
