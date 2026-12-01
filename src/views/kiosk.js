// Wall display / Home Assistant card (step 4, PK 2026-12). Read-only, no
// identity, large type. Server-rendered on first load (a monitor that's just
// been power-cycled must show real data immediately), then refreshes every ~5
// min; a failed poll leaves the last good render on screen rather than
// blanking. Consumes only /api/display/* client-side.
//   /display                      full kiosk (1280×800 and up): four columns —
//                                 morning, noon, night, buy for tomorrow
//   /display?compact=1&theme=dark for a Home Assistant Webpage card
const { pageShell, escapeHtml, jsonForAttr, dishName, SLOT_META } = require('./layout');

function mealColumn(slotKey, detail, isNow) {
  const meta = SLOT_META[slotKey];
  const dishes = [...detail.planned, ...detail.extra];
  return `<section class="card card--${slotKey} kiosk-meal">
    <div class="card__top"><div><span class="card__slot">${meta.title}</span><span class="card__kind">${meta.kind}</span></div>${
      isNow ? '<span class="now">Now</span>' : detail.state === 'eaten' ? '<span class="state state--done">eaten</span>' : ''
    }</div>
    ${dishes.length ? `<ul class="list">${dishes.map((d) => `<li class="list__row">${dishName(d)}</li>`).join('')}</ul>` : '<p class="card__empty">Nothing planned.</p>'}
  </section>`;
}

function renderKiosk({ detail, shopping, nowSlot = null, compact = false }) {
  const special = detail.special_day && detail.special_day.length
    ? `<span class="ribbon">${escapeHtml(detail.special_day.map((s) => {
        const no = [s.restricts_onion ? 'onion' : null, s.restricts_garlic ? 'garlic' : null].filter(Boolean);
        return `${s.name}${no.length ? ` · no ${no.join(', no ')}` : ''}`;
      }).join(' · '))}</span>`
    : '';
  const toBuy = [
    ...shopping.aisles.flatMap((a) => a.items.filter((e) => !e.ticked)),
    ...shopping.manual.filter((m) => !m.done_at),
  ];
  const d = new Date(`${detail.date}T00:00:00Z`);
  const longDate = `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]} · ${d.getUTCDate()} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()]}`;

  const body = `
  <div class="kiosk-wrap${compact ? ' kiosk-wrap--compact' : ''}" x-data="kioskView(${jsonForAttr(detail.date)})" x-init="setInterval(refresh, 5 * 60 * 1000)">
    <header class="kiosk-head">
      <div><span class="eyebrow">${escapeHtml(longDate)}</span>${compact ? '' : '<h1>Today’s menu</h1>'}</div>
      ${special}
    </header>
    <div class="kiosk-grid">
      ${['morning', 'noon', 'night'].map((k) => mealColumn(k, detail.slots[k], k === nowSlot)).join('')}
      <section class="card kiosk-shop">
        <div class="card__top"><span class="card__slot">Buy for tomorrow</span></div>
        ${toBuy.length
          ? `<ul class="list">${toBuy.slice(0, compact ? 6 : 9).map((e) => `<li class="list__row">${dishName(e)}</li>`).join('')}</ul>${toBuy.length > (compact ? 6 : 9) ? `<p class="hint">and ${toBuy.length - (compact ? 6 : 9)} more</p>` : ''}`
          : '<p class="card__empty">Nothing needed.</p>'}
      </section>
    </div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function kioskView(renderedForDate) {
      return {
        async refresh() {
          // IST is a fixed UTC+5:30 offset — the kiosk rolls over at IST
          // midnight, whatever the device's own clock zone.
          const nowDate = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
          if (nowDate !== renderedForDate) { window.location.reload(); return; }
          try {
            // Reachability probe first: a bare reload during a network blip
            // would replace the display with the browser's error page.
            const res = await fetch('/api/display/today');
            if (!res.ok) return;
            window.location.reload();
          } catch (e) {
            // network blip — keep the last good render on screen
          }
        },
      };
    }
  </script>`;
  return pageShell({ title: compact ? 'Kitchen card' : 'Kiosk', bodyHtml: body, kiosk: true, requireEditor: false });
}

module.exports = { renderKiosk };
