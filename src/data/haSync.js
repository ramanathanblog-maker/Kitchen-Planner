// Special days from Home Assistant (PK 2026-12-02). HA on Predator carries a
// daily panchangam calendar (a Google Calendar feed, one all-day event per day;
// the event description lists each tithi / nakshatra and when it ends). The
// planner reads the next 60 days through HA's calendar API and decides, per
// kind of day, whether a date is e.g. Amavasai — the same way HA's own
// templates decide Ekadashi/Pradosham/Sashti (which tithi runs at sunrise,
// noon or sunset).
//
// Only dates the sync added (special_day_dates.source = 'ha') are ever
// replaced or removed; dates typed in by hand are never touched. Removing an
// HA date in the app suppresses it (settings ha_suppressed) so the next sync
// doesn't bring it back. Read-only towards HA; the token stays in the
// container environment (KITCHEN_HA_TOKEN), never in the repo or the DB.
const { addDays, todayStr } = require('./dates');

const WINDOW_DAYS = 60;

// Settings live in data/config/settings.json (restored with every backup);
// an environment variable still wins (src/data/settings.js).
function config() {
  const settings = require('./settings');
  const url = settings.get('ha.url').replace(/\/+$/, '');
  const token = settings.get('ha.token');
  const calendar = settings.get('ha.calendar') || 'calendar.tmilll_kamakoti_drik_panchangam';
  return { url, token, calendar, enabled: Boolean(url && token) };
}

// ---- Tamil spelling drift ------------------------------------------------
// The feed writes ஏகாதஶீ, other sources ஏகாதசி; தசமீ vs தசமி. Compare a
// consonant skeleton: grantha sibilants folded to ச, vowel signs and pulli
// dropped, so long/short vowels and ஶ/ஷ/ஸ/ச spellings meet.
function skeleton(text) {
  return String(text || '')
    .normalize('NFC')
    .replace(/[ஶஷஸ]/g, 'ச')
    .replace(/[ா-்ௗ]/g, '') // vowel signs + pulli + au length mark
    .replace(/[^஀-௿]/g, '');
}

function nameMatches(value, names) {
  const v = skeleton(value);
  return Boolean(v) && names.some((n) => skeleton(n) === v);
}

// ---- Description parsing -------------------------------------------------
// Real format (Kanchi Kamakoti drik panchangam, checked against samples pulled
// on Predator 2026-12-02):
//   *திதி*—பௌர்ணமாஸீ►06:58 ; ப்ரதமா►27:07*
//   *பக்ஷம்*—க்ரு'ஷ்ணபக்ஷம்►30:21*
//   *நக்ஷத்ரம்*—க்ரு'த்திகா►10:44
//   *ஸூர்யோதயம்*—06:24; *ஸூர்யாஸ்தமனம்*—17:41
//   *சந்த்ரோதயம்*—20:28          (or "---" when the moon doesn't rise that day)
//   *அபராஹ்ண-காலம்*—13:10►15:25
// "►HH:MM" is when that item ends; 24 h, past 24 for after midnight ("30:21*"
// = 06:21 next day); "➥" or no time = runs on into the next day. Several
// fields can share a line.
function minutes(hhmm) {
  const m = String(hhmm || '').match(/(\d{1,2})[:.](\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// "*label*—value" pairs, value cut at the next field or the end of the line.
function fields(description) {
  const text = String(description || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\r/g, '');
  const re = /\*([^*\n]+?)\*[ \t]*[—–]/g;
  const hits = [...text.matchAll(re)];
  const out = new Map();
  hits.forEach((m, i) => {
    const from = m.index + m[0].length;
    const lineEnd = text.indexOf('\n', from);
    const nextField = i + 1 < hits.length ? hits[i + 1].index : text.length;
    const to = Math.min(lineEnd === -1 ? text.length : lineEnd, nextField);
    const label = m[1].trim();
    if (!out.has(label)) out.set(label, text.slice(from, to).trim().replace(/;\s*$/, ''));
  });
  return out;
}

function field(map, labels) {
  for (const l of labels) if (map.has(l)) return map.get(l);
  return null;
}

// "A►06:58 ; B►27:07*" → [{ name: 'A', end: 418 }, { name: 'B', end: 1627 }]
function segments(value) {
  if (!value) return [];
  return value
    .split(';')
    .map((part) => part.replace(/[*➥]/g, '').trim())
    .filter(Boolean)
    .map((part) => {
      const [name, time] = part.split('►');
      return { name: name.trim(), end: time != null ? minutes(time) : null };
    })
    .filter((x) => x.name && !/^\d/.test(x.name));
}

// What runs at minute t of the day; null if the list ran out (the caller
// carries the next day's first item over, so that is rare).
function at(segs, t) {
  for (const s of segs) if (s.end == null || s.end > t) return s.name;
  return null;
}

const LABELS = {
  tithi: ['திதி'],
  nakshatra: ['நக்ஷத்ரம்', 'நட்சத்திரம்'],
  paksha: ['பக்ஷம்', 'பட்சம்'],
  sunrise: ['ஸூர்யோதயம்', 'சூரியோதயம்'],
  sunset: ['ஸூர்யாஸ்தமனம்', 'சூரியாஸ்தமனம்'],
  moonrise: ['சந்த்ரோதயம்', 'சந்திரோதயம்'],
  aparahna: ['அபராஹ்ண-காலம்', 'அபராஹ்ணகாலம்'],
};
const MOMENTS = ['sunrise', 'noon', 'aparahna', 'sunset', 'moonrise'];

function pakshaOf(name) {
  const k = skeleton(name);
  if (k.includes(skeleton('க்ருஷ்ண'))) return 'krishna';
  if (k.includes(skeleton('ஶுக்ல'))) return 'shukla';
  return null;
}

// Event description → the day's moments and what runs through the day.
function parseDay(description) {
  const f = fields(description);
  const sunrise = minutes(field(f, LABELS.sunrise)) ?? 6 * 60 + 15;
  const sunset = minutes(field(f, LABELS.sunset)) ?? 18 * 60;
  const ap = (field(f, LABELS.aparahna) || '').split('►').map(minutes);
  const noon = Math.round((sunrise + sunset) / 2);
  const times = {
    sunrise,
    noon,
    // Middle of the afternoon period the feed gives; else a fifth of daylight after noon.
    aparahna: ap.length === 2 && ap[0] != null && ap[1] != null ? Math.round((ap[0] + ap[1]) / 2) : Math.round(noon + (sunset - sunrise) / 5),
    sunset,
    // "---": no moonrise that day — the evening stands in for it.
    moonrise: minutes(field(f, LABELS.moonrise)) ?? sunset,
  };
  const segs = {
    tithi: segments(field(f, LABELS.tithi)),
    nakshatra: segments(field(f, LABELS.nakshatra)),
    paksha: segments(field(f, LABELS.paksha)).map((x) => ({ ...x, name: pakshaOf(x.name) || x.name })),
  };
  return { times, segs, found: segs.tithi.length > 0 };
}

function valueAt(day, kind, when) {
  return at(day.segs[kind] || [], day.times[MOMENTS.includes(when) ? when : 'sunrise']);
}

// Minutes of daylight (sunrise → sunset) during which a matching tithi /
// nakshatra runs. A segment starts where the previous one ended (the first
// one was already running at midnight).
function daylightCover(day, rule) {
  const segs = day.segs[rule.kind === 'nakshatra' ? 'nakshatra' : 'tithi'];
  const { sunrise, sunset } = day.times;
  let start = -Infinity;
  let cover = 0;
  for (const sg of segs) {
    const end = sg.end == null ? Infinity : sg.end;
    if (nameMatches(sg.name, rule.names)) cover += Math.max(0, Math.min(end, sunset) - Math.max(start, sunrise));
    start = end;
  }
  return cover;
}

// ---- From events to special days -----------------------------------------
function eventDate(ev) {
  const s = ev.start || {};
  return (s.date || s.dateTime || '').slice(0, 10);
}

const PURNIMA = ['பௌர்ணமாஸீ', 'பௌர்ணமீ', 'பௌர்ணமி', 'பூர்ணிமா', 'பௌர்ணமை'];
const AMAVASYA = ['அமாவாஸ்யா', 'அமாவாசை', 'அமாவாஸை'];

// The feed gives paksha itself; only when a day lacks it is it derived
// (waning from the day after Pournami up to Amavasai, waxing otherwise).
function pakshaAt(day, when) {
  const p = valueAt(day, 'paksha', when);
  return p === 'krishna' || p === 'shukla' ? p : day.derivedPaksha || null;
}

function deriveMissingPaksha(days) {
  let current = null;
  for (const d of days) {
    d.derivedPaksha = current;
    const t = valueAt(d, 'tithi', 'sunrise');
    if (nameMatches(t, PURNIMA)) current = 'krishna';
    else if (nameMatches(t, AMAVASYA)) current = 'shukla';
  }
  const firstKnown = days.findIndex((d) => d.derivedPaksha);
  if (firstKnown > 0) {
    const before = days[firstKnown].derivedPaksha === 'krishna' ? 'shukla' : 'krishna';
    for (let i = 0; i < firstKnown; i += 1) days[i].derivedPaksha = before;
  }
}

function matchesRule(day, rule) {
  if (!rule || !Array.isArray(rule.names)) return false;
  const kind = rule.kind === 'nakshatra' ? 'nakshatra' : 'tithi';
  if (!nameMatches(valueAt(day, kind, rule.at), rule.names)) return false;
  return !rule.paksha || pakshaAt(day, rule.at) === rule.paksha;
}

// Dates that are this kind of day. Normally: the day the tithi/nakshatra runs
// at the rule's moment. But a tithi can fall between two days' moments, so
// each occurrence (a run of days it touches in daylight) that no day matched
// still gets one date — the day it covers the most daylight. So no Amavasai
// is ever skipped.
function matchDates(days, rule) {
  if (!rule || !Array.isArray(rule.names)) return [];
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const hits = run.filter((d) => matchesRule(d, rule));
    if (hits.length) out.push(...hits.map((d) => d.date));
    else {
      const best = run.reduce((a, b) => (daylightCover(b, rule) > daylightCover(a, rule) ? b : a));
      if (!rule.paksha || pakshaAt(best, 'noon') === rule.paksha) out.push(best.date);
    }
    run = [];
  };
  for (const d of days) {
    if (daylightCover(d, rule) > 0 || matchesRule(d, rule)) run.push(d);
    else flush();
  }
  flush();
  return out;
}

function daysFromEvents(events) {
  const byDate = new Map();
  for (const ev of events || []) {
    const date = eventDate(ev);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || byDate.has(date)) continue;
    byDate.set(date, { date, ...parseDay(ev.description) });
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  // A day's list stops at its last change ("த்ரு'தீயா►20:05" and nothing
  // after); what follows is the next day's first item.
  days.forEach((d, i) => {
    const next = days[i + 1];
    if (!next || next.date !== addDays(d.date, 1)) return;
    for (const kind of ['tithi', 'nakshatra', 'paksha']) {
      const segs = d.segs[kind];
      const first = next.segs[kind][0];
      if (segs.length && segs[segs.length - 1].end != null && first) segs.push({ name: first.name, end: null });
    }
  });
  deriveMissingPaksha(days);
  return days;
}

// ---- Applying to a household --------------------------------------------
function readSetting(db, key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch (e) { return fallback; }
}
function writeSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

function applyDays(db, days, { from, to }) {
  const types = db.prepare('SELECT id, name, ha_rule FROM special_day_types WHERE ha_rule IS NOT NULL').all()
    .map((t) => { try { return { ...t, rule: JSON.parse(t.ha_rule) }; } catch (e) { return null; } })
    .filter(Boolean);
  const suppressed = new Set(readSetting(db, 'ha_suppressed', []));
  const wanted = new Set();
  for (const t of types) {
    for (const date of matchDates(days, t.rule)) {
      if (date >= from && date <= to && !suppressed.has(`${date}|${t.id}`)) wanted.add(`${date}|${t.id}`);
    }
  }
  return db.transaction(() => {
    const have = db.prepare("SELECT date, special_day_type_id AS t FROM special_day_dates WHERE source = 'ha' AND date BETWEEN ? AND ?").all(from, to);
    let removed = 0;
    for (const r of have) {
      if (!wanted.has(`${r.date}|${r.t}`)) {
        db.prepare("DELETE FROM special_day_dates WHERE date = ? AND special_day_type_id = ? AND source = 'ha'").run(r.date, r.t);
        removed += 1;
      }
    }
    let added = 0;
    const ins = db.prepare("INSERT OR IGNORE INTO special_day_dates (date, special_day_type_id, source) VALUES (?, ?, 'ha')");
    for (const key of wanted) {
      const [date, t] = key.split('|');
      added += ins.run(date, Number(t)).changes;
    }
    return { added, removed, dates: wanted.size };
  })();
}

async function fetchEvents({ url, token, calendar }, { from, to }, fetchImpl = fetch) {
  const q = `start=${from}T00:00:00%2B05:30&end=${addDays(to, 1)}T00:00:00%2B05:30`;
  const res = await fetchImpl(`${url}/api/calendars/${encodeURIComponent(calendar)}?${q}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401 || res.status === 403) throw new Error(`Home Assistant refused the token (${res.status}).`);
  if (res.status === 404) throw new Error(`Home Assistant has no calendar "${calendar}".`);
  if (!res.ok) throw new Error(`Home Assistant answered ${res.status}.`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error('Home Assistant sent something unexpected.');
  return body;
}

// One sync for every household (same calendar). Never throws: the outcome is
// recorded in each household's settings (ha_sync) for the Special days page.
async function syncAll(dbByHousehold, { fetchImpl = fetch, today = todayStr() } = {}) {
  const cfg = config();
  const window = { from: addDays(today, -1), to: addDays(today, WINDOW_DAYS) };
  const at = new Date().toISOString();
  let days = null;
  let error = null;
  if (!cfg.enabled) error = 'not_configured';
  else {
    try {
      days = daysFromEvents(await fetchEvents(cfg, window, fetchImpl));
      if (days.length && !days.some((d) => d.found)) error = 'The calendar events have no tithi line the planner can read.';
    } catch (err) {
      error = err.name === 'TimeoutError' ? 'Home Assistant did not answer in 15 s.' : err.message;
    }
  }
  const results = {};
  for (const [key, db] of Object.entries(dbByHousehold)) {
    if (!db) continue;
    const last = readSetting(db, 'ha_sync', {});
    if (error) {
      results[key] = { ok: false, error };
      writeSetting(db, 'ha_sync', { ...last, ok: false, error, tried_at: at });
      continue;
    }
    const r = applyDays(db, days, window);
    results[key] = { ok: true, ...r };
    writeSetting(db, 'ha_sync', { ok: true, at, tried_at: at, days: days.length, ...r, error: null });
  }
  return results;
}

function syncStatus(db) {
  const cfg = config();
  return { configured: cfg.enabled, calendar: cfg.calendar, ...readSetting(db, 'ha_sync', {}) };
}

function suppress(db, date, typeId) {
  const list = new Set(readSetting(db, 'ha_suppressed', []));
  list.add(`${date}|${typeId}`);
  // keep it small: forget suppressions for dates long past
  const cutoff = addDays(todayStr(), -7);
  writeSetting(db, 'ha_suppressed', [...list].filter((k) => k.slice(0, 10) >= cutoff));
}

function startHaSync(dbByHousehold, { intervalMs = 6 * 60 * 60 * 1000, log = console } = {}) {
  const tick = () =>
    syncAll(dbByHousehold).then((r) => {
      for (const [h, x] of Object.entries(r)) {
        if (x.ok) log.log(`[ha-sync] ${h}: ${x.dates} special dates (+${x.added} −${x.removed})`);
        else if (x.error !== 'not_configured') log.error(`[ha-sync] ${h}: ${x.error}`);
      }
    });
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { config, skeleton, nameMatches, fields, segments, parseDay, valueAt, pakshaAt, daysFromEvents, matchesRule, matchDates, daylightCover, applyDays, MOMENTS, syncAll, syncStatus, suppress, startHaSync, WINDOW_DAYS };
