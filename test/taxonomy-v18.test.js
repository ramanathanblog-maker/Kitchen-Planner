// Taxonomy v1.8 (PK 2026-12: "identify duplicates and remove") + the loader
// fixes that came with it: family Tamil names, exact seed links, merges.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { seed, loadJson } = require('../seed/load');

test('no two vegetables share a Tamil or English name/alias, and no two real dishes share a name', () => {
  const { data } = loadJson();
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z஀-௿]/g, '');
  const seen = new Map();
  for (const v of data.vegetables) {
    for (const key of [norm(v.name_ta), norm(v.name_en), ...(v.aliases || []).map(norm)].filter(Boolean)) {
      assert.ok(!seen.has(key) || seen.get(key) === v.id, `duplicate vegetable "${key}": ${seen.get(key)} and ${v.id}`);
      seen.set(key, v.id);
    }
  }
  const dishes = new Map();
  for (const cls of data.dish_classes) {
    for (const item of cls.items || []) {
      if (item.is_placeholder) continue; // "cookies type 1/2/3" await real names
      const key = norm(item.name_ta);
      assert.ok(!dishes.has(key), `duplicate dish "${item.name_ta}": ${dishes.get(key)} and ${item.id}`);
      dishes.set(key, item.id);
    }
  }
});

test('families and classes carry their Tamil names from the JSON', async () => {
  const ctx = await startServer();
  try {
    const missing = ctx.db.prepare("SELECT COUNT(*) c FROM dish_families WHERE origin = 'seed' AND (name_ta IS NULL OR name_ta = '')").get().c;
    assert.equal(missing, 0);
    assert.equal(ctx.db.prepare("SELECT name_ta FROM dish_families WHERE external_id = 'dc_002'").get().name_ta, 'குழம்பு');
  } finally {
    await ctx.close();
  }
});

test('upgrading a database that still has tomato: dish links and a taught rule move to thakkali; tomato is gone', async () => {
  const ctx = await startServer();
  try {
    const db = ctx.db;
    // Recreate the v1.7 state: a seeded "Tomato" row used by a dish, a
    // household's own dish, and a rule someone taught about it.
    const tomato = db.prepare("INSERT INTO ingredients (external_id, name_en, name_ta, category, origin) VALUES ('veg_052', 'Tomato', 'தக்காளி', 'vegetable', 'seed')").run().lastInsertRowid;
    const sadham = db.prepare("SELECT id FROM dish_items WHERE external_id = 'dish_075'").get().id;
    const thakkali = db.prepare("SELECT id FROM ingredients WHERE external_id = 'veg_075'").get().id;
    db.prepare('DELETE FROM dish_item_ingredients WHERE dish_item_id = ?').run(sadham);
    db.prepare("INSERT INTO dish_item_ingredients (dish_item_id, ingredient_id, role) VALUES (?, ?, 'primary')").run(sadham, tomato);
    const kari = db.prepare("SELECT id FROM dish_families WHERE external_id LIKE 'fam_%' AND name_en = 'Kari Family'").get().id;
    db.prepare("INSERT INTO ingredient_family_rules (ingredient_id, family_id, verdict) VALUES (?, ?, 'never')").run(tomato, kari);
    const own = db.prepare("INSERT INTO dish_items (family_id, name_en, meal_role, origin) VALUES (?, 'Tomato Kari', 'dry_side', 'user')").run(kari).lastInsertRowid;
    db.prepare("INSERT INTO dish_item_ingredients (dish_item_id, ingredient_id, role) VALUES (?, ?, 'primary')").run(own, tomato);

    const counts = seed(db);
    assert.ok(counts.merged.includes('veg_052 -> veg_075'));
    assert.equal(db.prepare("SELECT COUNT(*) c FROM ingredients WHERE external_id = 'veg_052'").get().c, 0, 'duplicate removed');
    assert.deepEqual(db.prepare('SELECT ingredient_id FROM dish_item_ingredients WHERE dish_item_id = ?').all(sadham).map((r) => r.ingredient_id), [thakkali]);
    assert.deepEqual(db.prepare('SELECT ingredient_id FROM dish_item_ingredients WHERE dish_item_id = ?').all(own).map((r) => r.ingredient_id), [thakkali], "the household's own dish follows the merge");
    assert.equal(db.prepare('SELECT verdict FROM ingredient_family_rules WHERE ingredient_id = ? AND family_id = ?').get(thakkali, kari).verdict, 'never', 'taught rule kept, now on thakkali');
  } finally {
    await ctx.close();
  }
});

const { toTamil, buildLexicon, transliterateWord } = require('../src/data/tamil');

test('automatic Tamil: known names exact, vegetable moved first, grocery words, rules for the rest', async () => {
  const ctx = await startServer();
  try {
    const lex = buildLexicon(ctx.db);
    assert.equal(toTamil('Morkuzhambu Vendaikkai', lex).name_ta, 'வெண்டைக்காய் மோர்குழம்பு');
    assert.equal(toTamil('Morkozhambu vendakkai', lex).name_ta, 'வெண்டைக்காய் மோர்குழம்பு', 'spelling drift tolerated');
    assert.equal(toTamil('Sweet Corn Thuruval', lex).name_ta, 'ஸ்வீட் கார்ன் துருவல்', 'multi-word names keep order');
    assert.equal(toTamil('Coffee Powder', lex).name_ta, 'காபி பொடி');
    assert.equal(transliterateWord('vendaikkai'), 'வெண்டைக்காய்', '-kai is காய்');
    const res = await ctx.get('/api/tamil?text=' + encodeURIComponent('Milk'), 'RP');
    assert.deepEqual(await res.json(), { name_ta: 'பால்', source: 'known' });
  } finally {
    await ctx.close();
  }
});

test('a new style typed without Tamil still gets a Tamil name, and so do the dishes the grid makes in it', async () => {
  const ctx = await startServer();
  try {
    const kozhambu = ctx.db.prepare("SELECT id FROM dish_families WHERE name_en = 'Kozhambu' AND parent_id IS NULL").get();
    const { id } = await (await ctx.post('/api/pairings/styles', { class_id: kozhambu.id, name_en: 'Poricha Kuzhambu', plain: false }, 'RP')).json();
    assert.equal(ctx.db.prepare('SELECT name_ta FROM dish_families WHERE id = ?').get(id).name_ta, 'பொரிச்ச குழம்பு');
    const avarai = ctx.db.prepare("SELECT id FROM ingredients WHERE name_en = 'Avaraikkai'").get();
    await ctx.post('/api/pairings', { family_id: id, ingredient_id: avarai.id, state: 'goes' }, 'RP');
    assert.equal(ctx.db.prepare("SELECT name_ta FROM dish_items WHERE name_en = 'Avaraikkai Poricha Kuzhambu'").get().name_ta, 'அவரைக்காய் பொரிச்ச குழம்பு');
  } finally {
    await ctx.close();
  }
});
