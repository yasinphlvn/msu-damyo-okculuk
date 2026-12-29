/* ==========================================================================
   Atış değerlendirmesi, ayar testi yönleri, ok yeri kaydı ve yay kartı testi.
   Sunucu bölümü kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const T = require('../public/js/tuning');

const PORT = 3994;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-tuning-'));

const D = {
  recurve_indoor: { id: 'recurve_indoor', distanceM: 18, faceRadiusCm: 20, faceMinRing: 1 },
  compound_indoor: { id: 'compound_indoor', distanceM: 18, faceRadiusCm: 20, faceMinRing: 6, compoundInnerTen: true },
  compound_outdoor: { id: 'compound_outdoor', distanceM: 50, faceRadiusCm: 40, faceMinRing: 5 },
};

// Tekrarlanabilir rastgele sayılar
function rng(seed) {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
}
const START = Date.parse('2026-12-01T10:00:00Z');
/** shape(i) -> { x, y, sx, sy } */
function ends(count, perEnd, shape, { seed = 7, start = START, disc = D.recurve_indoor } = {}) {
  const g = rng(seed);
  return Array.from({ length: count }, (_, i) => {
    const { x = 0, y = 0, sx = 0.08, sy = sx } = shape(i);
    const hits = Array.from({ length: perEnd }, () => [x + g() * sx, y + g() * sy]);
    return { recordedAt: new Date(start + i * 60000).toISOString(), hits, arrows: hits.map((h) => T.scoreAt(h, disc)) };
  });
}
const kinds = (r) => r.findings.map((f) => f.kind);
const review = (list, extra = {}) => T.evaluate({ ends: list, discipline: D.recurve_indoor, ...extra });

function testScores() {
  const at = (r, d) => T.scoreAt([r, 0], d);
  assert.deepStrictEqual([0.05, 0.1, 0.2, 0.21, 0.3, 0.7, 1, 1.01].map((r) => at(r, D.recurve_indoor)), ['X', '10', '9', '8', '8', '4', '1', 'M']);
  assert.deepStrictEqual([0.05, 0.06, 0.2, 0.5, 0.51].map((r) => at(r, D.compound_indoor)), ['10', '9', '9', '6', 'M']);
  assert.deepStrictEqual([0.6, 0.61].map((r) => at(r, D.compound_outdoor)), ['5', 'M']);
}

function testEvaluate() {
  // Sıkı grup hep solda: nişangâh okların gittiği yöne
  let r = review(ends(6, 3, () => ({ x: -0.25 })));
  assert.strictEqual(r.action.title, 'Nişangâhı sola al');
  assert.deepStrictEqual(r.action.parts.map((p) => p.side), ['sol']);
  // 0,25 x 20 cm = 5 cm; 85 cm / 18 m oranıyla yaklaşık 2,4 mm
  assert.ok(Math.abs(r.action.parts[0].mm - 2.4) < 0.4, String(r.action.parts[0].mm));
  r = review(ends(6, 3, () => ({ x: 0.2, y: 0.2 })));
  assert.strictEqual(r.action.title, 'Nişangâhı yukarı ve sağa al');

  assert.strictEqual(review(ends(8, 3, () => ({}))).action.kind, 'keep');
  assert.strictEqual(review(ends(2, 3, () => ({ x: -0.3 }))).action.kind, 'need-more', 'birkaç okla öneri verilmez');
  assert.strictEqual(review(ends(8, 3, () => ({ x: -0.3, sx: 0.4 }))).action.kind, 'repeat-first', 'dağınık grupta nişangâha dokunulmaz');
  assert.strictEqual(review(ends(8, 3, (i) => ({ x: i % 2 ? 0.3 : -0.3, sx: 0.03 }))).action.kind, 'keep', 'bir sağ bir sol giden grup sürekli kayma değildir');
  assert.strictEqual(review(ends(6, 3, () => ({ x: -0.3 })).map(({ hits, ...e }) => e)).action.kind, 'need-plot');

  // Tek kötü ok önerinin yönünü değiştirmez
  const withFlier = ends(6, 3, () => ({ x: -0.15, sx: 0.04 }));
  withFlier[2].hits[0] = [1.4, -1.2];
  r = review(withFlier);
  assert.deepStrictEqual([r.action.title, r.stats.fliers], ['Nişangâhı sola al', 1]);

  assert.ok(kinds(review(ends(10, 3, () => ({ sx: 0.05, sy: 0.15 })))).includes('vertical'));
  assert.ok(kinds(review(ends(10, 3, () => ({ sx: 0.15, sy: 0.05 })))).includes('horizontal'));
  assert.ok(kinds(review(ends(12, 3, (i) => ({ sx: i < 6 ? 0.05 : 0.14 })))).includes('fatigue'));

  // Yorulup aşağı inen grup için nişangâh aşağı alınmaz
  r = review(ends(12, 3, (i) => ({ y: i < 3 ? -0.06 : i < 6 ? -0.08 : -0.4, sx: 0.05 })));
  assert.ok(kinds(r).includes('drop'));
  assert.strictEqual(r.action.kind, 'keep');

  // Nişangâh oturum ortasında değiştiyse yalnızca sonraki oklar sayılır
  const moved = ends(8, 3, (i) => ({ x: i < 5 ? -0.3 : 0 }));
  const log = [{ at: new Date(START + 4.5 * 60000).toISOString(), key: 'sight:18:h', from: 1, to: 2 }];
  assert.strictEqual(review(moved, { bow: { values: {}, log } }).action.kind, 'keep');
  assert.strictEqual(review(moved.slice(0, 6), { bow: { values: {}, log } }).action.kind, 'need-more');

  // Yer bilgisi olmadan da puan düşüşü görülür
  const fading = Array.from({ length: 10 }, (_, i) => ({ arrows: i < 5 ? ['9', '9', i % 2 ? '9' : '8'] : ['7', '7', i % 2 ? '7' : '8'] }));
  assert.ok(kinds(review(fading)).includes('score-fade'));

  // Rastlantısal grupta yanlış alarm az olmalı
  let alarms = 0;
  for (let seed = 1; seed <= 300; seed += 1) if (review(ends(10, 3, () => ({ sx: 0.12 }), { seed: seed * 7919 })).action.kind === 'sight') alarms += 1;
  assert.ok(alarms <= 9, `ortadaki grupta ${alarms}/300 gereksiz nişangâh önerisi`);
}

function testRules() {
  const go = (type, test, answers, hand = 'right') => T.resolveTest(type, test, { repeated: 'yes', gap: 'mid', vertical: 'same', horizontal: 'same', ...answers }, hand).title;
  // Klasik: Easton ve archery360
  assert.strictEqual(go('recurve', 'bareshaft', { vertical: 'up' }), 'Gez noktasını yukarı al');
  assert.strictEqual(go('recurve', 'bareshaft', { vertical: 'down', horizontal: 'left' }), 'Gez noktasını aşağı al', 'önce dikey');
  assert.strictEqual(go('recurve', 'bareshaft', { horizontal: 'left' }), 'Buton yayını gevşet');
  assert.strictEqual(go('recurve', 'bareshaft', { horizontal: 'left' }, 'left'), 'Buton yayını sertleştir');
  assert.strictEqual(go('recurve', 'bareshaft', { horizontal: 'right' }), 'Buton yayını sertleştir');
  assert.strictEqual(go('recurve', 'bareshaft', { horizontal: 'right', gap: 'large' }), 'Ok ile yay uyuşmuyor olabilir');
  assert.strictEqual(go('recurve', 'walkback', { pattern: 'left' }), 'Buton yayını gevşet');
  assert.strictEqual(go('recurve', 'walkback', { pattern: 'left' }, 'left'), 'Buton yayını sertleştir');
  for (const hand of ['right', 'left']) {
    assert.strictEqual(go('recurve', 'walkback', { pattern: 'bulgeLeft' }, hand), 'Butonu çok az sağa al');
    // Makaralı: yatağın yönü elden bağımsızdır
    assert.strictEqual(go('compound', 'bareshaft', { horizontal: 'left' }, hand), 'Ok yatağını sola al');
    assert.strictEqual(go('compound', 'walkback', { pattern: 'left' }, hand), 'Ok yatağını çok az sağa al');
    assert.strictEqual(go('compound', 'paper', { horizontal: 'left' }, hand), 'Ok yatağını sağa al');
  }
  assert.strictEqual(go('compound', 'bareshaft', { vertical: 'up' }), 'Ok yatağını aşağı al');
  assert.strictEqual(go('compound', 'paper', { vertical: 'up' }), 'Gez noktasını aşağı al');
  assert.strictEqual(go('compound', 'bareshaft', { horizontal: 'left', gap: 'small' }), 'Ayara dokunma');
  assert.strictEqual(go('recurve', 'bareshaft', { vertical: 'up', repeated: 'no' }), 'Önce turu tekrarla');

  // Her test ve her yanıt bileşimi bir öneri üretir
  for (const [type, tests] of Object.entries(T.TESTS)) {
    for (const test of tests) {
      let combos = [{}];
      for (const q of test.questions) combos = combos.flatMap((c) => q.options.map(([v]) => ({ ...c, [q.id]: v })));
      for (const hand of ['right', 'left']) for (const c of combos) {
        const res = T.resolveTest(type, test.id, c, hand);
        assert.ok(res.title && res.body && !/undefined/.test(JSON.stringify(res)));
        if (res.key) assert.ok(T.fieldOf(type, res.key), res.key);
      }
    }
  }
}

function testCompare() {
  const change = START + 100 * 60000;
  const steps = T.changeSteps([{ at: new Date(change).toISOString(), key: 'nockHeight', from: 5, to: 6 }]);
  const session = (sx, start, seed) => ({ disciplineId: 'recurve_indoor', ends: ends(10, 3, () => ({ sx }), { start, seed }) });
  const verdict = (a, b) => T.compareStep(steps, 0, [session(a, START, 3), session(b, change + 60000, 5)], D).verdict;
  assert.deepStrictEqual([verdict(0.15, 0.07), verdict(0.07, 0.15), verdict(0.1, 0.1)], ['better', 'worse', 'same']);
  assert.strictEqual(T.compareStep(steps, 0, [session(0.1, START, 3)], D).verdict, 'waiting');
}

// ---- Sunucu -----------------------------------------------------------------
async function testServer() {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  const socket = io(BASE, { transports: ['websocket'] });
  try {
    for (let i = 0; i < 150; i += 1) {
      if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const call = async (method, url, body, token) => {
      const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: resp.status, ...(await resp.json()) };
    };
    const emit = (event, payload) => socket.timeout(5000).emitWithAck(event, payload);

    const { token } = await call('POST', '/api/profile/register', { username: 'yayci', password: 'parola1', name: 'Yay Test' });
    const joined = await emit('athlete:join', { profileToken: token, mode: 'training', disciplineId: 'recurve_indoor' });
    const athleteId = joined.athlete.id;
    const own = { athleteId, profileToken: token };

    // Yerler puanla birlikte WA sırasına girer
    let res = await emit('score:submitEnd', { ...own, clientEndId: 'a1', arrows: ['8', 'X', 'M'], hits: [[-0.25, 0], [0.01, 0.02], null] });
    assert.deepStrictEqual([res.lastEnd.arrows, res.lastEnd.hits], [['X', '8', 'M'], [[0.01, 0.02], [-0.25, 0], null]]);
    res = await emit('score:submitEnd', { ...own, clientEndId: 'a2', arrows: ['9', '9', '9'] });
    assert.ok(!('hits' in res.lastEnd));
    assert.deepStrictEqual(res.athlete.ends[0].hits[1], [-0.25, 0], 'önceki yerler yeniden hesaplamada korunur');
    res = await emit('score:submitEnd', { ...own, clientEndId: 'a3', arrows: ['9', '9', '9'], hits: [['a', 1], [99, 0], [0.15, 0]] });
    assert.deepStrictEqual(res.lastEnd.hits, [null, null, [0.15, 0]], 'bozuk yer kaydedilmez');

    // Düzeltme: puan yersiz değişirse eski yerler silinir, değişmezse kalır
    res = await emit('score:updateEnd', { ...own, endNumber: 1, arrows: ['X', '8', 'M'] });
    assert.ok(res.athlete.ends[0].hits);
    res = await emit('score:updateEnd', { ...own, endNumber: 1, arrows: ['X', '7', 'M'] });
    assert.ok(!res.athlete.ends[0].hits);

    const me = await call('GET', '/api/profile/me', null, token);
    assert.deepStrictEqual([me.stats.sessions[0].plot.length, me.bows], [1, {}]);

    // Yay kartı: ilk değer günlüğe girmez, değişiklik girer
    const save = (body, type = 'recurve') => call('PUT', `/api/profile/bows/${type}`, body, token);
    let bow = (await save({ hand: 'left', values: { nockHeight: '5,5', arrow: ' ACE  620 ' }, sights: [{ distance: 18, v: '7.2', h: '' }, { distance: '', v: '', h: '' }] })).bows.recurve;
    assert.deepStrictEqual([bow.hand, bow.values, bow.sights, bow.log], ['left', { nockHeight: 5.5, arrow: 'ACE 620' }, { 18: { v: 7.2, h: null } }, []]);
    bow = (await save({ hand: 'left', values: { nockHeight: 6 }, sights: [{ distance: 18, v: 7, h: 1 }] })).bows.recurve;
    assert.deepStrictEqual(bow.log.map((l) => [l.key, l.from, l.to]), [['nockHeight', 5.5, 6], ['arrow', 'ACE 620', null], ['sight:18:v', 7.2, 7]]);
    assert.strictEqual((await save({ values: { nockHeight: 900 } })).status, 400);
    assert.strictEqual((await save({ values: { nockHeight: 'x' } })).status, 400);
    assert.strictEqual((await save({ sights: [{ distance: 18, v: 1 }, { distance: '18', v: 2 }] })).status, 400);
    assert.strictEqual((await save({}, '__proto__')).status, 404);
    assert.strictEqual((await call('PUT', '/api/profile/bows/recurve', {}, 'yok')).status, 401);
    assert.strictEqual((await save({ values: { restSide: 12 } }, 'compound')).bows.recurve.values.nockHeight, 6, 'iki yay ayrı saklanır');
  } finally {
    socket.close();
    server.kill();
  }
}

(async () => {
  testScores();
  testEvaluate();
  testRules();
  testCompare();
  await testServer();
  console.log('Yay ayarı ve atış değerlendirme testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
