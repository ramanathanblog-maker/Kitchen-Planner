// Special days (step 6, "v1 admin"). Day types (e.g. Amavasai — no onion, no
// garlic) and the dates they fall on; the planner blocks onion/garlic dishes
// on those dates and says why. Forms are tucked behind "+ Add" rows; every
// change goes through kpFetch so a failure is shown, never silent.
const { pageShell, escapeHtml, jsonForAttr, ICONS } = require('./layout');
const { formatDateHuman } = require('../data/dates');

function restrictions(t) {
  const no = [t.restricts_onion ? 'onion' : null, t.restricts_garlic ? 'garlic' : null].filter(Boolean);
  return no.length ? `no ${no.join(', no ')}` : 'no restrictions set';
}

function renderSpecialDays({ types, dates }, { editor = null } = {}) {
  const datesHtml = dates
    .map(
      (d) => `<div class="list__row">
      <span class="list__main"><span style="font-weight:650">${escapeHtml(formatDateHuman(d.date))}</span><span class="rule__meta" style="display:block">${escapeHtml(d.type_name)}</span></span>
      <button class="btn btn--quiet btn--danger" :disabled="busy" @click="removeDate(${jsonForAttr(d.date)}, ${d.special_day_type_id})">Remove</button>
    </div>`
    )
    .join('');
  const typesHtml = types
    .map((t) => `<div class="list__row"><span class="list__main"><span style="font-weight:650">${escapeHtml(t.name)}</span><span class="rule__meta" style="display:block">${restrictions(t)}</span></span></div>`)
    .join('');
  const typeOptionsHtml = types.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');

  const body = `
  <div x-data="specialDaysView()">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen</span><h1>Special days</h1>
      <p class="page-head__sub">Days that change what can be cooked.</p></header>

    <p class="eyebrow" style="margin:0 0 var(--s-2)">Coming up</p>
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
      return {
        newType: { name: '', restricts_onion: false, restricts_garlic: false },
        newDate: { date: '', special_day_type_id: '' },
        busy: false,
        async run(fn) { if (this.busy) return; this.busy = true; try { await fn(); } finally { this.busy = false; } },
        addType() {
          if (!this.newType.name.trim()) { kpShowError('Give the day a name.'); return; }
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_types', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: this.newType.name.trim(), restricts_onion: this.newType.restricts_onion ? 1 : 0, restricts_garlic: this.newType.restricts_garlic ? 1 : 0 }),
            });
            if (res.ok) window.location.reload();
          });
        },
        addDate() {
          if (!this.newDate.date || !this.newDate.special_day_type_id) { kpShowError('Choose a date and which day it is.'); return; }
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_dates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.newDate) });
            if (res.ok) window.location.reload();
          });
        },
        removeDate(date, typeId) {
          return this.run(async () => {
            const res = await kpFetch('/api/special_day_dates/' + date + '/' + typeId, { method: 'DELETE' });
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
