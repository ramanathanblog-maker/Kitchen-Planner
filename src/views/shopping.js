// Shopping (step 3, PK design review 2026-12). Tomorrow / the rest of the
// week (two lists that never repeat each other), grouped into aisles, each
// item saying what it's for. A tick means "got it" for the whole household and
// counts for 7 days. Things that aren't dish ingredients are added by hand
// (Tamil filled in automatically). Share sends what's left to buy through the
// phone's own share sheet (WhatsApp etc.).
const { pageShell, escapeHtml, jsonForAttr, dishName, thumbHtml, ICONS } = require('./layout');
const { formatDateHuman } = require('../data/dates');

function ago(sqliteUtc) {
  const t = Date.parse(String(sqliteUtc).replace(' ', 'T') + 'Z');
  if (Number.isNaN(t)) return '';
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function whoHtml(who, when) {
  return `<span class="who">${who ? `<i>${escapeHtml(who)}</i>` : ''}${escapeHtml(ago(when))}</span>`;
}

function renderShopping(data, { editor = null, share = '' } = {}) {
  const { range, aisles, manual, toBuy, inBag } = data;
  const title = data.view === 'week' ? `${formatDateHuman(range.from)} – ${formatDateHuman(range.to)}` : formatDateHuman(range.from);

  const ingredientRows = aisles
    .map(
      (a) => `<div class="aisle-bar">${escapeHtml(a.label)}</div>
      ${a.items
        .map(
          (e) => `<button class="rtick" aria-pressed="${e.ticked}" :disabled="busy" @click="tick($el, ${e.id})" aria-label="${escapeHtml(e.name_en)}">
          <span class="rtick__c">${ICONS.check}</span>${thumbHtml(e)}
          <span class="rtick__main">${dishName(e)}<span class="rtick__for">${escapeHtml(e.for)}</span></span></button>`
        )
        .join('')}`
    )
    .join('');

  const manualRows = manual.length
    ? `<div class="aisle-bar">Added by hand</div>
      ${manual
        .map(
          (m) => `<div style="display:flex;align-items:center">
          <button class="rtick" style="flex:1" aria-pressed="${!!m.done_at}" :disabled="busy" @click="itemDone($el, ${m.id})" aria-label="${escapeHtml(m.name_en)}">
            <span class="rtick__c">${ICONS.check}</span>${thumbHtml(m)}
            <span class="rtick__main">${dishName(m)}<span class="rtick__for">${whoHtml(m.added_by, m.added_at)}</span></span></button>
          <button class="btn btn--icon" :disabled="busy" @click="removeItem(${m.id})" aria-label="Remove ${escapeHtml(m.name_en)}">${ICONS.close}</button></div>`
        )
        .join('')}`
    : '';

  const empty = !aisles.length && !manual.length
    ? `<p class="meal__empty">Nothing to buy for ${data.view === 'week' ? 'the rest of the week' : 'tomorrow'} yet — plan a meal and its vegetables show up here.</p>`
    : '';

  const body = `
  <div x-data="shoppingView()" data-share="${escapeHtml(share)}">
    <div class="hello">
      <div class="hello__text"><div class="hello__hi">Shopping</div><h1 class="hello__day" style="font-size:1.625rem;line-height:1.1">${escapeHtml(title)}</h1></div>
      <button class="pill-small" @click="share()" ${toBuy ? '' : 'disabled'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>Share</button>
    </div>
    <nav class="seg" aria-label="Which days">
      <a href="/shopping"${data.view === 'week' ? '' : ' aria-current="page"'}>Tomorrow</a>
      <a href="/shopping?view=week"${data.view === 'week' ? ' aria-current="page"' : ''}>Rest of the week</a>
    </nav>
    <p class="muted small" style="margin:0 0 var(--s-3)">${toBuy} to buy${inBag ? ` · ${inBag} already got` : ''}</p>
    <form class="addrow" @submit.prevent="add()">
      <input x-model="newItem" placeholder="Add something — milk, curd, coffee powder…" aria-label="Add an item" maxlength="80">
      <button type="submit" :disabled="busy || !newItem.trim()" aria-label="Add">+</button>
    </form>
    ${ingredientRows}
    ${manualRows}
    ${empty}
    ${data.missingIngredients.length ? `<p class="notice notice--quiet small" style="margin-top:var(--s-5)">No ingredient list yet for: ${escapeHtml(data.missingIngredients.join(', '))} — they add nothing here.</p>` : ''}
    <p class="muted small" style="margin-top:var(--s-4)">A tick means someone has it. Ticks clear on their own after 7 days.</p>
    <div class="toast" x-show="toast" x-cloak role="status" aria-live="polite"><span x-text="toast"></span></div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function shoppingView() {
      return {
        busy: false,
        newItem: '',
        toast: '',
        say(msg) { this.toast = msg; setTimeout(() => { if (this.toast === msg) this.toast = ''; }, 2500); },
        // Ticks update in place (no reload) so a quick run down the list stays smooth.
        async tick(el, ingredientId) {
          if (this.busy) return;
          const next = el.getAttribute('aria-pressed') !== 'true';
          this.busy = true;
          el.setAttribute('aria-pressed', String(next));
          try {
            const res = await kpPost('/api/shopping/ticks', { ingredient_id: ingredientId, ticked: next });
            if (!res.ok) el.setAttribute('aria-pressed', String(!next));
          } finally {
            this.busy = false;
          }
        },
        async itemDone(el, id) {
          if (this.busy) return;
          const next = el.getAttribute('aria-pressed') !== 'true';
          this.busy = true;
          el.setAttribute('aria-pressed', String(next));
          try {
            const res = await kpPost('/api/shopping/items/' + id + '/done', { done: next });
            if (!res.ok) el.setAttribute('aria-pressed', String(!next));
          } finally {
            this.busy = false;
          }
        },
        async add() {
          const name = this.newItem.trim();
          if (!name || this.busy) return;
          this.busy = true;
          try {
            const res = await kpPost('/api/shopping/items', { name_en: name });
            if (res.ok) location.reload();
          } finally {
            this.busy = false;
          }
        },
        async removeItem(id) {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/shopping/items/' + id, { method: 'DELETE' });
            if (res.ok) location.reload();
          } finally {
            this.busy = false;
          }
        },
        // The phone's own share sheet when there is one; otherwise copy.
        async share() {
          const text = this.$root.dataset.share;
          try {
            if (navigator.share) { await navigator.share({ text }); return; }
            await navigator.clipboard.writeText(text);
            this.say('List copied — paste it into WhatsApp.');
          } catch (e) { /* share sheet dismissed */ }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Shopping', activeTab: 'shopping', bodyHtml: body, editor });
}

module.exports = { renderShopping };
