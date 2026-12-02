// Today's tithi on the Today page (PK 2026-12-03), read from Home Assistant's
// sensor.panchangam_tithis — the same sensor HA's Ekadashi/Pradosham/Sashti
// binary sensors use, so the page and the pooja speaker always agree. Its state
// is "sunrise|noon|sunset": the tithi running at each of those moments today,
// in the feed's spelling (e.g. "நவமீ|நவமீ|தஶமீ").
//
// Not the sensor.pn_tithi_* sensors: those show the tithi running *right now*,
// so after a tithi ends in the evening they already show the next one.
//
// The sensor only describes today, so the page shows it only on today's date.
// Page renders never wait on HA: a background refresh (every 10 min) keeps the
// last good reading in memory, stamped with the IST date it was read on; a
// reading from another date is never shown. HA down or not configured → the
// line is simply absent.
const { config } = require('./haSync');
const { todayStr } = require('./dates');

const ENTITY = 'sensor.panchangam_tithis';
const REFRESH_MS = 10 * 60 * 1000;

let cached = null; // { date, sunrise, noon, sunset }

function parseState(state) {
  const parts = String(state || '').split('|').map((s) => s.trim());
  if (parts.length !== 3 || parts.some((p) => !p || p === 'unknown' || p === 'unavailable')) return null;
  const [sunrise, noon, sunset] = parts;
  return { sunrise, noon, sunset };
}

async function refreshTithi({ fetchImpl = fetch, now = new Date() } = {}) {
  const cfg = config();
  if (!cfg.enabled) return null;
  try {
    const res = await fetchImpl(`${cfg.url}/api/states/${ENTITY}`, {
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const t = parseState((await res.json()).state);
    if (t) cached = { date: todayStr(now), ...t };
    return t;
  } catch (err) {
    return null;
  }
}

function todayTithi(today = todayStr()) {
  return cached && cached.date === today ? cached : null;
}

function startTithiRefresh({ intervalMs = REFRESH_MS } = {}) {
  refreshTithi();
  const timer = setInterval(refreshTithi, intervalMs);
  timer.unref();
  return timer;
}

function _setCache(v) { cached = v; } // tests

module.exports = { parseState, refreshTithi, todayTithi, startTithiRefresh, ENTITY, _setCache };
