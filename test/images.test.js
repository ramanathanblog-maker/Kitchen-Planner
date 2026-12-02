// Step 5 (2026-12): image resolver + the household's own photos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A throwaway library: this file plants and deletes images, which must never
// touch the real public/img/library (it once deleted the real carrot picture).
const LIBRARY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-library-'));
process.env.KITCHEN_IMAGE_LIBRARY_DIR = LIBRARY_DIR;
test.after(() => fs.rmSync(LIBRARY_DIR, { recursive: true, force: true }));

const { startServer } = require('./support/server');
const { withImages, reloadLibrary } = require('../src/data/images');
const { sniff } = require('../src/routes/photos');

// Smallest valid JPEG header bytes are enough for the sniffer; the browser
// never sees these.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

test('sniff trusts bytes, not the claimed type', () => {
  assert.equal(sniff(JPEG), '.jpg');
  assert.equal(sniff(Buffer.from('<svg onload=alert(1)>')), null);
});

test('resolver order: own photo → library dish → library family → main vegetable → none', async () => {
  const ctx = await startServer();
  const made = [];
  const put = (rel) => { const f = path.join(LIBRARY_DIR, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JPEG); made.push(f); };
  try {
    const kari = ctx.db.prepare("SELECT di.id, di.external_id, f.external_id AS fam FROM dish_items di JOIN dish_families f ON f.id = di.family_id WHERE di.name_en = 'Carrot Kari'").get();
    const carrot = ctx.db.prepare("SELECT external_id FROM ingredients WHERE name_en = 'Carrot'").get().external_id;
    const img = () => withImages(ctx.db, [{ id: kari.id }], 'dish')[0].image;
    reloadLibrary();
    assert.equal(img(), null, 'empty library, no photo: no image');
    put(`veg/${carrot}.webp`); reloadLibrary();
    assert.equal(img(), `/img/library/veg/${carrot}.webp`, 'falls back to the main vegetable');
    put(`family/${kari.fam}.jpg`); reloadLibrary();
    assert.equal(img(), `/img/library/family/${kari.fam}.jpg`, 'style photo beats the vegetable');
    put(`dish/${kari.external_id}.jpg`); reloadLibrary();
    assert.equal(img(), `/img/library/dish/${kari.external_id}.jpg`, 'the dish\'s own library photo beats its style');
    ctx.db.prepare("UPDATE dish_items SET photo = 'dish-1-abcdefabcdef.jpg' WHERE id = ?").run(kari.id);
    assert.equal(img(), '/photos/dish-1-abcdefabcdef.jpg', 'the household\'s own photo wins');
  } finally {
    for (const f of made) fs.rmSync(f, { force: true });
    reloadLibrary();
    await ctx.close();
  }
});

test('own photo: upload (bytes checked), served back, replace removes the old file, delete reverts', async () => {
  const ctx = await startServer();
  try {
    const dish = ctx.db.prepare("SELECT id FROM dish_items WHERE name_en = 'Rava Upma'").get();
    const up = (body, type = 'image/jpeg') => fetch(`${ctx.base}/api/photos/dish/${dish.id}`, { method: 'POST', headers: { 'X-Editor': 'RP', 'Content-Type': type }, body });
    assert.equal((await up(Buffer.from('not an image'), 'image/jpeg')).status, 400);
    const first = await (await up(JPEG)).json();
    assert.match(first.photo, /^dish-\d+-[0-9a-f]{12}\.jpg$/);
    const served = await fetch(`${ctx.base}${first.url}`, { headers: { Cookie: 'editor=RP' } });
    assert.equal(served.status, 200);
    const second = await (await up(JPEG)).json();
    const dir = require('../src/routes/photos').photoDir(ctx.db);
    assert.ok(!fs.existsSync(path.join(dir, first.photo)), 'replaced photo file is removed');
    assert.ok(fs.existsSync(path.join(dir, second.photo)));
    assert.equal((await fetch(`${ctx.base}/api/photos/dish/${dish.id}`, { method: 'DELETE', headers: { 'X-Editor': 'RP' } })).status, 204);
    assert.equal(ctx.db.prepare('SELECT photo FROM dish_items WHERE id = ?').get(dish.id).photo, null);
    assert.equal((await fetch(`${ctx.base}/photos/..%2F..%2Fetc%2Fpasswd`, { headers: { Cookie: 'editor=RP' } })).status !== 200, true, 'no path tricks');
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    await ctx.close();
  }
});
