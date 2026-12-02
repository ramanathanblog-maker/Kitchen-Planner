// "Rules from history" (step 7, PK only). Reads what was actually eaten
// (actual_meals, including an imported archive) and proposes rules the family
// already follows without saying so. Nothing is ever applied automatically:
// each suggestion is shown with its evidence and PK adds or dismisses it, one
// at a time. Three kinds:
//
//   repeat  — a dish that always comes back after at least N days
//             -> a soft dish_repeat_rules row (min gap N)
//   pair    — a noon style that keeps following a morning style
//             -> a "prefers" dish_compatibility_rules row (morning -> noon)
//   never   — a vegetable and a style both cooked often, never together
//             -> "doesn't go" in What goes with what (ingredient_family_rules)
const { ApiError } = require('../routes/errors');
const { logEvent } = require('../routes/resource');
const { setPairing, styleName } = require('./pairings');

const MIN_HISTORY_DAYS = 28;
const DAY_MS = 86400000;

function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
}

function historyStats(db) {
  const r = db.prepare('SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS meals, COUNT(DISTINCT date) AS days FROM actual_meals').get();
  return { first: r.first, last: r.last, meals: r.meals, days: r.days, span: r.first ? daysBetween(r.first, r.last) + 1 : 0 };
}

function repeatSuggestions(db) {
  const rows = db
    .prepare(
      `SELECT am.dish_item_id AS id, di.name_en, di.name_ta, GROUP_CONCAT(DISTINCT am.date) AS dates
       FROM actual_meals am JOIN dish_items di ON di.id = am.dish_item_id
       WHERE di.is_placeholder = 0
         AND NOT EXISTS (SELECT 1 FROM dish_repeat_rules r WHERE r.dish_item_id = am.dish_item_id)
       GROUP BY am.dish_item_id`
    )
    .all();
  const out = [];
  for (const r of rows) {
    const dates = r.dates.split(',').sort();
    if (dates.length < 4) continue;
    const gaps = [];
    for (let i = 1; i < dates.length; i += 1) gaps.push(daysBetween(dates[i - 1], dates[i]));
    const minGap = Math.min(...gaps);
    if (minGap < 7) continue;
    const gap = Math.min(minGap, 30);
    const typical = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    out.push({
      key: `repeat:${r.id}:${gap}`,
      kind: 'repeat',
      title: `Keep ${r.name_en} at least ${gap} days apart`,
      name_ta: r.name_ta,
      evidence: `Made ${dates.length} times; never sooner than ${minGap} days apart (usually about ${typical}).`,
      weight: dates.length,
      apply: { dishId: r.id, gap },
    });
  }
  return out;
}

function pairSuggestions(db) {
  // Per day: the morning lead's style, and every noon style.
  const morning = db
    .prepare(
      `SELECT am.date, di.family_id AS fam FROM actual_meals am JOIN dish_items di ON di.id = am.dish_item_id
       WHERE am.slot = 'morning' AND di.can_lead = 1 AND di.is_placeholder = 0`
    )
    .all();
  const noon = db
    .prepare(
      `SELECT am.date, di.family_id AS fam FROM actual_meals am JOIN dish_items di ON di.id = am.dish_item_id
       WHERE am.slot = 'noon' AND di.is_placeholder = 0`
    )
    .all();
  const noonByDate = new Map();
  for (const n of noon) {
    if (!noonByDate.has(n.date)) noonByDate.set(n.date, new Set());
    noonByDate.get(n.date).add(n.fam);
  }
  const daysWithNoon = noonByDate.size;
  if (daysWithNoon < 14) return [];
  const noonFamDays = new Map();
  for (const set of noonByDate.values()) for (const f of set) noonFamDays.set(f, (noonFamDays.get(f) || 0) + 1);

  const morningDays = new Map(); // fam -> Set(date) (only dates that also have noon)
  for (const m of morning) {
    if (!noonByDate.has(m.date)) continue;
    if (!morningDays.has(m.fam)) morningDays.set(m.fam, new Set());
    morningDays.get(m.fam).add(m.date);
  }
  const fams = new Map(db.prepare('SELECT * FROM dish_families').all().map((f) => [f.id, f]));
  const existing = new Set(
    db.prepare('SELECT source_family_id AS a, target_family_id AS b FROM dish_compatibility_rules WHERE source_family_id IS NOT NULL AND target_family_id IS NOT NULL').all().map((r) => `${r.a}:${r.b}`)
  );
  const out = [];
  for (const [mf, dates] of morningDays) {
    if (dates.size < 4) continue;
    const together = new Map();
    for (const d of dates) for (const nf of noonByDate.get(d)) together.set(nf, (together.get(nf) || 0) + 1);
    for (const [nf, count] of together) {
      if (count < 4 || existing.has(`${mf}:${nf}`)) continue;
      const confidence = count / dates.size;
      const base = noonFamDays.get(nf) / daysWithNoon;
      if (confidence < 0.5 || confidence / base < 2) continue;
      const a = fams.get(mf);
      const b = fams.get(nf);
      out.push({
        key: `pair:${mf}:${nf}`,
        kind: 'pair',
        title: `After ${styleName(a)} in the morning, ${styleName(b)} at noon`,
        name_ta: a.name_ta && b.name_ta ? `${a.name_ta} → ${b.name_ta}` : null,
        evidence: `${count} of the ${dates.size} days with ${styleName(a)} had ${styleName(b)} at noon (on other days, ${Math.round(base * 100)}%).`,
        weight: count,
        apply: { sourceFamilyId: mf, targetFamilyId: nf, count, of: dates.size },
      });
    }
  }
  return out;
}

function neverSuggestions(db, stats) {
  if (stats.span < 120) return [];
  // Style (leaf family) and primary vegetable of every meal eaten.
  const rows = db
    .prepare(
      `SELECT di.family_id AS fam, dii.ingredient_id AS ing, COUNT(*) AS n
       FROM actual_meals am
       JOIN dish_items di ON di.id = am.dish_item_id
       JOIN dish_item_ingredients dii ON dii.dish_item_id = di.id AND dii.role = 'primary'
       JOIN ingredients i ON i.id = dii.ingredient_id AND i.category IN ('vegetable', 'greens')
       GROUP BY di.family_id, dii.ingredient_id`
    )
    .all();
  const famCount = new Map();
  const ingCount = new Map();
  const seen = new Set();
  let total = 0;
  for (const r of rows) {
    famCount.set(r.fam, (famCount.get(r.fam) || 0) + r.n);
    ingCount.set(r.ing, (ingCount.get(r.ing) || 0) + r.n);
    seen.add(`${r.fam}:${r.ing}`);
    total += r.n;
  }
  if (total < 60) return [];
  const ruled = new Set(db.prepare('SELECT family_id AS f, ingredient_id AS i FROM ingredient_family_rules').all().map((r) => `${r.f}:${r.i}`));
  const fams = new Map(db.prepare('SELECT * FROM dish_families').all().map((f) => [f.id, f]));
  const ings = new Map(db.prepare('SELECT * FROM ingredients').all().map((i) => [i.id, i]));
  // Only styles that take a vegetable at all (some dish in them has one).
  const out = [];
  for (const [fam, fn] of famCount) {
    if (fn < 8) continue;
    for (const [ing, inN] of ingCount) {
      if (inN < 8) continue;
      const k = `${fam}:${ing}`;
      if (seen.has(k) || ruled.has(k)) continue;
      const expected = (fn * inN) / total;
      if (expected < 3) continue;
      const f = fams.get(fam);
      const i = ings.get(ing);
      out.push({
        key: `never:${fam}:${ing}`,
        kind: 'never',
        title: `${i.name_en} doesn't go in ${styleName(f)}`,
        name_ta: i.name_ta && f.name_ta ? `${i.name_ta} · ${f.name_ta}` : null,
        evidence: `${styleName(f)} was made ${fn} times and ${i.name_en} ${inN} times, never together.`,
        weight: expected,
        apply: { familyId: fam, ingredientId: ing },
      });
    }
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 12);
}

function getSuggestions(db) {
  const stats = historyStats(db);
  if (stats.span < MIN_HISTORY_DAYS) return { stats, enough: false, suggestions: [] };
  const dismissed = new Set(db.prepare('SELECT key FROM mining_dismissed').all().map((r) => r.key));
  const suggestions = [...pairSuggestions(db), ...repeatSuggestions(db).sort((a, b) => b.weight - a.weight).slice(0, 12), ...neverSuggestions(db, stats)]
    .filter((s) => !dismissed.has(s.key));
  return { stats, enough: true, suggestions };
}

function findSuggestion(db, key) {
  const s = getSuggestions(db).suggestions.find((x) => x.key === key);
  if (!s) throw new ApiError(409, 'That suggestion no longer applies — the page may be out of date.');
  return s;
}

function acceptSuggestion(db, editor, key) {
  const s = findSuggestion(db, key);
  return db.transaction(() => {
    if (s.kind === 'repeat') {
      const info = db
        .prepare(
          `INSERT INTO dish_repeat_rules (dish_item_id, min_gap_days, severity, rationale_tag, note, updated_by)
           VALUES (?, ?, 'soft', 'other', 'From history (Rules from history).', ?)`
        )
        .run(s.apply.dishId, s.apply.gap, editor);
      const row = db.prepare('SELECT * FROM dish_repeat_rules WHERE id = ?').get(info.lastInsertRowid);
      logEvent(db, { who: editor, tableName: 'dish_repeat_rules', rowId: row.id, oldValue: null, newValue: row, source: 'manual_edit' });
    } else if (s.kind === 'pair') {
      const info = db
        .prepare(
          `INSERT INTO dish_compatibility_rules (source_family_id, target_family_id, direction, preference, rationale_tag, note, updated_by)
           VALUES (?, ?, 'morning_to_noon', 'prefers', 'other', ?, ?)`
        )
        .run(s.apply.sourceFamilyId, s.apply.targetFamilyId, `From history: ${s.apply.count} of ${s.apply.of} days.`, editor);
      const row = db.prepare('SELECT * FROM dish_compatibility_rules WHERE id = ?').get(info.lastInsertRowid);
      logEvent(db, { who: editor, tableName: 'dish_compatibility_rules', rowId: row.id, oldValue: null, newValue: row, source: 'manual_edit' });
    } else {
      setPairing(db, editor, { familyId: s.apply.familyId, ingredientId: s.apply.ingredientId, target: 'never' });
    }
    return { kind: s.kind, title: s.title };
  })();
}

function dismissSuggestion(db, editor, key) {
  if (typeof key !== 'string' || !/^(repeat|pair|never):[\d:]+$/.test(key)) throw new ApiError(400, 'bad suggestion key');
  db.prepare('INSERT OR IGNORE INTO mining_dismissed (key, who) VALUES (?, ?)').run(key, editor);
  return { ok: true };
}

module.exports = { getSuggestions, acceptSuggestion, dismissSuggestion, historyStats };
