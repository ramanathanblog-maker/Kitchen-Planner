// /styleguide — the design system rendered for review (tokens, type, the few
// components). Not linked from the app; PK's reference when changing theme.css.
const { pageShell, dishName, ICONS } = require('./layout');

const SWATCHES = [
  ['paper', 'page'], ['raised', 'sheet, picks'], ['ink', 'text'], ['ink-2', 'secondary text'],
  ['leaf', 'accent / primary'], ['leaf-wash', 'accent wash'], ['turmeric', 'warning text'],
  ['turmeric-wash', 'warning wash'], ['chilli', 'blocked text'], ['chilli-wash', 'blocked wash'],
];

function renderStyleguide() {
  const sample = { name_ta: 'வெங்காய சாம்பார்', name_en: 'Vengaya Sambar' };
  const body = `
  <header class="page-head">
    <span class="eyebrow">Design system · 2026-12</span>
    <h1>Styleguide</h1>
    <p class="page-head__sub">Paper, ink, and one leaf of colour.</p>
  </header>

  <section class="styleguide-section">
    <h2 style="margin-bottom:var(--s-4)">Colour</h2>
    <div class="styleguide-swatches">
      ${SWATCHES.map(([t, use]) => `<div class="swatch"><div class="swatch__chip" style="background:var(--${t})"></div><strong>${t}</strong><br>${use}</div>`).join('')}
    </div>
  </section>

  <section class="styleguide-section">
    <h2 style="margin-bottom:var(--s-4)">Type</h2>
    <p class="eyebrow">Eyebrow · tracking 0.16em</p>
    <h1 style="margin:var(--s-3) 0">Tuesday</h1>
    <p class="page-head__sub">Fraunces italic for quiet asides.</p>
    <p>Hanken Grotesk for running text and controls.</p>
    <div style="margin-top:var(--s-4)">${dishName(sample, { size: 'lg' })}</div>
  </section>

  <section class="styleguide-section">
    <h2 style="margin-bottom:var(--s-4)">Status</h2>
    <p><span class="state state--done">eaten</span> &nbsp; <span class="state">planned</span> &nbsp; <span class="state state--warn">not ideal</span> &nbsp; <span class="state state--blocked">blocked</span></p>
    <p class="composition-banner">No gravy yet</p>
    <span class="ribbon">Amavasai · no onion, no garlic</span>
  </section>

  <section class="styleguide-section">
    <h2 style="margin-bottom:var(--s-4)">Picks</h2>
    <div class="picks">
      <button class="pick">${dishName(sample)}</button>
      <button class="pick">${dishName({ name_ta: 'மிளகு ரசம்', name_en: 'Milagu Rasam' })}</button>
      <a class="pick pick--more" href="#">More</a>
    </div>
  </section>

  <section class="styleguide-section">
    <h2 style="margin-bottom:var(--s-4)">Buttons</h2>
    <div class="actions">
      <button class="btn btn-primary">${ICONS.spark} Suggest a meal</button>
      <div class="actions--row actions" style="margin:0">
        <button class="btn">Secondary</button>
        <button class="btn btn--quiet">Quiet</button>
        <button class="btn btn--icon" aria-label="More">${ICONS.more}</button>
      </div>
    </div>
  </section>`;
  return pageShell({ title: 'Styleguide', bodyHtml: body, requireEditor: false });
}

module.exports = { renderStyleguide };
