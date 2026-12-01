// The meal screen (pattern hub) and its course list — 2026-12 redesign
// (DECISIONS.md "2026-12 revisit" #2 and the PK design review: "v2 daily,
// v1 admin"). Never hard-code role/label strings: every row's role/label/max/
// filter_class/autofill comes from the meal_patterns settings row, read fresh
// on every render (amendment §8 guardrail, checked by a grep in the tests).
//
//   /plan/:date/:slot                 meal screen: everyday courses as cards with
//                                     ranked one-tap picks, the rest under "Add
//                                     more", "Suggest the rest" fills the core.
//   /plan/:date/:slot/:row            course list: search + every dish grouped by
//                                     class/family, blocked ones visible with why.
//   /plan/:date/:slot/:row/:familyId  one family's dishes (old deep links).
const { pageShell, escapeHtml, jsonForAttr, dishName, thumbHtml, tileNameClass, tamilBreakHints, ICONS, SLOT_META } = require('./layout');
const { rowSlug } = require('../data/wizard');
const { formatDateHuman } = require('../data/dates');

const LOCKED_MESSAGE = 'past days are locked — ask PK to change this';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function longDate(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} · ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

// The engine's zero-leads message ends "… planned for morning on 2026-12-02." —
// redundant on a screen that already says which meal and day it is.
function leadWarningText(warning) {
  return String(warning.message || '').replace(/\s+planned for \w+ on \d{4}-\d{2}-\d{2}\.?$/, '') + ' yet';
}

function fromQuery(from) {
  return from ? `?from=${encodeURIComponent(from)}` : '';
}

function specialDayRibbon(specialDay) {
  if (!specialDay || !specialDay.length) return '';
  const parts = specialDay.map((s) => {
    const no = [s.restricts_onion ? 'onion' : null, s.restricts_garlic ? 'garlic' : null].filter(Boolean);
    return `${escapeHtml(s.name)}${no.length ? ` · no ${no.join(', no ')}` : ''}`;
  });
  return `<p><span class="ribbon">${parts.join(' · ')}</span></p>`;
}

// ---------- Meal screen ----------

function chosenRowHtml(c, locked) {
  return `<div class="drow">${thumbHtml(c, { size: 'sm' })}${dishName(c)}${
    locked
      ? ''
      : `<button class="btn btn--icon chosen__remove" :disabled="busy" @click="removePlan(${c.plan_id})" aria-label="Remove ${escapeHtml(c.name_en)}">${ICONS.close}</button>`
  }</div>`;
}

function picksHtml(row, slug, moreHref) {
  const picks = (row.picks || [])
    .map(
      (p) => `<button class="pick" :disabled="busy" @click="choose(${p.dishItemId}, ${jsonForAttr(slug)}, ${row.collapses_pattern ? 'true' : 'false'})"${
        p.note ? ` title="${escapeHtml(p.note)}"` : ''
      }>${dishName(p)}${p.usesHave ? '<span class="pick__flag" style="color:var(--leaf)">uses what you have</span>' : ''}${p.status === 'warn' ? '<span class="pick__flag">not ideal</span>' : ''}</button>`
    )
    .join('');
  return `<div class="picks">${picks}<a class="pick pick--more" href="${moreHref}">More</a></div>`;
}

function courseCardHtml({ date, slot, row, locked, from }) {
  const slug = rowSlug(row);
  const room = row.chosen.length < row.max;
  const moreHref = `/plan/${date}/${slot}/${slug}${fromQuery(from)}`;
  const count = row.max > 1 ? `<span class="course__count">${row.chosen.length} of ${row.max}</span>` : '';
  return `<section class="course-card" data-role="${escapeHtml(row.role)}">
    <div class="course__head"><span class="course__label">${escapeHtml(row.label)}</span>${count}</div>
    ${row.chosen.map((c) => chosenRowHtml(c, locked)).join('')}
    ${!locked && room ? picksHtml(row, slug, moreHref) : ''}
  </section>`;
}

function renderWizardHub(hub, { locked = false, editor = null, back = { href: '/plan', label: 'Week', key: 'week' } } = {}) {
  const { date, slot, rows, compositionWarning } = hub;
  const meta = SLOT_META[slot] || { title: slot, kind: '' };
  const from = back.key === 'today' ? 'today' : '';

  // Variety-rice-style collapse (amendment §4): a chosen collapses_pattern row
  // hides any row not in its collapsed_allows list.
  const collapseRow = rows.find((r) => r.collapses_pattern && r.chosen.length > 0);
  const visibleRows = collapseRow
    ? rows.filter((r) => r === collapseRow || (collapseRow.collapsed_allows || []).includes(r.role))
    : rows;
  // Everyday courses (autofill) and anything already chosen get a card; the
  // rest wait under "Add more" so the screen opens with 4 decisions, not 9.
  const cardRows = visibleRows.filter((r) => r.autofill || r.chosen.length > 0);
  const moreRows = visibleRows.filter((r) => !cardRows.includes(r));
  const anyChosen = rows.some((r) => r.chosen.length > 0);

  const seg = ['morning', 'noon', 'night']
    .map((s) => `<a href="/plan/${date}/${s}${fromQuery(from)}"${s === slot ? ' aria-current="page"' : ''}>${SLOT_META[s].title}</a>`)
    .join('');

  const moreHtml = moreRows.length
    ? `<section class="course-card" style="background:transparent;box-shadow:none;padding:var(--s-2) 0">
      <div class="course__head"><span class="course__label muted">${cardRows.length ? 'Add more' : 'Choose what to have'}</span></div>
      <div class="actions actions--row" style="margin:var(--s-2) 0 0;gap:var(--s-2)">
        ${moreRows
          .map((r) =>
            locked
              ? `<span class="btn" aria-disabled="true" title="${LOCKED_MESSAGE}">${escapeHtml(r.label)}</span>`
              : `<a class="btn" href="/plan/${date}/${slot}/${rowSlug(r)}${fromQuery(from)}" data-role="${escapeHtml(r.role)}">+ <span>${escapeHtml(r.label)}</span></a>`
          )
          .join('')}
      </div></section>`
    : '';

  const fillLabel = anyChosen ? 'Suggest the rest' : 'Suggest a meal';
  const actions = locked
    ? `<a class="btn btn-ink btn--block" href="${back.href}">Back</a>`
    : hub.canAutofill
      ? `<button class="btn btn-ink btn--block" :disabled="busy" @click="fill()">${ICONS.spark} ${fillLabel}</button>
         <a class="btn btn--quiet" href="${back.href}">Done</a>`
      : `<a class="btn btn-ink btn--block" href="${back.href}">Done</a>`;

  const have = hub.have || [];
  const haveIds = have.map((h) => h.id);
  const kitchenHref = `/plan/${date}/${slot}/kitchen?${[from ? `from=${encodeURIComponent(from)}` : '', haveIds.length ? `have=${haveIds.join(',')}` : ''].filter(Boolean).join('&')}`;
  const haveHtml = have.length
    ? `<p class="notice notice--leaf" style="justify-content:space-between;align-items:center">
        <span>Using what you have: ${have.map((h) => escapeHtml(h.name_ta || h.name_en)).join(', ')}</span>
        <a href="/plan/${date}/${slot}${fromQuery(from)}" style="color:inherit;font-weight:700">Clear</a></p>`
    : '';
  const body = `
  <div x-data="plannerView(${jsonForAttr({ date, slot, have: haveIds, hub: `/plan/${date}/${slot}${fromQuery(from)}` })})">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--s-2);margin:0 0 var(--s-3)">
      <p class="eyebrow" style="margin:0">${longDate(date)}</p>
      ${locked ? '' : `<a class="pill-small" href="${kitchenHref}">What’s in the kitchen?</a>`}
    </div>
    <nav class="seg" aria-label="Meal">${seg}</nav>
    ${haveHtml}
    <h1 class="visually-hidden">${meta.title}</h1>
    ${specialDayRibbon(hub.specialDay)}
    ${locked ? `<div class="notice" role="status">${LOCKED_MESSAGE}</div>` : ''}
    ${hub.note && !locked ? `<p class="page-head__sub" style="margin:0 0 var(--s-4)">${escapeHtml(hub.note)}</p>` : ''}
    ${compositionWarning && anyChosen ? `<p class="composition-banner" role="status">${escapeHtml(leadWarningText(compositionWarning))}</p>` : ''}
    ${cardRows.map((r) => courseCardHtml({ date, slot, row: r, locked, from })).join('\n')}
    ${moreHtml}
    <div class="actions">${actions}</div>
    ${sheetsHtml()}
  </div>
  ${plannerScript()}`;
  return pageShell({ title: `${meta.title} · ${formatDateHuman(date)}`, activeTab: 'plan', bodyHtml: body, editor, back });
}

// ---------- Course list ----------

function styleLabel(name) {
  return String(name || '').replace(/\s+Family$/i, '');
}

function searchText(...parts) {
  return escapeHtml(parts.filter(Boolean).join(' ').toLowerCase());
}

// One dish in a course list. The row itself is the Choose button; "⋯" opens
// the separate "Not this one" sheet (it teaches a rule, so it is never the same
// control as removing a chosen dish — audit UX #7).
function itemHtml(item, { slug, locked, collapses, familyName, familyCount, familyId = null, allowReject = true }) {
  const blocked = item.status === 'blocked';
  const warnFinding = item.status === 'warn' ? (item.findings || []).find((f) => f.severity === 'warn') : null;
  const reason = blocked ? item.reason || 'blocked' : warnFinding ? warnFinding.message : '';
  const name = { name_en: item.dishName, name_ta: item.dishNameTa, image: item.image };
  const disabled = blocked || locked;
  return `<div class="item" data-dish-item-id="${item.dishItemId}" data-search="${searchText(item.dishName, item.dishNameTa, familyName)}" x-show="matches($el)">
    <button class="item__choose" ${disabled ? 'disabled' : `:disabled="busy" @click="choose(${item.dishItemId}, ${jsonForAttr(slug)}, ${collapses ? 'true' : 'false'})"`}>
      ${thumbHtml(name, { size: 'sm' })}
      <span style="display:flex;flex-direction:column;min-width:0">${dishName(name)}${
        reason ? `<span class="item__reason${blocked ? '' : ' item__reason--warn'} js-reason">${escapeHtml(reason)}</span>` : '<span class="item__reason js-reason" hidden></span>'
      }${item.isPlaceholder ? '<span class="item__reason item__reason--warn">details not filled in yet</span>' : ''}</span>
      <span class="visually-hidden">Choose</span>
    </button>
    ${
      !locked && allowReject && !blocked
        ? `<button class="btn btn--icon" :disabled="busy" @click="reject(${item.dishItemId}, ${jsonForAttr(item.dishName)}, ${jsonForAttr(styleLabel(familyName || ''))}, ${Number(familyCount) || 0}, ${Number(familyId) || 0}, ${item.image && item.image.startsWith('/photos/') ? 'true' : 'false'})" aria-label="Not this one — ${escapeHtml(item.dishName)}">${ICONS.more}</button>`
        : ''
    }
  </div>`;
}

function groupHtml(group, { slug, locked, collapses, open, backHref }) {
  const familyHtml = group.families
    .map((fam) => {
      const items = (fam.evaluated || [])
        .map((i) => itemHtml(i, { slug, locked, collapses, familyName: fam.name, familyCount: fam.items.length, familyId: fam.id }))
        .join('');
      // "Missing a vegetable?" — straight into "What goes with what" for this style.
      const pairLink = locked ? '' : `<a class="btn btn--quiet" style="min-height:40px;padding:0" href="/kitchen/pairs/style/${fam.id}?back=${encodeURIComponent(backHref)}">+ Vegetables for ${escapeHtml(styleLabel(fam.name))}</a>`;
      return `<div class="group__family">${group.families.length > 1 ? `<span class="eyebrow">${escapeHtml(fam.name)}</span>` : ''}${items}${pairLink}</div>`;
    })
    .join('');
  const total = group.families.reduce((n, f) => n + f.items.length, 0);
  const allText = group.families.flatMap((f) => (f.evaluated || []).map((i) => `${i.dishName} ${i.dishNameTa || ''} ${f.name}`)).join(' ');
  return `<details class="group"${open ? ' open' : ''} :open="q.length > 0 ? true : ${open ? 'true' : 'false'}" data-search="${searchText(allText, group.name)}" x-show="matches($el)">
    <summary class="group__title"><span>${escapeHtml(group.name)} <span class="muted small" style="font-family:var(--font-body)">${total}</span></span>${ICONS.chevron}</summary>
    ${familyHtml}
  </details>`;
}

function renderWizardRole({ date, slot, row, rowSlug: slug, groups, carryover, chosen, editor = null, picks = [], locked = false, swapMode = false, from = '' }) {
  const meta = SLOT_META[slot] || { title: slot };
  const hubHref = `/plan/${date}/${slot}${fromQuery(from)}`;
  const collapses = !!row.collapses_pattern;
  const itemCount = groups.reduce((n, g) => n + g.families.reduce((m, f) => m + f.items.length, 0), 0);

  const carryoverHtml =
    carryover && carryover.length
      ? `<section class="group"><div class="group__title"><span>From this morning</span></div>
        ${carryover
          .map(
            (d) => `<div class="item"><button class="item__choose" ${locked ? 'disabled' : `:disabled="busy" @click="choose(${d.id}, ${jsonForAttr(slug)}, false)"`}>${thumbHtml(d, { size: 'sm' })}${dishName(d)}<span class="visually-hidden">Choose</span></button></div>`
          )
          .join('')}</section>`
      : '';

  const goodToday = picks.length
    ? `<p class="eyebrow" style="margin:var(--s-2) 0 var(--s-1)">Good today</p>
       <div class="picks">${picks
         .map((p) => `<button class="pick" :disabled="busy" @click="choose(${p.dishItemId}, ${jsonForAttr(slug)}, ${collapses ? 'true' : 'false'})">${dishName(p)}</button>`)
         .join('')}</div>`
    : '';

  const body = `
  <div x-data="plannerView(${jsonForAttr({ date, slot, slug, hub: hubHref, replace: swapMode })})">
    <header class="page-head" style="margin-bottom:var(--s-4)">
      <span class="eyebrow">${meta.title} · ${formatDateHuman(date)}</span>
      <h1>${escapeHtml(row.label)}</h1>
      ${row.max > 1 ? `<p class="page-head__sub">Up to ${row.max} · ${chosen.length} chosen</p>` : ''}
      ${swapMode && !locked ? '<p class="page-head__sub">Tap another to swap it in.</p>' : ''}
    </header>
    ${locked ? `<div class="notice" role="status">${LOCKED_MESSAGE}</div>` : ''}
    ${chosen.length ? `<div style="margin-bottom:var(--s-4)">${chosen.map((c) => chosenRowHtml(c, locked)).join('')}</div>` : ''}
    ${itemCount > 6 ? `<div class="search"><input type="search" x-model="q" placeholder="Search ${escapeHtml(row.label.toLowerCase())}…" aria-label="Search dishes"></div>` : ''}
    <div x-show="q.length === 0">${goodToday}</div>
    ${carryoverHtml}
    ${groups.map((g, i) => groupHtml(g, { slug, locked, collapses, open: groups.length <= 2 || i === 0, backHref: `/plan/${date}/${slot}/${slug}${fromQuery(from)}` })).join('\n')}
    ${groups.length === 0 && !(carryover && carryover.length) ? '<p class="meal__empty">No dishes fit this course for this meal.</p>' : ''}
    <div class="actions"><a class="btn" href="${hubHref}">Skip ${escapeHtml(row.label.toLowerCase())}</a>
      ${locked ? '' : '<a class="btn btn--quiet" href="/kitchen/pairs">Missing a dish or a style? Add it in “What goes with what”</a>'}</div>
    ${sheetsHtml()}
  </div>
  ${plannerScript()}`;
  return pageShell({ title: row.label, activeTab: 'plan', bodyHtml: body, editor, back: { href: hubHref, label: meta.title } });
}

function renderWizardItems({ date, slot, row, rowSlug: slug, familyId = null, familyName, items, editor = null, locked = false }) {
  const meta = SLOT_META[slot] || { title: slot };
  const hubHref = `/plan/${date}/${slot}`;
  const body = `
  <div x-data="plannerView(${jsonForAttr({ date, slot, slug, hub: hubHref })})">
    <header class="page-head" style="margin-bottom:var(--s-4)">
      <span class="eyebrow">${escapeHtml(row.label)} · ${meta.title} · ${formatDateHuman(date)}</span>
      <h1>${escapeHtml(familyName)}</h1>
    </header>
    ${locked ? `<div class="notice" role="status">${LOCKED_MESSAGE}</div>` : ''}
    <div>${items.map((i) => itemHtml(i, { slug, locked, collapses: !!row.collapses_pattern, familyName, familyCount: items.length, familyId })).join('')}</div>
    <div class="actions"><a class="btn" href="/plan/${date}/${slot}/${slug}">Skip</a></div>
    ${sheetsHtml()}
  </div>
  ${plannerScript()}`;
  return pageShell({ title: familyName, activeTab: 'plan', bodyHtml: body, editor, back: { href: `/plan/${date}/${slot}/${slug}`, label: row.label } });
}

// ---------- "What's in the kitchen?" ----------

const KITCHEN_TABS = [
  { key: 'veg', label: 'Vegetables', match: (c) => c === 'vegetable' },
  { key: 'greens', label: 'Greens', match: (c) => c === 'greens' },
  { key: 'other', label: 'Dal & more', match: (c) => c !== 'vegetable' && c !== 'greens' },
];

// Tap what's in the kitchen; the meal screen then ranks dishes that use it
// first. A filter for this visit (remembered on this phone for a few hours),
// never a stock record.
function renderKitchenPicker({ date, slot, ingredients, uses, selected, from = '', editor = null }) {
  const meta = SLOT_META[slot] || { title: slot };
  const useful = ingredients.filter((i) => uses[i.id] && uses[i.id].length);
  const hubBase = `/plan/${date}/${slot}${fromQuery(from)}`;
  const tiles = (t) =>
    useful
      .filter((i) => t.match(i.category))
      .map(
        (i) => `<button class="tile" :aria-pressed="picked.includes(${i.id})" @click="toggle(${i.id})">
          ${thumbHtml(i, { size: 'lg', round: true })}
          <span class="${tileNameClass(i.name_ta || i.name_en)}">${tamilBreakHints(i.name_ta || i.name_en)}</span>
          <span class="tile__en">${escapeHtml(i.name_en)}</span></button>`
      )
      .join('');
  const body = `
  <div x-data="kitchenView(${jsonForAttr({ selected, uses, hubBase, key: `kp-have-${date}-${slot}` })})">
    <span class="eyebrow">${meta.title} · ${formatDateHuman(date)} · cook from what you have</span>
    <h1 style="margin:var(--s-3) 0 var(--s-2);font-size:2.25rem">What’s in the kitchen?</h1>
    <p class="muted small">Tap what you have. Suggestions use these first.</p>
    <div class="seg" style="margin-top:var(--s-4)">${KITCHEN_TABS.map((t) => `<button :aria-pressed="tab === '${t.key}'" @click="tab = '${t.key}'">${t.label}</button>`).join('')}</div>
    ${KITCHEN_TABS.map((t) => `<div class="tiles" x-show="tab === '${t.key}'"${t.key === 'veg' ? '' : ' x-cloak'}>${tiles(t)}</div>`).join('')}
    <div class="actions" style="position:sticky;bottom:calc(var(--tab-bar-height) + env(safe-area-inset-bottom,0px) + var(--s-3));margin-top:var(--s-6)">
      <a class="btn btn-ink btn--block" :href="target()" x-text="label()">Show dishes</a>
    </div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function kitchenView(cfg) {
      let picked = cfg.selected.slice();
      if (!picked.length) {
        try { const saved = JSON.parse(localStorage.getItem(cfg.key) || 'null'); if (saved && Date.now() - saved.at < 6 * 3600e3) picked = saved.ids; } catch (e) {}
      }
      return {
        tab: 'veg',
        picked,
        toggle(id) {
          this.picked = this.picked.includes(id) ? this.picked.filter((x) => x !== id) : [...this.picked, id];
          try { localStorage.setItem(cfg.key, JSON.stringify({ at: Date.now(), ids: this.picked })); } catch (e) {}
        },
        count() {
          const dishes = new Set();
          for (const id of this.picked) for (const d of (cfg.uses[id] || [])) dishes.add(d);
          return dishes.size;
        },
        label() {
          if (!this.picked.length) return 'Back without a filter';
          const n = this.count();
          return 'Show ' + n + ' dish' + (n === 1 ? '' : 'es') + ' with these';
        },
        target() {
          return cfg.hubBase + (this.picked.length ? (cfg.hubBase.includes('?') ? '&' : '?') + 'have=' + this.picked.join(',') : '');
        },
      };
    }
  </script>`;
  return pageShell({ title: 'What’s in the kitchen?', activeTab: 'plan', bodyHtml: body, editor, back: { href: hubBase, label: meta.title } });
}

// ---------- Shared sheets + client behaviour ----------

function sheetsHtml() {
  return `
    <template x-if="collapseConfirm">
      <div class="sheet-backdrop" @click.self="collapseConfirm = null">
        <div class="sheet sheet--static" role="dialog" aria-modal="true">
          <span class="eyebrow">This replaces the meal</span>
          <h2 style="margin-top:6px">Choosing it will clear:</h2>
          <ul class="list" style="margin-bottom:var(--s-4)">
            <template x-for="d in collapseConfirm.dishes" :key="d.planId">
              <li class="list__row"><span class="list__main"><strong x-text="d.rowLabel"></strong> · <span x-text="d.name"></span></span></li>
            </template>
          </ul>
          <button class="btn btn-ink btn--block" :disabled="busy" @click="confirmChoose()">Continue</button>
          <button class="btn btn--quiet btn--block" @click="collapseConfirm = null">Cancel</button>
        </div>
      </div>
    </template>

    <template x-if="rejectDish">
      <div class="sheet-backdrop" @click.self="rejectDish = null">
        <div class="sheet sheet--static" role="dialog" aria-modal="true">
          <span class="eyebrow">This dish</span>
          <h2 style="margin:8px 0 6px" x-text="rejectDish.name"></h2>
          <p class="muted small">Should the planner remember why? It applies to everyone in the house.</p>
          <button class="btn btn--block" style="justify-content:space-between;min-height:56px" :disabled="busy" @click="teachDishCooldown()">
            <span>Not for a while</span><span class="muted" style="font-weight:500">about 90 days</span>
          </button>
          <p x-show="rejectIngredientsLoading" class="muted small" style="margin:var(--s-3) 0 0">Checking ingredients…</p>
          <template x-for="ing in rejectPrimaryIngredients" :key="ing.id">
            <button class="btn btn--block" style="justify-content:space-between;min-height:56px;margin-top:var(--s-2)" :disabled="busy" @click="teachIngredientAvoid(ing)">
              <span>We avoid <span x-text="ing.name_en"></span><span x-show="rejectDish.family"> in <span x-text="rejectDish.family"></span></span></span>
              <span class="muted" style="font-weight:500" x-show="rejectDish.familyCount > 1" x-text="'all ' + rejectDish.familyCount + ' dishes'"></span>
            </button>
          </template>
          <button class="btn btn--quiet btn--block" style="margin-top:var(--s-2)" @click="rejectDish = null">Just not today</button>
          <div class="row-actions" style="justify-content:center;border-top:1px solid var(--rule);padding-top:var(--s-3);margin-top:var(--s-3)">
            <button class="btn btn--quiet" @click="kpPickPhoto('dish', rejectDish.id)">Use my own photo</button>
            <button class="btn btn--quiet btn--danger" x-show="rejectDish.ownPhoto" @click="kpRemovePhoto('dish', rejectDish.id)">Remove my photo</button>
          </div>
          <a class="btn btn--quiet btn--block" x-show="rejectDish.familyId" :href="'/kitchen/pairs/style/' + rejectDish.familyId + '?back=' + encodeURIComponent(location.pathname + location.search)">See every vegetable for <span x-text="rejectDish.family" style="margin-left:4px"></span></a>
        </div>
      </div>
    </template>

    <div class="toast" x-show="toast" x-cloak role="status" aria-live="polite">
      <span x-text="toast && toast.message"></span>
      <button class="btn" x-show="toast && toast.eventId" @click="undoToast()">Undo</button>
    </div>`;
}

function plannerScript() {
  return `<script src="/alpine.min.js" defer></script>
  <script>
    function plannerView(cfg) {
      return {
        q: '',
        busy: false,
        collapseConfirm: null,
        rejectDish: null,
        rejectPrimaryIngredients: [],
        rejectIngredientsLoading: false,
        toast: null,
        matches(el) {
          if (!this.q) return true;
          return (el.dataset.search || '').includes(this.q.trim().toLowerCase());
        },
        async choose(dishItemId, rowSlug, collapses) {
          if (this.busy) return;
          this.busy = true;
          try {
            if (collapses) {
              const previewRes = await kpFetch('/api/wizard/collapse-preview?date=' + cfg.date + '&slot=' + cfg.slot);
              if (!previewRes.ok) return;
              const preview = await previewRes.json();
              if (preview.dishes.length > 0) {
                this.collapseConfirm = { dishItemId, rowSlug, dishes: preview.dishes };
                return;
              }
            }
            await this.doChoose(dishItemId, rowSlug);
          } finally {
            this.busy = false;
          }
        },
        async confirmChoose() {
          const c = this.collapseConfirm;
          this.collapseConfirm = null;
          this.busy = true;
          try { await this.doChoose(c.dishItemId, c.rowSlug); } finally { this.busy = false; }
        },
        // One call: /choose also clears rows a variety-rice choice hides, in the
        // same transaction (audit #10).
        async doChoose(dishItemId, rowSlug) {
          const res = await kpPost('/api/wizard/choose', { date: cfg.date, slot: cfg.slot, rowSlug: rowSlug || cfg.slug, dishItemId, replace: !!cfg.replace });
          if (!res.ok) return;
          window.location.href = cfg.hub;
        },
        async removePlan(planId) {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/plans/' + planId, { method: 'DELETE' });
            if (res.ok) window.location.reload();
          } finally {
            this.busy = false;
          }
        },
        async fill() {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await kpPost('/api/wizard/fill', { date: cfg.date, slot: cfg.slot, have: cfg.have || [] });
            if (res.ok) window.location.reload();
          } finally {
            this.busy = false;
          }
        },
        showToast(message, eventId, dishItemId) {
          const t = { message, eventId, dishItemId };
          this.toast = t;
          setTimeout(() => { if (this.toast === t) this.toast = null; }, 6000);
        },
        async undoToast() {
          if (!this.toast || !this.toast.eventId || this.busy) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/knowledge_events/' + this.toast.eventId + '/undo', { method: 'POST' });
            if (!res.ok) return;
            const id = this.toast.dishItemId;
            this.toast = null;
            if (id) await this.refreshChipFor(id);
          } finally {
            this.busy = false;
          }
        },
        // Re-evaluates one dish and updates its row in place, so a rule you
        // just taught (or undid) shows immediately, no reload.
        async refreshChipFor(dishItemId) {
          const res = await kpFetch('/api/explain?dish=' + dishItemId + '&date=' + cfg.date + '&slot=' + cfg.slot);
          if (!res.ok) return;
          const data = await res.json();
          document.querySelectorAll('[data-dish-item-id="' + dishItemId + '"]').forEach((row) => {
            const reason = row.querySelector('.js-reason');
            const finding = (data.findings || []).find((f) => f.severity === (data.status === 'blocked' ? 'block' : 'warn'));
            if (reason) {
              reason.hidden = data.status !== 'blocked' && data.status !== 'warn';
              reason.className = 'item__reason js-reason' + (data.status === 'blocked' ? '' : ' item__reason--warn');
              reason.textContent = finding ? finding.message : '';
            }
            const btn = row.querySelector('.item__choose');
            if (btn) btn.disabled = data.status === 'blocked';
          });
        },
        async reject(dishItemId, name, family, familyCount, familyId, ownPhoto) {
          if (this.busy) return;
          this.rejectDish = { id: dishItemId, name, family, familyCount, familyId, ownPhoto: !!ownPhoto };
          this.rejectPrimaryIngredients = [];
          this.rejectIngredientsLoading = true;
          try {
            const res = await kpFetch('/api/items/' + dishItemId + '/ingredients');
            if (!res.ok) { this.rejectDish = null; return; }
            const rows = await res.json();
            this.rejectPrimaryIngredients = rows.filter((r) => r.role === 'primary');
          } finally {
            this.rejectIngredientsLoading = false;
          }
        },
        async teachIngredientAvoid(ing) {
          if (this.busy) return;
          this.busy = true;
          try {
            const dishItemId = this.rejectDish.id;
            const family = this.rejectDish.family;
            const dishRes = await kpFetch('/api/items/' + dishItemId);
            if (!dishRes.ok) return;
            const dish = await dishRes.json();
            const res = await kpPost('/api/teach', {
              table: 'ingredient_family_rules',
              ingredient_id: ing.id,
              family_id: dish.family_id,
              verdict: 'avoid',
              rationale_tag: 'dislike',
              note: 'Not this one — from the course list.',
            });
            if (!res.ok) return;
            const result = await res.json();
            this.rejectDish = null;
            this.showToast('Noted: we avoid ' + ing.name_en + (family ? ' in ' + family : '') + '.', result.knowledge_events_id, dishItemId);
            await this.refreshChipFor(dishItemId);
          } finally {
            this.busy = false;
          }
        },
        async teachDishCooldown() {
          if (this.busy) return;
          this.busy = true;
          try {
            const dishItemId = this.rejectDish.id;
            const dishName = this.rejectDish.name;
            const res = await kpPost('/api/teach', {
              table: 'dish_repeat_rules',
              dish_item_id: dishItemId,
              min_gap_days: 90,
              severity: 'soft',
              rationale_tag: 'dislike',
              note: 'Not this one — from the course list.',
            });
            if (!res.ok) return;
            const result = await res.json();
            this.rejectDish = null;
            this.showToast('Noted: ' + dishName + ' rests for about 90 days.', result.knowledge_events_id, dishItemId);
            await this.refreshChipFor(dishItemId);
          } finally {
            this.busy = false;
          }
        },
      };
    }
  </script>`;
}

module.exports = { renderWizardHub, renderWizardRole, renderWizardItems, renderKitchenPicker, longDate, leadWarningText };
