// "What goes with what" views (PK 2026-12). Rules are set a tap at a time when
// they come up, never all up front:
//   /kitchen/pairs            index — by dish style, or by vegetable
//   /kitchen/pairs/style/:id  tile grid for one style: tap cycles
//                             not set → goes well → never → not set
//   /kitchen/pairs/veg/:id    every style for one vegetable
const { pageShell, escapeHtml, jsonForAttr, thumbHtml, tileNameClass, tamilBreakHints, ICONS } = require('./layout');

const STATE_LABEL = { goes: 'Goes well', never: 'Never', unset: 'Not set' };
const CATEGORY_TABS = [
  { key: 'veg', label: 'Vegetables', match: (c) => c === 'vegetable' },
  { key: 'greens', label: 'Greens', match: (c) => c === 'greens' },
  { key: 'other', label: 'Everything else', match: (c) => c !== 'vegetable' && c !== 'greens' },
];

function searchKey(...parts) {
  return escapeHtml(parts.filter(Boolean).join(' ').toLowerCase());
}

function pairsScript() {
  return `<script src="/alpine.min.js" defer></script>
  <script>
    const NEXT_STATE = { unset: 'goes', goes: 'never', never: 'unset' };
    function pairsView(cfg) {
      return {
        q: '',
        tab: cfg.tab || 'veg',
        busy: false,
        toast: null,
        newStyle: null,
        matches(el) { return !this.q || (el.dataset.search || '').includes(this.q.trim().toLowerCase()); },
        say(message) {
          const t = { message };
          this.toast = t;
          setTimeout(() => { if (this.toast === t) this.toast = null; }, 3500);
        },
        // Tap = next state; the server answers with the state that actually
        // holds (a seeded dish reads back as "goes" even after "not set").
        async cycle(el, familyId, ingredientId) {
          if (this.busy) return;
          const from = el.dataset.state;
          const target = NEXT_STATE[from] || 'goes';
          this.busy = true;
          el.dataset.state = target;
          try {
            const res = await kpPost('/api/pairings', { family_id: familyId, ingredient_id: ingredientId, state: target });
            if (!res.ok) { el.dataset.state = from; return; }
            const out = await res.json();
            el.dataset.state = out.state;
            const label = el.querySelector('.js-state');
            if (label) label.textContent = { goes: 'Goes well', never: 'Never', unset: 'Not set' }[out.state];
            const veg = el.dataset.veg; const style = el.dataset.style;
            if (out.state === 'goes' && from !== 'goes') this.say((out.dishName || veg + ' ' + style) + ' can be planned now.');
            else if (out.state === 'never') this.say('Noted: no ' + veg + ' in ' + style + '.');
            else if (out.state === 'goes' && target === 'unset') this.say(out.dishName + ' is a listed dish, so it stays.');
            else this.say('Cleared: ' + veg + ' in ' + style + '.');
            this.recount();
          } finally {
            this.busy = false;
          }
        },
        recount() {
          const counts = { goes: 0, never: 0, unset: 0 };
          document.querySelectorAll('[data-state]').forEach((n) => { counts[n.dataset.state] = (counts[n.dataset.state] || 0) + 1; });
          const el = document.getElementById('pair-counts');
          if (el) el.textContent = counts.goes + ' go well · ' + counts.never + ' never · ' + counts.unset + ' not set';
        },
        // Fill the Tamil name from what's typed, until the person edits it.
        async autoTamil() {
          if (!this.newStyle || this.newStyle.taEdited) return;
          const text = this.newStyle.name_en.trim();
          if (!text) { this.newStyle.name_ta = ''; return; }
          try {
            const res = await fetch('/api/tamil?text=' + encodeURIComponent(text));
            if (res.ok && this.newStyle && !this.newStyle.taEdited) this.newStyle.name_ta = (await res.json()).name_ta;
          } catch (e) { /* offline: leave it for the person */ }
        },
        async addStyle() {
          if (this.busy || !this.newStyle) return;
          if (!this.newStyle.name_en.trim()) { kpShowError('Give the style a name.'); return; }
          this.busy = true;
          try {
            const res = await kpPost('/api/pairings/styles', this.newStyle);
            if (!res.ok) return;
            const out = await res.json();
            window.location.href = '/kitchen/pairs/style/' + out.id;
          } finally {
            this.busy = false;
          }
        },
      };
    }
  </script>`;
}

function toastHtml() {
  return `<div class="toast" x-show="toast" x-cloak role="status" aria-live="polite"><span x-text="toast && toast.message"></span></div>`;
}

// ---------- Index ----------

function renderPairsIndex({ classes, ingredients, editor = null, tab = 'dish' }) {
  const visibleClasses = classes.filter((c) => c.styles.some((s) => !s.isClass || s.dishes > 0));
  const dishHtml = visibleClasses
    .map(
      (cls) => `<section class="group" id="class-${cls.id}" data-search="${searchKey(cls.name, ...cls.styles.map((s) => s.name))}" x-show="matches($el)">
      <div class="group__title"><span>${escapeHtml(cls.name)}</span>
        <button class="btn btn--quiet" style="min-height:36px" @click="newStyle = { class_id: ${cls.id}, className: ${jsonForAttr(cls.name)}, name_en: '', name_ta: '', plain: true }">+ New style</button></div>
      <div class="list">${cls.styles
        .map(
          (s) => `<a class="list__row" href="/kitchen/pairs/style/${s.id}"><span class="list__main"><span style="font-weight:650">${escapeHtml(s.name)}</span><span class="rule__meta" style="display:block">${s.dishes} dish${s.dishes === 1 ? '' : 'es'}</span></span>${ICONS.chevron}</a>`
        )
        .join('')}</div>
    </section>`
    )
    .join('');

  const vegHtml = CATEGORY_TABS.map(
    (t) => `<div x-show="vegTab === '${t.key}' || q.length > 0"><div class="tiles">${ingredients
      .filter((i) => t.match(i.category))
      .map(
        (i) => `<a class="tile" href="/kitchen/pairs/veg/${i.id}" data-search="${searchKey(i.name_en, i.name_ta)}" x-show="matches($el)" style="text-decoration:none">${thumbHtml(i, { size: 'lg', round: true })}<span class="${tileNameClass(i.name_ta || i.name_en)}">${tamilBreakHints(i.name_ta || i.name_en)}</span><span class="tile__en">${escapeHtml(i.name_en)}</span></a>`
      )
      .join('')}</div></div>`
  ).join('');

  const body = `
  <div x-data="Object.assign(pairsView({}), { view: ${jsonForAttr(tab)}, vegTab: 'veg' })">
    <header class="page-head" style="margin-bottom:var(--s-5)">
      <span class="eyebrow">Kitchen</span>
      <h1>What goes with what</h1>
      <p class="page-head__sub">Set it when it comes up — a tap at a time.</p>
    </header>
    <div class="seg" role="tablist">
      <button role="tab" :aria-pressed="view === 'dish'" @click="view = 'dish'">By dish style</button>
      <button role="tab" :aria-pressed="view === 'veg'" @click="view = 'veg'">By vegetable</button>
    </div>
    <div class="search"><input type="search" x-model="q" :placeholder="view === 'dish' ? 'Find a style — kozhambu, kootu…' : 'Find a vegetable…'" aria-label="Search"></div>
    <div x-show="view === 'dish'">${dishHtml}</div>
    <div x-show="view === 'veg'" x-cloak>
      <div class="segmented" x-show="q.length === 0">${CATEGORY_TABS.map((t) => `<button :aria-selected="vegTab === '${t.key}'" @click="vegTab = '${t.key}'">${t.label}</button>`).join('')}</div>
      ${vegHtml}
    </div>

    <template x-if="newStyle">
      <div class="sheet-backdrop" @click.self="newStyle = null">
        <div class="sheet sheet--static" role="dialog" aria-modal="true">
          <span class="eyebrow" x-text="'New style under ' + newStyle.className"></span>
          <h2 style="margin:8px 0 var(--s-4)">Add a dish style</h2>
          <label class="field"><span class="field__label">Name</span><input class="input" x-model="newStyle.name_en" @input.debounce.250ms="autoTamil()" placeholder="e.g. Poricha Kuzhambu"></label>
          <label class="field"><span class="field__label">Tamil name — filled in for you, change it if it’s off</span><input class="input" x-model="newStyle.name_ta" @input="newStyle.taEdited = true" lang="ta" placeholder="பொரிச்ச குழம்பு"></label>
          <label class="check"><input type="checkbox" x-model="newStyle.plain"> It can also be made plain, with no vegetable</label>
          <p class="muted small" style="margin:var(--s-3) 0">Next you’ll tap the vegetables that go in it.</p>
          <button class="btn btn-ink btn--block" :disabled="busy" @click="addStyle()">Add style</button>
          <button class="btn btn--quiet btn--block" @click="newStyle = null">Cancel</button>
        </div>
      </div>
    </template>
    ${toastHtml()}
  </div>
  ${pairsScript()}`;
  return pageShell({ title: 'What goes with what', activeTab: 'knowledge', bodyHtml: body, editor, back: { href: '/knowledge', label: 'Kitchen' } });
}

// ---------- One style: tile grid ----------

function renderStyleGrid({ family, cells, editor = null, back = '/kitchen/pairs' }) {
  const counts = cells.reduce((acc, c) => ({ ...acc, [c.state]: (acc[c.state] || 0) + 1 }), { goes: 0, never: 0, unset: 0 });
  const firstTab = cells.some((c) => c.state === 'goes' && CATEGORY_TABS[0].match(c.category)) || !cells.some((c) => c.state === 'goes') ? 'veg'
    : (CATEGORY_TABS.find((t) => cells.some((c) => c.state === 'goes' && t.match(c.category))) || CATEGORY_TABS[0]).key;
  const tiles = (t) =>
    cells
      .filter((c) => t.match(c.category))
      .map(
        (c) => `<button class="tile pair-tile" data-state="${c.state}" data-veg="${escapeHtml(c.name_en)}" data-style="${escapeHtml(family.name)}"
          data-search="${searchKey(c.name_en, c.name_ta)}" x-show="matches($el)" :disabled="busy"
          @click="cycle($el, ${family.id}, ${c.id})" aria-label="${escapeHtml(c.name_en)} in ${escapeHtml(family.name)}">
          ${thumbHtml(c, { size: 'lg', round: true })}
          <span class="${tileNameClass(c.name_ta || c.name_en)}">${tamilBreakHints(c.name_ta || c.name_en)}</span>
          <span class="tile__en">${escapeHtml(c.name_en)}</span>
          <span class="pair-tile__state js-state">${STATE_LABEL[c.state]}</span>
        </button>`
      )
      .join('');

  const body = `
  <div x-data="pairsView({ tab: ${jsonForAttr(firstTab)} })">
    <header class="page-head" style="margin-bottom:var(--s-4)">
      <span class="eyebrow">${escapeHtml(family.className)}</span>
      <h1>${escapeHtml(family.name)}</h1>
      <p class="page-head__sub">Which vegetables go in it?</p>
    </header>
    <p class="pair-legend"><span class="pair-key pair-key--goes">✓ Goes well</span><span class="pair-key pair-key--never">✕ Never</span><span class="pair-key">Not set</span></p>
    <p class="muted small" id="pair-counts" style="margin:0 0 var(--s-4)">${counts.goes} go well · ${counts.never} never · ${counts.unset} not set</p>
    <div class="search"><input type="search" x-model="q" placeholder="Find a vegetable…" aria-label="Find a vegetable"></div>
    <div class="segmented" x-show="q.length === 0">${CATEGORY_TABS.map((t) => `<button :aria-selected="tab === '${t.key}'" @click="tab = '${t.key}'">${t.label}</button>`).join('')}</div>
    ${CATEGORY_TABS.map((t) => `<div class="tiles" x-show="tab === '${t.key}' || q.length > 0">${tiles(t)}</div>`).join('')}
    <p class="muted small" style="margin-top:var(--s-5)">“Goes well” adds the dish so it can be planned. “Never” blocks it everywhere in this house. Every tap is in History and can be undone.</p>
    ${toastHtml()}
  </div>
  ${pairsScript()}`;
  return pageShell({ title: family.name, activeTab: 'knowledge', bodyHtml: body, editor, back: { href: back, label: 'Back' } });
}

// ---------- One vegetable: every style ----------

function renderIngredientPairs({ ingredient, classes, editor = null, back = '/kitchen/pairs?tab=veg' }) {
  const visible = classes.filter((c) => c.styles.some((s) => !s.isClass));
  const body = `
  <div x-data="pairsView({})">
    <header class="page-head" style="margin-bottom:var(--s-4)">
      <span class="eyebrow">Where does it go?</span>
      <div style="display:flex;align-items:center;gap:var(--s-4);margin-top:var(--s-2)">${thumbHtml(ingredient, { size: 'lg', round: true })}
        <div><h1 style="font-size:2rem">${escapeHtml(ingredient.name_ta || ingredient.name_en)}</h1><p class="muted" style="margin:4px 0 0">${escapeHtml(ingredient.name_en)}</p>
          <div class="row-actions" style="margin-top:var(--s-2)"><button class="btn btn--quiet" style="padding:0" onclick="kpPickPhoto('ingredient', ${ingredient.id})">Use my own photo</button>${
            ingredient.image && ingredient.image.startsWith('/photos/') ? `<button class="btn btn--quiet btn--danger" onclick="kpRemovePhoto('ingredient', ${ingredient.id})">Remove my photo</button>` : ''
          }</div></div></div>
    </header>
    <p class="muted small" id="pair-counts" style="margin:0 0 var(--s-4)"></p>
    ${visible
      .map(
        (cls) => `<section class="group"><div class="group__title"><span>${escapeHtml(cls.name)}</span></div>
        ${cls.styles
          .filter((s) => !s.isClass)
          .map(
            (s) => `<div class="list__row"><span class="list__main"><span style="font-weight:650">${escapeHtml(s.name)}</span>${s.dishName ? `<span class="rule__meta" style="display:block">${escapeHtml(s.dishName)}</span>` : ''}</span>
            <button class="pair-pill" data-state="${s.state}" data-veg="${escapeHtml(ingredient.name_en)}" data-style="${escapeHtml(s.name)}" :disabled="busy" @click="cycle($el, ${s.id}, ${ingredient.id})"><span class="js-state">${STATE_LABEL[s.state]}</span></button></div>`
          )
          .join('')}</section>`
      )
      .join('')}
    ${toastHtml()}
  </div>
  ${pairsScript()}
  <script>document.addEventListener('alpine:initialized', () => { const v = document.querySelector('[x-data]'); if (v && v._x_dataStack) v._x_dataStack[0].recount(); });</script>`;
  return pageShell({ title: ingredient.name_en, activeTab: 'knowledge', bodyHtml: body, editor, back: { href: back, label: 'Back' } });
}

module.exports = { renderPairsIndex, renderStyleGrid, renderIngredientPairs };
