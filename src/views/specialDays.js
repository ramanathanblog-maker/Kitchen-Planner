// Special days (step 6, "v1 admin"; Home Assistant sync PK 2026-12-02). Kinds
// of day (e.g. Amavasai — no onion, no garlic) and the dates they fall on; the
// planner blocks onion/garlic dishes on those dates and says why. Dates can
// come from Home Assistant's panchangam calendar (marked so) or be typed in.
// Forms are tucked behind "+ Add" rows; every change goes through kpFetch so a
// failure is shown, never silent.
const { pageShell, escapeHtml, jsonForAttr, ICONS } = require('./layout');
const { formatDateHuman } = require('../data/dates');

const AT_WORDS = { sunrise: 'at sunrise', noon: 'at noon', aparahna: 'in the afternoon (aparahna)', sunset: 'at sunset', moonrise: 'at moonrise' };
const KIND_WORDS = { tithi: 'tithi', nakshatra: 'nakshatra' };

function restrictions(t) {
  const no = [t.restricts_onion ? 'onion' : null, t.restricts_garlic ? 'garlic' : null].filter(Boolean);
  return no.length ? `no ${no.join(', no ')}` : 'label only';
}

function parseRule(t) {
  try { return t.ha_rule ? JSON.parse(t.ha_rule) : null; } catch (e) { return null; }
}

function ruleText(rule) {
  if (!rule) return '';
  return `from Home Assistant: ${rule.names[0]} ${KIND_WORDS[rule.kind] || rule.kind} ${AT_WORDS[rule.at] || ''}${rule.paksha ? ` (${rule.paksha} paksha)` : ''}`;
}

function ago(iso) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function haCard(ha, editor) {
  let line;
  if (!ha.configured) {
    line = 'Not connected. PK can connect it — see OPERATIONS.md, “Special days from Home Assistant”.';
  } else if (ha.ok) {
    line = `Synced ${ago(ha.at)} · ${ha.dates} special day${ha.dates === 1 ? '' : 's'} in the next 60 days.`;
  } else if (ha.error) {
    line = `Last try ${ago(ha.tried_at)} didn’t work: ${ha.error}${ha.at ? ` Dates from the sync ${ago(ha.at)} are kept.` : ''}`;
  } else {
    line = 'Connected — first sync pending.';
  }
  const state = !ha.configured ? 'state--plain' : ha.ok ? 'state--done' : ha.error ? 'state--warn' : 'state--plain';
  return `<div class="card card--compact">
    <div class="card__top"><span style="font-weight:650">Home Assistant</span><span class="state ${state}">${!ha.configured ? 'off' : ha.ok ? 'on' : 'check'}</span></div>
    <p class="muted small" style="margin:0">${escapeHtml(line)}</p>
    ${ha.configured && editor === 'PK' ? '<div class="row-actions"><button class="btn btn-soft" :disabled="busy" @click="syncNow()">Sync now</button></div>' : ''}
  </div>`;
}

function typeRow(t) {
  const rule = parseRule(t);
  const atOptions = Object.keys(AT_WORDS)
    .map((a) => `<option value="${a}"${rule && rule.at === a ? ' selected' : ''}>${AT_WORDS[a]}</option>`)
    .join('');
  return `<details class="rule"><summary><span class="rule__title"><span style="font-weight:650">${escapeHtml(t.name)}</span><span class="rule__meta" style="display:block">${escapeHtml(restrictions(t))}${rule ? ` · ${escapeHtml(ruleText(rule))}` : ''}</span></span>${ICONS.chevron}</summary>
    <div class="rule__body" x-data="{ onion: ${t.restricts_onion ? 'true' : 'false'}, garlic: ${t.restricts_garlic ? 'true' : 'false'}, at: ${jsonForAttr(rule ? rule.at : '')} }">
      <label class="check"><input type="checkbox" x-model="onion"> No onion that day</label>
      <label class="check"><input type="checkbox" x-model="garlic"> No garlic that day</label>
      ${rule ? `<label class="field" style="margin-top:var(--s-3)"><span class="field__label">Counts when the ${KIND_WORDS[rule.kind]} runs</span><select class="input" x-model="at">${atOptions}</select></label>` : ''}
      <div class="row-actions"><button class="btn btn-primary" :disabled="busy" @click="saveType(${t.id}, onion, garlic, ${rule ? `${jsonForAttr(rule)}, at` : 'null, null'})">Save</button></div>
    </div></details>`;
}

function renderSpecialDays({ types, dates, ha = { configured: false } }, { editor = null } = {}) {
  const datesHtml = dates
    .map(
      (d) => `<div class="list__row">
      <span class="list__main"><span style="font-weight:650">${escapeHtml(formatDateHuman(d.date))}</span><span class="rule__meta" style="display:block">${escapeHtml(d.type_name)}${d.source === 'ha' ? ' · from Home Assistant' : ''}</span></span>
      <button class="btn btn--quiet btn--danger" :disabled="busy" @click="removeDate(${jsonForAttr(d.date)}, ${d.special_day_type_id}, ${d.source === 'ha' ? 'true' : 'false'})">Remove</button>
    </div>`
    )
    .join('');
  const typesHtml = types.map(typeRow).join('');
  const typeOptionsHtml = types.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');

  const body = `
  <div x-data="specialDaysView()">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen</span><h1>Special days</h1>
      <p class="page-head__sub">Days that change what can be cooked, or are worth knowing.</p></header>

    ${haCard(ha, editor)}

    <p class="eyebrow" style="margin:var(--s-6) 0 var(--s-2)">Coming up</p>
    <div class="list">${datesHtml || '<p class="meal__empty">No special days ahead.</p>'}</div>
    <details class="rule"><summary><span class="rule__title" style="color:var(--leaf);font-weight:650">+ Add a date</span>${ICONS.chevron}</summary>
      <div class="rule__body">
        <label class="field"><span class="field__label">Date</span><input class="input" type="date" x-model="newDate.date"></label>
        <label class="field"><span class="field__label">Which day</span><select class="input" x-model.number="newDate.special_day_type_id"><option value="">Choose…</option>${typeOptionsHtml}</select></label>
        <button class="btn btn-primary" :disabled="busy" @click="addDate()">Add date</button>
      </div></details>

    <p class="eyebrow" style="margin:var(--s-8) 0 var(--s-2)">Kinds of day</p>
    <div class="list">${typesHtml || '<p class="meal__empty">None yet.</p>'}</div>
    <details class="rule"><summary><span class="rule__title" style="color:var(--leaf);font-weight:650">+ Add a kind of day</span>${ICONS.chevron}</summary>
      <div class="rule__body">
        <label class="field"><span class="field__label">Name</span><input class="input" x-model="newType.name" placeholder="e.g. Amavasai"></label>
        <label class="check"><input type="checkbox" x-model="newType.restricts_onion"> No onion that day</label>
        <label class="check"><input type="checkbox" x-model="newType.restricts_garlic"> No garlic that day</label>
        <div style="margin-top:var(--s-3)"><button class="btn btn-primary" :disabled="busy" @click="addType()">Add</button></div>
      </div></details>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function specialDaysView() {
      const json = { 'Content-Type': 'application/json' };
      return {
        newType: { name: '', restricts_onion: false, restricts_garlic: false },
        newDate: { date: '', special_day_type_id: '' },
        busy: false,
        async run(fn) { if (this.busy) return; this.busy = true; try { await fn(); } finally { this.busy = false; } },
        addType() {
          if (!this.newType.name.trim()) { kpShowError('Give the day a name.'); return; }
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_types', { method: 'POST', headers: json,
              body: JSON.stringify({ name: this.newType.name.trim(), restricts_onion: this.newType.restricts_onion ? 1 : 0, restricts_garlic: this.newType.restricts_garlic ? 1 : 0 }) });
            if (res.ok) window.location.reload();
          });
        },
        saveType(id, onion, garlic, rule, at) {
          const body = { restricts_onion: onion ? 1 : 0, restricts_garlic: garlic ? 1 : 0 };
          if (rule) body.ha_rule = Object.assign({}, rule, { at: at });
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_types/' + id, { method: 'PUT', headers: json, body: JSON.stringify(body) });
            if (res.ok) window.location.reload();
          });
        },
        addDate() {
          if (!this.newDate.date || !this.newDate.special_day_type_id) { kpShowError('Choose a date and which day it is.'); return; }
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_dates', { method: 'POST', headers: json, body: JSON.stringify(this.newDate) });
            if (res.ok) window.location.reload();
          });
        },
        removeDate(date, typeId, fromHa) {
          if (fromHa && !confirm('Remove this date? Home Assistant won’t add it back.')) return;
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_dates/' + date + '/' + typeId, { method: 'DELETE' });
            if (res.ok) window.location.reload();
          });
        },
        syncNow() {
          return this.run(async () => {
            const res = await kpFetch('/api/ha-sync', { method: 'POST', headers: json, body: '{}' });
            if (res.ok) window.location.reload();
          });
        },
      };
    }
  </script>
  `;
  return pageShell({ title: 'Special days', activeTab: 'knowledge', bodyHtml: body, editor, back: { href: '/knowledge', label: 'Kitchen' } });
}

module.exports = { renderSpecialDays };
