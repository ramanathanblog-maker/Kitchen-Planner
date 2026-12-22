// Today (step 3, PK design review 2026-12: "v2 daily"). One card per meal,
// the one happening now first. Each dish swipes right when eaten, left to
// remove (with real buttons for keyboards/screen readers). Noon and night get
// "Kids want something else" — log what the kids ate instead, one tap.
// Past days: plans stay locked for RP/PS (server-enforced), but what was eaten
// can always be logged or corrected.
const { pageShell, escapeHtml, jsonForAttr, dishName, thumbHtml, ICONS, SLOT_META } = require('./layout');
const { formatDateHuman, addDays } = require('../data/dates');
const { longDate } = require('./wizard');

const KIDS_SLOTS = new Set(['noon', 'night']);

// Which meal is "now" (IST hour): the rice meal until 1 pm, tiffin until
// 6:30 pm, then night.
function nowSlot(istMinutes) {
  if (istMinutes < 13 * 60) return 'morning';
  if (istMinutes < 18 * 60 + 30) return 'noon';
  return 'night';
}

function greeting(istMinutes) {
  if (istMinutes < 12 * 60) return 'Good morning';
  if (istMinutes < 17 * 60) return 'Good afternoon';
  return 'Good evening';
}

function dishRowHtml(d, { slotKey, kind, planEditable }) {
  // kind: 'planned' (maybe eaten already) or 'extra' (eaten, not planned)
  const eaten = kind === 'extra' || !!d.actual_id;
  const canRemove = eaten ? true : planEditable;
  const canEat = !eaten;
  const removeArgs = eaten ? `'actual_meals', ${d.actual_id}` : `'plans', ${d.plan_id}`;
  const name = escapeHtml(d.name_en);
  const inner = `<div class="drow">${thumbHtml(d, { size: 'sm' })}${dishName(d)}${eaten ? '<span class="state state--done">eaten</span>' : ''}</div>`;
  if (!canEat && !canRemove) return `<div class="swipe__row">${inner}</div>`;
  return `<div class="swipe" data-dir=""
      @pointerdown="swipeStart($event)" @pointermove="swipeMove($event)" @pointerup="swipeEnd($event)" @pointercancel="swipeCancel($event)"
      data-can-eat="${canEat ? 1 : 0}" data-can-remove="${canRemove ? 1 : 0}"
      data-eat="${canEat ? `${slotKey}|${d.id}` : ''}" data-remove="${canRemove ? (eaten ? `actual_meals|${d.actual_id}` : `plans|${d.plan_id}`) : ''}">
    <div class="swipe__under" aria-hidden="true"><span class="swipe__label swipe__label--done">${ICONS.check} Eaten</span><span class="swipe__label swipe__label--remove">Remove</span></div>
    <div class="swipe__row">${inner}</div>
    <span class="kb-actions">
      ${canEat ? `<button class="btn" :disabled="busy" @click="markOne(${jsonForAttr(slotKey)}, ${d.id})">Mark ${name} eaten</button>` : ''}
      ${canRemove ? `<button class="btn" :disabled="busy" @click="removeDish(${removeArgs})">Remove ${name}</button>` : ''}
    </span>
  </div>`;
}

function slotCardHtml({ date, slotKey, detail, isNow, planEditable, compact }) {
  const meta = SLOT_META[slotKey];
  const mealHref = `/plan/${date}/${slotKey}?from=today`;
  const stateLabel = {
    none: '',
    planned: '<span class="state">planned</span>',
    partial: '<span class="state state--warn">partly eaten</span>',
    eaten: '<span class="state state--done">eaten</span>',
  }[detail.state];
  const head = `<div class="card__top"><div><span class="card__slot">${meta.title}</span><span class="card__kind">${meta.kind}</span></div>${isNow ? '<span class="now">Now</span>' : stateLabel}</div>`;

  if (detail.state === 'none') {
    const actions = !planEditable
      ? '<p class="muted small" style="margin:0">Nothing was planned. You can still log what was eaten.</p><button class="btn btn-soft" @click="openOverride(' + jsonForAttr(slotKey) + ')">Log what was eaten</button>'
      : slotKey === 'night'
        ? `<a class="btn btn-soft" href="${mealHref}">Plan night</a>`
        : `<button class="btn btn-ink" :disabled="busy" @click="suggest(${jsonForAttr(slotKey)})">${ICONS.spark} Suggest a meal</button><a class="btn btn-soft" href="${mealHref}">Pick myself</a>`;
    return `<section class="card card--${slotKey} card--compact rise" data-slot="${slotKey}">${head}<p class="card__empty">Nothing planned yet.</p><div class="row-actions" style="margin-top:0">${actions}</div></section>`;
  }

  // An eaten meal that isn't "now" folds to one line, so the day reads at a glance.
  if (compact && detail.state === 'eaten') {
    const names = [...detail.planned, ...detail.extra].map((d) => escapeHtml(d.name_ta || d.name_en)).join(' · ');
    return `<section class="card card--${slotKey} card--compact rise" data-slot="${slotKey}">${head}<div class="one-line">${names}</div>
      <div class="row-actions" style="margin-top:var(--s-2)"><button class="btn btn--quiet" style="padding:0" @click="expand(${jsonForAttr(slotKey)})">Show dishes</button></div>
      <template x-if="expanded.includes(${jsonForAttr(slotKey)})"><div>${[...detail.planned.map((d) => dishRowHtml(d, { slotKey, kind: 'planned', planEditable })), ...detail.extra.map((d) => dishRowHtml(d, { slotKey, kind: 'extra', planEditable }))].join('')}</div></template>
    </section>`;
  }

  const rows = [
    ...detail.planned.map((d) => dishRowHtml(d, { slotKey, kind: 'planned', planEditable })),
    ...detail.extra.map((d) => dishRowHtml(d, { slotKey, kind: 'extra', planEditable })),
  ].join('');
  const leftToEat = detail.planned.some((p) => !p.actual_id);
  const actions = [
    leftToEat ? `<button class="btn btn-ink" :disabled="busy" @click="logSlot(${jsonForAttr(slotKey)})">${ICONS.check} Eaten as planned</button>` : '',
    KIDS_SLOTS.has(slotKey) ? `<button class="btn btn-soft" :disabled="busy" @click="openKids(${jsonForAttr(slotKey)})">Kids want something else</button>` : '',
    `<button class="btn btn--quiet" @click="openOverride(${jsonForAttr(slotKey)})">Something else was eaten</button>`,
    planEditable ? `<a class="btn btn--quiet" href="${mealHref}">Change</a>` : '',
  ].join('');
  const kidsNote = detail.kidsSwaps.length ? '<p class="hint">Kids had something else this time.</p>' : '';
  return `<section class="card card--${slotKey} rise" data-slot="${slotKey}">${head}${rows}
    ${detail.planned.some((p) => !p.actual_id) || detail.planned.length ? '<p class="hint">Swipe a dish right when it’s eaten · left to remove</p>' : ''}${kidsNote}
    <div class="row-actions">${actions}</div></section>`;
}

// Today's tithi from HA's sensor.panchangam_tithis (src/data/haTithi.js):
// "நவமீ" when one tithi holds at sunrise, noon and sunset; otherwise each
// change with when it is in force, e.g. "நவமீ · தஶமீ by sunset".
const TITHI_MOMENTS = [['sunrise', ''], ['noon', 'from noon'], ['sunset', 'by sunset']];
function tithiHtml(t) {
  if (!t) return '';
  const parts = [];
  let last = null;
  for (const [key, label] of TITHI_MOMENTS) {
    if (t[key] === last) continue;
    last = t[key];
    parts.push(`<span lang="ta">${escapeHtml(t[key])}</span>${parts.length && label ? ` <span class="muted">${label}</span>` : ''}`);
  }
  return `<div class="hello__tithi">Tithi · ${parts.join(' · ')}</div>`;
}

// PK only: one quiet line when an update is waiting (PK 2026-12-22).
function updateNotice(editor) {
  if (editor !== 'PK') return '';
  const n = require('../data/updates').updatesWaiting();
  return n ? `<a class="notice notice--leaf" href="/kitchen/updates" style="display:block;text-decoration:none">Update available — ${n} change${n === 1 ? '' : 's'}. <strong>Have a look →</strong></a>` : '';
}

function renderToday(todayData, { editor = null, today, istMinutes = 12 * 60, tithi = null } = {}) {
  const { date, special_day: specialDay, slots } = todayData;
  const isToday = date === today;
  const planEditable = !(date < today && editor !== 'PK');
  const current = isToday ? nowSlot(istMinutes) : null;
  const order = current ? [current, ...['morning', 'noon', 'night'].filter((s) => s !== current)] : ['morning', 'noon', 'night'];
  const ribbon = specialDay && specialDay.length
    ? `<p><span class="ribbon">${specialDay.map((s) => {
        const no = [s.restricts_onion ? 'onion' : null, s.restricts_garlic ? 'garlic' : null].filter(Boolean);
        return `${escapeHtml(s.name)}${no.length ? ` · no ${no.join(', no ')}` : ''}`;
      }).join(' · ')}</span></p>`
    : '';
  const dayLabel = isToday ? '' : date === addDays(today, 1) ? 'Tomorrow · ' : date === addDays(today, -1) ? 'Yesterday · ' : '';

  const body = `
  <div x-data="todayView(${jsonForAttr({ date })})">
    <div class="hello">
      <div class="hello__text">
        <div class="hello__hi">${isToday ? `${greeting(istMinutes)}${editor ? ', ' + escapeHtml(editor) : ''}` : `${dayLabel}${longDate(date).split(' · ')[0]}`}</div>
        <h1 class="hello__day" style="font-size:1.625rem;line-height:1.1">${escapeHtml(formatDateHuman(date).replace(/^(\w+) /, (m, wd) => ({ Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' }[wd] || wd) + ', '))}</h1>
        ${isToday ? tithiHtml(tithi) : ''}
      </div>
      ${isToday ? '' : '<a class="pill-small" href="/">Today</a>'}
      <div class="day-nav">
        <a class="btn btn--icon" href="/?date=${addDays(date, -1)}" aria-label="Previous day">${ICONS.prev}</a>
        <a class="btn btn--icon" href="/?date=${addDays(date, 1)}" aria-label="Next day">${ICONS.next}</a>
      </div>
    </div>
    ${ribbon}
    ${isToday ? updateNotice(editor) : ''}
    ${!planEditable ? '<div class="notice" role="status">Past days are locked for plans — ask PK to change one. You can still log what was eaten.</div>' : ''}
    ${order.map((slotKey) => slotCardHtml({ date, slotKey, detail: slots[slotKey], isNow: slotKey === current, planEditable, compact: slotKey !== current })).join('\n')}

    <template x-if="override">
      <div class="sheet-backdrop" @click.self="override = null">
        <div class="sheet" role="dialog" aria-modal="true">
          <div class="sheet__header">
            <span class="eyebrow" x-text="slotTitle(override) + ' · what was eaten'"></span>
            <h2 style="margin-top:6px">Something else was eaten</h2>
            <div class="search" style="position:static;padding:0;margin-top:var(--s-3)"><input type="search" x-model="overrideQ" placeholder="Find a dish…" aria-label="Find a dish"></div>
          </div>
          <div class="sheet__body">
            <p x-show="overrideLoading" class="muted small">Loading…</p>
            <ul class="list">
              <template x-for="s in overrideList()" :key="s.dishItemId">
                <li><button class="list__row" :disabled="busy" @click="logOther(s.dishItemId)">
                  <span class="list__main"><span class="dish"><span class="dish__ta" lang="ta" x-text="s.dishNameTa || s.dishName"></span><span class="dish__en" x-text="s.dishName"></span></span></span>${ICONS.chevron}</button></li>
              </template>
            </ul>
          </div>
          <div class="sheet__footer"><button class="btn btn--quiet" @click="override = null">Cancel</button></div>
        </div>
      </div>
    </template>

    <template x-if="kids">
      <div class="sheet-backdrop" @click.self="kids = null">
        <div class="sheet" role="dialog" aria-modal="true">
          <div class="sheet__header">
            <span class="eyebrow" x-text="kids.instead.length ? slotTitle(kids.slot) + ' · instead of ' + kids.instead.map((d) => d.name_en).join(', ') : slotTitle(kids.slot)"></span>
            <h2 style="margin-top:6px">What will the kids eat?</h2>
            <p class="muted small" style="margin:0">Ones they haven’t had lately. Tap one to log it.</p>
          </div>
          <div class="sheet__body">
            <p x-show="kidsLoading" class="muted small">Finding something…</p>
            <ul class="list">
              <template x-for="o in kidsList()" :key="o.dishItemId">
                <li><button class="list__row" :disabled="busy" @click="swapTo(o.dishItemId)">
                  <span class="list__main"><span class="dish"><span class="dish__ta" lang="ta" x-text="o.name_ta || o.name_en"></span><span class="dish__en" x-text="o.name_en"></span></span><span class="tick__for" x-text="o.reason"></span></span>${ICONS.chevron}</button></li>
              </template>
            </ul>
            <div class="search" style="position:static;padding:var(--s-2) 0 0"><input type="search" x-model="kidsQ" placeholder="Something else…" aria-label="Search all quick dishes"></div>
          </div>
          <div class="sheet__footer">
            <label class="check" x-show="kids.instead.length"><input type="checkbox" x-model="kidsRemember"> <span x-text="'Remember the kids skipped ' + kids.instead.map((d) => d.name_en).join(', ')"></span></label>
            <button class="btn btn--quiet" @click="kids = null">Cancel</button>
          </div>
        </div>
      </div>
    </template>

    <div class="toast" x-show="toast" x-cloak role="status" aria-live="polite"><span x-text="toast"></span></div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function todayView(cfg) {
      const titles = { morning: 'Morning', noon: 'Noon', night: 'Night' };
      return {
        date: cfg.date,
        busy: false,
        expanded: [],
        override: null, overrideQ: '', overrideAll: [], overrideLoading: false,
        kids: null, kidsQ: '', kidsLoading: false, kidsRemember: true,
        toast: '',
        _sw: null,
        slotTitle(k) { return titles[k] || k; },
        expand(k) { this.expanded = this.expanded.includes(k) ? this.expanded.filter((x) => x !== k) : [...this.expanded, k]; },
        say(msg) { this.toast = msg; setTimeout(() => { if (this.toast === msg) this.toast = ''; }, 3000); },
        async run(fn) {
          if (this.busy) return;
          this.busy = true;
          try { await fn(); } finally { this.busy = false; }
        },
        // One server-side transaction for the whole meal (audit #8).
        logSlot(slot) { return this.run(async () => { const r = await kpFetch('/api/plans/' + this.date + '/' + slot + '/log', { method: 'POST' }); if (r.ok) location.reload(); }); },
        markOne(slot, dishId) { return this.run(async () => { const r = await kpPost('/api/actual_meals', { date: this.date, slot, dish_item_id: dishId }); if (r.ok) location.reload(); }); },
        removeDish(table, rowId) { return this.run(async () => { const r = await kpFetch('/api/' + table + '/' + rowId, { method: 'DELETE' }); if (r.ok) location.reload(); }); },
        suggest(slot) { return this.run(async () => { const r = await kpPost('/api/wizard/fill', { date: this.date, slot }); if (r.ok) location.reload(); }); },
        // --- swipe: right = eaten, left = remove; anything under 90px snaps back
        swipeStart(e) {
          const el = e.currentTarget;
          this._sw = { el, x: e.clientX, y: e.clientY, dx: 0, active: false, id: e.pointerId };
        },
        swipeMove(e) {
          const s = this._sw; if (!s || s.id !== e.pointerId) return;
          const dx = e.clientX - s.x; const dy = e.clientY - s.y;
          if (!s.active) {
            if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy)) return;
            s.active = true; s.el.classList.add('is-dragging'); s.el.setPointerCapture(e.pointerId);
          }
          const allowRight = s.el.dataset.canEat === '1'; const allowLeft = s.el.dataset.canRemove === '1';
          s.dx = dx > 0 ? (allowRight ? dx : 0) : (allowLeft ? dx : 0);
          s.el.dataset.dir = s.dx > 0 ? 'right' : s.dx < 0 ? 'left' : '';
          s.el.querySelector('.swipe__row').style.transform = 'translateX(' + s.dx + 'px)';
        },
        swipeEnd(e) {
          const s = this._sw; this._sw = null; if (!s || !s.active) return;
          s.el.classList.remove('is-dragging');
          const row = s.el.querySelector('.swipe__row');
          if (s.dx > 90 && s.el.dataset.eat) {
            row.style.transform = 'translateX(100%)';
            const [slot, id] = s.el.dataset.eat.split('|');
            this.markOne(slot, Number(id));
          } else if (s.dx < -90 && s.el.dataset.remove) {
            row.style.transform = 'translateX(-100%)';
            const [table, id] = s.el.dataset.remove.split('|');
            this.removeDish(table, Number(id));
          } else {
            row.style.transform = ''; s.el.dataset.dir = '';
          }
        },
        swipeCancel() { const s = this._sw; this._sw = null; if (s) { s.el.classList.remove('is-dragging'); s.el.querySelector('.swipe__row').style.transform = ''; s.el.dataset.dir = ''; } },
        // --- something else was eaten
        async openOverride(slot) {
          this.override = slot; this.overrideQ = ''; this.overrideAll = []; this.overrideLoading = true;
          try {
            const res = await kpFetch('/api/suggest?date=' + this.date + '&slot=' + slot);
            if (!res.ok) { this.override = null; return; }
            this.overrideAll = (await res.json()).suggestions || [];
          } finally { this.overrideLoading = false; }
        },
        overrideList() {
          const q = this.overrideQ.trim().toLowerCase();
          const list = q ? this.overrideAll.filter((s) => (s.dishName + ' ' + (s.dishNameTa || '')).toLowerCase().includes(q)) : this.overrideAll;
          return list.slice(0, 40);
        },
        logOther(dishId) { return this.run(async () => { const r = await kpPost('/api/actual_meals', { date: this.date, slot: this.override, dish_item_id: dishId }); if (r.ok) location.reload(); }); },
        // --- kids want something else
        async openKids(slot) {
          this.kids = { slot, top: [], all: [], instead: [] }; this.kidsQ = ''; this.kidsRemember = true; this.kidsLoading = true;
          try {
            const res = await kpFetch('/api/kids/options?date=' + this.date + '&slot=' + slot);
            if (!res.ok) { this.kids = null; return; }
            this.kids = { slot, ...(await res.json()) };
          } finally { this.kidsLoading = false; }
        },
        kidsList() {
          if (!this.kids) return [];
          const q = this.kidsQ.trim().toLowerCase();
          if (!q) return this.kids.top;
          return this.kids.all.filter((o) => (o.name_en + ' ' + (o.name_ta || '')).toLowerCase().includes(q)).slice(0, 20);
        },
        swapTo(dishId) {
          return this.run(async () => {
            const r = await kpPost('/api/kids/swap', { date: this.date, slot: this.kids.slot, dish_item_id: dishId, remember: this.kidsRemember });
            if (r.ok) location.reload();
          });
        },
      };
    }
  </script>`;
  return pageShell({ title: isToday ? 'Today' : formatDateHuman(date), activeTab: 'today', bodyHtml: body, editor });
}

module.exports = { renderToday, nowSlot, tithiHtml };
