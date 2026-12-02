const { buildLookups, describeEvent, describeUndoPreview } = require('./eventDescriptions');

function getKnowledgeData(db) {
  const ingredients = db.prepare('SELECT * FROM ingredients ORDER BY name_en').all();
  const families = db.prepare('SELECT * FROM dish_families ORDER BY name_en').all();
  const items = db.prepare('SELECT * FROM dish_items ORDER BY name_en').all();
  const ingredientRules = db
    .prepare(
      `SELECT ifr.*, i.name_en AS ingredient_name, df.name_en AS family_name
       FROM ingredient_family_rules ifr
       JOIN ingredients i ON i.id = ifr.ingredient_id
       JOIN dish_families df ON df.id = ifr.family_id
       ORDER BY ifr.id DESC`
    )
    .all();
  const repeatRules = db
    .prepare(
      `SELECT drr.*, di.name_en AS dish_name
       FROM dish_repeat_rules drr JOIN dish_items di ON di.id = drr.dish_item_id
       ORDER BY drr.id DESC`
    )
    .all();
  const rawEvents = db.prepare('SELECT * FROM knowledge_events ORDER BY id DESC LIMIT 50').all();
  // Human-readable summary + undo-preview text (Audit 2026-07-18, UX #3) —
  // computed server-side, once, from the same old_value/new_value the undo
  // route itself reads, so the History tab never shows a raw
  // "date · who · table · source" line with no way to tell what happened.
  const lookups = buildLookups({ ingredients, families, items });
  const events = rawEvents.map((ev) => ({
    ...ev,
    summary: describeEvent(ev, lookups),
    undo_preview: describeUndoPreview(ev, lookups),
  }));
  const placeholders = items.filter((i) => i.is_placeholder);
  // What the kids skip (remembered skips) and what they swap in — the
  // household-level kids signal (step 3), shown so it can be corrected.
  const kidsSkipped = db
    .prepare(
      `SELECT di.id, di.name_en, di.name_ta, COUNT(*) n, MAX(ks.date) last FROM kids_swaps ks
       JOIN dish_items di ON di.id = ks.skipped_dish_item_id
       WHERE ks.remember = 1 GROUP BY di.id ORDER BY n DESC, last DESC`
    )
    .all();
  const kidsFavourites = db
    .prepare(
      `SELECT di.id, di.name_en, di.name_ta, COUNT(*) n FROM kids_swaps ks
       JOIN dish_items di ON di.id = ks.swapped_dish_item_id GROUP BY di.id ORDER BY n DESC LIMIT 8`
    )
    .all();
  const nextSpecial = db
    .prepare(
      `SELECT sdd.date, sdt.name FROM special_day_dates sdd JOIN special_day_types sdt ON sdt.id = sdd.special_day_type_id
       WHERE sdd.date >= date('now') ORDER BY sdd.date LIMIT 1`
    )
    .get() || null;
  const styleCount = db.prepare("SELECT COUNT(*) c FROM dish_families f WHERE NOT EXISTS (SELECT 1 FROM dish_families c WHERE c.parent_id = f.id)").get().c;
  const history = db.prepare('SELECT COUNT(*) AS meals, MIN(date) AS first FROM actual_meals').get();
  const tv = db.prepare("SELECT value FROM settings WHERE key = 'taxonomy_version'").get();
  const taxonomyVersion = tv ? tv.value : null;
  return { ingredients, families, items, ingredientRules, repeatRules, events, placeholders, kidsSkipped, kidsFavourites, nextSpecial, styleCount, history, taxonomyVersion };
}

module.exports = { getKnowledgeData };
