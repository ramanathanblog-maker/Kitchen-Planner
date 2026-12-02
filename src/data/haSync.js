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

function config() {
  const url = (process.env.KITCHEN_HA_URL || '').replace(/\/+$/, '');
  const token = process.env.KITCHEN_HA_TOKEN || '';
  const calendar = process.env.KITCHEN_HA_CALENDAR || 'calendar.tmilll_kamakoti_drik_panchangam';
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
// Times are "HH:MM", 24 h, and may exceed 24 ("25:28" = 01:28 next day).
function minutes(hhmm) {
  const m = String(hhmm).match(/(\d{1,2})[:.](\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Exact label text only — a skeleton match would let "திதி" (tithi) also
// catch "தேதி" (date).
function lineFor(lines, labels) {
  return lines.find((l) => labels.some((lab) => l.includes(lab))) || null;
}

function afterLabel(line) {
  // "*திதி*— நவமீ 25:28 வரை, பின்பு தசமீ" → text after the label/dash
  const i = line.search(/[—–:-]/);
  return (i >= 0 ? line.slice(i + 1) : line).replace(/\*/g, ' ');
}

// One labelled line → [{ name, end }] in order; end in minutes from the day's
// midnight, null for "runs on past the day".
function segments(line) {
  if (!line) return [];
  const body = afterLabel(line);
  const out = [];
  const re = /([஀-௿]+(?:\s+[஀-௿]+)?)\s*(?:\(?\s*(\d{1,2}[:.]\d{2})\s*\)?)?/g;
  const SKIP = new Set(['வரை', 'பின்பு', 'பிறகு', 'முடிய', 'மேல்', 'அன்று', 'முழுவதும்'].map(skeleton));
  let m;
  while ((m = re.exec(body))) {
    const words = m[1].split(/\s+/).filter((w) => !SKIP.has(skeleton(w)));
    if (!words.length) {
      if (m[2] && out.length && out[out.length - 1].end == null) out[out.length - 1].end = minutes(m[2]);
      continue;
    }
    out.push({ name: words[0], end: m[2] ? minutes(m[2]) : null });
  }
  return out;
}

function at(segs, t) {
  if (!segs.length) return null;
  for (const s of segs) if (s.end == null || s.end > t) return s.name;
  return segs[segs.length - 1].name;
}

const LABELS = {
  tithi: ['திதி', 'திதிஃ'],
  nakshatra: ['நக்ஷத்ரம்', 'நட்சத்திரம்', 'நக்ஷத்திரம்'],
  sunrise: ['ஸூர்யோதயம்', 'சூரியோதயம்', 'உதயம்'],
  sunset: ['ஸூர்யாஸ்தமனம்', 'சூரிய அஸ்தமனம்', 'அஸ்தமனம்', 'ஸூர்யாஸ்தமயம்'],
};

// Event description → what runs at sunrise / noon / sunset.
function parseDay(description) {
  const lines = String(description || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rise = minutes((lineFor(lines, LABELS.sunrise) || '').replace(/^[^\d]*/, '')) ?? 6 * 60 + 15;
  const set = minutes((lineFor(lines, LABELS.sunset) || '').replace(/^[^\d]*/, '')) ?? 18 * 60;
  const times = { sunrise: rise, noon: Math.round((rise + set) / 2), sunset: set };
  const tithi = segments(lineFor(lines, LABELS.tithi));
  const nakshatra = segments(lineFor(lines, LABELS.nakshatra));
  const pick = (segs) => ({ sunrise: at(segs, times.sunrise), noon: at(segs, times.noon), sunset: at(segs, times.sunset) });
  return { times, tithi: pick(tithi), nakshatra: pick(nakshatra), segs: { tithi, nakshatra }, found: tithi.length > 0 };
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

const PURNIMA = ['பௌர்ணமீ', 'பௌர்ணமி', 'பூர்ணிமா', 'பௌர்ணமை'];
const AMAVASYA = ['அமாவாஸ்யா', 'அமாவாசை', 'அமாவாஸை'];

// days: [{ date, ...parseDay }] sorted. Krishna paksha runs from the day
// after Pournami up to Amavasai; shukla the other half. Days before the
// first full/new moon in the window take the paksha the next one implies.
function markPaksha(days) {
  let current = null;
  for (const d of days) {
    const t = d.tithi.sunrise;
    d.paksha = current;
    if (nameMatches(t, PURNIMA)) current = 'krishna';
    else if (nameMatches(t, AMAVASYA)) current = 'shukla';
  }
  const firstKnown = days.findIndex((d) => d.paksha);
  if (firstKnown > 0) {
    const before = days[firstKnown].paksha === 'krishna' ? 'shukla' : 'krishna';
    for (let i = 0; i < firstKnown; i += 1) days[i].paksha = before;
  }
  return days;
}

function matchesRule(day, rule) {
  if (!rule || !Array.isArray(rule.names)) return false;
  const when = ['sunrise', 'noon', 'sunset'].includes(rule.at) ? rule.at : 'sunrise';
  const value = rule.kind === 'nakshatra' ? day.nakshatra[when] : day.tithi[when];
  if (!nameMatches(value, rule.names)) return false;
  return !rule.paksha || day.paksha === rule.paksha;
}

// Dates that are this kind of day. Normally: the day the tithi/nakshatra runs
// at the rule's moment. But a tithi can start after noon one day and end
// before noon the next, so a single moment misses it; each occurrence (a run
// of days it touches in daylight) that no day matched still gets one date —
// the day it covers the most daylight. So no Amavasai is ever skipped.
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
      if (!rule.paksha || best.paksha === rule.paksha) out.push(best.date);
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
  return markPaksha([...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)));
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

module.exports = { config, skeleton, nameMatches, segments, parseDay, daysFromEvents, matchesRule, matchDates, daylightCover, applyDays, syncAll, syncStatus, suppress, startHaSync, WINDOW_DAYS };
