// Step 7 (PK only): Import past meals, its review page, and Rules from
// history. Plain server-rendered pages; every write goes through kpFetch so a
// failure is shown, never silent.
const { pageShell, escapeHtml, jsonForAttr, ICONS } = require('./layout');
const { formatDateHuman } = require('../data/dates');

const SLOT_WORDS = { morning: 'Morning', noon: 'Noon', night: 'Night' };
const BACK = { href: '/knowledge', label: 'Kitchen' };

function pkOnly({ title, editor }) {
  const body = `
  <header class="page-head"><span class="eyebrow">Kitchen</span><h1>${escapeHtml(title)}</h1></header>
  <p class="notice notice--quiet">This one is PK's — it changes what the planner learns for the whole household. Pick “PK” on this phone to use it.</p>`;
  return pageShell({ title, activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

function range(imp) {
  if (!imp.date_from) return '';
  return imp.date_from === imp.date_to ? formatDateHuman(imp.date_from) : `${formatDateHuman(imp.date_from)} – ${formatDateHuman(imp.date_to)}`;
}

const STATUS_WORDS = { draft: 'Not imported yet', applied: 'Imported', undone: 'Undone' };

function renderImportStart({ imports }, { editor }) {
  if (editor !== 'PK') return pkOnly({ title: 'Import past meals', editor });
  const rows = imports
    .map(
      (i) => `<a class="list__row" href="/kitchen/import/${i.id}">
        <span class="list__main"><span style="font-weight:650;display:block">${escapeHtml(range(i))}</span>
        <span class="rule__meta">${escapeHtml(STATUS_WORDS[i.status])}${i.status === 'applied' ? ` · ${i.meals_added} meals` : ''}${i.source_name ? ` · ${escapeHtml(i.source_name)}` : ''}</span></span>${ICONS.chevron}</a>`
    )
    .join('');
  const body = `
  <div x-data="importStart()">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen · PK</span><h1>Import past meals</h1>
      <p class="page-head__sub">What was cooked before the app. The planner uses it to know what was made lately and to suggest rules.</p></header>

    <div class="card">
      <label class="field"><span class="field__label">Paste from the spreadsheet</span>
        <textarea class="input input--mono" rows="9" x-model="raw" placeholder="Date, Meal, Dish&#10;03/11/2025, Lunch, Vendakkai mor kuzhambu; Beans poriyal&#10;03/11/2025, Tiffin, Adai"></textarea></label>
      <p class="hint" style="margin:0 0 var(--s-4)">Or <label style="color:var(--leaf);font-weight:650;cursor:pointer;text-decoration:underline">choose a file<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="visually-hidden" @change="load($event)"></label><span x-show="fileName" x-text="' · ' + fileName"></span></p>
      <button class="btn btn-primary" :disabled="busy || !raw.trim()" @click="read()">Read it</button>
    </div>

    <details class="rule"><summary><span class="rule__title">What the file should look like</span>${ICONS.chevron}</summary>
      <div class="rule__body small">
        <p>One meal per line — <strong>date, meal, dish</strong>. Several dishes can share a line, split by <code>;</code> or <code>+</code>. A blank date means “same day as above”.</p>
        <p>Or one day per line, with a column per meal: <strong>Date, Lunch, Tiffin, Dinner</strong> as the first row.</p>
        <p>Dates like 03/11/2025 (day first), 2025-11-03 or 3 Nov 2025. Lunch/rice count as morning, tiffin/evening as noon, dinner as night.</p>
        <p>Nothing is saved until you check the dishes on the next screen.</p>
      </div></details>

    ${rows ? `<p class="eyebrow" style="margin:var(--s-8) 0 var(--s-2)">Earlier imports</p><div class="list">${rows}</div>` : ''}
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function importStart() {
      return {
        raw: '', fileName: '', busy: false,
        load(e) {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          if (f.size > 2 * 1024 * 1024) { kpShowError('That file is too large (2 MB at most).'); return; }
          this.fileName = f.name;
          const r = new FileReader();
          r.onload = () => { this.raw = String(r.result || ''); };
          r.readAsText(f);
        },
        async read() {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: this.raw, source_name: this.fileName || null }) });
            if (res.ok) { const b = await res.json(); window.location.href = '/kitchen/import/' + b.id; }
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Import past meals', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

function dishLabel(d) {
  return d.name_ta ? `${d.name_en} · ${d.name_ta}` : d.name_en;
}

function textRow(t, i) {
  const slots = t.slots.map((s) => SLOT_WORDS[s]).join(', ');
  return `<div class="list__row" style="align-items:flex-start;flex-wrap:wrap;gap:var(--s-2)">
    <span class="list__main" style="min-width:12rem"><span style="font-weight:650;display:block">${escapeHtml(t.text)}</span>
      <span class="rule__meta">${t.count}× · ${escapeHtml(slots)}</span></span>
    <input class="input" style="flex:1 1 16rem;min-width:0" list="kp-dishes" x-model="m[${i}]" placeholder="Pick a dish, or leave empty to skip" aria-label="Dish for ${escapeHtml(t.text)}">
  </div>`;
}

function renderImportReview(review, { editor }) {
  if (editor !== 'PK') return pkOnly({ title: 'Import past meals', editor });
  const imp = review.import;
  const groups = { none: [], close: [], exact: [] };
  review.texts.forEach((t, i) => groups[t.how].push(textRow(t, i)));
  const counts = { none: groups.none.length, close: groups.close.length, exact: groups.exact.length };
  const clientData = {
    id: imp.id,
    keys: review.texts.map((t) => t.text.toLowerCase()),
    counts: review.texts.map((t) => t.count),
    initial: review.texts.map((t) => (t.dish ? dishLabel(t.dish) : '')),
    labels: Object.fromEntries(review.dishes.map((d) => [dishLabel(d), d.id])),
    // Typing just the English name works too.
    names: Object.fromEntries(review.dishes.slice().reverse().map((d) => [d.name_en.toLowerCase(), d.id])),
  };
  const datalist = `<datalist id="kp-dishes">${review.dishes.map((d) => `<option value="${escapeHtml(dishLabel(d))}"></option>`).join('')}</datalist>`;
  const problems = review.problemCount
    ? `<details class="rule"><summary><span class="rule__title">${review.problemCount} line${review.problemCount === 1 ? '' : 's'} I couldn't read</span>${ICONS.chevron}</summary>
        <div class="rule__body small">${review.problems.map((p) => `<p style="margin:0 0 var(--s-2)">Line ${p.line}: ${escapeHtml(p.why)}<br><code>${escapeHtml(p.text)}</code></p>`).join('')}${review.problemCount > review.problems.length ? `<p class="muted">…and ${review.problemCount - review.problems.length} more.</p>` : ''}</div></details>`
    : '';

  let action;
  if (imp.status === 'applied') {
    action = `<div class="notice notice--leaf" style="margin-bottom:var(--s-4)">Imported ${imp.meals_added} meal${imp.meals_added === 1 ? '' : 's'}${imp.meals_skipped ? ` · ${imp.meals_skipped} skipped (no dish, or already there)` : ''}.</div>
      <div class="actions actions--row"><a class="btn btn-primary" href="/kitchen/learn">See rules from history</a>
      <button class="btn btn--quiet btn--danger" :disabled="busy" @click="undo()">Undo this import</button></div>`;
  } else if (imp.status === 'undone') {
    action = '<p class="notice notice--quiet">This import was undone. <a href="/kitchen/import">Start again</a>.</p>';
  } else {
    action = `<div class="actions"><button class="btn btn-primary btn--block" :disabled="busy" @click="apply()" x-text="'Import ' + mealCount() + ' meals'">Import</button>
      <p class="hint" style="text-align:center">Meals already in the app for that day are left alone. You can undo the whole import afterwards.</p></div>`;
  }

  const editable = imp.status === 'draft';
  const section = (title, sub, rows, open) =>
    rows.length
      ? `<p class="eyebrow" style="margin:var(--s-6) 0 var(--s-1)">${title}</p>${sub ? `<p class="muted small" style="margin:0 0 var(--s-2)">${sub}</p>` : ''}
         ${open ? `<div class="list">${rows.join('')}</div>` : `<details class="rule"><summary><span class="rule__title">Show all ${rows.length}</span>${ICONS.chevron}</summary><div class="list">${rows.join('')}</div></details>`}`
      : '';

  const body = `
  <div x-data="importReview(${jsonForAttr(clientData)})">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Import · ${escapeHtml(range(imp))}</span><h1>${editable ? 'Check the dishes' : 'Imported meals'}</h1>
      <p class="page-head__sub">${review.meals} meals in ${review.texts.length} dish names: ${counts.exact} matched, ${counts.close} look close, ${counts.none} not found.</p></header>
    ${problems}
    ${editable ? `<fieldset style="border:0;padding:0;margin:0">
      ${section('Not found', 'Pick the dish each one means — or leave it empty to skip it. Not in the list at all? Add it in What goes with what, then come back; this page keeps.', groups.none, true)}
      ${section('Look close — check these', '', groups.close, true)}
      ${section('Matched', '', groups.exact, counts.none + counts.close === 0)}
    </fieldset>${datalist}` : ''}
    ${action}
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function importReview(d) {
      return {
        m: d.initial.slice(), busy: false,
        mealCount() { let n = 0; this.m.forEach((v, i) => { if (String(v || '').trim()) n += d.counts[i]; }); return n; },
        async apply() {
          if (this.busy) return;
          const mapping = {};
          for (let i = 0; i < d.keys.length; i += 1) {
            const v = String(this.m[i] || '').trim();
            if (!v) { mapping[d.keys[i]] = null; continue; }
            const id = d.labels[v] || d.names[v.toLowerCase()];
            if (!id) { kpShowError('“' + v + '” isn’t in the dish list — pick from the suggestions.'); return; }
            mapping[d.keys[i]] = id;
          }
          this.busy = true;
          try {
            const res = await kpFetch('/api/import/' + d.id + '/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapping }) });
            if (res.ok) window.location.reload();
          } finally { this.busy = false; }
        },
        async undo() {
          if (this.busy || !confirm('Remove every meal this import added?')) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/import/' + d.id + '/undo', { method: 'POST' });
            if (res.ok) window.location.reload();
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Import past meals', activeTab: 'knowledge', bodyHtml: body, editor, back: { href: '/kitchen/import', label: 'Import' } });
}

const KIND_HEAD = {
  pair: ['Morning → noon', 'A noon dish that keeps following a morning one. Added as “goes well after”, so it’s suggested first.'],
  repeat: ['How often dishes repeat', 'Dishes that always come back after a while. Added as a gentle minimum gap.'],
  never: ['Doesn’t go', 'A vegetable and a style both cooked often, never together. Added to What goes with what.'],
};

function renderLearn({ stats, enough, suggestions }, { editor }) {
  if (editor !== 'PK') return pkOnly({ title: 'Rules from history', editor });
  const card = (s) => `
    <div class="card card--compact" x-show="!done[${jsonForAttr(s.key)}]">
      <div style="font-weight:650">${escapeHtml(s.title)}</div>
      ${s.name_ta ? `<div class="one-line" lang="ta">${escapeHtml(s.name_ta)}</div>` : ''}
      <p class="muted small" style="margin:var(--s-1) 0 0">${escapeHtml(s.evidence)}</p>
      <div class="row-actions">
        <button class="btn btn-primary" :disabled="busy" @click="act(${jsonForAttr(s.key)}, 'accept')">Add rule</button>
        <button class="btn btn--quiet" :disabled="busy" @click="act(${jsonForAttr(s.key)}, 'dismiss')">Not really</button>
      </div>
    </div>`;
  const sections = ['pair', 'repeat', 'never']
    .map((kind) => {
      const list = suggestions.filter((s) => s.kind === kind);
      if (!list.length) return '';
      return `<p class="eyebrow" style="margin:var(--s-6) 0 var(--s-1)">${KIND_HEAD[kind][0]}</p><p class="muted small" style="margin:0 0 var(--s-3)">${KIND_HEAD[kind][1]}</p>${list.map(card).join('')}`;
    })
    .join('');
  const sub = stats.meals
    ? `From ${stats.meals} meal${stats.meals === 1 ? "" : "s"} over ${stats.span} day${stats.span === 1 ? "" : "s"}${stats.first ? ` (${escapeHtml(formatDateHuman(stats.first))} – ${escapeHtml(formatDateHuman(stats.last))})` : ''}. Nothing changes until you add it.`
    : 'Nothing has been recorded as eaten yet.';
  let content;
  if (!enough) content = `<p class="card__empty">Needs at least four weeks of meals to see patterns.</p><a class="btn btn-primary" href="/kitchen/import">Import past meals</a>`;
  else if (!suggestions.length) content = '<p class="card__empty">No new patterns — the rules you have already cover what the history shows.</p>';
  else content = `${sections}<p class="card__empty" x-show="left === 0" x-cloak>All done for now.</p>`;

  const body = `
  <div x-data="learnView(${suggestions.length})">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen · PK</span><h1>Rules from history</h1>
      <p class="page-head__sub">${sub}</p></header>
    ${content}
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function learnView(total) {
      return {
        done: {}, busy: false, left: total,
        async act(key, what) {
          if (this.busy) return;
          this.busy = true;
          try {
            const res = await kpFetch('/api/mining/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
            if (res.ok) { this.done[key] = true; this.left -= 1; }
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Rules from history', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

module.exports = { renderImportStart, renderImportReview, renderLearn };
