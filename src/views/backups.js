// Backups page (PK), first-run Welcome, and the "Restoring…" screen.
// Calm and explicit: what is protected, where it went, and the one action
// that matters. Every request goes through kpFetch so failures are shown.
const { pageShell, escapeHtml, jsonForAttr, ICONS } = require('./layout');

const BACK = { href: '/knowledge', label: 'Kitchen' };
const TAILSCALE_URL = 'http://100.67.73.122:3010';

function istTime(iso) {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600e3);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} IST`;
}
function bundleTime(name) {
  const m = name.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  return m ? istTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`) : name;
}
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const minutesAgo = (iso) => Math.round((Date.now() - Date.parse(iso)) / 60000);

// Shared client code: upload a file, then restore with the passphrase.
const RESTORE_JS = `
  async function kpUpload(file, kind) {
    const res = await kpFetch('/api/backups/upload?kind=' + kind, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    if (!res.ok) return null;
    return (await res.json()).id;
  }
  async function kpRestore(body) {
    const res = await kpFetch('/api/backups/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return null;
    return res.json();
  }
  function kpWaitForApp(done) {
    let tries = 0;
    const poll = () => fetch('/health', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).catch(() => null).then((h) => {
      if (h && h.ok && tries > 1) return done(true);
      if (++tries > 90) return done(false);
      setTimeout(poll, 2000);
    });
    setTimeout(poll, 2500);
  }
`;

function secureNote(secure) {
  return secure ? '' : `<p class="notice" style="margin:0 0 var(--s-4)">Setting up the key and restoring need your passphrase, which is only accepted over Tailscale — not over home Wi-Fi. Open <strong>${TAILSCALE_URL}</strong> with Tailscale on.</p>`;
}

function renderBackups({ status, editor, secure }) {
  if (editor !== 'PK') {
    const body = `<header class="page-head"><span class="eyebrow">Kitchen</span><h1>Backups</h1></header>
      <p class="notice notice--quiet">This one is PK’s. Pick “PK” on this phone to use it.</p>`;
    return pageShell({ title: 'Backups', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
  }
  const last = status.last;
  const newest = status.newest;
  let headline;
  let tone;
  if (!status.configured) { headline = 'Not set up yet — nothing is being backed up.'; tone = 'state--blocked'; }
  else if (last && last.ok === false) { headline = `The last backup failed: ${last.error}`; tone = 'state--blocked'; }
  else if (newest) {
    const age = last && last.at ? minutesAgo(last.at) : null;
    headline = `Last backup ${bundleTime(newest.name)}${age != null ? ` (${age < 90 ? `${age} min` : `${Math.round(age / 60)} h`} ago)` : ''} · ${kb(newest.size)}. Every hour at :07.`;
    tone = age != null && age > 120 ? 'state--warn' : 'state--done';
  } else { headline = 'Set up — the first backup comes at the next :07, or press Back up now.'; tone = 'state--warn'; }

  const up = status.upload;
  const oneDrive = !up
    ? 'OneDrive: no report yet from the uploader.'
    : up.ok
      ? `OneDrive: confirmed ${up.newest_confirmed ? bundleTime(up.newest_confirmed) : ''} (${up.remote_count} backups there), checked ${istTime(up.last_success_utc)}.`
      : `OneDrive: last upload failed (${up.error}). Last success ${up.last_success_utc ? istTime(up.last_success_utc) : 'never'}.`;

  const rows = status.bundles.slice(0, 30).map((b) => `
    <div class="list__row">
      <span class="list__main"><span style="font-weight:650;display:block">${escapeHtml(bundleTime(b.name))}${b.before_restore ? ' · <span class="muted">before a restore</span>' : ''}</span><span class="rule__meta">${kb(b.size)}</span></span>
      <a class="btn btn--quiet" href="/api/backups/file/${encodeURIComponent(b.name)}">Download</a>
      <button class="btn btn--quiet" :disabled="busy || !secure" @click="pick(${jsonForAttr(b.name)})">Restore</button>
    </div>`).join('');

  const body = `
  <div x-data="backupsView(${jsonForAttr({ secure, configured: status.configured })})">
    <header class="page-head" style="margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen · PK</span><h1>Backups</h1>
      <p class="page-head__sub">Everything the app holds — both kitchens, settings, photos — encrypted every hour, kept on Predator and sent off it.</p></header>

    <div class="card">
      <div class="card__top"><span style="font-weight:650">Now</span><span class="state ${tone}">${status.configured ? 'on' : 'off'}</span></div>
      <p style="margin:0 0 var(--s-2)">${escapeHtml(headline)}</p>
      <p class="muted small" style="margin:0">${escapeHtml(oneDrive)}</p>
      <p class="muted small" style="margin:var(--s-1) 0 0">Supertower: not set up yet.</p>
      ${status.configured ? '<div class="row-actions"><button class="btn btn-soft" :disabled="busy" @click="now()">Back up now</button></div>' : ''}
    </div>

    ${secureNote(secure)}

    <details class="rule" ${status.configured ? '' : 'open'}><summary><span class="rule__title" style="font-weight:650">${status.configured ? 'Change the passphrase' : 'Set up backups'}</span>${ICONS.chevron}</summary>
      <div class="rule__body">
        <p class="small" style="margin-top:0">Choose a long passphrase — five or six random words — and keep it in your password manager <strong>and on paper</strong>. Without it no backup can be opened, by anyone.${status.configured ? ' Changing it keeps the same key, so every existing backup opens with the new passphrase.' : ''}</p>
        ${status.restoreKey ? '<label class="field"><span class="field__label">Current passphrase</span><input class="input" type="password" autocomplete="current-password" x-model="current"></label>' : ''}
        <label class="field"><span class="field__label">${status.configured ? 'New passphrase' : 'Passphrase'}</span><input class="input" type="password" autocomplete="new-password" x-model="pass1"></label>
        <label class="field"><span class="field__label">Same again</span><input class="input" type="password" autocomplete="new-password" x-model="pass2"></label>
        ${status.restoreKey ? `<details style="margin:var(--s-2) 0"><summary class="small muted">Make a brand-new key (only if the key may have leaked)</summary>
          <label class="check" style="margin-top:var(--s-2)"><input type="checkbox" x-model="newKey"> Make a new key</label>
          <p class="hint">The old key is kept as restore-key-&lt;date&gt;.age next to the backups. Older backups open with that file and the <strong>current</strong> passphrase — keep a note of it.</p>
        </details>` : `<details style="margin:var(--s-2) 0"><summary class="small muted">Keep using a key made earlier on the command line</summary>
          <label class="field" style="margin-top:var(--s-2)"><span class="field__label">That private key (AGE-SECRET-KEY-1…)</span><textarea class="input input--mono" rows="2" x-model="existing" autocomplete="off" spellcheck="false"></textarea></label>
          <p class="hint">Without it a new key is made. Bundles made by the old host script then still need that old key.</p>
        </details>`}
        <button class="btn btn-primary" :disabled="busy || !secure" @click="setKey()">${status.configured ? 'Save new key' : 'Turn backups on'}</button>
      </div></details>

    <p class="eyebrow" style="margin:var(--s-8) 0 var(--s-2)">Restore points</p>
    <div class="list">${rows || '<p class="meal__empty">No backups yet.</p>'}</div>

    <details class="rule"><summary><span class="rule__title" style="font-weight:650">Restore from a file</span>${ICONS.chevron}</summary>
      <div class="rule__body">
        <p class="small" style="margin-top:0">A backup downloaded from OneDrive or Supertower (<code>kitchen-….tar.age</code>). Add <code>restore-key.age</code> from the same folder if this app was set up with a different key.</p>
        <label class="field"><span class="field__label">Backup</span><input class="input" type="file" accept=".age" @change="file = $event.target.files[0]"></label>
        <label class="field"><span class="field__label">restore-key.age (optional)</span><input class="input" type="file" accept=".age" @change="keyFile = $event.target.files[0]"></label>
        <button class="btn btn-ink" :disabled="busy || !secure || !file" @click="pick(null)">Restore this file…</button>
      </div></details>

    <div class="sheet-backdrop" x-show="chosen !== undefined" x-cloak @click="chosen = undefined"></div>
    <div class="sheet" x-show="chosen !== undefined" x-cloak role="dialog" aria-label="Restore">
      <div class="sheet__header"><h2 style="margin:0">Restore</h2></div>
      <div class="sheet__body">
        <p style="margin-top:0" x-text="chosen ? 'Go back to the backup of ' + label(chosen) + '?' : 'Go back to the backup in ' + (file && file.name) + '?'"></p>
        <p class="small muted">Everything after that point is replaced — for both kitchens. A backup of how things are right now is made first, so this can be undone. The app restarts; phones reconnect in about a minute.</p>
        <label class="field"><span class="field__label">Passphrase</span><input class="input" type="password" autocomplete="off" x-model="passphrase" @keydown.enter="restore()"></label>
      </div>
      <div class="sheet__footer row-actions">
        <button class="btn btn-primary" :disabled="busy || !passphrase" @click="restore()" x-text="busy ? 'Restoring…' : 'Restore'"></button>
        <button class="btn btn--quiet" @click="chosen = undefined">Cancel</button>
      </div>
    </div>
    <p class="notice notice--leaf" x-show="message" x-text="message" x-cloak></p>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    ${RESTORE_JS}
    function backupsView(d) {
      return {
        secure: d.secure, busy: false, current: '', pass1: '', pass2: '', existing: '', newKey: false, file: null, keyFile: null, chosen: undefined, passphrase: '', message: '',
        label(name) { const m = name.match(/(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})/); return m ? m[3] + '/' + m[2] + ' ' + m[4] + ':' + m[5] + ' UTC' : name; },
        pick(name) { this.chosen = name; this.passphrase = ''; },
        async now() {
          this.busy = true;
          try { const res = await kpFetch('/api/backups/now', { method: 'POST' }); if (res.ok) window.location.reload(); } finally { this.busy = false; }
        },
        async setKey() {
          if (this.pass1 !== this.pass2) { kpShowError('The two passphrases differ.'); return; }
          this.busy = true;
          try {
            const res = await kpFetch('/api/backups/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase: this.pass1, confirm: this.pass2, current_passphrase: this.current || null, existing_identity: this.existing || null, new_key: this.newKey }) });
            this.current = '';
            if (res.ok) { this.pass1 = this.pass2 = this.existing = ''; window.location.reload(); }
          } finally { this.busy = false; }
        },
        async restore() {
          this.busy = true;
          try {
            const body = { passphrase: this.passphrase };
            if (this.chosen) body.name = this.chosen;
            else { body.upload_id = await kpUpload(this.file, 'bundle'); if (!body.upload_id) return; }
            if (this.keyFile) { body.key_upload_id = await kpUpload(this.keyFile, 'key'); if (!body.key_upload_id) return; }
            const r = await kpRestore(body);
            this.passphrase = '';
            if (!r) return;
            this.chosen = undefined;
            this.message = 'Restored. The app is restarting…';
            kpWaitForApp((ok) => { if (ok) window.location.href = '/'; else this.message = 'Restored, but the app has not come back yet — check docker compose logs kitchen-planner on Predator.'; });
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Backups', activeTab: 'knowledge', bodyHtml: body, editor, back: BACK });
}

function renderWelcome({ editor, secure, bundles }) {
  if (editor !== 'PK') {
    const body = `<header class="page-head" style="margin-top:var(--s-10)"><span class="eyebrow">Kitchen Planner</span><h1>Welcome</h1>
      <p class="page-head__sub">This kitchen is brand new. PK sets it up — start fresh or bring back a backup.</p></header>
      <a class="btn btn-ink" href="/pick-editor?next=/welcome">I’m PK</a>`;
    return pageShell({ title: 'Welcome', bodyHtml: body, editor });
  }
  const options = bundles.slice(0, 10).map((b) => `<option value="${escapeHtml(b.name)}">${escapeHtml(bundleTime(b.name))}</option>`).join('');
  const body = `
  <div x-data="welcomeView()">
    <header class="page-head" style="margin-top:var(--s-8);margin-bottom:var(--s-5)"><span class="eyebrow">Kitchen Planner</span><h1>Welcome</h1>
      <p class="page-head__sub">This kitchen is brand new. Bring back a backup, or start with an empty one.</p></header>

    <div class="card">
      <div style="font-weight:650;margin-bottom:var(--s-2)">Restore from a backup</div>
      <p class="small muted" style="margin-top:0">Download the newest <code>kitchen-….tar.age</code> and <code>restore-key.age</code> from OneDrive (or Supertower), then enter the passphrase. Plans, history, settings and photos all come back.</p>
      ${secureNote(secure)}
      ${options ? `<label class="field"><span class="field__label">Already on this machine</span><select class="input" x-model="name"><option value="">— or choose a file below —</option>${options}</select></label>` : ''}
      <label class="field"><span class="field__label">Backup file</span><input class="input" type="file" accept=".age" @change="file = $event.target.files[0]"></label>
      <label class="field"><span class="field__label">restore-key.age</span><input class="input" type="file" accept=".age" @change="keyFile = $event.target.files[0]"></label>
      <label class="field"><span class="field__label">Passphrase</span><input class="input" type="password" autocomplete="off" x-model="passphrase"></label>
      <button class="btn btn-primary" :disabled="busy || !${secure ? 'true' : 'false'} || !passphrase || !(name || file)" @click="restore()" x-text="busy ? 'Restoring…' : 'Restore'"></button>
      <p class="notice notice--leaf" x-show="message" x-text="message" x-cloak style="margin-top:var(--s-3)"></p>
    </div>

    <div class="card card--compact">
      <div style="font-weight:650">Start fresh</div>
      <p class="small muted" style="margin:var(--s-1) 0 0">An empty kitchen with the standard dish list. Backups can be set up afterwards on Kitchen → Backups.</p>
      <div class="row-actions"><button class="btn btn--quiet" :disabled="busy" @click="fresh()">Start fresh</button></div>
    </div>
  </div>
  <script src="/alpine.min.js" defer></script>
  <script>
    ${RESTORE_JS}
    function welcomeView() {
      return {
        busy: false, name: '', file: null, keyFile: null, passphrase: '', message: '',
        async fresh() {
          this.busy = true;
          try { const res = await kpFetch('/api/backups/fresh-start', { method: 'POST' }); if (res.ok) window.location.href = '/'; } finally { this.busy = false; }
        },
        async restore() {
          this.busy = true;
          try {
            const body = { passphrase: this.passphrase };
            if (this.name) body.name = this.name;
            else { body.upload_id = await kpUpload(this.file, 'bundle'); if (!body.upload_id) return; }
            if (this.keyFile) { body.key_upload_id = await kpUpload(this.keyFile, 'key'); if (!body.key_upload_id) return; }
            const r = await kpRestore(body);
            this.passphrase = '';
            if (!r) return;
            const lines = Object.entries(r.summary.households).filter(([k]) => k !== 'system').map(([k, h]) => k.toUpperCase() + ': ' + h.plans + ' plans, ' + h.meals + ' meals, ' + h.history + ' history entries');
            this.message = 'Restored the backup of ' + r.summary.created + ' UTC — ' + lines.join('; ') + '. Restarting…';
            kpWaitForApp((ok) => { if (ok) window.location.href = '/'; else this.message += ' The app has not come back yet — check docker compose logs kitchen-planner.'; });
          } finally { this.busy = false; }
        },
      };
    }
  </script>`;
  return pageShell({ title: 'Welcome', bodyHtml: body, editor });
}

function renderRestoring() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="10">
<title>Restoring</title><link rel="stylesheet" href="/theme.css"></head><body style="background:var(--paper)">
<main style="max-width:28rem;margin:20vh auto;padding:0 16px;text-align:center"><h1>Restoring a backup</h1><p class="muted">The kitchen planner will be back in about a minute. This page reloads by itself.</p></main></body></html>`;
}

module.exports = { renderBackups, renderWelcome, renderRestoring, bundleTime };
