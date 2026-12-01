const { zeroLeadsWarning } = require('../engine/slotComposition');
const { addDays } = require('./dates');
const { specialDayFor } = require('./today');

// Kept for callers of the old 7-day grid shape.
function getPlanData(db, fromDate, toDate) {
  const items = db.prepare('SELECT id, name_en FROM dish_items').all();
  const itemsById = Object.fromEntries(items.map((i) => [i.id, i.name_en]));
  const plans = db.prepare('SELECT * FROM plans WHERE date >= ? AND date <= ? ORDER BY date, slot, ordering').all(fromDate, toDate);
  const compositionWarnings = {};
  for (let date = fromDate; date <= toDate; date = addDays(date, 1)) {
    for (const slot of ['morning', 'noon', 'night']) {
      const warning = zeroLeadsWarning(db, { date, slot });
      if (warning) compositionWarnings[`${date}|${slot}`] = warning;
    }
  }
  return { itemsById, plans, compositionWarnings };
}

// Week screen (step 3): seven days, each with three meals, drafted marks, and
// the special day; plus how many dishes are still drafted and how many
// mornings/noons are still empty (what "Draft the week" would fill).
function getWeekData(db, { start, today }) {
  const days = [];
  let drafted = 0;
  let emptyFillable = 0;
  for (let i = 0; i < 7; i += 1) {
    const date = addDays(start, i);
    const slots = {};
    for (const slot of ['morning', 'noon', 'night']) {
      const dishes = db
        .prepare(
          `SELECT di.id, di.name_en, di.name_ta, p.drafted,
                  EXISTS (SELECT 1 FROM actual_meals am WHERE am.date = p.date AND am.slot = p.slot AND am.dish_item_id = p.dish_item_id) AS eaten
           FROM plans p JOIN dish_items di ON di.id = p.dish_item_id
           WHERE p.date = ? AND p.slot = ? ORDER BY p.ordering, p.id`
        )
        .all(date, slot);
      const eatenOnly = db
        .prepare(
          `SELECT di.id, di.name_en, di.name_ta FROM actual_meals am JOIN dish_items di ON di.id = am.dish_item_id
           WHERE am.date = ? AND am.slot = ? AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.date = am.date AND p.slot = am.slot AND p.dish_item_id = am.dish_item_id)`
        )
        .all(date, slot);
      const draftedHere = dishes.filter((d) => d.drafted).length;
      drafted += draftedHere;
      if (!dishes.length && slot !== 'night' && date >= today) emptyFillable += 1;
      const warning = dishes.length ? zeroLeadsWarning(db, { date, slot }) : null;
      slots[slot] = {
        dishes,
        eatenOnly,
        drafted: draftedHere > 0,
        eaten: dishes.length > 0 && dishes.every((d) => d.eaten),
        warning,
      };
    }
    days.push({ date, slots, specialDay: specialDayFor(db, date), past: date < today });
  }
  const firstDrafted = days.find((d) => Object.values(d.slots).some((s) => s.drafted));
  return { start, end: addDays(start, 6), days, drafted, emptyFillable, firstDraftedDate: firstDrafted ? firstDrafted.date : null };
}

module.exports = { getPlanData, getWeekData };
