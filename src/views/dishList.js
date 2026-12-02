// Step 7 (PK only): the dish-list (taxonomy JSON) editor. Check before Save,
// always; Save is only offered for the exact text that passed Check.
const { pageShell, escapeHtml, jsonForAttr, ICONS } = require('./layout');

const BACK = { href: '/knowledge', label: 'Kitchen' };

function renderDishList(cur, { editor }) {
  if (editor !== 'PK') {
    const body = `<header class="page-head"><span class="eyebrow">Kitchen</span><h1>Dish list</h1></header>
      <p class="notice notice--quiet">This one is PK's — it changes the dishes both households start from. Pick “PK” on this phone to use it.</p>`;
    return pageShell({ title: 'Dish list', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
  }
  const s = cur.summary;
  const clientData = { raw: cur.raw, base: cur.sha256 };
  const body = `
  <div x-data="dishListView(${jsonForAttr(clientData)})">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen · PK</span><h1>Dish list</h1>
      <p class="page-head__sub">The dishes, styles and vegetables both households start from. Each household’s own additions and rules stay as they are.</p></header>

    <div class="card">
      <div class="card__top"><span style="font-weight:650">Version ${escapeHtml(String(s.version))}</span>
        <span class="state ${cur.isOverride ? 'state--warn' : 'state--done'}">${cur.isOverride ? 'Your edited copy' : 'As it came with the app'}</span></div>
      <p class="muted small" style="margin:0">${s.dishes} dishes · ${s.families} styles in ${s.classes} kinds · ${s.vegetables} vegetables and ingredients</p>
      ${cur.isOverride ? `<p class="muted small" style="margin:var(--s-2) 0 0">The app’s own copy is version ${escapeHtml(String(cur.builtIn.version))} (${cur.builtIn.dishes} dishes).</p>` : ''}
      <div class="row-actions">
        <a class="btn btn-soft" href="/kitchen/dish-list/download" download>Download</a>
        ${cur.isOverride ? '<button class="btn btn--quiet" :disabled="busy" @click="restore()">Go back to the app’s copy</button>' : ''}
      </div>
    </div>

    <details class="rule" :open="editing" @toggle="editing = $event.target.open"><summary><span class="rule__title" style="color:var(--leaf);font-weight:650">Edit</span>${ICONS.chevron}</summary>
      <div class="rule__body">
        <p class="muted small" style="margin-top:0">Change the text here, or edit the downloaded file on a computer and <label style="color:var(--leaf);font-weight:650;cursor:pointer;text-decoration:underline">load it<input type="file" accept=".json,application/json" class="visually-hidden" @change="load($event)"></label>. Raise the version when you change something.</p>
        <textarea class="input input--mono" rows="18" wrap="off" spellcheck="false" x-model="raw" @input="result = null" aria-label="Dish list JSON"></textarea>
        <div class="row-actions">
          <button class="btn btn-ink" :disabled="busy" @click="check()">Check</button>
          <button class="btn btn-primary" :disabled="busy || !result || !result.ok || result.unchanged" @click="save()">Save for both households</button>
          <button class="btn btn--quiet" :disabled="busy" @click="raw = original; result = null">Discard changes</button>
        </div>
      </div>
    </details>

    <template x-if="result">
      <div class="card" style="margin-top:var(--s-4)">
        <template x-if="result.problems.length">
          <div><p style="font-weight:650;color:var(--chilli);margin-top:0">Fix these first</p>
            <ul class="small"><template x-for="p in result.problems"><li x-text="p"></li></template></ul></div>
        </template>
        <template x-if="!result.problems.length">
          <div>
            <p style="font-weight:650;margin-top:0" x-text="result.unchanged ? 'No changes.' : (result.ok ? 'Looks good — ready to save.' : 'This would not load.')"></p>
            <template x-for="(h, key) in result.households"><p class="small" style="margin:0 0 var(--s-1)">
              <span class="state" :class="h.ok ? 'state--done' : 'state--blocked'" x-text="key.toUpperCase()"></span>
              <span x-text="h.ok ? ' loads fine' : ' — ' + h.error"></span></p></template>
            <p class="notice" style="margin:var(--s-3) 0" x-show="result.versionUnchanged">The version number is the same as before — raise it so it’s clear which list is in use.</p>
            <template x-if="result.diff.length">
              <div><p class="eyebrow" style="margin:var(--s-4) 0 var(--s-2)" x-text="result.diff.length + ' change' + (result.diff.length === 1 ? '' : 's')"></p>
                <template x-for="c in result.diff.slice(0, 80)"><p class="small" style="margin:0 0 4px">
                  <strong x-text="c.change"></strong> <span x-text="c.what"></span> · <span x-text="c.name"></span><span class="muted" x-show="c.was" x-text="' (was ' + c.was + ')'"></span></p></template>
                <p class="muted small" x-show="result.diff.length > 80" x-text="'…and ' + (result.diff.length - 80) + ' more.'"></p></div>
            </template>
          </div>
        </template>
      </div>
    </template>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function dishListView(d) {
      return {
        raw: d.raw, original: d.raw, base: d.base, result: null, busy: false, editing: false,
        post(url, body) { return kpFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); },
        load(e) {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => { this.raw = String(r.result || ''); this.result = null; this.editing = true; };
          r.readAsText(f);
        },
        async check() {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await this.post('/api/dish-list/check', { raw: this.raw });
            if (res.ok) this.result = await res.json();
          } finally { this.busy = false; }
        },
        async save() {
          if (this.busy || !confirm('Save this dish list for both households?')) return;
          this.busy = true;
          try {
            const res = await this.post('/api/dish-list/save', { raw: this.raw, base: this.base });
            if (res.ok) window.location.reload();
          } finally { this.busy = false; }
        },
        async restore() {
          if (this.busy || !confirm('Go back to the dish list that came with the app? Your edited copy is kept as a backup file.')) return;
          this.busy = true;
          try {
            const res = await this.post('/api/dish-list/restore', { base: this.base });
            if (res.ok) window.location.reload();
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Dish list', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

module.exports = { renderDishList };
