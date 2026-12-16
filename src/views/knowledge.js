const { pageShell, jsonForAttr, escapeHtml, dishName, ICONS } = require('./layout');
const { formatDateHuman } = require('../data/dates');

// Kitchen (step 6, PK design review 2026-12: "v1 admin" — quiet lists, forms
// tucked away). An index of what the planner knows, in plain language; each
// row opens its section in place (?tab= deep-links one). Everything is
// server-rendered.
//
// Rule rows are <details>: the summary reads like a sentence, the body holds
// the edit form. Each row's <select> gets its own server-rendered `selected`
// (never `<template x-for>` options inside an x-model select — the P0
// verdict-inversion bug; scripts/lint-alpine-select.js guards it), and Save
// reads values straight off the DOM via closest('details').
const VERDICT_OPTIONS = ['preferred', 'allowed', 'avoid', 'never', 'unsure'];
const VERDICT_WORDS = { preferred: 'goes well', allowed: 'fine', avoid: 'rather not', never: 'never', unsure: 'not sure yet' };
const SEVERITY_OPTIONS = ['soft', 'hard'];
const SEVERITY_WORDS = { soft: 'a nudge', hard: 'a rule' };

function optionsHtml(options, selected, words = {}) {
  return options.map((o) => `<option value="${o}"${o === selected ? ' selected' : ''}>${words[o] && words[o] !== o ? `${o} — ${words[o]}` : o}</option>`).join('');
}

function optionsHtmlFor(rows, valueKey, labelKey) {
  return rows.map((r) => `<option value="${escapeHtml(String(r[valueKey]))}">${escapeHtml(String(r[labelKey]))}</option>`).join('');
}

function styleName(name) {
  return String(name || '').replace(/\s+Family$/i, '');
}

function ago(at) {
  const t = Date.parse(String(at).replace(' ', 'T') + (String(at).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(t)) return escapeHtml(at);
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function ingredientRuleCard(rule) {
  const sev = rule.verdict === 'never' ? 'state--blocked' : rule.verdict === 'avoid' ? 'state--warn' : rule.verdict === 'preferred' ? 'state--done' : '';
  return `
  <details class="rule">
    <summary><span class="rule__title"><strong>${escapeHtml(rule.ingredient_name)}</strong> in ${escapeHtml(styleName(rule.family_name))}${rule.note ? `<span class="rule__meta" style="display:block">${escapeHtml(rule.note)}</span>` : ''}</span>
      <span class="state ${sev}">${escapeHtml(VERDICT_WORDS[rule.verdict] || rule.verdict)}</span>${ICONS.chevron}</summary>
    <div class="rule__body">
      <label class="field"><span class="field__label">How it goes</span><select name="verdict">${optionsHtml(VERDICT_OPTIONS, rule.verdict, VERDICT_WORDS)}</select></label>
      <label class="field"><span class="field__label">Why (optional)</span><textarea class="input" name="note" placeholder="note">${escapeHtml(rule.note || '')}</textarea></label>
      <div class="row-actions">
        <button class="btn btn-primary" :disabled="busy" @click="saveIngredientRule(${rule.id}, $event.target)">Save</button>
        <button class="btn btn--quiet btn--danger" :disabled="busy" @click="confirmDeleteRule = { pathSegment: 'ingredient_family', id: ${rule.id}, label: ${jsonForAttr(rule.ingredient_name + ' × ' + rule.family_name)} }">Delete</button>
      </div>
    </div>
  </details>`;
}

function repeatRuleCard(rule) {
  return `
  <details class="rule">
    <summary><span class="rule__title"><strong>${escapeHtml(rule.dish_name)}</strong><span class="rule__meta" style="display:block">at least ${Number(rule.min_gap_days)} days apart${rule.note ? ` · ${escapeHtml(rule.note)}` : ''}</span></span>
      <span class="state ${rule.severity === 'hard' ? 'state--blocked' : 'state--warn'}">${SEVERITY_WORDS[rule.severity] || rule.severity}</span>${ICONS.chevron}</summary>
    <div class="rule__body">
      <label class="field"><span class="field__label">Days apart, at least</span><input class="input" type="number" min="1" name="min_gap_days" value="${Number(rule.min_gap_days)}"></label>
      <label class="field"><span class="field__label">Strength</span><select name="severity">${optionsHtml(SEVERITY_OPTIONS, rule.severity, SEVERITY_WORDS)}</select></label>
      <div class="row-actions">
        <button class="btn btn-primary" :disabled="busy" @click="saveRepeatRule(${rule.id}, $event.target)">Save</button>
        <button class="btn btn--quiet btn--danger" :disabled="busy" @click="confirmDeleteRule = { pathSegment: 'dish_repeat', id: ${rule.id}, label: ${jsonForAttr(rule.dish_name)} }">Delete</button>
      </div>
    </div>
  </details>`;
}

// History line: the human-readable summary (src/data/eventDescriptions.js),
// who/when, and an Undo that opens a confirm sheet saying what it will do.
function eventCard(ev) {
  return `
  <div class="list__row">
    <div class="list__main"><div>${escapeHtml(ev.summary)}</div><div class="rule__meta">${ago(ev.at)}${ev.source === 'one_tap_teach' ? ' · taught in passing' : ev.source === 'undo' ? ' · an undo' : ''}</div></div>
    <button class="btn btn--quiet" :disabled="busy" @click="confirmUndo = { id: ${ev.id}, preview: ${jsonForAttr(ev.undo_preview)} }">Undo</button>
  </div>`;
}

function indexRow(tab, title, meta, href = null) {
  const inner = `<span class="list__main"><span style="font-weight:650;display:block">${title}</span><span class="rule__meta">${meta}</span></span>${ICONS.chevron}`;
  return href
    ? `<a class="list__row" href="${href}">${inner}</a>`
    : `<button class="list__row" @click="open('${tab}')">${inner}</button>`;
}

function sectionHead(title, sub = '') {
  return `<button class="topbar__back" style="border:0;background:none;padding:0;margin-bottom:var(--s-3)" @click="open('')">${ICONS.back}<span>Kitchen</span></button>
    <h2 style="margin-bottom:var(--s-2)">${title}</h2>${sub ? `<p class="muted small">${sub}</p>` : ''}`;
}

function renderKnowledge(data, { editor = null, tab = '' } = {}) {
  const clientData = {
    ingredientRuleVersions: Object.fromEntries(data.ingredientRules.map((r) => [r.id, r.version])),
    repeatRuleVersions: Object.fromEntries(data.repeatRules.map((r) => [r.id, r.version])),
    tab,
  };
  const firstRule = data.ingredientRules[0];
  const firstRepeat = data.repeatRules[0];
  const lastEvent = data.events[0];
  const kidsMeta = data.kidsSkipped.length
    ? data.kidsSkipped.slice(0, 3).map((k) => `${escapeHtml(k.name_en)} ×${k.n}`).join(', ')
    : 'Nothing yet — fills in from “Kids want something else”';

  const body = `
  <div x-data="knowledgeView(${jsonForAttr(clientData)})">
    <section x-show="tab === ''"${tab ? ' style="display:none"' : ''}>
      <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">What the planner knows</span><h1>Kitchen</h1></header>
      <div class="list">
        ${indexRow('', 'What goes with what', `${data.styleCount} dish styles · set vegetables a tap at a time`, '/kitchen/pairs')}
        ${indexRow('ingredient', 'Things we avoid', `${data.ingredientRules.length} rule${data.ingredientRules.length === 1 ? '' : 's'}${firstRule ? ` · ${escapeHtml(firstRule.ingredient_name)} ${escapeHtml(VERDICT_WORDS[firstRule.verdict] || firstRule.verdict)} in ${escapeHtml(styleName(firstRule.family_name))}` : ''}`)}
        ${indexRow('repeat', 'How often dishes repeat', `${data.repeatRules.length} rule${data.repeatRules.length === 1 ? '' : 's'}${firstRepeat ? ` · ${escapeHtml(firstRepeat.dish_name)} every ${Number(firstRepeat.min_gap_days)}+ days` : ''}`)}
        ${indexRow('kids', 'What kids skip', kidsMeta)}
        ${indexRow('', 'Special days', data.nextSpecial ? `${escapeHtml(data.nextSpecial.name)} · next on ${escapeHtml(data.nextSpecial.date)}` : 'Amavasai and other days that change the menu', '/special-days')}
        ${indexRow('events', 'Recent changes', lastEvent ? escapeHtml(lastEvent.summary) : 'Nothing yet')}
        ${indexRow('needs_input', 'Needs your input', data.placeholders.length ? `${data.placeholders.length} dish${data.placeholders.length === 1 ? '' : 'es'} still waiting for details` : 'Nothing waiting')}
      </div>
      ${editor === 'PK' ? `<p class="eyebrow" style="margin:var(--s-8) 0 var(--s-2)">For PK</p>
      <div class="list">
        ${indexRow('', 'Import past meals', data.history && data.history.meals ? `${data.history.meals} meals on record since ${escapeHtml(formatDateHuman(data.history.first))}` : 'Bring in what was cooked before the app', '/kitchen/import')}
        ${indexRow('', 'Rules from history', 'Patterns in what was eaten, to add one at a time', '/kitchen/learn')}
        ${indexRow('', 'Backups', 'Encrypted every hour · restore points · set up the key', '/kitchen/backups')}
        ${indexRow('', 'Updates', data.updates && data.updates.pending ? `<strong>${data.updates.pending} change${data.updates.pending === 1 ? '' : 's'} waiting</strong> · update with one tap` : 'New versions from GitHub, with one tap', '/kitchen/updates')}
        ${indexRow('', 'Dish list', `Version ${escapeHtml(String(data.taxonomyVersion || ''))} · the dishes both households start from`, '/kitchen/dish-list')}
      </div>` : ''}
    </section>

    <section x-show="tab === 'ingredient'" x-cloak>
      ${sectionHead('Things we avoid', 'Vegetables and the dish styles they do or don’t go in. Quicker: <a href="/kitchen/pairs">What goes with what</a>.')}
      <details class="rule"><summary><span class="rule__title" style="color:var(--leaf);font-weight:650">+ Add a rule</span>${ICONS.chevron}</summary>
        <div class="rule__body">
          <label class="field"><span class="field__label">Vegetable</span><select class="input" x-model.number="newIngredientRule.ingredient_id"><option value="" disabled selected>Choose…</option>${optionsHtmlFor(data.ingredients, 'id', 'name_en')}</select></label>
          <label class="field"><span class="field__label">Dish style</span><select class="input" x-model.number="newIngredientRule.family_id"><option value="" disabled selected>Choose…</option>${optionsHtmlFor(data.families, 'id', 'name_en')}</select></label>
          <label class="field"><span class="field__label">How it goes</span><select class="input" x-model="newIngredientRule.verdict">${optionsHtml(VERDICT_OPTIONS, 'unsure', VERDICT_WORDS)}</select></label>
          <label class="field"><span class="field__label">Why (optional)</span><textarea class="input" x-model="newIngredientRule.note" placeholder="note"></textarea></label>
          <button class="btn btn-primary" :disabled="busy" @click="addIngredientRule()">Add rule</button>
        </div></details>
      ${data.ingredientRules.map(ingredientRuleCard).join('\n') || '<p class="meal__empty">No rules yet.</p>'}
    </section>

    <section x-show="tab === 'repeat'" x-cloak>
      ${sectionHead('How often dishes repeat', 'A nudge shows “not ideal”; a rule blocks the dish until enough days have passed.')}
      <details class="rule"><summary><span class="rule__title" style="color:var(--leaf);font-weight:650">+ Add a rule</span>${ICONS.chevron}</summary>
        <div class="rule__body">
          <label class="field"><span class="field__label">Dish</span><select class="input" x-model.number="newRepeatRule.dish_item_id"><option value="" disabled selected>Choose…</option>${optionsHtmlFor(data.items, 'id', 'name_en')}</select></label>
          <label class="field"><span class="field__label">Days apart, at least</span><input class="input" type="number" min="1" x-model.number="newRepeatRule.min_gap_days" value="3"></label>
          <label class="field"><span class="field__label">Strength</span><select class="input" x-model="newRepeatRule.severity">${optionsHtml(SEVERITY_OPTIONS, 'soft', SEVERITY_WORDS)}</select></label>
          <button class="btn btn-primary" :disabled="busy" @click="addRepeatRule()">Add rule</button>
        </div></details>
      ${data.repeatRules.map(repeatRuleCard).join('\n') || '<p class="meal__empty">No rules yet.</p>'}
    </section>

    <section x-show="tab === 'kids'" x-cloak>
      ${sectionHead('What kids skip', 'From “Kids want something else” with “remember” ticked. Skipped dishes rank lower at that meal; their picks rank higher.')}
      ${data.kidsSkipped.length
        ? `<div class="list">${data.kidsSkipped
            .map((k) => `<div class="list__row"><span class="list__main">${dishName(k)}<span class="rule__meta" style="display:block">skipped ${k.n} time${k.n === 1 ? '' : 's'}</span></span>
              <button class="btn btn--quiet" :disabled="busy" @click="forgetSkip(${k.id})">Forget</button></div>`)
            .join('')}</div>`
        : '<p class="meal__empty">Nothing remembered yet.</p>'}
      ${data.kidsFavourites.length ? `<p class="eyebrow" style="margin:var(--s-6) 0 var(--s-2)">What they swap in</p><div class="list">${data.kidsFavourites.map((k) => `<div class="list__row"><span class="list__main">${dishName(k)}</span><span class="state state--done">${k.n}×</span></div>`).join('')}</div>` : ''}
    </section>

    <section x-show="tab === 'events'" x-cloak>
      ${sectionHead('Recent changes', 'Everything anyone changed, newest first. Undo puts it back and is recorded too.')}
      <div class="list">${data.events.map(eventCard).join('\n') || '<p class="meal__empty">Nothing yet.</p>'}</div>
    </section>

    <section x-show="tab === 'needs_input'" x-cloak>
      ${sectionHead('Needs your input', 'These are in the dish list as placeholders — they need a real name or details before they’re useful. Edit them in the dish list (PK).')}
      <div class="list">${data.placeholders.map((p) => `<div class="list__row"><span class="list__main">${dishName(p)}</span><span class="state state--warn">needs input</span></div>`).join('') || '<p class="meal__empty">Nothing waiting.</p>'}</div>
    </section>

    <template x-if="confirmDeleteRule">
      <div class="sheet-backdrop" @click.self="confirmDeleteRule = null">
        <div class="sheet sheet--static" role="dialog" aria-modal="true">
          <span class="eyebrow">Delete rule</span>
          <h2 style="margin:6px 0 var(--s-3)">Delete this rule?</h2>
          <p><strong x-text="confirmDeleteRule.label"></strong></p>
          <button class="btn btn-primary btn--block" :disabled="busy" @click="deleteRule(confirmDeleteRule.pathSegment, confirmDeleteRule.id); confirmDeleteRule = null">Delete</button>
          <button class="btn btn--quiet btn--block" @click="confirmDeleteRule = null">Cancel</button>
        </div>
      </div>
    </template>

    <template x-if="confirmUndo">
      <div class="sheet-backdrop" @click.self="confirmUndo = null">
        <div class="sheet sheet--static" role="dialog" aria-modal="true">
          <span class="eyebrow">Undo</span>
          <h2 style="margin:6px 0 var(--s-3)">Undo this?</h2>
          <p x-text="confirmUndo.preview"></p>
          <button class="btn btn-primary btn--block" :disabled="busy" @click="undo(confirmUndo.id); confirmUndo = null">Undo</button>
          <button class="btn btn--quiet btn--block" @click="confirmUndo = null">Cancel</button>
        </div>
      </div>
    </template>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function knowledgeView(initial) {
      return {
        tab: initial.tab || '',
        ingredientRuleVersions: initial.ingredientRuleVersions,
        repeatRuleVersions: initial.repeatRuleVersions,
        newIngredientRule: { ingredient_id: '', family_id: '', verdict: 'unsure', note: '' },
        newRepeatRule: { dish_item_id: '', min_gap_days: 3, severity: 'soft' },
        confirmDeleteRule: null,
        confirmUndo: null,
        busy: false,
        open(tab) {
          this.tab = tab;
          const url = tab ? '/knowledge?tab=' + tab : '/knowledge';
          history.replaceState(null, '', url);
          window.scrollTo(0, 0);
        },
        reloadHere() { location.href = this.tab ? '/knowledge?tab=' + this.tab : '/knowledge'; },
        async putRule(pathSegment, id, body) {
          const res = await kpFetch('/api/rules/' + pathSegment + '/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          if (res.status === 409) { kpShowError('Someone changed this since you opened it — reload and try again.'); return false; }
          return res.ok;
        },
        async run(fn) { if (this.busy) return; this.busy = true; try { await fn(); } finally { this.busy = false; } },
        saveIngredientRule(id, buttonEl) {
          return this.run(async () => {
            const box = buttonEl.closest('details');
            const ok = await this.putRule('ingredient_family', id, { version: this.ingredientRuleVersions[id], verdict: box.querySelector('select[name="verdict"]').value, note: box.querySelector('textarea[name="note"]').value });
            if (ok) this.reloadHere();
          });
        },
        saveRepeatRule(id, buttonEl) {
          return this.run(async () => {
            const box = buttonEl.closest('details');
            const ok = await this.putRule('dish_repeat', id, { version: this.repeatRuleVersions[id], severity: box.querySelector('select[name="severity"]').value, min_gap_days: Number(box.querySelector('input[name="min_gap_days"]').value) });
            if (ok) this.reloadHere();
          });
        },
        addIngredientRule() {
          if (!this.newIngredientRule.ingredient_id || !this.newIngredientRule.family_id) { kpShowError('Choose a vegetable and a dish style.'); return; }
          return this.run(async () => { const res = await kpPost('/api/rules/ingredient_family', this.newIngredientRule); if (res.ok) this.reloadHere(); });
        },
        addRepeatRule() {
          if (!this.newRepeatRule.dish_item_id) { kpShowError('Choose a dish.'); return; }
          return this.run(async () => { const res = await kpPost('/api/rules/dish_repeat', this.newRepeatRule); if (res.ok) this.reloadHere(); });
        },
        deleteRule(pathSegment, ruleId) {
          return this.run(async () => { const res = await kpFetch('/api/rules/' + pathSegment + '/' + ruleId, { method: 'DELETE' }); if (res.ok) this.reloadHere(); });
        },
        undo(eventId) {
          return this.run(async () => { const res = await kpFetch('/api/knowledge_events/' + eventId + '/undo', { method: 'POST' }); if (res.ok) this.reloadHere(); });
        },
        forgetSkip(dishId) {
          return this.run(async () => { const res = await kpPost('/api/kids/forget', { dish_item_id: dishId }); if (res.ok) this.reloadHere(); });
        },
      };
    }
  </script>
  `;
  return pageShell({ title: 'Kitchen', activeTab: 'knowledge', bodyHtml: body, editor });
}

module.exports = { renderKnowledge };
