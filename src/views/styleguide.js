// /styleguide — the design system rendered for review (tokens, type, the few
// components). Not linked from the app; PK's reference when changing theme.css.
const { pageShell, dishName, thumbHtml, tileNameClass, tamilBreakHints, ICONS } = require('./layout');

const SWATCHES = [
  ['paper', 'page'], ['raised', 'sheet, picks'], ['ink', 'text'], ['ink-2', 'secondary text'],
  ['leaf', 'accent / primary'], ['leaf-wash', 'accent wash'], ['turmeric', 'warning text'],
  ['turmeric-wash', 'warning wash'], ['chilli', 'blocked text'], ['chilli-wash', 'blocked wash'],
  ['card', 'v2 card'], ['cream', 'v2 track / aisle'], ['tint-morning', 'morning card'], ['tint-noon', 'noon card'],
  ['tint-night', 'night card'], ['pill', 'selected / primary pill'],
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
    <h2 style="margin-bottom:var(--s-4)">v2 · daily screens</h2>
    <div class="hello"><a class="avatar" href="#">RP</a><div class="hello__text"><div class="hello__hi">Good afternoon, RP</div><div class="hello__day">Tuesday, 1 Dec</div></div><button class="pill-small">Today</button></div>
    <div class="seg"><button aria-pressed="true">Morning</button><button>Noon</button><button>Night</button></div>
    <div class="strip">${[['Mon', 7, ['on-morning', 'on-noon', '']], ['Tue', 8, ['on-morning', '', '']], ['Wed', 9, ['', '', '']], ['Thu', 10, ['', '', '']]]
      .map(([w, n, dots], i) => `<a class="strip__day" href="#" aria-pressed="${i === 0}"><span class="strip__wd">${w}</span><span class="strip__n">${n}</span><span class="strip__dots">${dots.map((c) => `<i class="${c}"></i>`).join('')}</span></a>`).join('')}</div>
    <div class="draft-banner"><span class="eyebrow">Drafted for you · Fri 7 PM</span><p>Ten mornings and noons are ready for next week.</p><div class="row-actions" style="margin:0"><button class="btn btn-light">Looks good</button><button class="btn btn-ghost">Review day by day</button></div></div>
    <section class="card card--noon"><div class="card__top"><div><span class="card__slot">Noon</span><span class="card__kind">tiffin</span></div><span class="now">Now</span></div>
      <div class="swipe"><div class="swipe__under swipe__under--done">${ICONS.check} Eaten</div><div class="swipe__row" style="transform:translateX(96px)"><div class="drow">${thumbHtml(sample)}${dishName(sample)}</div></div></div>
      <div class="drow">${thumbHtml({ name_ta: 'தேங்காய் சட்னி', name_en: 'Thengai Chutney' })}${dishName({ name_ta: 'தேங்காய் சட்னி', name_en: 'Thengai Chutney' })}</div>
      <p class="hint">Swipe a dish right when it’s eaten · left to remove</p>
      <div class="row-actions"><button class="btn btn-ink">${ICONS.check} Eaten as planned</button><button class="btn btn-soft">Kids want something else</button></div></section>
    <section class="card card--morning card--compact"><div class="card__top"><div><span class="card__slot">Morning</span><span class="card__kind">rice meal</span></div><span class="drafted">${ICONS.spark} drafted</span></div><div class="one-line">வெங்காய சாம்பார் · மிளகு ரசம் · பீன்ஸ் கறி</div></section>
    <section class="card card--night card--compact"><div class="card__top"><div><span class="card__slot">Night</span><span class="card__kind">as you like</span></div></div><p class="card__empty">Nothing planned yet.</p><button class="btn btn-soft">Plan night</button></section>
    <div class="course-card"><div class="course__head"><span class="course__label">Rasam</span></div><div class="picks"><button class="pick">${dishName({ name_ta: 'மிளகு ரசம்', name_en: 'Milagu Rasam' })}</button><button class="pick">${dishName({ name_ta: 'சீரக ரசம்', name_en: 'Jeeraga Rasam' })}</button><a class="pick pick--more" href="#">More</a></div></div>
    <div class="tiles" style="margin:var(--s-5) 0">${[['Murungakkai', 'முருங்கைக்காய்', true], ['Carrot', 'கேரட்', false], ['Chow Chow', 'சௌ சௌ', true]]
      .map(([en, ta, on]) => `<button class="tile" aria-pressed="${on}">${thumbHtml({ name_en: en, name_ta: ta }, { size: 'lg', round: true })}<span class="${tileNameClass(ta)}">${tamilBreakHints(ta)}</span><span class="tile__en">${en}</span></button>`).join('')}</div>
    <div class="addrow"><input placeholder="Add an item — milk, curd…"><button aria-label="Add">+</button></div>
    <div class="aisle-bar">Added by hand</div>
    <button class="rtick" aria-pressed="true"><span class="rtick__c">${ICONS.check}</span>${thumbHtml({ name_ta: 'பால்', name_en: 'Milk' })}<span class="rtick__main">${dishName({ name_ta: 'பால்', name_en: 'Milk' })}<span class="rtick__for"><span class="who"><i>RP</i>2 days ago</span></span></span></button>
    <button class="rtick" aria-pressed="false"><span class="rtick__c">${ICONS.check}</span>${thumbHtml({ name_ta: 'காபி பொடி', name_en: 'Coffee powder' })}<span class="rtick__main">${dishName({ name_ta: 'காபி பொடி', name_en: 'Coffee powder' })}<span class="rtick__for"><span class="who"><i>PS</i>today</span></span></span></button>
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
