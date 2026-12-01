// One-tap planning (2026-12 revisit #2): ranked picks per hub row, and the
// "Suggest a meal" fill. Data layer only — composes the engine's own
// buildContext + evaluate (via evaluateItemsForLeaf) and never edits
// /src/engine/*. The engine decides what is allowed; this file only orders the
// allowed options so the household sees good ones first.
//
// Score (higher is better), all inputs explainable to a non-developer:
//   status     preferred 4 · allowed 3 · "not ideal" (warn) 0.5 · blocked = never offered
//   distance   days to the nearest other time this dish was eaten or is planned
//              (either direction, capped at 60, /15) — spreads dishes out
//   familiar   log(1 + times eaten in the last year) * 0.6 — the household's own
//              repertoire (incl. an imported archive) floats up
//   jitter     a stable 0..1 hash of (date, slot, dish) so ties vary day to day
//              but don't shuffle on every reload
//   have       +2.5 when the dish's main vegetable is one you said is in the
//              kitchen today ("What's in the kitchen?", a filter, not stock)
//   reuse      +0.6 when its main vegetable is already on this week's plan
//              (fewer different vegetables to buy; the engine's 3-day gap for a
//              vegetable still applies, so this never means back-to-back)
//   kids       at noon: +0.8 per recent kids' swap-in, −1.0 per remembered skip
// Placeholder taxonomy rows (cookies 1-3, bento) are never offered as picks.
const { candidateItemsForRole, evaluateItemsForLeaf, chosenForRole } = require('./wizard');
const { getSlotPattern } = require('./mealPatterns');
const { addDays } = require('./dates');

const STATUS_WEIGHT = { preferred: 4, allowed: 3, warn: 0.5 };
const NEVER_SEEN_DISTANCE = 45;

function hash01(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

function dayDiff(a, b) {
  return Math.abs(Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000));
}

// One pass over history around `date`: nearest occurrence (eaten or planned,
// excluding this very slot) and a one-year eaten count, per dish.
function historyAround(db, { date, slot }) {
  const near = new Map();
  const note = (id, d) => {
    const dist = dayDiff(d, date);
    if (!near.has(id) || near.get(id) > dist) near.set(id, dist);
  };
  const lo = addDays(date, -60);
  const hi = addDays(date, 60);
  for (const r of db
    .prepare('SELECT dish_item_id, date FROM actual_meals WHERE date BETWEEN ? AND ? AND NOT (date = ? AND slot = ?)')
    .all(lo, hi, date, slot)) note(r.dish_item_id, r.date);
  for (const r of db
    .prepare('SELECT dish_item_id, date FROM plans WHERE date BETWEEN ? AND ? AND NOT (date = ? AND slot = ?)')
    .all(lo, hi, date, slot)) note(r.dish_item_id, r.date);
  const counts = new Map(
    db
      .prepare('SELECT dish_item_id, COUNT(*) n FROM actual_meals WHERE date BETWEEN ? AND ? GROUP BY dish_item_id')
      .all(addDays(date, -365), date)
      .map((r) => [r.dish_item_id, r.n])
  );
  // Main vegetable(s) per dish, and the vegetables already on this week's plan.
  const primary = new Map();
  for (const r of db.prepare("SELECT dish_item_id, ingredient_id FROM dish_item_ingredients WHERE role = 'primary'").all()) {
    if (!primary.has(r.dish_item_id)) primary.set(r.dish_item_id, []);
    primary.get(r.dish_item_id).push(r.ingredient_id);
  }
  const weekVeg = new Set(
    db
      .prepare(
        `SELECT DISTINCT dii.ingredient_id FROM plans p JOIN dish_item_ingredients dii ON dii.dish_item_id = p.dish_item_id
         WHERE p.date BETWEEN ? AND ? AND NOT (p.date = ? AND p.slot = ?)`
      )
      .all(addDays(date, -6), addDays(date, 6), date, slot)
      .map((r) => r.ingredient_id)
  );
  // Lazy require: kids.js uses hash01 from this file.
  const kids = slot === 'noon' ? require('./kids').kidsSignal(db, date) : null;
  return { near, counts, primary, weekVeg, kids, have: new Set() };
}

function scoreOf(item, { date, slot, history }) {
  const status = STATUS_WEIGHT[item.status];
  if (status === undefined) return null;
  const dist = history.near.has(item.dishItemId) ? history.near.get(item.dishItemId) : NEVER_SEEN_DISTANCE;
  const familiar = Math.log1p(history.counts.get(item.dishItemId) || 0) * 0.6;
  const veg = (history.primary && history.primary.get(item.dishItemId)) || [];
  const have = history.have && veg.some((v) => history.have.has(v)) ? 2.5 : 0;
  const reuse = history.weekVeg && veg.some((v) => history.weekVeg.has(v)) ? 0.6 : 0;
  const kids = history.kids
    ? 0.8 * (history.kids.swappedIn.get(item.dishItemId) || 0) - 1.0 * (history.kids.skipped.get(item.dishItemId) || 0)
    : 0;
  return status + Math.min(dist, 60) / 15 + familiar + have + reuse + kids + hash01(`${date}|${slot}|${item.dishItemId}`);
}

// Ranked, choosable candidates for one hub row. `exclude` holds dish ids that
// must not be offered (already chosen anywhere in this slot).
function rankRow(db, { date, slot, row, exclude = new Set(), limit = 4, history = null, have = null }) {
  const items = candidateItemsForRole(db, { slot, role: row.role, filterClass: row.filter_class })
    .filter((i) => !i.is_placeholder && !exclude.has(i.id));
  const meta = new Map(items.map((i) => [i.id, i]));
  const hist = history || historyAround(db, { date, slot });
  if (have && have.size) hist.have = have;
  return evaluateItemsForLeaf(db, { date, slot, items })
    .map((e) => ({ ...e, score: scoreOf(e, { date, slot, history: hist }) }))
    .filter((e) => e.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((e) => ({
      dishItemId: e.dishItemId,
      name_en: e.dishName,
      name_ta: meta.get(e.dishItemId).name_ta,
      status: e.status,
      usesHave: !!(hist.have && (hist.primary.get(e.dishItemId) || []).some((v) => hist.have.has(v))),
      note: e.status === 'warn' ? (e.findings.find((f) => f.severity === 'warn') || {}).message || null : null,
    }));
}

function slotDishIds(db, { date, slot }) {
  return new Set(db.prepare('SELECT dish_item_id FROM plans WHERE date = ? AND slot = ?').all(date, slot).map((r) => r.dish_item_id));
}

// Rows that are currently visible (variety-rice collapse hides the others).
function visibleRows(rows, chosenByRow) {
  const collapseRow = rows.find((r) => r.collapses_pattern && (chosenByRow.get(r) || []).length > 0);
  return collapseRow ? rows.filter((r) => r === collapseRow || (collapseRow.collapsed_allows || []).includes(r.role)) : rows;
}

// Picks for every visible row that still has room.
function picksForHub(db, { date, slot, rows, limit = 4, have = null }) {
  const exclude = slotDishIds(db, { date, slot });
  const history = historyAround(db, { date, slot });
  if (have && have.size) history.have = have;
  const out = new Map();
  for (const row of rows) {
    if ((row.chosen || []).length >= row.max) continue;
    out.set(row, rankRow(db, { date, slot, row, exclude, limit, history }));
  }
  return out;
}

// The rows "Suggest a meal" fills: those flagged `autofill: true` in the
// meal_patterns settings (data, not code — PK can change which courses count
// as the everyday core), visible, and still empty.
function autofillTargets(db, { date, slot }) {
  const pattern = getSlotPattern(db, slot);
  const chosenByRow = new Map(
    pattern.rows.map((r) => [r, chosenForRole(db, { date, slot, role: r.role, filterClass: r.filter_class })])
  );
  return visibleRows(pattern.rows, chosenByRow).filter((r) => r.autofill && chosenByRow.get(r).length === 0);
}

// Fills the autofill rows one at a time, re-ranking after each insert so the
// engine sees what's already on the plate (lead dish, heaviness, repeats).
// `insert(row, dishItemId)` is the caller's transactional writer.
function fillSlot(db, { date, slot, have = null }, insert) {
  const filled = [];
  for (const row of autofillTargets(db, { date, slot })) {
    const [best] = rankRow(db, { date, slot, row, exclude: slotDishIds(db, { date, slot }), limit: 1, have });
    if (!best) continue;
    insert(row, best.dishItemId);
    filled.push({ row: row.label, dishItemId: best.dishItemId, name_en: best.name_en });
  }
  return filled;
}

module.exports = { rankRow, picksForHub, autofillTargets, fillSlot, visibleRows, historyAround, hash01 };
