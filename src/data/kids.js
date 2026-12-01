// "Kids want something else" (PK 2026-12: "Sometimes kids don't eat afternoon
// tiffin menu and demand a new one"). Household-level signal only — no people
// model (that stays v2): a swap is recorded per meal, and with "remember"
// ticked (PK: ticked by default) the skipped dish is noted so it ranks lower
// for that meal next time, while the kids' swap-ins rank higher.
const { candidateItemsForRole, evaluateItemsForLeaf } = require('./wizard');
const { addDays } = require('./dates');
const { hash01 } = require('./suggestions');
const { logEvent } = require('../routes/resource');
const { ApiError } = require('../routes/errors');

const LOOKBACK_DAYS = 90;
const SWAP_ROLES = ['tiffin_main', 'snack'];

function kidsSignal(db, date) {
  const since = addDays(date, -LOOKBACK_DAYS);
  const skipped = new Map(
    db.prepare('SELECT skipped_dish_item_id id, COUNT(*) n FROM kids_swaps WHERE remember = 1 AND skipped_dish_item_id IS NOT NULL AND date >= ? GROUP BY 1').all(since).map((r) => [r.id, r.n])
  );
  const swappedIn = new Map(
    db.prepare('SELECT swapped_dish_item_id id, COUNT(*) n FROM kids_swaps WHERE date >= ? GROUP BY 1').all(since).map((r) => [r.id, r.n])
  );
  return { skipped, swappedIn };
}

function daysSinceEaten(db, dishId, date) {
  const row = db.prepare('SELECT MAX(date) d FROM actual_meals WHERE dish_item_id = ? AND date < ?').get(dishId, date);
  if (!row || !row.d) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${row.d}T00:00:00Z`)) / 86400000);
}

function slotDishes(db, date, slot) {
  const planned = db.prepare('SELECT dish_item_id FROM plans WHERE date = ? AND slot = ?').all(date, slot).map((r) => r.dish_item_id);
  const eaten = db.prepare('SELECT dish_item_id FROM actual_meals WHERE date = ? AND slot = ?').all(date, slot).map((r) => r.dish_item_id);
  return new Set([...planned, ...eaten]);
}

// Ranked quick options for right now, each with a reason drawn only from data
// the app holds, plus the full list for searching.
function swapOptions(db, { date, slot }) {
  const signal = kidsSignal(db, date);
  const exclude = slotDishes(db, date, slot);
  const items = [];
  for (const role of SWAP_ROLES) {
    for (const it of candidateItemsForRole(db, { slot, role })) if (!it.is_placeholder && !exclude.has(it.id)) items.push({ ...it, role });
  }
  const evaluated = evaluateItemsForLeaf(db, { date, slot, items });
  const meta = new Map(items.map((i) => [i.id, i]));
  const options = evaluated
    .filter((e) => e.status !== 'blocked')
    .map((e) => {
      const m = meta.get(e.dishItemId);
      const ins = signal.swappedIn.get(e.dishItemId) || 0;
      const skips = signal.skipped.get(e.dishItemId) || 0;
      const since = daysSinceEaten(db, e.dishItemId, date);
      let reason;
      if (ins > 0) reason = `Their usual — swapped in ${ins} time${ins === 1 ? '' : 's'} lately`;
      else if (m.role === 'snack') reason = 'Snack — no cooking';
      else if (since === null) reason = 'Not had recently';
      else reason = `Not had in ${since} day${since === 1 ? '' : 's'}`;
      const score = ins * 1.5 - skips * 1.5 + Math.min(since === null ? 20 : since, 30) / 10
        + (e.status === 'warn' ? -2 : 0) + hash01(`${date}|kids|${e.dishItemId}`);
      return { dishItemId: e.dishItemId, name_en: e.dishName, name_ta: m.name_ta, reason, score, skippedBefore: skips, isSnack: m.role === 'snack' };
    })
    .sort((a, b) => b.score - a.score);
  const planned = db
    .prepare(
      `SELECT di.id, di.name_en, di.name_ta, di.meal_role FROM plans p JOIN dish_items di ON di.id = p.dish_item_id
       WHERE p.date = ? AND p.slot = ? ORDER BY p.ordering`
    )
    .all(date, slot);
  // Lead with quick tiffins; at most one snack, unless the kids actually keep
  // choosing snacks (their swap-ins then rank them up on their own).
  const top = [];
  let snacks = 0;
  for (const o of options) {
    if (top.length === 5) break;
    if (o.isSnack && snacks >= 1 && !(signal.swappedIn.get(o.dishItemId) > 0)) continue;
    if (o.isSnack) snacks += 1;
    top.push(o);
  }
  return { top, all: options, instead: planned.filter((p) => SWAP_ROLES.includes(p.meal_role)) };
}

function logActual(db, editor, { date, slot, dishItemId, ordering = 0 }) {
  const existing = db.prepare('SELECT * FROM actual_meals WHERE date = ? AND slot = ? AND dish_item_id = ?').get(date, slot, dishItemId);
  if (existing) return existing;
  const info = db.prepare('INSERT INTO actual_meals (date, slot, dish_item_id, ordering) VALUES (?, ?, ?, ?)').run(date, slot, dishItemId, ordering);
  const row = db.prepare('SELECT * FROM actual_meals WHERE id = ?').get(info.lastInsertRowid);
  logEvent(db, { who: editor, tableName: 'actual_meals', rowId: row.id, oldValue: null, newValue: row, source: 'manual_edit' });
  return row;
}

// One save: the planned dishes are logged as eaten (the adults ate them), the
// kids' dish is logged too, and the swap (+ what was skipped) is recorded.
function recordSwap(db, editor, { date, slot, dishItemId, remember = true }) {
  if (!db.prepare('SELECT 1 FROM dish_items WHERE id = ?').get(dishItemId)) throw new ApiError(404, 'unknown dish');
  return db.transaction(() => {
    const planned = db
      .prepare('SELECT p.*, di.meal_role FROM plans p JOIN dish_items di ON di.id = p.dish_item_id WHERE p.date = ? AND p.slot = ? ORDER BY p.ordering')
      .all(date, slot);
    planned.forEach((p, idx) => logActual(db, editor, { date, slot, dishItemId: p.dish_item_id, ordering: idx }));
    logActual(db, editor, { date, slot, dishItemId, ordering: planned.length });
    const skipped = planned.filter((p) => SWAP_ROLES.includes(p.meal_role) && p.dish_item_id !== dishItemId);
    const rows = skipped.length ? skipped.map((p) => p.dish_item_id) : [null];
    for (const skippedId of rows) {
      db.prepare('INSERT INTO kids_swaps (date, slot, skipped_dish_item_id, swapped_dish_item_id, remember, who) VALUES (?, ?, ?, ?, ?, ?)')
        .run(date, slot, skippedId, dishItemId, remember ? 1 : 0, editor);
    }
    return { logged: planned.length + 1, skipped: remember ? skipped.map((p) => p.dish_item_id) : [] };
  })();
}

module.exports = { swapOptions, recordSwap, kidsSignal, SWAP_ROLES };
