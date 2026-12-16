// Kitchen → Updates (PK): what runs now, what is waiting on GitHub, one button
// to update, one to go back. The work is done by the updater on Predator
// (scripts/kitchen-updater.py); this page only asks and shows.
const { pageShell, escapeHtml, jsonForAttr } = require('./layout');

const BACK = { href: '/knowledge', label: 'Kitchen' };

function istTime(iso) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 5.5 * 3600e3);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} IST`;
}

function versionLabel(v) {
  if (!v) return 'unknown';
  return v.release && !/^main-/.test(v.release) ? v.release : `${v.date || ''} · ${v.short || String(v.commit || '').slice(0, 7)}`.trim();
}

// CHANGELOG sections: plain text, "- " lines as a list, **bold** kept.
function notesHtml(text) {
  const inline = (s) => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = false;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const item = line.match(/^\s*- (.*)$/);
    if (item) {
      if (!list) { out.push('<ul class="small" style="margin:var(--s-1) 0;padding-left:1.2em">'); list = true; }
      out.push(`<li>${inline(item[1])}</li>`);
      continue;
    }
    if (list) { out.push('</ul>'); list = false; }
    if (line.startsWith('### ')) out.push(`<p class="small" style="font-weight:650;margin:var(--s-2) 0 0">${inline(line.slice(4))}</p>`);
    else if (line) out.push(`<p class="small" style="margin:var(--s-1) 0">${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}

function setupCard() {
  return `<div class="card">
      <div style="font-weight:650;margin-bottom:var(--s-2)">One-time setup on Predator</div>
      <p class="small" style="margin-top:0">Updates from this page need a small helper on Predator. It does the update, so the app itself never gets control of Docker. Set it up once; after that, every update is a button here.</p>
      <p class="small">On Predator (or ask its Claude session):</p>
      <pre class="input input--mono" style="white-space:pre-wrap;user-select:all">sudo sh ~/homelab/kitchenplanner/scripts/install-updater.sh</pre>
      <p class="hint">The compose block also needs the <code>/srv/kitchenplanner/updates</code> folder (docker-compose.snippet.yml). OPERATIONS.md → “Updates from the app”.</p>
    </div>`;
}

function renderUpdates({ editor, status, running, installed, pendingRequest }) {
  if (editor !== 'PK') {
    const body = `<header class="page-head"><span class="eyebrow">Kitchen</span><h1>Updates</h1></header>
      <p class="notice notice--quiet">This one is PK’s. Pick “PK” on this phone to use it.</p>`;
    return pageShell({ title: 'Updates', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
  }
  const st = status || {};
  const pending = st.pending || [];
  const busy = st.state === 'updating' || st.state === 'rolling_back';
  const cur = st.current;
  const nowLine = cur
    ? `Running <strong>${escapeHtml(versionLabel(cur))}</strong> — ${escapeHtml(cur.subject || '')}`
    : `Running ${escapeHtml(running.release !== 'unknown' ? running.release : running.commit)}`;
  let waiting = '';
  if (installed && !busy) {
    if (!pending.length) {
      waiting = `<p style="margin:var(--s-2) 0 0">Up to date${st.checked_utc ? ` <span class="muted small">· checked ${escapeHtml(istTime(st.checked_utc))}</span>` : ''}.</p>`;
    } else {
      const list = pending.slice(0, 12).map((c) => `<li><span class="muted">${escapeHtml(c.date)}</span> ${escapeHtml(c.subject)}</li>`).join('');
      const notes = (st.notes || []).map((n) => `<div style="margin-top:var(--s-3)"><div style="font-weight:650">${escapeHtml(n.heading)}</div>${notesHtml(n.text)}</div>`).join('');
      waiting = `
        <p style="margin:var(--s-3) 0 var(--s-1)"><strong>${pending.length} change${pending.length === 1 ? '' : 's'} waiting</strong> — ${escapeHtml(versionLabel(st.latest))}</p>
        ${notes || ''}
        <details style="margin-top:var(--s-2)"><summary class="small muted">Every change</summary><ul class="small" style="padding-left:1.2em">${list}${pending.length > 12 ? `<li class="muted">…and ${pending.length - 12} more</li>` : ''}</ul></details>
        ${st.needs_manual
    ? `<p class="notice" style="margin-top:var(--s-3)">${escapeHtml(st.manual_reason || 'This update needs PK on Predator.')}</p>`
    : '<div class="row-actions"><button class="btn btn-primary" :disabled="busy" @click="ask(\'update\')">Update now</button></div>'}`;
    }
  }
  const last = st.last_result;
  const lastLine = last
    ? `<p class="small ${last.ok ? 'muted' : ''}" style="margin:var(--s-3) 0 0">${last.ok ? '' : '<strong>Last attempt failed:</strong> '}${escapeHtml(last.message || '')} <span class="muted">(${escapeHtml(istTime(last.at))})</span></p>`
    : '';
  const prev = st.previous;
  const rollback = installed && prev && !busy
    ? `<details class="rule"><summary><span class="rule__title" style="font-weight:650">Go back to the version before</span></summary>
        <div class="rule__body">
          <p class="small" style="margin-top:0">${escapeHtml(versionLabel(prev))} — ${escapeHtml(prev.subject || '')}.${prev.migrations_differ
    ? ` <strong>The last update changed how data is stored, so going back also takes plans, meals and history back to ${escapeHtml(istTime(prev.replaced_utc))}</strong> — anything entered since is lost (a copy is kept on Predator).`
    : ' Your data stays as it is.'}</p>
          <button class="btn btn--quiet" :disabled="busy" @click="ask('rollback')">Go back</button>
        </div></details>`
    : '';
  const body = `
  <div x-data="updatesView(${jsonForAttr({ busy, latest: st.latest ? st.latest.commit : null, previous: prev ? prev.commit : null, asked: !!pendingRequest, running: running.commit })})">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen · PK</span><h1>Updates</h1>
      <p class="page-head__sub">New versions come from GitHub. One tap installs them; a copy of the data is taken first, and if the new version doesn’t start, Predator goes back by itself.</p></header>
    ${installed ? '' : setupCard()}
    <div class="card">
      <div class="card__top"><span style="font-weight:650">Now</span>${installed ? `<button class="btn btn--quiet btn--sm" :disabled="busy || asked" @click="check()">Check now</button>` : ''}</div>
      <p style="margin:0">${nowLine}</p>
      ${busy ? `<p class="notice notice--leaf" style="margin-top:var(--s-3)">${escapeHtml(st.step || 'Updating…')} The app is offline for about a minute near the end.</p>` : ''}
      <p class="notice notice--leaf" x-show="asked" x-cloak style="margin-top:var(--s-3)" x-text="message || 'Asked — the updater on Predator picks this up within a minute.'"></p>
      ${waiting}
      ${lastLine}
      ${st.message && !busy && !(last && !last.ok) ? `<p class="small muted" style="margin:var(--s-2) 0 0">${escapeHtml(st.message)}</p>` : ''}
    </div>
    ${rollback}

    <div class="sheet-backdrop" x-show="confirm" x-cloak @click.self="confirm = null">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Confirm">
      <div class="sheet__header"><h2 style="margin:0" x-text="confirm === 'update' ? 'Update now?' : 'Go back?'"></h2></div>
      <div class="sheet__body"><p class="small" style="margin-top:0">The kitchen planner is offline for about a minute — phones show “back in a minute” and reconnect by themselves. This page follows along.</p></div>
      <div class="sheet__footer row-actions">
        <button class="btn btn-primary" :disabled="busy" @click="go()" x-text="confirm === 'update' ? 'Update now' : 'Go back'"></button>
        <button class="btn btn--quiet" @click="confirm = null">Cancel</button>
      </div>
    </div>
    </div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    function updatesView(d) {
      return {
        busy: d.busy, asked: d.asked, confirm: null, message: '',
        ask(kind) { this.confirm = kind; },
        async check() {
          const res = await kpFetch('/api/updates/check', { method: 'POST' });
          if (res.ok) { this.asked = true; this.message = 'Checking GitHub — this page refreshes in a minute.'; this.follow(); }
        },
        async go() {
          const kind = this.confirm;
          this.confirm = null;
          const res = await kpFetch('/api/updates/' + (kind === 'update' ? 'start' : 'rollback'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: kind === 'update' ? d.latest : d.previous }) });
          if (!res.ok) return;
          this.asked = true;
          this.busy = true;
          this.message = 'Asked — the updater on Predator starts within a minute. This page follows along.';
          this.follow();
        },
        // Poll until the updater is done (or the app restarted on another version).
        follow() {
          let tries = 0;
          const tick = () => fetch('/api/updates/status', { cache: 'no-store', headers: { 'X-Editor': 'PK' } })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null)
            .then((s) => {
              tries += 1;
              if (s && s.running && s.running.commit !== d.running) return window.location.reload(); // restarted on the new version
              if (s && !s.pending_request && s.status && s.status.state !== 'updating' && s.status.state !== 'rolling_back' && tries > 1) return window.location.reload();
              if (s && s.status && s.status.step) this.message = s.status.step;
              if (!s) this.message = 'Restarting…';
              if (tries < 600) setTimeout(tick, 3000);
            });
          setTimeout(tick, 3000);
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Updates', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

module.exports = { renderUpdates, notesHtml, versionLabel };
