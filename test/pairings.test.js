// "What goes with what" (PK 2026-12): set vegetable ↔ dish-style pairings a
// tap at a time; "goes" makes a plannable dish, "never" blocks it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { candidateItemsForRole, evaluateItemsForLeaf } = require('../src/data/wizard');
const { stateOf, namingPattern } = require('../src/data/pairings');

function ids(db) {
  const veg = db.prepare("SELECT * FROM ingredients WHERE name_en = 'Vendaikkai'").get();
  const porichakootu = db.prepare("SELECT * FROM dish_families WHERE name_en = 'Porichakootu'").get();
  const kari = db.prepare("SELECT * FROM dish_families WHERE name_en = 'Kari Family'").get();
  return { veg, porichakootu, kari };
}
const set = (ctx, family, ingredient, state, who = 'RP') => ctx.post('/api/pairings', { family_id: family.id, ingredient_id: ingredient.id, state }, who);

test('naming follows the style: "Morkuzhambu Vendaikkai" vs "Vendaikkai Vathakozhambu"', async () => {
  const ctx = await startServer();
  try {
    const mor = ctx.db.prepare("SELECT * FROM dish_families WHERE name_en = 'Morkuzhambu'").get();
    const vatha = ctx.db.prepare("SELECT * FROM dish_families WHERE name_en = 'Vathakozhambu'").get();
    assert.deepEqual(namingPattern(ctx.db, mor, 'en'), { pos: 'before', rest: 'Morkuzhambu' });
    assert.deepEqual(namingPattern(ctx.db, vatha, 'en'), { pos: 'after', rest: 'Vathakozhambu' });
  } finally {
    await ctx.close();
  }
});

test('"goes" creates a plannable dish named in the style\'s own pattern, with Tamil, role and slot from its siblings', async () => {
  const ctx = await startServer();
  try {
    const { veg, kari } = ids(ctx.db);
    assert.equal(stateOf(ctx.db, kari.id, veg.id).state, 'unset');
    const res = await set(ctx, kari, veg, 'goes');
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.state, 'goes');
    assert.equal(out.dishName, 'Vendaikkai Kari');
    const dish = ctx.db.prepare('SELECT * FROM dish_items WHERE name_en = ?').get('Vendaikkai Kari');
    assert.equal(dish.origin, 'user', 'a reseed never touches it');
    assert.equal(dish.meal_role, 'dry_side');
    assert.equal(dish.name_ta, 'வெண்டைக்காய் கறி');
    const candidates = candidateItemsForRole(ctx.db, { slot: 'morning', role: 'dry_side' });
    assert.ok(candidates.some((c) => c.id === dish.id), 'it shows up in the Kari course straight away');
  } finally {
    await ctx.close();
  }
});

test('"never" writes the rule, the engine blocks the dish, and an unused grid-made dish is removed; "unset" clears it', async () => {
  const ctx = await startServer();
  try {
    const { veg, kari } = ids(ctx.db);
    await set(ctx, kari, veg, 'goes');
    const dishId = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Vendaikkai Kari'").get().id;
    assert.equal((await (await set(ctx, kari, veg, 'never')).json()).state, 'never');
    assert.equal(ctx.db.prepare('SELECT verdict FROM ingredient_family_rules WHERE ingredient_id = ? AND family_id = ?').get(veg.id, kari.id).verdict, 'never');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM dish_items WHERE id = ?').get(dishId).c, 0, 'unused dish made by the grid goes away');
    assert.equal((await (await set(ctx, kari, veg, 'unset')).json()).state, 'unset');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM ingredient_family_rules WHERE ingredient_id = ? AND family_id = ?').get(veg.id, kari.id).c, 0);
  } finally {
    await ctx.close();
  }
});

test('"never" on a seeded dish keeps the dish but the engine blocks it with the reason', async () => {
  const ctx = await startServer();
  try {
    const veg = ctx.db.prepare("SELECT * FROM ingredients WHERE name_en = 'Vendaikkai'").get();
    const mor = ctx.db.prepare("SELECT * FROM dish_families WHERE name_en = 'Morkuzhambu'").get();
    assert.equal(stateOf(ctx.db, mor.id, veg.id).state, 'goes', 'seeded Morkuzhambu Vendaikkai');
    await set(ctx, mor, veg, 'never');
    const dish = ctx.db.prepare("SELECT * FROM dish_items WHERE name_en = 'Morkuzhambu Vendaikkai'").get();
    assert.ok(dish, 'seeded dish stays');
    const [evald] = evaluateItemsForLeaf(ctx.db, { date: '2099-03-02', slot: 'morning', items: [{ ...dish, family_name: mor.name_en }] });
    assert.equal(evald.status, 'blocked');
    assert.equal((await (await set(ctx, mor, veg, 'unset')).json()).state, 'goes', 'clearing the rule shows the listed dish again');
  } finally {
    await ctx.close();
  }
});

test('a grid-made dish that has been planned is kept when set to "never" (rule blocks it instead)', async () => {
  const ctx = await startServer();
  try {
    const { veg, kari } = ids(ctx.db);
    await set(ctx, kari, veg, 'goes');
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Vendaikkai Kari'").get();
    assert.equal((await ctx.post('/api/plans', { date: '2099-03-02', slot: 'morning', dish_item_id: dish.id }, 'RP')).status, 201);
    await set(ctx, kari, veg, 'never');
    assert.ok(ctx.db.prepare('SELECT 1 FROM dish_items WHERE id = ?').get(dish.id), 'planned dish is not deleted out from under the plan');
  } finally {
    await ctx.close();
  }
});

test('a new style ("Poricha Kuzhambu") under Kozhambu, with a plain dish, is plannable and takes vegetables', async () => {
  const ctx = await startServer();
  try {
    const kozhambu = ctx.db.prepare("SELECT * FROM dish_families WHERE name_en = 'Kozhambu' AND parent_id IS NULL").get();
    const res = await ctx.post('/api/pairings/styles', { class_id: kozhambu.id, name_en: 'Poricha Kuzhambu', name_ta: 'பொரிச்ச குழம்பு', plain: true }, 'RP');
    assert.equal(res.status, 201);
    const { id } = await res.json();
    assert.equal((await ctx.post('/api/pairings/styles', { class_id: kozhambu.id, name_en: 'poricha kuzhambu' }, 'RP')).status, 409, 'no duplicates');
    const gravies = candidateItemsForRole(ctx.db, { slot: 'morning', role: 'main_gravy' });
    assert.ok(gravies.some((g) => g.name_en === 'Poricha Kuzhambu'), 'plain dish is plannable as a gravy');
    const style = { id };
    const veg = ctx.db.prepare("SELECT * FROM ingredients WHERE name_en = 'Vendaikkai'").get();
    assert.equal((await (await set(ctx, style, veg, 'never', 'RP')).json()).state, 'never', "PK's example: no vendaikkai in poricha kuzhambu");
    const avarai = ctx.db.prepare("SELECT * FROM ingredients WHERE name_en = 'Avaraikkai'").get();
    const out = await (await set(ctx, style, avarai, 'goes', 'RP')).json();
    assert.equal(out.dishName, 'Avaraikkai Poricha Kuzhambu');
  } finally {
    await ctx.close();
  }
});

test('History can undo a grid-added dish (removes the dish and its vegetable link together)', async () => {
  const ctx = await startServer();
  try {
    const { veg, kari } = ids(ctx.db);
    await set(ctx, kari, veg, 'goes');
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Vendaikkai Kari'").get();
    const ev = ctx.db.prepare("SELECT id FROM knowledge_events WHERE table_name = 'dish_items' AND row_id = ?").get(dish.id);
    assert.equal((await ctx.post(`/api/knowledge_events/${ev.id}/undo`, {}, 'RP')).status, 200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM dish_items WHERE id = ?').get(dish.id).c, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM dish_item_ingredients WHERE dish_item_id = ?').get(dish.id).c, 0);
  } finally {
    await ctx.close();
  }
});

test('pages render: index, a style grid, a vegetable list; whole classes are refused', async () => {
  const ctx = await startServer();
  try {
    const { veg, porichakootu } = ids(ctx.db);
    assert.match(await (await ctx.get('/kitchen/pairs', 'RP')).text(), /What goes with what/);
    const grid = await (await ctx.get(`/kitchen/pairs/style/${porichakootu.id}`, 'RP')).text();
    assert.match(grid, /Which vegetables go in it/);
    assert.match(grid, /data-state="(goes|never|unset)"/);
    assert.match(await (await ctx.get(`/kitchen/pairs/veg/${veg.id}`, 'RP')).text(), /Where does it go/);
    const cls = ctx.db.prepare("SELECT id FROM dish_families WHERE name_en = 'Kozhambu' AND parent_id IS NULL").get();
    assert.equal((await ctx.get(`/kitchen/pairs/style/${cls.id}`, 'RP')).status, 400);
    assert.equal((await ctx.get('/kitchen/pairs/style/1?back=//evil.example', 'RP')).status !== 302, true);
  } finally {
    await ctx.close();
  }
});

test('RP cannot change PS\'s household pairings', async () => {
  const ctx = await startServer({ households: ['rp', 'ps'] });
  try {
    const { veg, kari } = ids(ctx.dbs.ps);
    const res = await fetch(`${ctx.base}/api/pairings`, {
      method: 'POST',
      headers: { ...ctx.as('RP'), 'X-Household': 'ps' },
      body: JSON.stringify({ family_id: kari.id, ingredient_id: veg.id, state: 'goes' }),
    });
    assert.equal(res.status, 403);
  } finally {
    await ctx.close();
  }
});
