const { zeroLeadsWarning } = require('../engine/slotComposition');
const { withImages } = require('./images');

// Pure DB-read functions for "today's menu" — shared by GET /api/display/today
// (src/routes/display.js) and the server-rendered Today/kiosk pages, so both call
// the same query logic in-process instead of one HTTP-fetching the other.
function slotMenu(db, date, slot) {
  const compositionWarning = zeroLeadsWarning(db, { date, slot });

  const actual = db
    .prepare(
      `SELECT di.id, di.name_en, di.name_ta, am.id AS row_id FROM actual_meals am JOIN dish_items di ON di.id = am.dish_item_id
       WHERE am.date = ? AND am.slot = ? ORDER BY am.ordering`
    )
    .all(date, slot);
  if (actual.length > 0) return { source: 'actual', dishes: actual, compositionWarning };

  const planned = db
    .prepare(
      `SELECT di.id, di.name_en, di.name_ta, p.id AS row_id FROM plans p JOIN dish_items di ON di.id = p.dish_item_id
       WHERE p.date = ? AND p.slot = ? ORDER BY p.ordering`
    )
    .all(date, slot);
  if (planned.length > 0) return { source: 'planned', dishes: planned, compositionWarning };

  return { source: 'none', dishes: [], compositionWarning };
}

function specialDayFor(db, date) {
  const rows = db
    .prepare(
      `SELECT sdt.name, sdt.restricts_onion, sdt.restricts_garlic
       FROM special_day_dates sdd JOIN special_day_types sdt ON sdt.id = sdd.special_day_type_id
       WHERE sdd.date = ?`
    )
    .all(date);
  return rows.length === 0 ? null : rows;
}

function getTodayData(db, date) {
  return {
    date,
    special_day: specialDayFor(db, date),
    slots: {
      morning: slotMenu(db, date, 'morning'),
      noon: slotMenu(db, date, 'noon'),
      night: slotMenu(db, date, 'night'),
    },
  };
}

// Today screen (step 3): one meal with planned dishes *and* what was eaten,
// side by side — a dish can be swiped to eaten on its own, so a meal can be
// half-logged. state: none | planned | partial | eaten.
function slotDetail(db, date, slot) {
  const planned = db
    .prepare(
      `SELECT p.id AS plan_id, p.drafted, di.id, di.name_en, di.name_ta, di.meal_role,
              (SELECT am.id FROM actual_meals am WHERE am.date = p.date AND am.slot = p.slot AND am.dish_item_id = p.dish_item_id) AS actual_id
       FROM plans p JOIN dish_items di ON di.id = p.dish_item_id
       WHERE p.date = ? AND p.slot = ? ORDER BY p.ordering, p.id`
    )
    .all(date, slot);
  const plannedIds = new Set(planned.map((p) => p.id));
  const extra = db
    .prepare(
      `SELECT am.id AS actual_id, di.id, di.name_en, di.name_ta, di.meal_role FROM actual_meals am
       JOIN dish_items di ON di.id = am.dish_item_id WHERE am.date = ? AND am.slot = ? ORDER BY am.ordering, am.id`
    )
    .all(date, slot)
    .filter((a) => !plannedIds.has(a.id));
  const eatenCount = planned.filter((p) => p.actual_id).length + extra.length;
  let state = 'none';
  if (planned.length || extra.length) {
    if (eatenCount === 0) state = 'planned';
    else if (planned.every((p) => p.actual_id)) state = 'eaten';
    else state = 'partial';
  }
  withImages(db, planned, 'dish');
  withImages(db, extra, 'dish');
  const kidsSwaps = db
    .prepare('SELECT ks.swapped_dish_item_id AS id FROM kids_swaps ks WHERE ks.date = ? AND ks.slot = ?')
    .all(date, slot)
    .map((r) => r.id);
  return { state, planned, extra, kidsSwaps: [...new Set(kidsSwaps)], compositionWarning: zeroLeadsWarning(db, { date, slot }) };
}

function getTodayDetail(db, date) {
  return {
    date,
    special_day: specialDayFor(db, date),
    slots: { morning: slotDetail(db, date, 'morning'), noon: slotDetail(db, date, 'noon'), night: slotDetail(db, date, 'night') },
  };
}

module.exports = { getTodayData, getTodayDetail, slotDetail, slotMenu, specialDayFor };
