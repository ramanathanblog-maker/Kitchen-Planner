// Home Assistant feed (step 4, PK 2026-12: "this app needs to behave with home
// assistant — needs to be displayed on dashboard"). One read-only JSON document
// shaped for HA's RESTful sensor: a short `state` (HA caps state at 255
// characters) plus everything else as attributes a Markdown/Entities card can
// template. HA only ever reads; nothing here writes.
const { getTodayDetail } = require('./today');
const { getShoppingData } = require('./shopping');
const { formatDateHuman } = require('./dates');

const SLOTS = ['morning', 'noon', 'night'];
const SLOT_TITLE = { morning: 'Morning', noon: 'Noon', night: 'Night' };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function nowSlotFor(istMinutes) {
  if (istMinutes < 13 * 60) return 'morning';
  if (istMinutes < 18 * 60 + 30) return 'noon';
  return 'night';
}

function mealSummary(detail) {
  const dishes = [
    ...detail.planned.map((d) => ({ en: d.name_en, ta: d.name_ta || d.name_en, eaten: !!d.actual_id, planned: true })),
    ...detail.extra.map((d) => ({ en: d.name_en, ta: d.name_ta || d.name_en, eaten: true, planned: false })),
  ];
  return {
    state: detail.state, // none | planned | partial | eaten
    dishes,
    text_en: dishes.map((d) => d.en).join(', ') || 'Nothing planned',
    text_ta: dishes.map((d) => d.ta).join(', ') || '—',
  };
}

function truncate(s, n) {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

function getHaFeed(db, { today, istMinutes }) {
  const detail = getTodayDetail(db, today);
  const now = nowSlotFor(istMinutes);
  const meals = Object.fromEntries(SLOTS.map((s) => [s, mealSummary(detail.slots[s])]));
  const shop = getShoppingData(db, { today, view: 'tomorrow' });
  const toBuy = [
    ...shop.aisles.flatMap((a) => a.items.filter((e) => !e.ticked).map((e) => ({ en: e.name_en, ta: e.name_ta || e.name_en, for: e.for }))),
    ...shop.manual.filter((m) => !m.done_at).map((m) => ({ en: m.name_en, ta: m.name_ta || m.name_en, for: 'added by hand' })),
  ];
  const special = (detail.special_day || []).map((s) => {
    const no = [s.restricts_onion ? 'onion' : null, s.restricts_garlic ? 'garlic' : null].filter(Boolean);
    return `${s.name}${no.length ? ` · no ${no.join(', no ')}` : ''}`;
  });
  const d = new Date(`${today}T00:00:00Z`);
  return {
    // The headline: what's on for the meal happening now.
    state: truncate(`${SLOT_TITLE[now]}: ${meals[now].text_en}`, 250),
    date: today,
    date_label: `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
    now_slot: now,
    special_day: special.length ? special.join(' · ') : null,
    morning: meals.morning,
    noon: meals.noon,
    night: meals.night,
    shopping_tomorrow: {
      date: shop.range.from,
      date_label: formatDateHuman(shop.range.from),
      count: toBuy.length,
      items: toBuy,
      text_en: toBuy.map((i) => i.en).join(', ') || 'Nothing to buy',
      text_ta: toBuy.map((i) => i.ta).join(', ') || '—',
    },
    updated_at: new Date().toISOString(),
  };
}

module.exports = { getHaFeed, nowSlotFor };
