// Shared page shell for all server-rendered pages. Each page is a real URL (no
// client-side router); Alpine handles in-page interactivity and mutations (via
// fetch, same-origin, so the editor cookie set by /pick-editor rides along
// automatically), but the initial paint on every page is fully server-rendered —
// no fetch-on-load. Cross-document CSS view transitions (opted into via
// `@view-transition { navigation: auto; }` in theme.css) animate between each
// navigation's real before/after rendered state.
//
// 2026-12 redesign: see public/theme.css header and DECISIONS.md "2026-12
// revisit". Shell = optional top bar (back link + who-am-I) + body + bottom tab
// bar with icons.
const ASSET_VERSION = '2026-12-a';

function pageShell({
  title,
  activeTab = null,
  bodyHtml,
  kiosk = false,
  requireEditor = true,
  editor = null,
  back = null, // { href, label }
}) {
  const showTopbar = !kiosk && (back || editor);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)} — Kitchen Knowledge Planner</title>
<link rel="preload" href="/fonts/fraunces.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/hanken-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/noto-serif-tamil.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/theme.css?v=${ASSET_VERSION}">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/icon-192.png">
<meta name="theme-color" content="#F4EFE6" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#14120E" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
${kiosk ? kioskThemeInitScript() : ''}
</head>
<body class="${kiosk ? 'kiosk' : activeTab ? '' : 'no-tabs'}">
${requireEditor ? editorGuardScript() : ''}
<div id="kp-error-banner" class="error-banner" style="display:none;" role="alert" aria-live="assertive"></div>
<main>
${kiosk ? themeToggleButton() : ''}
${showTopbar ? topbarHtml({ back, editor }) : ''}
${bodyHtml}
</main>
${activeTab ? tabBar(activeTab) : ''}
<script>
  if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js'); }
</script>
${errorBannerScript()}
</body>
</html>`;
}

function topbarHtml({ back, editor }) {
  return `<div class="topbar">
  ${back ? `<a class="topbar__back" href="${escapeHtml(back.href)}">${ICONS.back}<span>${escapeHtml(back.label)}</span></a>` : '<span></span>'}
  ${editor ? editorHeaderHtml(editor) : ''}
</div>`;
}

// "You are RP · Switch" — no page previously showed who the device is acting as
// (Audit 2026-07-18, UX #8). Kiosk pages opt out (read-only, no identity).
function editorHeaderHtml(editor) {
  return `<div class="editor-header">
  <span>You are <strong>${escapeHtml(editor)}</strong></span>
  <a href="/pick-editor">Switch</a>
</div>`;
}

function editorGuardScript() {
  return `<script>
  (function () {
    var m = document.cookie.match(/(?:^|; )editor=([^;]*)/);
    if (!m || !['PK', 'RP', 'PS'].includes(decodeURIComponent(m[1]))) {
      window.location.replace('/pick-editor?next=' + encodeURIComponent(window.location.pathname + window.location.search));
    }
  })();
</script>`;
}

// Kiosk-only theming: default light regardless of system preference, with a
// visible toggle persisted to localStorage. Runs before first paint (no flash).
function kioskThemeInitScript() {
  return `<script>
  (function () {
    var saved = null;
    try { saved = localStorage.getItem('kiosk-theme'); } catch (e) {}
    document.documentElement.setAttribute('data-theme', saved === 'dark' ? 'dark' : 'light');
  })();
</script>`;
}

function themeToggleButton() {
  return `<button type="button" class="theme-toggle" aria-label="Toggle dark mode" onclick="
    (function () {
      var root = document.documentElement;
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('kiosk-theme', next); } catch (e) {}
    })();
  ">
    <span aria-hidden="true" class="theme-toggle__icon">&#9788;</span>
    <span aria-hidden="true" class="theme-toggle__icon">&#9790;</span>
  </button>`;
}

// window.kpFetch(): fetch() wrapper that reveals the shared error banner on any
// non-ok response (P1a) and returns the Response so callers can branch.
function errorBannerScript() {
  return `<script>
  function kpShowError(message) {
    var el = document.getElementById('kp-error-banner');
    if (!el) return;
    el.textContent = message || 'Something went wrong.';
    el.style.display = 'block';
    clearTimeout(window.__kpErrT);
    window.__kpErrT = setTimeout(kpClearError, 8000);
  }
  function kpClearError() {
    var el = document.getElementById('kp-error-banner');
    if (!el) return;
    el.style.display = 'none';
    el.textContent = '';
  }
  async function kpFetch(url, opts) {
    let res;
    try {
      res = await fetch(url, opts);
    } catch (e) {
      kpShowError('No connection — check the WiFi and try again.');
      throw e;
    }
    if (!res.ok) {
      let message = 'That did not work (' + res.status + ').';
      try {
        const body = await res.clone().json();
        if (body && body.error) message = body.error;
      } catch (e) { /* non-JSON error body */ }
      kpShowError(message);
    }
    return res;
  }
  function kpPost(url, body) {
    return kpFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  }
</script>`;
}

const ICONS = {
  today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/></svg>',
  plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M3.5 9.5h17M8 2.8v3.4M16 2.8v3.4M8 13.5h2M14 13.5h2M8 17h2"/></svg>',
  shopping: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5h16l-1.4 10.2a2 2 0 0 1-2 1.8H7.4a2 2 0 0 1-2-1.8z"/><path d="M8.5 8.5 11 3.5M15.5 8.5 13 3.5"/></svg>',
  knowledge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h10.5A3.5 3.5 0 0 1 19 8v11.5H8.5A3.5 3.5 0 0 1 5 16z"/><path d="M5 16a3.5 3.5 0 0 1 3.5-3.5H19M9 8h6"/></svg>',
  back: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>',
  chevron: '<svg class="chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg>',
  prev: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>',
  next: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg>',
  close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  more: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  spark: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4M6.3 6.3l2.4 2.4M15.3 15.3l2.4 2.4M6.3 17.7l2.4-2.4M15.3 8.7l2.4-2.4"/></svg>',
};

function tabBar(activeTab) {
  const tabs = [
    { key: 'today', label: 'Today', href: '/' },
    { key: 'plan', label: 'Week', href: '/plan' },
    { key: 'shopping', label: 'Shopping', href: '/shopping' },
    { key: 'knowledge', label: 'Kitchen', href: '/knowledge' },
  ];
  return `<nav class="tab-bar" aria-label="Main">
  <div class="tab-bar__inner">
${tabs
  .map(
    (t) =>
      `    <a class="tab-bar__item${t.key === activeTab ? ' is-active' : ''}" href="${t.href}"${t.key === activeTab ? ' aria-current="page"' : ''}>${ICONS[t.key]}<span>${t.label}</span></a>`
  )
  .join('\n')}
  </div>
</nav>`;
}

// Dish (or ingredient) name: Tamil script first, romanised name beneath (PK's
// choice, DECISIONS.md 2026-12 #8). Falls back to the romanised name alone when
// no Tamil name is recorded.
function dishName(row, { size = '', ta = 'name_ta', en = 'name_en' } = {}) {
  const taName = row && row[ta];
  const enName = row && row[en];
  const cls = ['dish', size ? `dish--${size}` : '', taName ? '' : 'dish--solo'].filter(Boolean).join(' ');
  return `<span class="${cls}">${taName ? `<span class="dish__ta" lang="ta">${escapeHtml(taName)}</span>` : ''}<span class="dish__en">${escapeHtml(enName || '')}</span></span>`;
}

const SLOT_META = {
  morning: { title: 'Morning', kind: 'rice meal' },
  noon: { title: 'Noon', kind: 'tiffin' },
  night: { title: 'Night', kind: 'as you like' },
};

function verdictChip(status) {
  const map = {
    preferred: ['state--done', 'preferred'],
    allowed: ['state--plain', ''],
    warn: ['state--warn', 'not ideal'],
    avoid: ['state--warn', 'not ideal'],
    blocked: ['state--blocked', 'blocked'],
  };
  const [cls, label] = map[status] || map.allowed;
  return label ? `<span class="state ${cls}">${label}</span>` : '';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// For embedding a JSON blob inside an HTML attribute (e.g. x-data="view(...)").
// The browser HTML-decodes attribute values before Alpine parses the JS
// expression, so this round-trips; never put raw JSON.stringify in an attribute.
function jsonForAttr(value) {
  return escapeHtml(JSON.stringify(value));
}

// For embedding JSON inside an inline <script>: escapes "</" so a dish name can
// never close the script element.
function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

module.exports = { pageShell, verdictChip, escapeHtml, jsonForAttr, jsonForScript, dishName, ICONS, SLOT_META, ASSET_VERSION };
