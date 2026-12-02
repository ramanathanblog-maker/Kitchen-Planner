// Past-meal archive import (step 7, PK only). PS has ~50 weeks of what was
// actually cooked; bringing it in gives the suggestions real history (repeat
// gaps, what's been made lately) and feeds "Rules from history".
//
// Flow: paste or upload the archive -> a draft import is stored -> the review
// page shows how every distinct dish text was matched (exact / close / not
// found) and lets PK fix or skip each -> Apply writes actual_meals rows marked
// note = 'import:<id>' -> Undo removes exactly those rows. The imports table
// is its own audit trail (who, when, applied, undone); it is kept out of
// knowledge_events because a generic History undo can't replay an import.
//
// Accepted shapes (comma, tab or semicolon separated; header row optional):
//   long:  date, slot, dish            e.g. 2025-11-03, lunch, Vendakkai mor kuzhambu
//   wide:  date, morning, noon, night  (header names the slot columns)
// Several dishes in one cell are split on ";", "+", "&", "/" or ",".
// Dates: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY, "3 Nov 2025".
const { ApiError } = require('../routes/errors');
const { isValidDate } = require('../routes/validate');
const { phoneticKey } = require('./tamil');

const SLOT_ALIASES = {
  morning: 'morning', lunch: 'morning', rice: 'morning', meals: 'morning', saapadu: 'morning', sapadu: 'morning', breakfast: 'morning', am: 'morning',
  noon: 'noon', tiffin: 'noon', evening: 'noon', snack: 'noon', snacks: 'noon', afternoon: 'noon', pm: 'noon',
  night: 'night', dinner: 'night', supper: 'night',
};
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MAX_RAW = 2 * 1024 * 1024;
const MAX_ROWS = 20000;

function slotOf(text) {
  return SLOT_ALIASES[String(text || '').trim().toLowerCase()] || null;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Day-first, as written in India. Returns YYYY-MM-DD or null.
function parseDate(text) {
  const s = String(text || '').trim();
  let y; let m; let d;
  let r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (r) [y, m, d] = [r[1], r[2], r[3]].map(Number);
  else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    [d, m, y] = [r[1], r[2], r[3]].map(Number);
    if (y < 100) y += 2000;
  } else if ((r = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/))) {
    d = Number(r[1]); m = MONTHS[r[2].slice(0, 4).toLowerCase()] || MONTHS[r[2].slice(0, 3).toLowerCase()]; y = Number(r[3]);
  } else return null;
  if (!m) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return isValidDate(iso) ? iso : null;
}

function detectDelimiter(lines) {
  const sample = lines.slice(0, 10).join('\n');
  const counts = { '\t': (sample.match(/\t/g) || []).length, ',': (sample.match(/,/g) || []).length, ';': (sample.match(/;/g) || []).length };
  if (counts['\t']) return '\t';
  return counts[','] >= counts[';'] ? ',' : ';';
}

// Minimal CSV: quoted fields with "" escapes, no multi-line fields.
function splitLine(line, delim) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') { quoted = true; cur = ''; } else if (ch === delim) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function splitDishes(cell, { allowComma }) {
  const re = allowComma ? /\s*(?:;|\+|&|\/|,|\band\b)\s*/i : /\s*(?:;|\+|&|\/|\band\b)\s*/i;
  return String(cell || '').split(re).map((t) => t.trim().replace(/\s+/g, ' ')).filter((t) => t && t !== '-');
}

// Raw text -> { meals: [{date, slot, text, line}], problems: [{line, text, why}], rowsRead }
function parseArchive(raw) {
  const text = String(raw || '').replace(/^﻿/, '');
  if (!text.trim()) throw new ApiError(400, 'The archive is empty.');
  if (text.length > MAX_RAW) throw new ApiError(413, 'That archive is too large (2 MB at most).');
  const lines = text.split(/\r?\n/);
  if (lines.length > MAX_ROWS) throw new ApiError(413, `That archive has more than ${MAX_ROWS} lines.`);
  const delim = detectDelimiter(lines.filter((l) => l.trim()));
  const meals = [];
  const problems = [];
  let wide = null; // { index: slot } when the header names slot columns
  let rowsRead = 0;
  let lastDate = null;

  lines.forEach((line, idx) => {
    if (!line.trim()) return;
    const cells = splitLine(line, delim);
    const lineNo = idx + 1;
    const date = parseDate(cells[0]);
    if (!date) {
      // A header row: remember slot columns for the wide shape.
      const slotCols = {};
      cells.forEach((c, i) => { const s = slotOf(c); if (s && i > 0) slotCols[i] = s; });
      if (rowsRead === 0 && meals.length === 0 && (Object.keys(slotCols).length >= 2 || /date/i.test(cells[0]))) {
        if (Object.keys(slotCols).length >= 2) wide = slotCols;
        return;
      }
      // Long shape allows a blank date to mean "same day as above".
      if (!cells[0] && lastDate && !wide) {
        rowsRead += 1;
        handleLong(lastDate, cells, lineNo, line);
        return;
      }
      problems.push({ line: lineNo, text: line.slice(0, 120), why: 'no date I can read' });
      return;
    }
    rowsRead += 1;
    lastDate = date;
    if (wide) {
      for (const [i, slot] of Object.entries(wide)) {
        for (const t of splitDishes(cells[i], { allowComma: delim !== ',' })) meals.push({ date, slot, text: t, line: lineNo });
      }
      return;
    }
    handleLong(date, cells, lineNo, line);
  });

  function handleLong(date, cells, lineNo, line) {
    const slot = slotOf(cells[1]);
    if (!slot) {
      problems.push({ line: lineNo, text: line.slice(0, 120), why: `"${cells[1] || ''}" is not a meal (use morning, noon or night)` });
      return;
    }
    const dishCells = cells.slice(2).join(delim === ',' ? ';' : ',');
    const dishes = splitDishes(dishCells, { allowComma: delim !== ',' });
    if (!dishes.length) problems.push({ line: lineNo, text: line.slice(0, 120), why: 'no dish' });
    for (const t of dishes) meals.push({ date, slot, text: t, line: lineNo });
  }

  return { meals, problems, rowsRead };
}

// ---- Dish matching -------------------------------------------------------

function words(text) {
  return String(text || '').toLowerCase().replace(/[()[\],.'"-]/g, ' ').split(/[\s_]+/).filter(Boolean);
}

function permutations(list) {
  if (list.length <= 1) return [list];
  if (list.length > 4) return [list];
  const out = [];
  list.forEach((w, i) => {
    for (const rest of permutations([...list.slice(0, i), ...list.slice(i + 1)])) out.push([w, ...rest]);
  });
  return out;
}

// Everyday English/Tanglish words for things the dish list names in Tamil.
const SYNONYMS = [
  ['ladies finger', 'vendaikkai'], ["lady's finger", 'vendaikkai'], ['okra', 'vendaikkai'], ['bhindi', 'vendaikkai'],
  ['brinjal', 'katharikkai'], ['eggplant', 'katharikkai'], ['drumstick leaves', 'murungakeerai'], ['drumstick', 'murungakkai'],
  ['raw banana', 'vazhaikkai'], ['plantain', 'vazhaikkai'], ['banana stem', 'vaazhaithandu'], ['banana flower', 'vazhaipoo'],
  ['elephant yam', 'senaikkizhangu'], ['yam', 'senaikkizhangu'], ['colocasia', 'seppankizhangu'], ['arbi', 'seppankizhangu'],
  ['bitter gourd', 'pavarkkai'], ['bottle gourd', 'suraikkai'], ['ridge gourd', 'peerkangai'], ['cluster beans', 'kothavarangai'],
  ['broad beans', 'avaraikkai'], ['ash gourd', 'poosanikkai'], ['pumpkin', 'poosanikkai'], ['tomato', 'thakkali'],
  ['coconut', 'thengai'], ['mint', 'pudhina'], ['coriander', 'kothamalli'], ['curry leaves', 'karuveppillai'], ['garlic', 'poondu'],
  ['pepper', 'milagu'], ['ginger', 'inji'], ['cumin', 'jeeraga'], ['dal', 'paruppu'], ['curd', 'thayir'], ['onion', 'vengaya'],
  ['poriyal', 'kari'], ['sadam', 'sadham'], ['saadham', 'sadham'], ['sadhaam', 'sadham'], ['kulambu', 'kozhambu'],
];

// The text as typed, plus a version with everyday words swapped for the
// dish list's own (only when that changes something).
function variants(text) {
  const lower = ' ' + String(text || '').toLowerCase().replace(/[_-]/g, ' ') + ' ';
  let swapped = lower;
  for (const [from, to] of SYNONYMS) swapped = swapped.split(' ' + from + ' ').join(' ' + to + ' ');
  return swapped === lower ? [lower.trim()] : [lower.trim(), swapped.trim()];
}

const TA = /[஀-௿]/;
// Every way a name could be written: words in any order, run together or not,
// spelling drift folded by phoneticKey. Tamil names keep their script.
function keysFor(text) {
  const out = new Set();
  for (const v of variants(text)) {
    const ws = words(v);
    if (!ws.length) continue;
    if (TA.test(v)) permutations(ws).forEach((p) => out.add('ta:' + p.join('')));
    else permutations(ws).forEach((p) => { const k = phoneticKey(p.join('')); if (k) out.add(k); });
  }
  return [...out];
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function dishIndex(db) {
  const dishes = db
    .prepare('SELECT id, external_id, name_en, name_ta, is_placeholder FROM dish_items ORDER BY is_placeholder, name_en')
    .all();
  const exact = new Map();
  const all = [];
  // "Dosai" alone means the plain one: a style name maps to its "Plain …" dish.
  const plainByName = new Map(dishes.filter((d) => /^plain /i.test(d.name_en)).map((d) => [d.name_en.toLowerCase().slice(6), d]));
  for (const f of db.prepare('SELECT name_en, name_ta FROM dish_families').all()) {
    const plain = plainByName.get(f.name_en.toLowerCase());
    if (!plain) continue;
    for (const k of [...keysFor(f.name_en), ...(f.name_ta ? keysFor(f.name_ta) : [])]) if (!exact.has(k)) exact.set(k, plain);
  }
  for (const d of dishes) {
    const keys = [...keysFor(d.name_en), ...(d.name_ta ? keysFor(d.name_ta) : [])];
    if (d.external_id) keys.push('ext:' + d.external_id.toLowerCase());
    for (const k of keys) {
      if (!exact.has(k)) exact.set(k, d); // non-placeholder dishes sort first, so they win
      if (!k.startsWith('ext:') && !k.startsWith('ta:')) all.push([k, d]);
    }
  }
  return { dishes, exact, all };
}

function matchDish(index, text) {
  const t = String(text || '').trim();
  if (index.exact.has('ext:' + t.toLowerCase())) return { dish: index.exact.get('ext:' + t.toLowerCase()), how: 'exact' };
  const keys = keysFor(t);
  for (const k of keys) if (index.exact.has(k)) return { dish: index.exact.get(k), how: 'exact' };
  if (TA.test(t) || !keys.length) return { dish: null, how: 'none' };
  let best = null;
  for (const k of keys) {
    const allowed = Math.max(1, Math.floor(k.length / 7));
    for (const [dk, d] of index.all) {
      if (Math.abs(dk.length - k.length) > allowed) continue;
      const dist = levenshtein(k, dk);
      if (dist <= allowed && (!best || dist < best.dist)) best = { dist, dish: d };
    }
  }
  return best ? { dish: best.dish, how: 'close' } : { dish: null, how: 'none' };
}

// ---- Drafts, review, apply, undo ------------------------------------------

function createDraft(db, editor, { raw, sourceName }) {
  const parsed = parseArchive(raw);
  if (!parsed.meals.length) throw new ApiError(400, 'No meals found. Each line needs a date, a meal and a dish.');
  const dates = parsed.meals.map((m) => m.date).sort();
  const info = db
    .prepare('INSERT INTO imports (who, source_name, raw, rows_read, date_from, date_to) VALUES (?, ?, ?, ?, ?, ?)')
    .run(editor, String(sourceName || '').slice(0, 120) || null, String(raw), parsed.rowsRead, dates[0], dates[dates.length - 1]);
  return { id: Number(info.lastInsertRowid) };
}

function getImport(db, id) {
  const row = db.prepare('SELECT * FROM imports WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'No such import.');
  return row;
}

// Everything the review page needs: distinct dish texts with their match.
function reviewImport(db, id) {
  const imp = getImport(db, id);
  const parsed = parseArchive(imp.raw);
  const index = dishIndex(db);
  const byText = new Map();
  for (const m of parsed.meals) {
    const key = m.text.toLowerCase();
    if (!byText.has(key)) byText.set(key, { text: m.text, count: 0, slots: new Set(), ...matchDish(index, m.text) });
    const e = byText.get(key);
    e.count += 1;
    e.slots.add(m.slot);
  }
  const order = { none: 0, close: 1, exact: 2 };
  const texts = [...byText.values()]
    .map((e) => ({ text: e.text, count: e.count, slots: [...e.slots], how: e.how, dish: e.dish ? { id: e.dish.id, name_en: e.dish.name_en, name_ta: e.dish.name_ta } : null }))
    .sort((a, b) => order[a.how] - order[b.how] || b.count - a.count || a.text.localeCompare(b.text));
  return {
    import: { id: imp.id, status: imp.status, who: imp.who, at: imp.at, source_name: imp.source_name, rows_read: imp.rows_read, date_from: imp.date_from, date_to: imp.date_to, meals_added: imp.meals_added, meals_skipped: imp.meals_skipped },
    meals: parsed.meals.length,
    problems: parsed.problems.slice(0, 50),
    problemCount: parsed.problems.length,
    texts,
    dishes: index.dishes.filter((d) => !d.is_placeholder).map((d) => ({ id: d.id, name_en: d.name_en, name_ta: d.name_ta })),
  };
}

// mapping: { "<dish text lowercased>": dishId | null (skip) }. Texts not in
// the mapping use their automatic match (exact or close); unmatched ones skip.
function applyImport(db, editor, id, mapping = {}) {
  const imp = getImport(db, id);
  if (imp.status !== 'draft') throw new ApiError(409, imp.status === 'applied' ? 'This import was already applied.' : 'This import was undone; start a new one.');
  const parsed = parseArchive(imp.raw);
  const index = dishIndex(db);
  const valid = new Set(index.dishes.map((d) => d.id));
  const resolved = new Map();
  const dishFor = (text) => {
    const key = text.toLowerCase();
    if (resolved.has(key)) return resolved.get(key);
    let id2 = null;
    if (Object.prototype.hasOwnProperty.call(mapping, key)) {
      const v = mapping[key];
      if (v !== null && v !== '' && v !== undefined) {
        if (!valid.has(Number(v))) throw new ApiError(400, `Unknown dish chosen for "${text}".`);
        id2 = Number(v);
      }
    } else {
      const m = matchDish(index, text);
      id2 = m.dish ? m.dish.id : null;
    }
    resolved.set(key, id2);
    return id2;
  };

  return db.transaction(() => {
    const insert = db.prepare(
      'INSERT OR IGNORE INTO actual_meals (date, slot, dish_item_id, note, ordering) VALUES (?, ?, ?, ?, ?)'
    );
    let added = 0;
    let skipped = 0;
    const order = new Map();
    for (const m of parsed.meals) {
      const dishId = dishFor(m.text);
      if (!dishId) { skipped += 1; continue; }
      const k = `${m.date}|${m.slot}`;
      const ordering = order.get(k) || 0;
      order.set(k, ordering + 1);
      const r = insert.run(m.date, m.slot, dishId, `import:${id}`, ordering);
      if (r.changes) added += 1; else skipped += 1;
    }
    db.prepare("UPDATE imports SET status = 'applied', applied_at = datetime('now'), meals_added = ?, meals_skipped = ? WHERE id = ?").run(added, skipped, id);
    return { added, skipped };
  })();
}

function undoImport(db, editor, id) {
  const imp = getImport(db, id);
  if (imp.status !== 'applied') throw new ApiError(409, 'Only an applied import can be undone.');
  return db.transaction(() => {
    const r = db.prepare('DELETE FROM actual_meals WHERE note = ?').run(`import:${id}`);
    db.prepare("UPDATE imports SET status = 'undone', undone_at = datetime('now') WHERE id = ?").run(id);
    return { removed: r.changes };
  })();
}

function listImports(db) {
  return db
    .prepare("SELECT id, who, at, status, source_name, rows_read, meals_added, meals_skipped, date_from, date_to FROM imports WHERE status != 'draft' OR at > datetime('now', '-7 days') ORDER BY id DESC LIMIT 20")
    .all();
}

module.exports = { parseArchive, parseDate, slotOf, dishIndex, matchDish, createDraft, reviewImport, applyImport, undoImport, listImports, levenshtein };
