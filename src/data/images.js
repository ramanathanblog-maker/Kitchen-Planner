// Images for dishes and ingredients (step 5, PK 2026-12). One resolver, used
// by every screen, so a picture shows up everywhere at once:
//
//   dish:       own photo → library/dish/<dish id> → own style photo →
//               library/family/<style id> → library/family/<class id> →
//               its main vegetable's picture → (none: Tamil-initial tile)
//   ingredient: own photo → library/veg/<ingredient id> → (none)
//
// "Library" = files bundled in public/img/library/, named by the taxonomy's
// stable external ids (so they work in every household and survive reseeds):
// watercolour vegetable illustrations in veg/, stock photos in dish/ and
// family/ (credits in public/img/library/CREDITS.md). "Own photo" = a file the
// household took, in data/photos/<household>/, served at /photos/<file>.
const fs = require('node:fs');
const path = require('node:path');

const LIBRARY_DIR = path.join(__dirname, '..', '..', 'public', 'img', 'library');
// Tests point this at an empty temp folder so they never write into (or
// delete from) the real bundled library. Production never sets it.
function libraryDir() {
  return process.env.KITCHEN_IMAGE_LIBRARY_DIR || LIBRARY_DIR;
}
const EXTENSIONS = ['.webp', '.jpg', '.jpeg', '.png'];

let library = null;
function loadLibrary() {
  const map = new Map();
  for (const kind of ['veg', 'dish', 'family']) {
    const dir = path.join(libraryDir(), kind);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      const ext = path.extname(file).toLowerCase();
      if (!EXTENSIONS.includes(ext)) continue;
      const key = `${kind}/${path.basename(file, ext)}`;
      if (!map.has(key)) map.set(key, `/img/library/${kind}/${file}`);
    }
  }
  return map;
}
function libraryUrl(kind, externalId) {
  if (!externalId) return null;
  if (!library) library = loadLibrary();
  return library.get(`${kind}/${externalId}`) || null;
}
// Tests and the image importer call this after adding files.
function reloadLibrary() {
  library = loadLibrary();
}

function photoUrl(file) {
  return file ? `/photos/${encodeURIComponent(file)}` : null;
}

function ingredientImageMap(db, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const rows = db.prepare(`SELECT id, external_id, photo FROM ingredients WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  for (const r of rows) out.set(r.id, photoUrl(r.photo) || libraryUrl('veg', r.external_id));
  return out;
}

function familyChain(db, familyId, cache) {
  if (cache.has(familyId)) return cache.get(familyId);
  const chain = [];
  let row = db.prepare('SELECT id, external_id, photo, parent_id FROM dish_families WHERE id = ?').get(familyId);
  while (row) {
    chain.push(row);
    row = row.parent_id != null ? db.prepare('SELECT id, external_id, photo, parent_id FROM dish_families WHERE id = ?').get(row.parent_id) : null;
  }
  cache.set(familyId, chain);
  return chain;
}

function dishImageMap(db, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const rows = db.prepare(`SELECT id, external_id, photo, family_id FROM dish_items WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const chains = new Map();
  const primaryOf = new Map();
  for (const r of db
    .prepare(`SELECT dish_item_id, ingredient_id FROM dish_item_ingredients WHERE role = 'primary' AND dish_item_id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids)) {
    if (!primaryOf.has(r.dish_item_id)) primaryOf.set(r.dish_item_id, r.ingredient_id);
  }
  const vegImages = ingredientImageMap(db, [...new Set(primaryOf.values())]);
  for (const r of rows) {
    let url = photoUrl(r.photo) || libraryUrl('dish', r.external_id);
    if (!url) {
      for (const fam of familyChain(db, r.family_id, chains)) {
        url = photoUrl(fam.photo) || libraryUrl('family', fam.external_id);
        if (url) break;
      }
    }
    if (!url && primaryOf.has(r.id)) url = vegImages.get(primaryOf.get(r.id)) || null;
    out.set(r.id, url);
  }
  return out;
}

// Sets row.image on each row (in place) and returns the rows. `idKey` names the
// field holding the dish/ingredient id on these rows.
function withImages(db, rows, kind, idKey = 'id') {
  const list = (rows || []).filter(Boolean);
  const ids = [...new Set(list.map((r) => r[idKey]).filter((v) => Number.isInteger(v)))];
  const map = kind === 'ingredient' ? ingredientImageMap(db, ids) : dishImageMap(db, ids);
  for (const r of list) r.image = map.get(r[idKey]) || null;
  return rows;
}

module.exports = { withImages, libraryUrl, reloadLibrary, photoUrl, LIBRARY_DIR };
