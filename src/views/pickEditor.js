// "Who's this?" — once per phone. No password: it only labels who made each
// change (History), and decides which household's kitchen this phone opens.
const { pageShell } = require('./layout');

const PEOPLE = [
  { key: 'RP', note: 'RP’s kitchen' },
  { key: 'PS', note: 'PS’s kitchen' },
  { key: 'PK', note: 'both kitchens · admin' },
];

function renderPickEditor() {
  const body = `
  <header class="page-head" style="margin-top:var(--s-10)">
    <span class="eyebrow">Kitchen Planner</span>
    <h1>Who’s this?</h1>
    <p class="page-head__sub">Pick your name once on this phone. No password — it just labels who changed what.</p>
  </header>
  <div x-data="{ pick(name) {
      document.cookie = 'editor=' + encodeURIComponent(name) + '; path=/; max-age=' + (60*60*24*365);
      var params = new URLSearchParams(window.location.search);
      var next = params.get('next') || '/';
      window.location.href = next.charAt(0) === '/' && next.charAt(1) !== '/' ? next : '/';
    } }" class="list">
    ${PEOPLE.map(
      (p) => `<button class="list__row" @click="pick('${p.key}')"><span class="avatar">${p.key}</span><span class="list__main"><span style="font-weight:650;display:block">${p.key}</span><span class="rule__meta">${p.note}</span></span></button>`
    ).join('')}
  </div>
  <script src="/alpine.min.js" defer></script>
  `;
  return pageShell({ title: 'Who is this', bodyHtml: body, requireEditor: false });
}

module.exports = { renderPickEditor };
