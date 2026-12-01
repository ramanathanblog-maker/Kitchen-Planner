// 2026-12 design system: Tamil-aware name helpers, image/monogram slot, and
// the v2 token layer having a dark value for every light value it adds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { firstGrapheme, graphemeCount, tileNameClass, tamilBreakHints, thumbHtml, dishName } = require('../src/views/layout');
const { renderStyleguide } = require('../src/views/styleguide');

test('firstGrapheme keeps a Tamil consonant with its vowel sign', () => {
  assert.equal(firstGrapheme('முருங்கைக்காய்'), 'மு');
  assert.equal(firstGrapheme('சௌ சௌ'), 'சௌ');
  assert.equal(firstGrapheme('கேரட்'), 'கே');
  assert.equal(firstGrapheme('Milk'), 'M');
  assert.equal(firstGrapheme(''), '');
});

test('graphemeCount counts visual letters, not code points', () => {
  assert.equal(graphemeCount('கேரட்'), 3);
  assert.ok('கேரட்'.length > 3);
});

test('tamilBreakHints only offers breaks at compound joins, and escapes HTML', () => {
  assert.equal(tamilBreakHints('உருளைக்கிழங்கு'), 'உருளைக்<wbr>கிழங்கு');
  assert.equal(tamilBreakHints('கேரட்'), 'கேரட்');
  assert.equal(tamilBreakHints('<b>காய்</b>'), '&lt;b&gt;காய்&lt;/b&gt;', 'a leading tail is not split, and markup is escaped');
});

test('tileNameClass steps long unbreakable names down a size', () => {
  assert.equal(tileNameClass('கேரட்'), 'tile__ta');
  assert.equal(tileNameClass('முட்டைக்கோஸ்'), 'tile__ta tile__ta--long');
});

test('thumbHtml: image when given, else a deterministic Tamil monogram; never unescaped', () => {
  assert.match(thumbHtml({ name_en: 'Carrot' }, { src: '/img/a.png' }), /<img src="\/img\/a.png"/);
  const a = thumbHtml({ name_ta: 'பால்', name_en: 'Milk' });
  assert.equal(a, thumbHtml({ name_ta: 'பால்', name_en: 'Milk' }), 'same name, same tile');
  assert.match(a, /thumb--mono mono-[1-8]/);
  assert.match(a, />பா</);
  assert.doesNotMatch(thumbHtml({ name_en: '<x>' }), /<x>/);
  assert.doesNotMatch(thumbHtml({ name_en: 'x' }, { src: '"><script>' }), /<script>/);
});

test('dishName renders Tamil first with the romanised name beneath', () => {
  const html = dishName({ name_ta: 'மிளகு ரசம்', name_en: 'Milagu Rasam' });
  assert.ok(html.indexOf('மிளகு') < html.indexOf('Milagu'));
  assert.match(dishName({ name_en: 'Store Bought' }), /dish--solo/);
});

test('every v2 colour token has a dark-mode value in both dark blocks', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme.css'), 'utf8');
  const v2 = css.slice(css.indexOf('v2 layer'));
  for (const token of ['--card', '--cream', '--tint-morning', '--tint-noon', '--tint-night', '--pill', '--on-pill']) {
    const count = (v2.match(new RegExp(`${token}:`, 'g')) || []).length;
    assert.equal(count, 3, `${token} needs a light value plus the prefers-color-scheme and [data-theme=dark] overrides`);
  }
});

test('/styleguide renders the v2 components', () => {
  const html = renderStyleguide();
  for (const cls of ['card--noon', 'draft-banner', 'strip__day', 'course-card', 'tile', 'rtick', 'swipe__under--done']) {
    assert.match(html, new RegExp(cls));
  }
});
