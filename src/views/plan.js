// Week (step 3, PK design review 2026-12). A strip of seven days; tap one to
// see its three meals below (all seven are server-rendered, the strip just
// switches between them — no reload). Drafted dishes (Friday auto-draft or
// "Draft the week") are tagged until someone accepts them ("Looks good") or
// touches that meal.
const { pageShell, escapeHtml, jsonForAttr, ICONS, SLOT_META } = require('./layout');
const { formatDateHuman, addDays } = require('../data/dates');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function weekTitle(start, end) {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  return s.getUTCMonth() === e.getUTCMonth()
    ? `${s.getUTCDate()} – ${e.getUTCDate()} ${MONTHS[s.getUTCMonth()]}`
    : `${s.getUTCDate()} ${MONTHS[s.getUTCMonth()].slice(0, 3)} – ${e.getUTCDate()} ${MONTHS[e.getUTCMonth()].slice(0, 3)}`;
}

function weekLabel(start, today) {
  if (start <= today && today <= addDays(start, 6)) return 'This week';
  if (start > today && start <= addDays(today, 7)) return 'Next week';
  return start > today ? 'Coming up' : 'Earlier';
}

function slotCard(day, slotKey, { editor, today }) {
  const meta = SLOT_META[slotKey];
  const s = day.slots[slotKey];
  const mealHref = `/plan/${day.date}/${slotKey}`;
  const editable = !(day.date < today && editor !== 'PK');
  const head = `<div class="card__top"><div><span class="card__slot">${meta.title}</span><span class="card__kind">${meta.kind}</span></div>${
    s.drafted ? `<span class="drafted">${ICONS.spark} drafted</span>` : s.eaten ? '<span class="state state--done">eaten</span>' : ''
  }</div>`;
  if (!s.dishes.length) {
    const eatenLine = s.eatenOnly.length ? `<div class="one-line">${s.eatenOnly.map((d) => escapeHtml(d.name_ta || d.name_en)).join(' · ')}</div><p class="hint">eaten, not planned</p>` : '';
    const actions = !editable
      ? ''
      : slotKey === 'night'
        ? `<a class="btn btn-soft" href="${mealHref}">Plan night</a>`
        : `<button class="btn btn-soft" :disabled="busy" @click="suggest(${jsonForAttr(day.date)}, ${jsonForAttr(slotKey)})">${ICONS.spark} Suggest</button><a class="btn btn-soft" href="${mealHref}">Pick myself</a>`;
    return `<section class="card card--${slotKey} card--compact">${head}${eatenLine || (actions ? '' : '<p class="card__empty">Nothing planned.</p>')}<div class="row-actions" style="margin-top:0">${actions}</div></section>`;
  }
  return `<section class="card card--${slotKey} card--compact">${head}
    <a href="${mealHref}" style="color:inherit;text-decoration:none;display:block">
      <div class="one-line">${s.dishes.map((d) => escapeHtml(d.name_ta || d.name_en)).join(' · ')}</div>
      <div class="muted small" style="margin-top:4px">${s.dishes.map((d) => escapeHtml(d.name_en)).join(' · ')}</div>
    </a>
    ${s.warning ? `<p class="composition-banner">${escapeHtml(String(s.warning.message).replace(/\s+planned for \w+ on \d{4}-\d{2}-\d{2}\.?$/, ''))}</p>` : ''}
    <div class="row-actions" style="margin-top:var(--s-3)"><a class="btn btn-soft" href="${mealHref}">${editable ? 'Open' : 'View'}</a></div>
  </section>`;
}

function renderWeek(week, { editor = null, today, selected }) {
  const { start, end, days } = week;
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const strip = days
    .map((d) => {
      const dt = new Date(`${d.date}T00:00:00Z`);
      const dots = ['morning', 'noon', 'night'].map((k) => `<i class="${d.slots[k].dishes.length || d.slots[k].eatenOnly.length ? `on-${k}` : ''}"></i>`).join('');
      return `<a class="strip__day" href="/plan?start=${start}&day=${d.date}" :aria-pressed="day === ${jsonForAttr(d.date)}" @click.prevent="day = ${jsonForAttr(d.date)}"${
        d.date === today ? ' aria-current="date"' : ''
      }><span class="strip__wd">${dayNames[dt.getUTCDay()]}</span><span class="strip__n">${dt.getUTCDate()}</span><span class="strip__dots">${dots}</span></a>`;
    })
    .join('');

  const dayPanels = days
    .map((d) => {
      const ribbon = d.specialDay && d.specialDay.length
        ? `<p><span class="ribbon">${d.specialDay.map((s) => {
            const no = [s.restricts_onion ? 'onion' : null, s.restricts_garlic ? 'garlic' : null].filter(Boolean);
            return `${escapeHtml(s.name)}${no.length ? ` · no ${no.join(', no ')}` : ''}`;
          }).join(' · ')}</span></p>`
        : '';
      const rel = d.date === today ? 'Today' : d.date === addDays(today, 1) ? 'Tomorrow' : '';
      return `<div x-show="day === ${jsonForAttr(d.date)}"${d.date === selected ? '' : ' style="display:none"'}>
        <p class="eyebrow" style="margin:0 0 var(--s-3)">${rel ? `${rel} · ` : ''}${escapeHtml(formatDateHuman(d.date))}</p>
        ${ribbon}
        ${['morning', 'noon', 'night'].map((k) => slotCard(d, k, { editor, today })).join('')}
      </div>`;
    })
    .join('');

  const banner = week.drafted
    ? `<div class="draft-banner">
        <span class="eyebrow">Drafted for you</span>
        <p>${week.drafted} dish${week.drafted === 1 ? ' is' : 'es are'} waiting for a look. Change anything, or keep them as they are.</p>
        <div class="row-actions" style="margin:0">
          <button class="btn btn-light" :disabled="busy" @click="acceptDrafts()">Looks good</button>
          <button class="btn btn-ghost" @click="day = ${jsonForAttr(week.firstDraftedDate)}">Review day by day</button>
        </div></div>`
    : '';

  const body = `
  <div x-data="weekView(${jsonForAttr({ start, end, day: selected })})">
    <div class="hello">
      <div class="hello__text"><div class="hello__hi">${weekLabel(start, today)}</div><h1 class="hello__day" style="font-size:1.625rem;line-height:1.1">${escapeHtml(weekTitle(start, end))}</h1></div>
      ${start <= today && today <= end ? '' : `<a class="pill-small" href="/plan">Today</a>`}
      <div class="day-nav">
        <a class="btn btn--icon" href="/plan?start=${addDays(start, -7)}" aria-label="Previous week">${ICONS.prev}</a>
        <a class="btn btn--icon" href="/plan?start=${addDays(start, 7)}" aria-label="Next week">${ICONS.next}</a>
      </div>
    </div>
    ${banner}
    <nav class="strip" aria-label="Days">${strip}</nav>
    ${dayPanels}
    ${week.emptyFillable ? `<button class="btn btn--quiet btn--block" :disabled="busy" @click="draftWeek()">${ICONS.spark} Draft the ${week.emptyFillable} empty morning${week.emptyFillable === 1 ? '' : 's'} and noon${week.emptyFillable === 1 ? '' : 's'}</button>` : ''}
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function weekView(cfg) {
      return {
        day: cfg.day,
        busy: false,
        async run(fn) { if (this.busy) return; this.busy = true; try { await fn(); } finally { this.busy = false; } },
        go() { location.href = '/plan?start=' + cfg.start + '&day=' + this.day; },
        suggest(date, slot) { return this.run(async () => { const r = await kpPost('/api/wizard/fill', { date, slot }); if (r.ok) { this.day = date; this.go(); } }); },
        draftWeek() { return this.run(async () => { const r = await kpPost('/api/wizard/fill-week', { from: cfg.start, days: 7 }); if (r.ok) this.go(); }); },
        acceptDrafts() { return this.run(async () => { const r = await kpPost('/api/wizard/accept-drafts', { from: cfg.start, to: cfg.end }); if (r.ok) this.go(); }); },
      };
    }
  </script>`;
  return pageShell({ title: 'Week', activeTab: 'plan', bodyHtml: body, editor });
}

// Old name kept for any caller still importing it.
const renderPlan = renderWeek;

module.exports = { renderWeek, renderPlan, weekTitle };
