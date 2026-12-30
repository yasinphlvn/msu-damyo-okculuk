/* ==========================================================================
   Baskı Antrenmanı testi: gereken puan, sonuç, karşılaştırma ve kayıt.
   Sunucu bölümü kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const P = require('../public/js/pressure-rules');
const R = require('../public/js/training-rules');

const PORT = 3961;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-pressure-'));
const NOW = Date.now();
const HITS = { X: 10, 10: 20, 9: 40, 8: 20, 7: 10 };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} != ${b}`);

function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function testRules() {
  near(P.chance('last', 9, HITS), 0.7);
  near(P.chance('shootoff', P.X_NEED, HITS), 0.1);
  near(P.chance('end', 30, HITS), 0.027, 'üç okun üçü de 10');
  near(P.chance('end', 18, HITS), 1);
  assert.ok(P.isWon(9, ['X']) && !P.isWon(9, ['8']) && P.isWon(27, ['9', '9', '9']) && !P.isWon(27, ['X', '9', 'M']));
  assert.ok(P.isWon(P.X_NEED, ['X']) && !P.isWon(P.X_NEED, ['10']), 'altın okta 10 yetmez, X lazım');

  const session = (disciplineId, days = 1) => ({ disciplineId, hits: HITS, updatedAt: new Date(NOW - days * 86400000).toISOString() });
  assert.strictEqual(P.baseline([session('recurve_indoor'), session('recurve_outdoor'), session('recurve_indoor', 200)], 'recurve_indoor', NOW).arrows, 100, 'başka kategori ve eski oturum sayılmaz');
  assert.strictEqual(P.baseline([], 'recurve_indoor', NOW).known, false);
}

function testRounds() {
  const random = rng(4);
  const strong = { X: 45, 10: 45, 9: 10 };
  for (const [disciplineId, hits] of [['recurve_indoor', HITS], ['compound_outdoor', strong], ['recurve_outdoor', null], ['compound_indoor', { M: 60 }]]) {
    const sessions = hits ? [{ disciplineId, hits, updatedAt: new Date(NOW).toISOString() }] : [];
    for (let i = 0; i < 200; i += 1) {
      const round = P.buildRound({ sessions, disciplineId, now: NOW, random });
      assert.strictEqual(round.length, 6);
      for (const kind of Object.keys(P.KINDS)) assert.strictEqual(round.filter((m) => m.kind === kind).length, 2);
      for (const m of round) {
        const arrows = P.KINDS[m.kind].arrows;
        assert.ok(P.KINDS[m.kind].needs.includes(m.need));
        if (m.kind === 'shootoff') assert.strictEqual(m.me, m.foe);
        else assert.strictEqual(m.me + m.need, m.foe + 1, 'gereken puan maçı tam bir puanla kazandırır');
        const max = disciplineId.startsWith('compound') ? 150 : 30;
        assert.ok(m.me >= 0 && m.foe <= max && (m.kind === 'shootoff' || m.me <= max - arrows * 10), JSON.stringify(m));
      }
    }
  }
  // Zorluk sporcuya göre: usta sporcudan daha yüksek puan istenir
  const average = (hits) => {
    const last = Array.from({ length: 60 }, () => P.buildRound({ sessions: [{ disciplineId: 'recurve_indoor', hits, updatedAt: new Date(NOW).toISOString() }], disciplineId: 'recurve_indoor', now: NOW, random })).flat().filter((m) => m.kind === 'last');
    return last.reduce((s, m) => s + m.need, 0) / last.length;
  };
  assert.ok(average(strong) > average({ 9: 10, 8: 30, 7: 30, 6: 30 }) + 1);
}

/** bias: her andaki gerçek başarının beklenenden farkı */
function clearShare(bias, rounds, seed) {
  const random = rng(seed);
  const found = { better: 0, worse: 0, steady: 0 };
  for (let i = 0; i < 600; i += 1) {
    const moments = Array.from({ length: rounds * 6 }, (_, j) => {
      const p = [0.75, 0.65, 0.55, 0.5, 0.42, 0.35][j % 6];
      return { round: String(Math.floor(j / 6)), d: 'x', kind: 'last', won: random() < p + bias, p, base: 1000 };
    });
    found[P.analyze(moments, 'x').compared.kind] += 1;
  }
  return found;
}

function testCompare() {
  assert.strictEqual(P.analyze([], 'x').compared.kind, 'waiting');
  const luck = clearShare(0, 12, 8);
  assert.ok((luck.better + luck.worse) / 600 <= 0.02, `şans bulgu sayılmaz ${JSON.stringify(luck)}`);
  assert.ok(clearShare(-0.25, 25, 9).worse / 600 > 0.9, 'gerçek düşüş yakalanır');
  // Normal atış bilinmiyorsa başarı sayılır ama karşılaştırmaya girmez
  const unknown = Array.from({ length: 60 }, (_, i) => ({ round: String(i % 10), d: 'x', kind: 'end', won: true, p: null, base: 0 }));
  const result = P.analyze(unknown, 'x');
  assert.deepStrictEqual([result.wins, result.compared.kind], [60, 'waiting']);
}

async function testServer() {
  const server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const socket = io(BASE, { transports: ['websocket'] });
  try {
    for (let i = 0; i < 150; i += 1) {
      if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const call = async (method, url, body, headers = {}) => {
      const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
      return { status: resp.status, ...(await resp.json()) };
    };
    const { token, profile } = await call('POST', '/api/profile/register', { username: 'baskici', password: 'parola1', name: 'Baskı Test' });
    const auth = { Authorization: `Bearer ${token}` };
    const send = (moments) => call('POST', '/api/profile/pressure', { moments }, auth);
    const id = (n) => String(n).padStart(24, '0');
    const row = (n, extra) => ({ id: id(n), round: id(999), at: Date.now(), d: 'recurve_outdoor', kind: 'last', need: 9, arrows: ['9'], ...extra });
    const today = R.dayOf(Date.now());

    assert.strictEqual((await call('POST', '/api/profile/pressure', { moments: [row(1)] })).status, 401);
    let { training } = await send([row(1, { won: false, p: 1 })]);
    assert.deepStrictEqual([training.pressure[0].won, training.pressure[0].p], [true, null], 'sonucu sunucu hesaplar, normal atış henüz bilinmez');
    training = (await send([row(1), row(2, { kind: 'end', need: 27, arrows: ['9', '9', '8'] })])).training;
    assert.strictEqual(training.pressure.length, 2, 'yeniden gönderilen an iki kez sayılmaz');
    assert.strictEqual(training.pressure[1].won, false);
    assert.strictEqual(training.diary[today].pressure, 4, 'oklar yüke eklenir');
    assert.strictEqual(R.dailyArrows([], training.diary)[today], 4);

    for (const bad of [{ kind: '__proto__' }, { d: 'constructor' }, { need: 3 }, { need: '9' }, { arrows: ['11'] }, { arrows: ['9', '9'] }, { id: 'x' }, { round: null }]) {
      assert.strictEqual((await send([row(3, bad)])).status, 400, JSON.stringify(bad));
    }
    assert.strictEqual((await send([row(3), row(4, { need: 0 })])).status, 400);
    assert.strictEqual((await send([])).status, 400);
    assert.strictEqual((await call('GET', '/api/profile/me', undefined, auth)).training.pressure.length, 2, 'hatalı grubun hiçbiri kaydedilmez');

    // 72 normal oktan sonra beklenen başarı sunucuda hesaplanır; sıralama değişmez
    const emit = (event, payload) => socket.timeout(5000).emitWithAck(event, payload);
    const joined = await emit('athlete:join', { profileToken: token, mode: 'training', disciplineId: 'recurve_outdoor' });
    for (let i = 0; i < 12; i += 1) await emit('score:submitEnd', { athleteId: joined.athlete.id, profileToken: token, clientEndId: `p${i}`, arrows: ['9', '9', '9', '8', '8', '8'] });
    const yesterday = Date.now() - 24 * 60 * 60 * 1000;
    training = (await send([row(5, { at: yesterday }), row(6, { at: Date.now() + 1e9 })])).training;
    const added = training.pressure.filter((m) => m.p !== null);
    assert.deepStrictEqual(added.map((m) => [m.p, m.base]), [[0.5, 72], [0.5, 72]]);
    assert.strictEqual(training.diary[R.dayOf(yesterday)].pressure, 1, 'geç gelen an kendi gününe yazılır');
    assert.ok(training.pressure.every((m) => m.at <= Date.now()), 'ileri tarihli kayıt olmaz');
    assert.strictEqual((await call('GET', '/api/profile/me', undefined, auth)).stats.totals.arrows, 72, 'skor istatistiğine karışmaz');

    // Elle eklenen ok sıfırlanınca baskı okları kalır
    await call('PUT', '/api/profile/diary', { day: today, extra: 20 }, auth);
    training = (await call('PUT', '/api/profile/diary', { day: today, extra: 0 }, auth)).training;
    assert.deepStrictEqual(training.diary[today], { pressure: 5 });

    const admin = (await call('POST', '/api/admin/login', { pin: '2026' })).token;
    const coach = await call('GET', `/api/admin/profiles/${profile.id}/training`, undefined, { 'x-admin-token': admin });
    assert.strictEqual(coach.athlete.pressure.length, 4);
  } finally {
    socket.close();
    server.kill();
  }
}

(async () => {
  testRules();
  testRounds();
  testCompare();
  await testServer();
  console.log('Baskı Antrenmanı testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
