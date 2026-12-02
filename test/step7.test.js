// Step 7 (PK only, 2026-12): Import past meals, Rules from history, and the
// dish-list editor.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

// The dish-list editor writes into the data folder: give this file its own.
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-step7-'));
process.env.KITCHEN_DATA_DIR = DATA_DIR;
test.after(() => fs.rmSync(DATA_DIR, { recursive: true, force: true }));

const { startServer } = require('./support/server');
const { parseArchive, parseDate, dishIndex, matchDish } = require('../src/data/importer');
const { addDays } = require('../src/data/dates');

test('archive parsing: long and wide shapes, Indian day-first dates, slot words, problems kept', () => {
  assert.equal(parseDate('03/11/2025'), '2025-11-03');
  assert.equal(parseDate('3-11-25'), '2025-11-03');
  assert.equal(parseDate('2025-11-03'), '2025-11-03');
  assert.equal(parseDate('3 Nov 2025'), '2025-11-03');
  assert.equal(parseDate('31/02/2025'), null);

  const long = parseArchive('Date,Meal,Dish\n03/11/2025,Lunch,"Sambar; Beans poriyal"\n,Tiffin,Adai\n04/11/2025,brunch,Idli\nhello');
  assert.deepEqual(long.meals.map((m) => [m.date, m.slot, m.text]), [
    ['2025-11-03', 'morning', 'Sambar'],
    ['2025-11-03', 'morning', 'Beans poriyal'],
    ['2025-11-03', 'noon', 'Adai'],
  ]);
  assert.equal(long.problems.length, 2, 'unknown meal word and a line with no date');

  const wide = parseArchive('Date\tLunch\tTiffin\tDinner\n03/11/2025\tRasam, Beans poriyal\tIdli\t-\n');
  assert.deepEqual(wide.meals.map((m) => [m.slot, m.text]), [['morning', 'Rasam'], ['morning', 'Beans poriyal'], ['noon', 'Idli']]);
});

test('dish matching: word order, spelling drift, everyday words, Tamil script, plain style names', async () => {
  const ctx = await startServer();
  try {
    const ix = dishIndex(ctx.db);
    const m = (t) => matchDish(ix, t);
    assert.equal(m('Vendakkai mor kuzhambu').dish.name_en, 'Morkuzhambu Vendaikkai');
    assert.equal(m('Vendakkai mor kuzhambu').how, 'close');
    assert.equal(m('Beans poriyal').dish.name_en, 'Beans Kari');
    assert.equal(m('Brinjal koottu').dish.name_en, 'Katharikkai Koottu');
    assert.equal(m('வெண்டைக்காய் மோர்குழம்பு').dish.name_en, 'Morkuzhambu Vendaikkai');
    assert.equal(m('dosai').dish.name_en, 'Plain Dosai');
    assert.equal(m('Idli').dish, null);
  } finally {
    await ctx.close();
  }
});

test('import: PK only; review page; apply with choices; nothing doubled; undo removes exactly the import', async () => {
  const ctx = await startServer();
  try {
    const raw = 'Date,Meal,Dish\n03/11/2025,Lunch,Beans poriyal; Rasam\n03/11/2025,Tiffin,Idli\n04/11/2025,Lunch,Beans poriyal\n';
    assert.equal((await ctx.post('/api/import', { raw }, 'RP')).status, 403);
    const res = await ctx.post('/api/import', { raw, source_name: 'archive.csv' });
    assert.equal(res.status, 201);
    const { id } = await res.json();

    const page = await (await ctx.get(`/kitchen/import/${id}`)).text();
    assert.match(page, /Check the dishes/);
    assert.match(page, /4 meals in 3 dish names: 1 matched, 0 look close, 2 not found/);
    assert.match(await (await ctx.get(`/kitchen/import/${id}`, 'RP')).text(), /This one is PK/);

    // Someone already logged Beans Kari for 4 Nov: left alone, counted as skipped.
    const beans = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Beans Kari'").get().id;
    const dosai = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Plain Dosai'").get().id;
    ctx.db.prepare("INSERT INTO actual_meals (date, slot, dish_item_id) VALUES ('2025-11-04', 'morning', ?)").run(beans);

    const applied = await ctx.post(`/api/import/${id}/apply`, { mapping: { idli: dosai, rasam: null } });
    assert.equal(applied.status, 200);
    assert.deepEqual(await applied.json(), { added: 2, skipped: 2 });
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM actual_meals WHERE note = ?').get(`import:${id}`).c, 2);
    assert.equal((await ctx.post(`/api/import/${id}/apply`, {})).status, 409, 'applied once only');

    const undo = await ctx.post(`/api/import/${id}/undo`, {});
    assert.deepEqual(await undo.json(), { removed: 2 });
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM actual_meals').get().c, 1, 'the hand-logged meal stays');
    assert.equal(ctx.db.prepare('SELECT status FROM imports WHERE id = ?').get(id).status, 'undone');
  } finally {
    await ctx.close();
  }
});

test('an unknown dish in the choices is refused, and nothing is written', async () => {
  const ctx = await startServer();
  try {
    const { id } = await (await ctx.post('/api/import', { raw: '2025-11-03,lunch,Idli' })).json();
    const res = await ctx.post(`/api/import/${id}/apply`, { mapping: { idli: 999999 } });
    assert.equal(res.status, 400);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM actual_meals').get().c, 0);
  } finally {
    await ctx.close();
  }
});

function seedHistory(db) {
  const leads = db.prepare('SELECT id, family_id FROM dish_items WHERE can_lead = 1 AND is_placeholder = 0 ORDER BY id').all();
  // Not Morkuzhambu: "mor kuzhambu -> adai" is already a seeded rule.
  const mor = db.prepare("SELECT id FROM dish_families WHERE name_en = 'Morkuzhambu'").get().id;
  const a = leads.find((x) => x.family_id !== mor);
  const b = leads.find((x) => x.family_id !== a.family_id && x.family_id !== mor);
  const adai = db.prepare("SELECT id, family_id FROM dish_items WHERE name_en = 'Plain Adai'").get();
  const dosai = db.prepare("SELECT id, family_id FROM dish_items WHERE name_en = 'Plain Dosai'").get();
  const rare = db.prepare("SELECT id FROM dish_items WHERE name_en = 'Beans Kari'").get();
  const ins = db.prepare('INSERT INTO actual_meals (date, slot, dish_item_id) VALUES (?, ?, ?)');
  for (let i = 0; i < 40; i += 1) {
    const d = addDays('2025-06-01', i);
    ins.run(d, 'morning', i % 2 ? b.id : a.id);
    ins.run(d, 'noon', i % 2 ? dosai.id : adai.id);
    if (i % 10 === 3) ins.run(d, 'morning', rare.id);
  }
  return { a, b, adai, rare };
}

test('rules from history: suggests, never applies on its own; add and dismiss one at a time', async () => {
  const ctx = await startServer();
  try {
    const { a, adai, rare } = seedHistory(ctx.db);
    const rulesBefore = ctx.db.prepare('SELECT COUNT(*) c FROM dish_repeat_rules').get().c;
    assert.equal((await ctx.get('/api/mining', 'RP')).status, 403);
    const { suggestions } = await (await ctx.get('/api/mining')).json();
    const pair = suggestions.find((s) => s.key === `pair:${a.family_id}:${adai.family_id}`);
    const repeat = suggestions.find((s) => s.key === `repeat:${rare.id}:10`);
    assert.ok(pair, 'morning style -> noon style pairing');
    assert.match(pair.evidence, /20 of the 20 days/);
    assert.ok(repeat, 'a dish that always came back after 10 days');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM dish_repeat_rules').get().c, rulesBefore, 'nothing applied yet');

    const page = await (await ctx.get('/kitchen/learn')).text();
    assert.match(page, /Rules from history/);
    assert.match(page, /Add rule/);

    assert.equal((await ctx.post('/api/mining/accept', { key: repeat.key })).status, 200);
    const rule = ctx.db.prepare('SELECT * FROM dish_repeat_rules WHERE dish_item_id = ?').get(rare.id);
    assert.equal(rule.min_gap_days, 10);
    assert.equal(rule.severity, 'soft');
    assert.ok(ctx.db.prepare("SELECT 1 FROM knowledge_events WHERE table_name = 'dish_repeat_rules' AND row_id = ?").get(rule.id), 'in History, undoable');

    assert.equal((await ctx.post('/api/mining/dismiss', { key: pair.key })).status, 200);
    const after = (await (await ctx.get('/api/mining')).json()).suggestions.map((s) => s.key);
    assert.ok(!after.includes(pair.key) && !after.includes(repeat.key));
    assert.equal((await ctx.post('/api/mining/accept', { key: pair.key })).status, 409, 'a dismissed one is gone');
  } finally {
    await ctx.close();
  }
});

test('rules from history needs four weeks of meals first', async () => {
  const ctx = await startServer();
  try {
    const page = await (await ctx.get('/kitchen/learn')).text();
    assert.match(page, /at least four weeks/);
  } finally {
    await ctx.close();
  }
});

test('Kitchen shows the PK rows to PK only', async () => {
  const ctx = await startServer();
  try {
    assert.match(await (await ctx.get('/knowledge')).text(), /For PK[\s\S]*Import past meals[\s\S]*Dish list/);
    assert.doesNotMatch(await (await ctx.get('/knowledge', 'RP')).text(), /For PK/);
  } finally {
    await ctx.close();
  }
});

function editedList(mutate) {
  const { loadJson } = require('../seed/load');
  const data = JSON.parse(loadJson().raw);
  mutate(data);
  return JSON.stringify(data, null, 2);
}
const findDish = (data, id) => data.dish_classes.flatMap((c) => c.items).find((d) => d.id === id);

test('dish list: check runs the real loader on copies; save is PK-only, base-checked, applies to every household; restore goes back', async () => {
  const ctx = await startServer({ households: ['rp', 'ps'] });
  try {
    const page = await (await ctx.get('/kitchen/dish-list')).text();
    assert.match(page, /Dish list/);
    assert.match(page, /As it came with the app/);
    assert.match(await (await ctx.get('/kitchen/dish-list', 'RP')).text(), /This one is PK/);
    assert.equal((await ctx.post('/api/dish-list/check', { raw: '{}' }, 'RP')).status, 403);

    const bad = await ctx.post('/api/dish-list/check', { raw: '{\n  "version": 1.9,\n  oops\n}' });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /line 3/);

    const raw = editedList((d) => { d.version = '1.9'; findDish(d, 'dish_002').name_ta = 'வெண்டை மோர்குழம்பு'; });
    const check = await (await ctx.post('/api/dish-list/check', { raw })).json();
    assert.equal(check.ok, true);
    assert.deepEqual(Object.keys(check.households).sort(), ['ps', 'rp']);
    assert.ok(check.diff.some((c) => c.change === 'changed' && c.id === 'dish_002'));
    assert.equal(ctx.dbs.rp.prepare("SELECT name_ta FROM dish_items WHERE external_id = 'dish_002'").get().name_ta, 'வெண்டைக்காய் மோர்குழம்பு', 'check changes nothing');

    assert.equal((await ctx.post('/api/dish-list/save', { raw, base: 'stale' })).status, 409);
    const saved = await ctx.post('/api/dish-list/save', { raw, base: check.baseSha256 });
    assert.equal(saved.status, 200);
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'taxonomy-comprehensive.json')));
    for (const h of ['rp', 'ps']) {
      assert.equal(ctx.dbs[h].prepare("SELECT name_ta FROM dish_items WHERE external_id = 'dish_002'").get().name_ta, 'வெண்டை மோர்குழம்பு');
    }
    assert.equal((await (await ctx.get('/health')).json()).taxonomy_version, '1.9');
    assert.match(await (await ctx.get('/kitchen/dish-list')).text(), /Your edited copy/);

    const base = (await (await ctx.post('/api/dish-list/check', { raw })).json()).baseSha256;
    assert.equal((await ctx.post('/api/dish-list/restore', { base })).status, 200);
    assert.ok(!fs.existsSync(path.join(DATA_DIR, 'taxonomy-comprehensive.json')));
    assert.equal(ctx.dbs.ps.prepare("SELECT name_ta FROM dish_items WHERE external_id = 'dish_002'").get().name_ta, 'வெண்டைக்காய் மோர்குழம்பு');
  } finally {
    await ctx.close();
  }
});

test('dish list: removing a dish that is still in a plan is caught by Check, and Save refuses', async () => {
  const ctx = await startServer();
  try {
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE external_id = 'dish_002'").get();
    ctx.db.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES ('2099-01-05', 'morning', ?)").run(dish.id);
    const raw = editedList((d) => {
      d.version = '1.9';
      for (const c of d.dish_classes) c.items = c.items.filter((it) => it.id !== 'dish_002');
    });
    const check = await (await ctx.post('/api/dish-list/check', { raw })).json();
    assert.equal(check.ok, false);
    assert.equal(check.households.rp.ok, false);
    assert.match(check.households.rp.error, /still in use/);
    assert.ok(check.diff.some((c) => c.change === 'removed' && c.id === 'dish_002'));
    assert.equal((await ctx.post('/api/dish-list/save', { raw, base: check.baseSha256 })).status, 400);
    assert.ok(ctx.db.prepare("SELECT 1 FROM dish_items WHERE external_id = 'dish_002'").get(), 'untouched');
  } finally {
    await ctx.close();
  }
});

test('dish list: shape problems are listed in plain words', async () => {
  const ctx = await startServer();
  try {
    const raw = editedList((d) => {
      d.version = '1.9';
      findDish(d, 'dish_003').ingredient_roles.primary = ['veg_999'];
    });
    const check = await (await ctx.post('/api/dish-list/check', { raw })).json();
    assert.equal(check.ok, false);
    assert.match(check.problems.join(' '), /dish_003 .* uses veg_999/);
  } finally {
    await ctx.close();
  }
});
