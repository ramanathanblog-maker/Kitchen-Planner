// Step 6 (2026-12): Kitchen index, sections, kids "forget", pick-editor safety.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');

test('Kitchen index reads in plain language and deep-links sections with ?tab=', async () => {
  const ctx = await startServer();
  try {
    const html = await (await ctx.get('/knowledge', 'RP')).text();
    for (const t of ['What goes with what', 'Things we avoid', 'How often dishes repeat', 'What kids skip', 'Special days', 'Recent changes', 'Needs your input']) {
      assert.ok(html.includes(t), t);
    }
    assert.match(html, /Murungakkai<\/strong> in Kari/);
    const tab = await (await ctx.get('/knowledge?tab=repeat', 'RP')).text();
    assert.match(tab, /&quot;tab&quot;:&quot;repeat&quot;/);
    assert.match((await (await ctx.get('/knowledge?tab=../../x', 'RP')).text()), /&quot;tab&quot;:&quot;&quot;/, 'unknown tab falls back to the index');
  } finally {
    await ctx.close();
  }
});

test('What kids skip: remembered skips listed; Forget stops the ranking penalty but keeps the record', async () => {
  const ctx = await startServer();
  try {
    const upma = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Rava Upma'").get().id;
    const dosai = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Ghee Dosai'").get().id;
    ctx.db.prepare("INSERT INTO kids_swaps (date, slot, skipped_dish_item_id, swapped_dish_item_id, remember) VALUES ('2099-03-01', 'noon', ?, ?, 1)").run(upma, dosai);
    assert.match(await (await ctx.get('/knowledge?tab=kids', 'RP')).text(), /skipped 1 time/);
    const res = await (await ctx.post('/api/kids/forget', { dish_item_id: upma }, 'RP')).json();
    assert.equal(res.forgotten, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM kids_swaps').get().c, 1, 'the swap record stays');
    assert.doesNotMatch(await (await ctx.get('/knowledge?tab=kids', 'RP')).text(), /skipped 1 time/);
  } finally {
    await ctx.close();
  }
});

test('pick-editor only follows same-site ?next= paths', async () => {
  const ctx = await startServer();
  try {
    const html = await (await fetch(`${ctx.base}/pick-editor?next=//evil.example`)).text();
    assert.match(html, /next\.charAt\(0\) === '\/' && next\.charAt\(1\) !== '\/'/);
  } finally {
    await ctx.close();
  }
});
