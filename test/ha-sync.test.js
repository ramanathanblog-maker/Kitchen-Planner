// Special days from Home Assistant (PK 2026-12-02): the panchangam calendar's
// daily events → special_day_dates. Descriptions follow the format reported
// from Predator (labelled lines "*திதி*— name HH:MM வரை, பின்பு name", times
// 24 h and past 24 for after midnight).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./support/server');
const { addDays } = require('../src/data/dates');
const { nameMatches, parseDay, daysFromEvents, matchDates, syncAll } = require('../src/data/haSync');

const TODAY = '2099-03-01';

function ev(date, tithi, nakshatra = 'அஶ்வினீ', { rise = '06:20', set = '18:10' } = {}) {
  return {
    start: { date },
    end: { date: addDays(date, 1) },
    summary: `${date} (காஞ்சீ)`,
    description: [
      `*தேதி*— ${date}`,
      `*திதி*— ${tithi}`,
      `*நக்ஷத்ரம்*— ${nakshatra}`,
      `*ஸூர்யோதயம்*— ${rise}`,
      `*ஸூர்யாஸ்தமனம்*— ${set}`,
      '*ராஹுகாலம்*— 12:00 - 13:30',
    ].join('\n'),
  };
}

// A plain fortnight: one tithi per day, changing at 22:00.
function fortnight(start, names) {
  return names.map((n, i) => ev(addDays(start, i), `${n} 22:00 வரை, பின்பு ${names[i + 1] || 'ப்ரதமா'}`));
}
const KRISHNA = ['ப்ரதமா', 'த்விதீயா', 'த்ருதீயா', 'சதுர்த்தீ', 'பஞ்சமீ', 'ஷஷ்டீ', 'ஸப்தமீ', 'அஷ்டமீ', 'நவமீ', 'தஶமீ', 'ஏகாதஶீ', 'த்வாதஶீ', 'த்ரயோதஶீ', 'சதுர்தஶீ', 'அமாவாஸ்யா'];
const SHUKLA = ['ப்ரதமா', 'த்விதீயா', 'த்ருதீயா', 'சதுர்த்தீ', 'பஞ்சமீ', 'ஷஷ்டீ', 'ஸப்தமீ', 'அஷ்டமீ', 'நவமீ', 'தஶமீ', 'ஏகாதஶீ', 'த்வாதஶீ', 'த்ரயோதஶீ', 'சதுர்தஶீ', 'பௌர்ணமீ'];

test('spelling drift: grantha and long/short vowels meet; different tithis do not', () => {
  assert.ok(nameMatches('ஏகாதஶீ', ['ஏகாதசி']));
  assert.ok(nameMatches('தசமி', ['தஶமீ']));
  assert.ok(nameMatches('ஷஷ்டீ', ['சஷ்டி']));
  assert.ok(!nameMatches('தசமி', ['ஏகாதசி']));
  assert.ok(!nameMatches('சதுர்தஶீ', ['சதுர்த்தீ']), 'chaturdasi is not chaturthi');
});

test('parse: tithi at sunrise / noon / sunset, times past 24 h, the date line is not the tithi', () => {
  const d = parseDay(ev('2099-03-01', 'நவமீ 11:30 வரை, பின்பு தஶமீ 34:05 வரை', 'உத்திரம் 25:28 வரை').description);
  assert.deepEqual(d.times, { sunrise: 380, noon: 735, sunset: 1090 });
  assert.equal(d.tithi.sunrise, 'நவமீ');
  assert.equal(d.tithi.noon, 'தஶமீ');
  assert.equal(d.tithi.sunset, 'தஶமீ');
  assert.equal(d.nakshatra.noon, 'உத்திரம்');
  assert.ok(d.found);
});

const AMAVASAI = { kind: 'tithi', names: ['அமாவாஸ்யா', 'அமாவாசை'], at: 'noon' };

test('Amavasai: the day it runs at noon — exactly one date per new moon', () => {
  const days = daysFromEvents([
    ev('2099-03-01', 'சதுர்தஶீ 09:00 வரை, பின்பு அமாவாஸ்யா'),
    ev('2099-03-02', 'அமாவாஸ்யா 07:10 வரை, பின்பு ப்ரதமா'),
  ]);
  assert.deepEqual(matchDates(days, AMAVASAI), ['2099-03-01']);
});

test('Amavasai never skipped: starts after noon, ends before next noon → the day with more daylight', () => {
  const days = daysFromEvents([
    ev('2099-03-01', 'சதுர்தஶீ 14:00 வரை, பின்பு அமாவாஸ்யா'),
    ev('2099-03-02', 'அமாவாஸ்யா 11:00 வரை, பின்பு ப்ரதமா'),
  ]);
  // day 1: 14:00→18:10 = 250 min; day 2: 06:20→11:00 = 280 min
  assert.deepEqual(matchDates(days, AMAVASAI), ['2099-03-02']);
});

test('Sankatahara Chaturthi only in the waning half; Vinayaka Chaturthi (waxing) is not it', () => {
  const events = [...fortnight('2099-03-01', SHUKLA), ...fortnight('2099-03-16', KRISHNA)];
  const days = daysFromEvents(events);
  const rule = { kind: 'tithi', names: ['சதுர்த்தி'], at: 'sunset', paksha: 'krishna' };
  assert.deepEqual(matchDates(days, rule), ['2099-03-19']);
  assert.deepEqual(matchDates(days, { ...rule, paksha: undefined }), ['2099-03-04', '2099-03-19']);
});

function fakeHa(events, status = 200) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    return { status, ok: status === 200, json: async () => events };
  };
  return { fetchImpl, calls };
}

function withEnv(fn) {
  const saved = { ...process.env };
  process.env.KITCHEN_HA_URL = 'http://ha.test:8123/';
  process.env.KITCHEN_HA_TOKEN = 'test-token';
  return Promise.resolve(fn()).finally(() => {
    for (const k of ['KITCHEN_HA_URL', 'KITCHEN_HA_TOKEN', 'KITCHEN_HA_CALENDAR']) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  });
}

const typeId = (db, name) => db.prepare('SELECT id FROM special_day_types WHERE name = ?').get(name).id;
const haDates = (db) => db.prepare("SELECT date, special_day_type_id AS t FROM special_day_dates WHERE source = 'ha' ORDER BY date, t").all();

test('sync: fills both households from HA, labels and Amavasai, never touches hand-typed dates', () =>
  withEnv(async () => {
    const ctx = await startServer({ households: ['rp', 'ps'] });
    try {
      const { rp, ps } = ctx.dbs;
      rp.prepare("INSERT INTO special_day_dates (date, special_day_type_id) VALUES ('2099-03-20', ?)").run(typeId(rp, 'Pradosham'));
      const events = [...fortnight('2099-03-01', SHUKLA), ...fortnight('2099-03-16', KRISHNA)];
      const ha = fakeHa(events);
      const r = await syncAll(ctx.dbs, { fetchImpl: ha.fetchImpl, today: TODAY });
      assert.equal(r.rp.ok, true);
      assert.match(ha.calls[0].url, /^http:\/\/ha\.test:8123\/api\/calendars\/calendar\.tmilll_kamakoti_drik_panchangam\?start=2099-02-28T00:00:00%2B05:30&end=/);
      assert.equal(ha.calls[0].auth, 'Bearer test-token');
      for (const db of [rp, ps]) {
        const got = haDates(db).map((x) => `${x.date}:${db.prepare('SELECT name FROM special_day_types WHERE id = ?').get(x.t).name}`);
        assert.ok(got.includes('2099-03-15:Pournami'), got.join(' '));
        assert.ok(got.includes('2099-03-30:Amavasai'));
        assert.ok(got.includes('2099-03-11:Ekadasi') && got.includes('2099-03-26:Ekadasi'));
        assert.ok(got.includes('2099-03-19:Sankatahara Chaturthi'));
        assert.ok(!got.includes('2099-03-04:Sankatahara Chaturthi'));
      }
      // Pradosham on 03-28 comes from HA; the hand-typed 03-20 one stays manual.
      assert.equal(rp.prepare("SELECT source FROM special_day_dates WHERE date = '2099-03-20'").get().source, 'manual');
      const am = rp.prepare("SELECT * FROM special_day_types WHERE name = 'Amavasai'").get();
      assert.deepEqual([am.restricts_onion, am.restricts_garlic], [1, 1]);
      const ek = rp.prepare("SELECT * FROM special_day_types WHERE name = 'Ekadasi'").get();
      assert.deepEqual([ek.restricts_onion, ek.restricts_garlic], [0, 0], 'others are labels');

      // HA changes its mind: the old Amavasai date goes, a manual date never does.
      const moved = events.map((e) => (e.start.date === '2099-03-30' ? ev('2099-03-30', 'சதுர்தஶீ') : e));
      moved.push(ev('2099-03-31', 'அமாவாஸ்யா'));
      const r2 = await syncAll(ctx.dbs, { fetchImpl: fakeHa(moved).fetchImpl, today: TODAY });
      assert.ok(r2.rp.removed >= 1);
      const amId = typeId(rp, 'Amavasai');
      assert.deepEqual(haDates(rp).filter((x) => x.t === amId).map((x) => x.date), ['2099-03-31']);
      assert.ok(rp.prepare("SELECT 1 FROM special_day_dates WHERE date = '2099-03-20' AND source = 'manual'").get());
    } finally {
      await ctx.close();
    }
  }));

test('sync: removing an HA date in the app keeps it removed; HA down keeps what we had', () =>
  withEnv(async () => {
    const ctx = await startServer({ households: ['rp'], opts: {} });
    try {
      const events = fortnight('2099-03-16', KRISHNA);
      await syncAll(ctx.dbs, { fetchImpl: fakeHa(events).fetchImpl, today: TODAY });
      const amId = typeId(ctx.db, 'Amavasai');
      assert.ok(ctx.db.prepare("SELECT 1 FROM special_day_dates WHERE date = '2099-03-30' AND special_day_type_id = ?").get(amId));
      const del = await fetch(`${ctx.base}/api/special_day_dates/2099-03-30/${amId}`, { method: 'DELETE', headers: ctx.as('PK') });
      assert.equal(del.status, 204);
      await syncAll(ctx.dbs, { fetchImpl: fakeHa(events).fetchImpl, today: TODAY });
      assert.ok(!ctx.db.prepare("SELECT 1 FROM special_day_dates WHERE date = '2099-03-30' AND special_day_type_id = ?").get(amId), 'stays removed');

      const before = haDates(ctx.db).length;
      const r = await syncAll(ctx.dbs, { fetchImpl: fakeHa([], 401).fetchImpl, today: TODAY });
      assert.equal(r.rp.ok, false);
      assert.match(r.rp.error, /refused the token/);
      assert.equal(haDates(ctx.db).length, before, 'dates kept when HA fails');
      const page = await (await ctx.get('/special-days')).text();
      assert.match(page, /refused the token/);
    } finally {
      await ctx.close();
    }
  }));

test('sync: without KITCHEN_HA_URL/TOKEN it does nothing and the page says "Not connected"', async () => {
  const ctx = await startServer();
  try {
    const r = await syncAll(ctx.dbs, { fetchImpl: () => { throw new Error('must not call'); }, today: TODAY });
    assert.equal(r.rp.error, 'not_configured');
    const page = await (await ctx.get('/special-days')).text();
    assert.match(page, /Not connected/);
    assert.doesNotMatch(page, /Sync now/);
  } finally {
    await ctx.close();
  }
});

test('Sync now is PK only; page marks HA dates; kinds can be tweaked (labels ↔ restrictions, time of day)', () =>
  withEnv(async () => {
    const ha = fakeHa(fortnight(addDays(require('../src/data/dates').todayStr(), 0), KRISHNA));
    const ctx = await startServer({ opts: { haFetch: ha.fetchImpl } });
    try {
      assert.equal((await ctx.post('/api/ha-sync', {}, 'RP')).status, 403);
      const res = await ctx.post('/api/ha-sync', {}, 'PK');
      assert.equal(res.status, 200);
      assert.equal((await res.json()).rp.ok, true);
      const page = await (await ctx.get('/special-days')).text();
      assert.match(page, /from Home Assistant/);
      assert.match(page, /Sync now/);
      assert.match(page, /Synced just now/);

      const ek = typeId(ctx.db, 'Ekadasi');
      const put = (body) => fetch(`${ctx.base}/api/special_day_types/${ek}`, { method: 'PUT', headers: ctx.as('PK'), body: JSON.stringify(body) });
      assert.equal((await put({ ha_rule: { kind: 'tithi', names: ['ஏகாதசி'], at: 'midnight' } })).status, 400);
      const ok = await put({ restricts_onion: 1, ha_rule: { kind: 'tithi', names: ['ஏகாதஶீ', 'ஏகாதசி'], at: 'noon' } });
      assert.equal(ok.status, 200);
      const row = ctx.db.prepare('SELECT * FROM special_day_types WHERE id = ?').get(ek);
      assert.equal(row.restricts_onion, 1);
      assert.equal(JSON.parse(row.ha_rule).at, 'noon');
    } finally {
      await ctx.close();
    }
  }));
