// Step 4 (2026-12): Home Assistant feed + wall display / HA card.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { todayStr, addDays } = require('../src/data/dates');

test('GET /api/display/ha: no identity needed, HA-sized state, meals in Tamil + English, tomorrow\'s list minus ticks plus hand-added', async () => {
  const ctx = await startServer();
  try {
    const today = todayStr();
    const upma = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Rava Upma'").get();
    const kari = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Carrot Kari'").get();
    ctx.db.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES (?, 'noon', ?)").run(today, upma.id);
    ctx.db.prepare("INSERT INTO plans (date, slot, dish_item_id) VALUES (?, 'morning', ?)").run(addDays(today, 1), kari.id);
    ctx.db.prepare("INSERT INTO shopping_items (name_en, name_ta, added_by) VALUES ('Milk', 'பால்', 'RP')").run();
    const carrot = ctx.db.prepare("SELECT id FROM ingredients WHERE name_en = 'Carrot'").get().id;

    let res = await fetch(`${ctx.base}/api/display/ha`); // no X-Editor, no cookie
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    let feed = await res.json();
    assert.ok(feed.state.length <= 255);
    assert.match(feed.state, /^(Morning|Noon|Night): /);
    assert.ok(['morning', 'noon', 'night'].includes(feed.now_slot));
    assert.deepEqual(feed.noon.dishes[0], { en: 'Rava Upma', ta: 'ரவா உப்புமா', eaten: false, planned: true });
    assert.equal(feed.noon.state, 'planned');
    assert.ok(feed.shopping_tomorrow.items.some((i) => i.en === 'Carrot'));
    assert.ok(feed.shopping_tomorrow.items.some((i) => i.en === 'Milk' && i.ta === 'பால்'));

    ctx.db.prepare("INSERT INTO shopping_ticks (ingredient_id, ticked_by) VALUES (?, 'PS')").run(carrot);
    feed = await (await fetch(`${ctx.base}/api/display/ha`)).json();
    assert.ok(!feed.shopping_tomorrow.items.some((i) => i.en === 'Carrot'), 'ticked "got it" items are left out');
  } finally {
    await ctx.close();
  }
});

test('wall display: four columns incl. "Buy for tomorrow"; compact HA card variant and ?theme override', async () => {
  const ctx = await startServer();
  try {
    const full = await (await fetch(`${ctx.base}/display`)).text();
    assert.match(full, /Today’s menu/);
    assert.match(full, /Buy for tomorrow/);
    assert.equal((full.match(/class="card card--(morning|noon|night) kiosk-meal"/g) || []).length, 3);
    const card = await (await fetch(`${ctx.base}/display?compact=1&theme=dark`)).text();
    assert.match(card, /kiosk-wrap--compact/);
    assert.doesNotMatch(card, /Today’s menu/, 'compact card drops the big title');
    assert.match(card, /get\('theme'\)/, '?theme= overrides the stored kiosk theme');
  } finally {
    await ctx.close();
  }
});
