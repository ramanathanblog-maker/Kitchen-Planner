// Shopping list (step 3, PK design review 2026-12). Derived from planned
// meals, never a stock ledger:
//   - each ingredient once, with what it's for ("Carrot Kari, Oothappam · Wed")
//   - grouped into aisles by ingredient category
//   - shared "got it" ticks that count for 7 days (PK), then lapse
//   - things added by hand (milk, curd…), with who and when, Tamil filled in
//   - an honest footnote for planned dishes that have no ingredient list
const { addDays, formatDateHuman } = require('./dates');
const { suggestTamil } = require('./tamil');
const { ApiError } = require('../routes/errors');
const { withImages } = require('./images');

const TICK_DAYS = 7;
const AISLES = [
  { key: 'veg', label: 'Vegetables & greens', match: ['vegetable', 'greens'] },
  { key: 'dal', label: 'Dal & pulses', match: ['dal', 'pulse', 'pulse_nut', 'nut', 'grain'] },
  { key: 'dairy', label: 'Dairy', match: ['dairy', 'protein'] },
  { key: 'fruit', label: 'Fruit', match: ['fruit'] },
  { key: 'spice', label: 'Spices & aromatics', match: ['spice', 'aromatic'] },
  { key: 'other', label: 'Everything else', match: null },
];

function aisleFor(category) {
  return AISLES.find((a) => a.match && a.match.includes(category)) || AISLES[AISLES.length - 1];
}

// SQLite datetime() strings are UTC "YYYY-MM-DD HH:MM:SS".
function tickCutoff(now = new Date()) {
  return new Date(now.getTime() - TICK_DAYS * 86400000).toISOString().replace('T', ' ').slice(0, 19);
}

function weekdayShort(date) {
  return formatDateHuman(date).split(' ')[0];
}

// Ingredients needed for plans in [from, to], each with the dishes/days it's for.
function neededIngredients(db, from, to) {
  const rows = db
    .prepare(
      `SELECT i.id, i.name_en, i.name_ta, i.category, di.name_en AS dish_en, p.date
       FROM plans p
       JOIN dish_item_ingredients dii ON dii.dish_item_id = p.dish_item_id
       JOIN ingredients i ON i.id = dii.ingredient_id
       JOIN dish_items di ON di.id = p.dish_item_id
       WHERE p.date >= ? AND p.date <= ?
       ORDER BY p.date, i.name_en`
    )
    .all(from, to);
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, { id: r.id, name_en: r.name_en, name_ta: r.name_ta, category: r.category, dishes: [], days: [] });
    const e = byId.get(r.id);
    if (!e.dishes.includes(r.dish_en)) e.dishes.push(r.dish_en);
    const wd = weekdayShort(r.date);
    if (!e.days.includes(wd)) e.days.push(wd);
  }
  return [...byId.values()];
}

function dishesWithoutIngredients(db, from, to) {
  return db
    .prepare(
      `SELECT DISTINCT di.name_en, p.date FROM plans p JOIN dish_items di ON di.id = p.dish_item_id
       WHERE p.date >= ? AND p.date <= ? AND di.is_placeholder = 0
         AND NOT EXISTS (SELECT 1 FROM dish_item_ingredients x WHERE x.dish_item_id = di.id)
       ORDER BY p.date`
    )
    .all(from, to)
    .map((r) => `${r.name_en} (${weekdayShort(r.date)})`);
}

function forText(e) {
  const dishes = e.dishes.length > 2 ? `${e.dishes.length} dishes` : e.dishes.join(', ');
  return `for ${dishes} · ${e.days.join(', ')}`;
}

// Page data. `view`: 'tomorrow' (just tomorrow) or 'week' (the rest of the
// week, tomorrow+1 … today+7) — two lists that never repeat each other.
function getShoppingData(db, { today, view = 'tomorrow', now = new Date() }) {
  const tomorrow = addDays(today, 1);
  const range = view === 'week' ? { from: addDays(today, 2), to: addDays(today, 7) } : { from: tomorrow, to: tomorrow };
  const cutoff = tickCutoff(now);
  const ticks = new Map(
    db.prepare('SELECT ingredient_id, ticked_by, ticked_at FROM shopping_ticks WHERE ticked_at >= ?').all(cutoff).map((t) => [t.ingredient_id, t])
  );
  const needed = withImages(db, neededIngredients(db, range.from, range.to).map((e) => ({ ...e, for: forText(e), ticked: ticks.has(e.id) })), 'ingredient');
  const aisles = AISLES.map((a) => ({ ...a, items: needed.filter((e) => aisleFor(e.category) === a) })).filter((a) => a.items.length);
  const manual = db
    .prepare('SELECT * FROM shopping_items WHERE done_at IS NULL OR done_at >= ? ORDER BY done_at IS NOT NULL, added_at DESC')
    .all(cutoff);
  const toBuy = needed.filter((e) => !e.ticked).length + manual.filter((m) => !m.done_at).length;
  const inBag = needed.length + manual.length - toBuy;
  return { view, range, aisles, manual, toBuy, inBag, missingIngredients: dishesWithoutIngredients(db, range.from, range.to) };
}

function setTick(db, editor, { ingredientId, ticked }) {
  if (!db.prepare('SELECT 1 FROM ingredients WHERE id = ?').get(ingredientId)) throw new ApiError(404, 'unknown ingredient');
  if (ticked) {
    db.prepare(
      `INSERT INTO shopping_ticks (ingredient_id, ticked_by, ticked_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(ingredient_id) DO UPDATE SET ticked_by = excluded.ticked_by, ticked_at = excluded.ticked_at`
    ).run(ingredientId, editor);
  } else {
    db.prepare('DELETE FROM shopping_ticks WHERE ingredient_id = ?').run(ingredientId);
  }
  return { ingredient_id: ingredientId, ticked: !!ticked };
}

function addItem(db, editor, { name_en: nameEn, name_ta: nameTa }) {
  const name = String(nameEn || '').trim().slice(0, 80);
  if (!name) throw new ApiError(400, 'type what to buy');
  const ta = String(nameTa || '').trim() || suggestTamil(db, name).name_ta || null;
  const info = db.prepare('INSERT INTO shopping_items (name_en, name_ta, added_by) VALUES (?, ?, ?)').run(name, ta, editor);
  return db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(info.lastInsertRowid);
}

function setItemDone(db, editor, { id, done }) {
  const item = db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(id);
  if (!item) throw new ApiError(404, 'not_found');
  if (done) db.prepare("UPDATE shopping_items SET done_at = datetime('now'), done_by = ? WHERE id = ?").run(editor, id);
  else db.prepare('UPDATE shopping_items SET done_at = NULL, done_by = NULL WHERE id = ?').run(id);
  return db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(id);
}

function removeItem(db, id) {
  db.prepare('DELETE FROM shopping_items WHERE id = ?').run(id);
}

// Plain text for the phone's share sheet (WhatsApp etc.): what's still to buy.
function shareText(data, { title }) {
  const lines = [title];
  for (const a of data.aisles) {
    const left = a.items.filter((e) => !e.ticked);
    if (!left.length) continue;
    lines.push('', a.label);
    for (const e of left) lines.push(`• ${e.name_ta ? `${e.name_ta} (${e.name_en})` : e.name_en}`);
  }
  const manualLeft = data.manual.filter((m) => !m.done_at);
  if (manualLeft.length) {
    lines.push('', 'Also');
    for (const m of manualLeft) lines.push(`• ${m.name_ta ? `${m.name_ta} (${m.name_en})` : m.name_en}`);
  }
  return lines.join('\n');
}

module.exports = { getShoppingData, setTick, addItem, setItemDone, removeItem, shareText, neededIngredients, TICK_DAYS, AISLES };
