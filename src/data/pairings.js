// "What goes with what" (PK, 2026-12): vegetable ↔ dish-style pairing, set a
// tap at a time instead of all up front. A pairing of (vegetable, style) is one
// of three states, derived only from tables the engine already reads:
//
//   goes   — a dish in that style has the vegetable as its primary ingredient
//            (so it is plannable), and no never/avoid rule overrides it
//   never  — an ingredient_family_rules row with verdict never/avoid exists
//            (the engine blocks/warns any dish in that style using it)
//   unset  — neither; nobody has said anything yet
//
// Setting "goes" creates the missing dish (origin 'user', so a taxonomy reseed
// never touches it) named the way that style already names its dishes. Setting
// "never" writes the rule and removes a dish this grid created, if nothing
// references it yet. No engine change: same rows, same rules.
const { logEvent } = require('../routes/resource');
const { ApiError } = require('../routes/errors');
const { suggestTamil } = require('./tamil');
const { withImages } = require('./images');

const NEVER_VERDICTS = new Set(['never', 'avoid']);
const VEG_CATEGORIES = ['vegetable', 'greens'];

function styleName(family) {
  return String(family.name_en || '').replace(/\s+Family$/i, '');
}

function classOf(db, family) {
  let row = family;
  while (row && row.parent_id != null) row = db.prepare('SELECT * FROM dish_families WHERE id = ?').get(row.parent_id);
  return row || family;
}

// Leaf families ("styles" a dish belongs to), grouped by their class.
function stylesByClass(db) {
  const leaves = db
    .prepare(
      `SELECT f.* FROM dish_families f
       WHERE NOT EXISTS (SELECT 1 FROM dish_families c WHERE c.parent_id = f.id)
       ORDER BY f.id`
    )
    .all();
  const byClass = new Map();
  for (const fam of leaves) {
    const cls = classOf(db, fam);
    if (!byClass.has(cls.id)) byClass.set(cls.id, { id: cls.id, name: styleName(cls), name_ta: cls.name_ta, styles: [] });
    const count = db.prepare('SELECT COUNT(*) c FROM dish_items WHERE family_id = ?').get(fam.id).c;
    byClass.get(cls.id).styles.push({ id: fam.id, name: styleName(fam), name_ta: fam.name_ta, dishes: count, isClass: fam.id === cls.id });
  }
  return [...byClass.values()];
}

function ingredientsForGrid(db) {
  return db.prepare('SELECT id, name_en, name_ta, category FROM ingredients ORDER BY name_en').all();
}

function primaryDishIn(db, familyId, ingredientId) {
  return db
    .prepare(
      `SELECT di.* FROM dish_items di
       JOIN dish_item_ingredients dii ON dii.dish_item_id = di.id AND dii.role = 'primary'
       WHERE di.family_id = ? AND dii.ingredient_id = ? ORDER BY di.id LIMIT 1`
    )
    .get(familyId, ingredientId) || null;
}

function ruleFor(db, familyId, ingredientId) {
  return db.prepare('SELECT * FROM ingredient_family_rules WHERE family_id = ? AND ingredient_id = ?').get(familyId, ingredientId) || null;
}

function stateOf(db, familyId, ingredientId) {
  const rule = ruleFor(db, familyId, ingredientId);
  const dish = primaryDishIn(db, familyId, ingredientId);
  if (rule && NEVER_VERDICTS.has(rule.verdict)) return { state: 'never', dish, rule };
  if (dish) return { state: 'goes', dish, rule };
  return { state: 'unset', dish: null, rule };
}

// Grid for one style: every ingredient with its state.
function gridForStyle(db, familyId) {
  const family = db.prepare('SELECT * FROM dish_families WHERE id = ?').get(familyId);
  if (!family) throw new ApiError(404, 'unknown dish style');
  const cls = classOf(db, family);
  const cells = ingredientsForGrid(db).map((ing) => {
    const s = stateOf(db, familyId, ing.id);
    return { ...ing, state: s.state, dishName: s.dish ? s.dish.name_en : null };
  });
  withImages(db, cells, 'ingredient');
  return { family: { id: family.id, name: styleName(family), name_ta: family.name_ta, className: styleName(cls) }, cells };
}

// Every style for one vegetable, grouped by class.
function gridForIngredient(db, ingredientId) {
  const ingredient = db.prepare('SELECT id, name_en, name_ta, category FROM ingredients WHERE id = ?').get(ingredientId);
  if (!ingredient) throw new ApiError(404, 'unknown ingredient');
  withImages(db, [ingredient], 'ingredient');
  const classes = stylesByClass(db).map((cls) => ({
    ...cls,
    styles: cls.styles.map((st) => {
      const s = stateOf(db, st.id, ingredientId);
      return { ...st, state: s.state, dishName: s.dish ? s.dish.name_en : null };
    }),
  }));
  return { ingredient, classes };
}

// How this style names its dishes, learned from the dishes it already has:
// "Morkuzhambu Vendaikkai" (vegetable last) vs "Vendaikkai Vathakozhambu"
// (vegetable first). The most common pattern wins, in English and Tamil
// separately; with nothing to learn from, "<vegetable> <style>".
function namingPattern(db, family, lang) {
  const col = lang === 'ta' ? 'name_ta' : 'name_en';
  const rows = db
    .prepare(
      `SELECT di.${col} AS dish, i.${col} AS veg FROM dish_items di
       JOIN dish_item_ingredients dii ON dii.dish_item_id = di.id AND dii.role = 'primary'
       JOIN ingredients i ON i.id = dii.ingredient_id
       WHERE di.family_id = ? AND di.${col} IS NOT NULL AND i.${col} IS NOT NULL`
    )
    .all(family.id);
  const tally = new Map();
  for (const { dish, veg } of rows) {
    let key = null;
    if (dish.startsWith(veg + ' ')) key = `after|${dish.slice(veg.length + 1)}`;
    else if (dish.endsWith(' ' + veg)) key = `before|${dish.slice(0, dish.length - veg.length - 1)}`;
    if (key) tally.set(key, (tally.get(key) || 0) + 1);
  }
  const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) {
    const [pos, rest] = best[0].split('|');
    return { pos, rest };
  }
  const fallback = lang === 'ta' ? family.name_ta : styleName(family);
  return fallback ? { pos: 'after', rest: fallback } : null;
}

function nameFor(pattern, veg) {
  if (!pattern) return veg;
  return pattern.pos === 'after' ? `${veg} ${pattern.rest}` : `${pattern.rest} ${veg}`;
}

// Role/lead/heaviness for a new dish in a style: copied from its siblings, or
// (for a brand-new style) from the style's own row, set when it was created.
function dishDefaults(db, family) {
  const sib = db
    .prepare(
      `SELECT meal_role, can_lead, COUNT(*) n FROM dish_items WHERE family_id = ? AND meal_role IS NOT NULL
       GROUP BY meal_role, can_lead ORDER BY n DESC LIMIT 1`
    )
    .get(family.id);
  return {
    meal_role: sib ? sib.meal_role : family.meal_role,
    can_lead: sib ? sib.can_lead : family.can_lead,
  };
}

function dishWithIngredients(db, dishId) {
  const row = db.prepare('SELECT * FROM dish_items WHERE id = ?').get(dishId);
  if (!row) return null;
  row._ingredients = db.prepare('SELECT ingredient_id, role FROM dish_item_ingredients WHERE dish_item_id = ?').all(dishId);
  return row;
}

function createDish(db, editor, family, ing) {
  const enName = nameFor(namingPattern(db, family, 'en'), ing.name_en);
  // Tamil always comes out automatically: the style's own Tamil pattern when it
  // has one, else a suggestion from the English name.
  const taPattern = namingPattern(db, family, 'ta');
  const taName = ing.name_ta && taPattern ? nameFor(taPattern, ing.name_ta) : suggestTamil(db, enName).name_ta || null;
  const { meal_role: mealRole, can_lead: canLead } = dishDefaults(db, family);
  if (!mealRole) throw new ApiError(400, `the style "${styleName(family)}" has no meal role yet — add one of its dishes first`);
  const isOnion = /^(onion|vengayam?|small onion|shallot)/i.test(ing.name_en) || (ing.aliases || '').toLowerCase().includes('onion');
  const isGarlic = /^(garlic|poondu)/i.test(ing.name_en) || (ing.aliases || '').toLowerCase().includes('garlic');
  const info = db
    .prepare(
      `INSERT INTO dish_items (family_id, name_en, name_ta, onion_flag, garlic_flag, meal_role, can_lead, origin, updated_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, 'Added in "What goes with what".')`
    )
    .run(family.id, enName, taName, isOnion ? 1 : 0, isGarlic ? 1 : 0, mealRole, canLead == null ? 0 : canLead, editor);
  db.prepare("INSERT INTO dish_item_ingredients (dish_item_id, ingredient_id, role) VALUES (?, ?, 'primary')").run(info.lastInsertRowid, ing.id);
  const created = dishWithIngredients(db, info.lastInsertRowid);
  logEvent(db, { who: editor, tableName: 'dish_items', rowId: created.id, oldValue: null, newValue: created, source: 'manual_edit' });
  return created;
}

function dishIsReferenced(db, dishId) {
  const checks = [
    'SELECT 1 FROM plans WHERE dish_item_id = ?',
    'SELECT 1 FROM actual_meals WHERE dish_item_id = ?',
    'SELECT 1 FROM dish_repeat_rules WHERE dish_item_id = ?',
    'SELECT 1 FROM dish_compatibility_rules WHERE source_dish_item_id = ? OR target_dish_item_id = ?',
    'SELECT 1 FROM special_day_assignments WHERE dish_item_id = ?',
  ];
  return checks.some((sql) => {
    const n = (sql.match(/\?/g) || []).length;
    return !!db.prepare(sql).get(...Array(n).fill(dishId));
  });
}

function deleteDish(db, editor, dish) {
  const before = dishWithIngredients(db, dish.id);
  db.prepare('DELETE FROM dish_item_ingredients WHERE dish_item_id = ?').run(dish.id);
  db.prepare('DELETE FROM dish_items WHERE id = ?').run(dish.id);
  logEvent(db, { who: editor, tableName: 'dish_items', rowId: dish.id, oldValue: before, newValue: null, source: 'manual_edit' });
}

function writeNeverRule(db, editor, familyId, ingredientId) {
  const current = ruleFor(db, familyId, ingredientId);
  if (current) {
    db.prepare(
      "UPDATE ingredient_family_rules SET verdict = 'never', version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE id = ?"
    ).run(editor, current.id);
    logEvent(db, { who: editor, tableName: 'ingredient_family_rules', rowId: current.id, oldValue: current, newValue: ruleFor(db, familyId, ingredientId), source: 'manual_edit' });
    return;
  }
  const info = db
    .prepare(
      `INSERT INTO ingredient_family_rules (ingredient_id, family_id, verdict, rationale_tag, note, updated_by)
       VALUES (?, ?, 'never', 'other', 'Set in "What goes with what".', ?)`
    )
    .run(ingredientId, familyId, editor);
  const created = db.prepare('SELECT * FROM ingredient_family_rules WHERE id = ?').get(info.lastInsertRowid);
  logEvent(db, { who: editor, tableName: 'ingredient_family_rules', rowId: created.id, oldValue: null, newValue: created, source: 'manual_edit' });
}

function removeRule(db, editor, rule) {
  db.prepare('DELETE FROM ingredient_family_rules WHERE id = ?').run(rule.id);
  logEvent(db, { who: editor, tableName: 'ingredient_family_rules', rowId: rule.id, oldValue: rule, newValue: null, source: 'manual_edit' });
}

// Moves one (vegetable, style) pairing to `target` in one transaction and
// returns the resulting state (which can differ from target, e.g. "unset" on a
// style whose seeded dish still exists reads back as "goes").
function setPairing(db, editor, { familyId, ingredientId, target }) {
  if (!['goes', 'never', 'unset'].includes(target)) throw new ApiError(400, 'state must be goes, never or unset');
  const family = db.prepare('SELECT * FROM dish_families WHERE id = ?').get(familyId);
  if (!family) throw new ApiError(404, 'unknown dish style');
  if (db.prepare('SELECT 1 FROM dish_families WHERE parent_id = ?').get(familyId)) {
    throw new ApiError(400, 'pick a specific style, not a whole class');
  }
  const ing = db.prepare('SELECT * FROM ingredients WHERE id = ?').get(ingredientId);
  if (!ing) throw new ApiError(404, 'unknown ingredient');

  return db.transaction(() => {
    const { rule, dish } = stateOf(db, familyId, ingredientId);
    if (target === 'goes') {
      if (rule && NEVER_VERDICTS.has(rule.verdict)) removeRule(db, editor, rule);
      if (!dish) createDish(db, editor, family, ing);
    } else if (target === 'never') {
      writeNeverRule(db, editor, familyId, ingredientId);
      // A dish this grid created and nobody has used yet goes away with it;
      // seeded or used dishes stay (the rule blocks them instead).
      if (dish && dish.origin === 'user' && !dishIsReferenced(db, dish.id)) deleteDish(db, editor, dish);
    } else if (rule && NEVER_VERDICTS.has(rule.verdict)) {
      removeRule(db, editor, rule);
    }
    const after = stateOf(db, familyId, ingredientId);
    return { state: after.state, dishName: after.dish ? after.dish.name_en : null };
  })();
}

// A new dish style under a class ("Poricha Kuzhambu" under Kozhambu), plus,
// optionally, a plain dish of the same name (no vegetable).
function createStyle(db, editor, { classId, name_en: nameEn, name_ta: nameTa, plain }) {
  const name = String(nameEn || '').trim();
  if (!name) throw new ApiError(400, 'give the style a name');
  const cls = db.prepare('SELECT * FROM dish_families WHERE id = ? AND parent_id IS NULL').get(classId);
  if (!cls) throw new ApiError(404, 'unknown dish class');
  const clash = db
    .prepare('SELECT 1 FROM dish_families WHERE lower(name_en) = lower(?) AND (parent_id = ? OR id = ?)')
    .get(name, cls.id, cls.id);
  if (clash) throw new ApiError(409, `"${name}" already exists under ${styleName(cls)}`);
  // A sibling style tells us when it is eaten and what role it plays.
  const sibling = db
    .prepare(
      `SELECT f.slot_fit, f.heaviness, di.meal_role, di.can_lead FROM dish_families f
       JOIN dish_items di ON di.family_id = f.id WHERE f.parent_id = ? OR f.id = ? LIMIT 1`
    )
    .get(cls.id, cls.id);
  if (!sibling) throw new ApiError(400, `${styleName(cls)} has no dishes to copy meal timing from`);

  return db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO dish_families (name_en, name_ta, parent_id, heaviness, slot_fit, origin, meal_role, can_lead, updated_by)
         VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)`
      )
      .run(name, (nameTa || '').trim() || suggestTamil(db, name).name_ta || null, cls.id, sibling.heaviness, sibling.slot_fit, sibling.meal_role, sibling.can_lead, editor);
    const family = db.prepare('SELECT * FROM dish_families WHERE id = ?').get(info.lastInsertRowid);
    logEvent(db, { who: editor, tableName: 'dish_families', rowId: family.id, oldValue: null, newValue: family, source: 'manual_edit' });
    if (plain) {
      const d = db
        .prepare(
          `INSERT INTO dish_items (family_id, name_en, name_ta, meal_role, can_lead, origin, updated_by, notes)
           VALUES (?, ?, ?, ?, ?, 'user', ?, 'Added in "What goes with what".')`
        )
        .run(family.id, name, family.name_ta, sibling.meal_role, sibling.can_lead == null ? 0 : sibling.can_lead, editor);
      logEvent(db, { who: editor, tableName: 'dish_items', rowId: d.lastInsertRowid, oldValue: null, newValue: dishWithIngredients(db, d.lastInsertRowid), source: 'manual_edit' });
    }
    return family;
  })();
}

module.exports = {
  stylesByClass,
  gridForStyle,
  gridForIngredient,
  setPairing,
  createStyle,
  stateOf,
  namingPattern,
  styleName,
  VEG_CATEGORIES,
};
