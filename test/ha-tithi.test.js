// Today's tithi on the Today page, from HA's sensor.panchangam_tithis
// (PK 2026-12-03). State "sunrise|noon|sunset" in the feed's spelling.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { parseState, refreshTithi, todayTithi, _setCache } = require('../src/data/haTithi');
const { tithiHtml } = require('../src/views/today');
const { todayStr, addDays } = require('../src/data/dates');

function withEnv(env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  return Promise.resolve(fn()).finally(() => {
    for (const k of Object.keys(env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });
}

test('parseState: three tithis, or nothing', () => {
  assert.deepEqual(parseState('நவமீ|நவமீ|தஶமீ'), { sunrise: 'நவமீ', noon: 'நவமீ', sunset: 'தஶமீ' });
  assert.equal(parseState('unknown'), null);
  assert.equal(parseState('unavailable'), null);
  assert.equal(parseState('நவமீ||'), null);
  assert.equal(parseState(undefined), null);
});

test('tithiHtml: one name when the day holds one tithi, each change otherwise', () => {
  assert.match(tithiHtml({ sunrise: 'நவமீ', noon: 'நவமீ', sunset: 'நவமீ' }), /Tithi · <span lang="ta">நவமீ<\/span><\/div>/);
  const two = tithiHtml({ sunrise: 'நவமீ', noon: 'நவமீ', sunset: 'தஶமீ' });
  assert.match(two, /நவமீ<\/span> · <span lang="ta">தஶமீ<\/span> <span class="muted">by sunset/);
  const three = tithiHtml({ sunrise: 'அ', noon: 'ஆ', sunset: 'இ' });
  assert.match(three, /from noon.*by sunset/);
  assert.equal(tithiHtml(null), '');
});

test('refreshTithi reads the sensor with the token; a reading is only shown on its own date', async () => {
  _setCache(null);
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    return { ok: true, json: async () => ({ state: 'நவமீ|நவமீ|நவமீ' }) };
  };
  await withEnv({ KITCHEN_HA_URL: 'http://ha.test:8123/', KITCHEN_HA_TOKEN: 'tok' }, async () => {
    const now = new Date('2099-03-02T06:00:00Z');
    await refreshTithi({ fetchImpl, now });
    assert.equal(calls[0].url, 'http://ha.test:8123/api/states/sensor.panchangam_tithis');
    assert.equal(calls[0].auth, 'Bearer tok');
    assert.equal(todayTithi('2099-03-02').sunrise, 'நவமீ');
    assert.equal(todayTithi('2099-03-03'), null);
    // HA down or answering garbage keeps the last good reading
    await refreshTithi({ fetchImpl: async () => { throw new Error('down'); }, now });
    await refreshTithi({ fetchImpl: async () => ({ ok: true, json: async () => ({ state: 'unknown' }) }), now });
    assert.equal(todayTithi('2099-03-02').sunrise, 'நவமீ');
  });
  _setCache(null);
});

test('refreshTithi does nothing when HA is not configured', async () => {
  let called = false;
  await withEnv({ KITCHEN_HA_URL: '', KITCHEN_HA_TOKEN: '' }, async () => {
    assert.equal(await refreshTithi({ fetchImpl: async () => { called = true; } }), null);
  });
  assert.equal(called, false);
});

test('Today shows the tithi on today only, and nothing without a reading', async () => {
  const ctx = await startServer();
  try {
    const today = todayStr();
    _setCache(null);
    assert.doesNotMatch(await (await ctx.get('/')).text(), /hello__tithi/);
    _setCache({ date: today, sunrise: 'நவமீ', noon: 'நவமீ', sunset: 'தஶமீ' });
    const html = await (await ctx.get('/')).text();
    assert.match(html, /class="hello__tithi">Tithi · <span lang="ta">நவமீ/);
    assert.doesNotMatch(await (await ctx.get(`/?date=${addDays(today, 1)}`)).text(), /hello__tithi/);
  } finally {
    _setCache(null);
    await ctx.close();
  }
});
