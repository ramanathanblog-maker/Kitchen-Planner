// Weekly auto-draft (PK design review 2026-12): at the configured time (the
// `auto_draft` settings row, default Friday 19:00 IST) draft next Monday–Sunday's
// empty mornings and noons, so planning becomes reviewing. Drafted dishes carry
// plans.drafted = 1 until someone accepts them or touches that meal.
//
// Catch-up: if the server is down at the exact time, the next check after it
// still drafts, any time before that week begins. Each week is drafted at most
// once (settings `auto_draft_last_week`), so restarts never double-draft and a
// meal someone emptied on purpose isn't refilled by a later check.
const { todayStr, addDays, IST_OFFSET_MS } = require('../data/dates');
const { draftDays } = require('../routes/wizard');

const AUTO_DRAFT_WHO = 'auto-draft';

function readConfig(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'auto_draft'").get();
  try {
    const cfg = row ? JSON.parse(row.value) : {};
    return {
      enabled: cfg.enabled !== false,
      weekday: Number.isInteger(cfg.weekday) && cfg.weekday >= 1 && cfg.weekday <= 7 ? cfg.weekday : 5,
      hour: Number.isInteger(cfg.hour) && cfg.hour >= 0 && cfg.hour <= 23 ? cfg.hour : 19,
    };
  } catch (e) {
    return { enabled: true, weekday: 5, hour: 19 };
  }
}

// IST calendar facts for an instant: date string, ISO weekday (1=Mon), hour.
function istParts(now) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = ((shifted.getUTCDay() + 6) % 7) + 1;
  return { date: todayStr(now), isoWeekday, hour: shifted.getUTCHours() };
}

// The Monday after `date` (never `date` itself, even if it is a Monday).
function nextMonday(date, isoWeekday) {
  return addDays(date, 8 - isoWeekday);
}

// Pure decision: which week (if any) is due for drafting at `now`.
function dueWeek(cfg, lastWeek, now) {
  if (!cfg.enabled) return null;
  const { date, isoWeekday, hour } = istParts(now);
  const reached = isoWeekday > cfg.weekday || (isoWeekday === cfg.weekday && hour >= cfg.hour);
  if (!reached) return null;
  const week = nextMonday(date, isoWeekday);
  return week === lastWeek ? null : week;
}

function runAutoDraftIfDue(db, now = new Date()) {
  const cfg = readConfig(db);
  const last = db.prepare("SELECT value FROM settings WHERE key = 'auto_draft_last_week'").get();
  const week = dueWeek(cfg, last ? last.value : null, now);
  if (!week) return null;
  const slots = draftDays(db, AUTO_DRAFT_WHO, { from: week, days: 7 });
  db.prepare("INSERT INTO settings (key, value) VALUES ('auto_draft_last_week', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(week);
  return { week, to: addDays(week, 6), meals: slots.length };
}

// Wires the check into a running server: once at boot, then every 15 minutes,
// for every household DB. Errors are logged, never thrown into the process.
function startAutoDraft(dbByHousehold, { intervalMs = 15 * 60 * 1000, log = console } = {}) {
  const tick = () => {
    for (const [household, db] of Object.entries(dbByHousehold)) {
      try {
        const result = runAutoDraftIfDue(db);
        if (result) log.log(`[auto-draft] ${household}: drafted ${result.meals} meals for ${result.week}..${result.to}`);
      } catch (err) {
        log.error(`[auto-draft] ${household}: ${err.message}`);
      }
    }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { runAutoDraftIfDue, startAutoDraft, dueWeek, istParts, nextMonday, readConfig, AUTO_DRAFT_WHO };
