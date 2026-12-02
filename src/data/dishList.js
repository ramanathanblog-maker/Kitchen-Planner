// Dish-list (taxonomy JSON) editor (step 7, PK only). The dish list both
// households start from lives in seed/taxonomy-comprehensive.json in the image;
// an edit saved here goes to the data folder instead (same file name), which
// the loader prefers from then on (seed/load.js currentJsonPath), so it
// survives redeploys and is backed up with the databases.
//
// Nothing is saved blind: Check runs the real loader against an in-memory copy
// of every household's database and reports what would change and anything
// that would stop the loader (e.g. a retired dish still in someone's plans).
// Save re-checks, refuses if the file changed underneath (someone else saved
// first), writes atomically, keeps the previous copy, then reseeds every
// household.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { seed, loadJson, currentJsonPath, JSON_PATH, StaleSeedRowReferencedError } = require('../../seed/load');
const { dataDir } = require('../db/households');
const { ApiError } = require('../routes/errors');

const MAX_BYTES = 4 * 1024 * 1024;

function overridePath() {
  return path.join(dataDir(), 'taxonomy-comprehensive.json');
}

function sha(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function summary(data) {
  const classes = Array.isArray(data.dish_classes) ? data.dish_classes : [];
  let families = 0;
  let dishes = 0;
  for (const c of classes) {
    families += (c.families || []).length + (c.subfamilies || []).length;
    dishes += (c.items || []).length;
  }
  return { version: data.version, classes: classes.length, families, dishes, vegetables: (data.vegetables || []).length };
}

function current() {
  const p = currentJsonPath();
  const { data, raw, sha256 } = loadJson(p);
  return { raw, sha256, path: p, isOverride: p !== JSON_PATH, summary: summary(data), builtIn: p === JSON_PATH ? null : summary(loadJson(JSON_PATH).data) };
}

// JSON.parse with a human position ("line 12, column 4").
function parseWithPosition(raw) {
  try {
    return JSON.parse(raw);
  } catch (err) {
    const m = String(err.message).match(/position (\d+)/);
    if (m) {
      const pos = Number(m[1]);
      const before = raw.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      throw new ApiError(400, `This is not valid JSON (line ${line}, column ${col}): ${err.message.replace(/ in JSON at position \d+.*$/, '')}`);
    }
    throw new ApiError(400, `This is not valid JSON: ${err.message}`);
  }
}

function shapeProblems(data) {
  const problems = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['The file must be one JSON object.'];
  if (data.version == null || String(data.version).trim() === '') problems.push('"version" is missing.');
  if (!Array.isArray(data.dish_classes) || !data.dish_classes.length) problems.push('"dish_classes" must be a non-empty list.');
  if (!Array.isArray(data.vegetables)) problems.push('"vegetables" must be a list.');
  const r = data.rules || {};
  if (!r.vegetable_repetition || !r.meal_composition) problems.push('"rules" needs vegetable_repetition and meal_composition.');
  if (problems.length) return problems;
  const ids = new Map();
  const seen = (id, what) => {
    if (!id) { problems.push(`A ${what} has no "id".`); return; }
    if (ids.has(id)) problems.push(`"${id}" is used twice (${ids.get(id)} and ${what}).`);
    else ids.set(id, what);
  };
  const vegIds = new Set();
  for (const v of data.vegetables) {
    seen(v.id, `vegetable ${v.name_en || '?'}`);
    vegIds.add(v.id);
    if (!v.name_en) problems.push(`Vegetable ${v.id} has no name_en.`);
    for (const m of v.merged_ids || []) vegIds.add(m);
  }
  for (const c of data.dish_classes) {
    seen(c.id, `class ${c.name_en || '?'}`);
    const famIds = new Set([c.id]);
    for (const f of [...(c.families || []), ...(c.subfamilies || [])]) { seen(f.id, `style ${f.name_en || '?'}`); famIds.add(f.id); }
    for (const it of c.items || []) {
      seen(it.id, `dish ${it.name_en || '?'}`);
      if (!it.name_en) problems.push(`Dish ${it.id} has no name_en.`);
      const fam = it.subfamily_id || it.family_id;
      if (fam && !famIds.has(fam)) problems.push(`Dish ${it.id} (${it.name_en}) points at style ${fam}, which isn't in class ${c.id}.`);
      const roles = it.ingredient_roles || {};
      for (const v of [...(roles.primary || []), ...(roles.support || [])]) {
        if (!vegIds.has(v)) problems.push(`Dish ${it.id} (${it.name_en}) uses ${v}, which isn't in "vegetables".`);
      }
    }
  }
  return problems.slice(0, 40);
}

function indexOf(data) {
  const dishes = new Map();
  const styles = new Map();
  for (const c of data.dish_classes || []) {
    styles.set(c.id, c.name_en);
    for (const f of [...(c.families || []), ...(c.subfamilies || [])]) styles.set(f.id, f.name_en);
    for (const it of c.items || []) dishes.set(it.id, it);
  }
  const vegetables = new Map((data.vegetables || []).map((v) => [v.id, v]));
  return { dishes, styles, vegetables };
}

function label(x) {
  if (!x) return '';
  if (typeof x === 'string') return x.replace(/_/g, ' ');
  return `${String(x.name_en || '').replace(/_/g, ' ')}${x.name_ta ? ` (${x.name_ta})` : ''}`;
}

function diffOf(before, after) {
  const a = indexOf(before);
  const b = indexOf(after);
  const out = [];
  const cmp = (what, ma, mb) => {
    for (const [id, x] of mb) if (!ma.has(id)) out.push({ change: 'added', what, id, name: label(x) });
    for (const [id, x] of ma) if (!mb.has(id)) out.push({ change: 'removed', what, id, name: label(x) });
    for (const [id, x] of mb) {
      if (!ma.has(id)) continue;
      const old = ma.get(id);
      if (JSON.stringify(old) !== JSON.stringify(x)) out.push({ change: 'changed', what, id, name: label(x), was: label(old) !== label(x) ? label(old) : null });
    }
  };
  cmp('dish', a.dishes, b.dishes);
  cmp('style', a.styles, b.styles);
  cmp('vegetable', a.vegetables, b.vegetables);
  if (JSON.stringify(before.rules) !== JSON.stringify(after.rules)) out.push({ change: 'changed', what: 'rules', id: 'rules', name: 'General rules (repeat gaps, meal shape)' });
  return out;
}

// Runs the real loader on an in-memory copy of each household's database.
function dryRun(dbByHousehold, raw) {
  const tmp = path.join(os.tmpdir(), `kp-taxonomy-check-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, raw);
  const results = {};
  try {
    for (const [key, db] of Object.entries(dbByHousehold)) {
      if (!db) continue;
      // A WAL-mode database serializes with WAL marked in its header, which an
      // in-memory copy can't open; bytes 18-19 = 1 marks it plain (rollback).
      const buf = db.serialize();
      buf[18] = 1;
      buf[19] = 1;
      const copy = new Database(buf);
      copy.pragma('foreign_keys = ON');
      try {
        const counts = seed(copy, tmp);
        results[key] = { ok: true, counts };
      } catch (err) {
        results[key] = {
          ok: false,
          error: err instanceof StaleSeedRowReferencedError
            ? `Something this list removes is still in use: ${err.message}`
            : `The loader stopped: ${err.message}`,
        };
      } finally {
        copy.close();
      }
    }
  } finally {
    fs.unlinkSync(tmp);
  }
  return results;
}

function checkTaxonomy(dbByHousehold, raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new ApiError(400, 'The dish list is empty.');
  if (Buffer.byteLength(raw) > MAX_BYTES) throw new ApiError(413, 'That file is too large (4 MB at most).');
  const data = parseWithPosition(raw);
  const problems = shapeProblems(data);
  const cur = current();
  const base = parseWithPosition(cur.raw);
  const result = {
    sha256: sha(raw),
    baseSha256: cur.sha256,
    unchanged: sha(raw) === cur.sha256,
    summary: problems.length ? null : summary(data),
    problems,
    diff: problems.length ? [] : diffOf(base, data),
    households: {},
    versionUnchanged: false,
  };
  if (!problems.length) {
    result.versionUnchanged = String(data.version) === String(base.version) && !result.unchanged;
    result.households = dryRun(dbByHousehold, raw);
  }
  result.ok = !problems.length && Object.values(result.households).every((h) => h.ok);
  return result;
}

function writeAtomic(file, raw) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, raw);
  fs.renameSync(tmp, file);
}

function reseedAll(dbByHousehold) {
  const out = {};
  for (const [key, db] of Object.entries(dbByHousehold)) {
    if (db) out[key] = seed(db);
  }
  return out;
}

// raw: the new file; baseSha256: the sha the editor started from.
function saveTaxonomy(dbByHousehold, raw, baseSha256) {
  const cur = current();
  if (baseSha256 !== cur.sha256) throw new ApiError(409, 'The dish list changed since you opened it. Reload, then make your change again.');
  const check = checkTaxonomy(dbByHousehold, raw);
  if (check.unchanged) throw new ApiError(400, 'Nothing changed.');
  if (!check.ok) throw new ApiError(400, check.problems[0] || 'The check found a problem; see Check for details.');
  const file = overridePath();
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dataDir(), 'taxonomy-comprehensive.previous.json'));
  writeAtomic(file, raw);
  return { saved: true, summary: check.summary, diff: check.diff, households: reseedAll(dbByHousehold) };
}

// Back to the list that ships with the app (deletes the data-folder copy).
function restoreBuiltIn(dbByHousehold, baseSha256) {
  const cur = current();
  if (!cur.isOverride) throw new ApiError(400, 'Already using the built-in dish list.');
  if (baseSha256 !== cur.sha256) throw new ApiError(409, 'The dish list changed since you opened it. Reload first.');
  const builtIn = fs.readFileSync(JSON_PATH, 'utf8');
  const check = checkTaxonomy(dbByHousehold, builtIn);
  if (!check.ok) throw new ApiError(400, check.problems[0] || 'The built-in list would not load against your data; see Check.');
  const file = overridePath();
  fs.copyFileSync(file, path.join(dataDir(), 'taxonomy-comprehensive.previous.json'));
  fs.unlinkSync(file);
  return { restored: true, households: reseedAll(dbByHousehold) };
}

module.exports = { current, checkTaxonomy, saveTaxonomy, restoreBuiltIn, overridePath, diffOf, shapeProblems };
