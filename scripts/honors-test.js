/* ==========================================================================
   Altın Kemer ve Haftanın Okçusu testi: kategori ayrımı, haftanın kapanışı,
   kemerin el değiştirmesi ve yeniden başlatma. Kendi sunucusunu başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { createHonors, mergeHonors, upgradeHonors, emptyHonors, weeksOf, honorWeek } = require('../lib/honors');

const PORT = 3983;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-honors-'));
const HIGH = ['X', '10', '10'];
const LOW = ['8', '8', '8'];
const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;
const DISCIPLINES = {
  recurve_indoor: { bowCode: 'R', arrowsPerEnd: 3 },
  recurve_outdoor: { bowCode: 'R', arrowsPerEnd: 6 },
  compound_indoor: { bowCode: 'C', arrowsPerEnd: 3 },
  compound_outdoor: { bowCode: 'C', arrowsPerEnd: 6 },
};

// ---- Hesap (sunucusuz) ----------------------------------------------------
function rules() {
  const close = Date.parse('2027-01-03T17:00:00Z'); // pazar 20.00, Türkiye
  assert.strictEqual(honorWeek(close - 1), close - WEEK, 'pazar 19.59 biten haftaya yazılır');
  assert.strictEqual(honorWeek(close), close, 'pazar 20.00 yeni haftadır');

  const start = close - WEEK;
  const end = (at, total, arrows, xs = 0) => ({ recordedAt: new Date(at).toISOString(), endTotal: total, xs, arrows: Array(arrows).fill('9') });
  let n = 0;
  const session = (disciplineId, ends) => ({
    [`s${(n += 1)}`]: {
      disciplineId,
      updatedAt: ends.at(-1).recordedAt,
      arrowsShot: ends.reduce((a, e) => a + e.arrows.length, 0),
      weeks: weeksOf(ends),
    },
  });
  const many = (count, at, total, arrows) => Array.from({ length: count }, (_, i) => end(at + i * 1000, total, arrows));
  const honors = emptyHonors();
  const profiles = {
    ali: { id: 'ali', name: 'Ali', sessions: { ...session('recurve_indoor', [...many(10, start - HOUR, 24, 3), ...many(10, start + HOUR, 27, 3)]) } },
    ece: { id: 'ece', name: 'Ece', sessions: { ...session('recurve_indoor', many(12, start - 48 * HOUR, 27, 3)), ...session('recurve_indoor', [...many(11, start + HOUR, 28, 3), end(start + 2 * HOUR, 30, 3, 3)]) } },
    // Aynı yayla açık havada atan, salon sıralamasına girmez
    can: { id: 'can', name: 'Can', sessions: { ...session('recurve_outdoor', [end(start + HOUR, 60, 6)]), ...session('recurve_indoor', [end(start - HOUR, 30, 3)]) } },
    mak: { id: 'mak', name: 'Mak', sessions: session('compound_indoor', [end(start + HOUR, 29, 3)]) },
    // Az okla gelişim sayılmaz
    az: { id: 'az', name: 'Az', sessions: session('recurve_indoor', [...many(10, start - HOUR, 3, 3), ...many(9, start + HOUR, 27, 3)]) },
    ceza: { id: 'ceza', name: 'Ceza', sessions: session('compound_indoor', [end(start + HOUR, 30, 3, 3)]) },
  };
  const h = createHonors({ getHonors: () => honors, getProfiles: () => profiles, disciplines: DISCIPLINES, isHeld: (id) => id === 'ceza' });
  const duel = (id, winner, loser, hours) => (honors.duels[id] = { at: new Date(start + hours * HOUR).toISOString(), disciplineId: 'recurve_indoor', winner, loser });
  for (let i = 0; i < 5; i += 1) duel(`a${i}`, 'ali', 'ece', i + 1); // aynı rakip: en çok 3
  for (const [i, rival] of ['ali', 'ali', 'can', 'az'].entries()) duel(`e${i}`, 'ece', rival, i + 10);
  duel('eski', 'can', 'ali', -1);
  duel('acik', 'can', 'ali', 5);
  honors.duels.acik.disciplineId = 'recurve_outdoor';

  assert.strictEqual(h.publishClosedWeek(close - 1), true, 'önceki hafta');
  assert.strictEqual(h.publishClosedWeek(close - 1), false);
  assert.strictEqual(h.publishClosedWeek(close), true);
  const { awards } = h.view(close);
  assert.deepStrictEqual(awards.recurve_indoor.bestEnd.map((r) => [r.name, r.total]), [['Ece', 30], ['Ali', 27], ['Az', 27]]);
  assert.deepStrictEqual([awards.recurve_outdoor.bestEnd, awards.recurve_outdoor.duels].map((l) => l.map((r) => r.name)), [['Can'], ['Can']], 'açık hava ayrı');
  assert.deepStrictEqual(awards.compound_outdoor, { bestEnd: [], improved: [], duels: [] });
  assert.deepStrictEqual(awards.recurve_indoor.improved.map((r) => [r.name, r.gain, r.before, r.average]), [['Ali', 1, 8, 9], ['Ece', 0.39, 9, 9.39]]);
  assert.deepStrictEqual(awards.recurve_indoor.duels.map((r) => [r.name, r.wins]), [['Ece', 4], ['Ali', 3]]);
  assert.deepStrictEqual(awards.compound_indoor.bestEnd.map((r) => r.name), ['Mak'], 'makaralı ayrı, cezalı listede değil');
  assert.strictEqual(JSON.stringify(awards).includes('profileId'), false);

  // Açıklanan sonuç sonradan değişen puandan etkilenmez; silinen profil görünmez
  profiles.ali.sessions = session('recurve_indoor', [end(start + HOUR, 30, 3, 3)]);
  assert.strictEqual(h.view(close).awards.recurve_indoor.bestEnd[1].total, 27);
  delete profiles.can;
  assert.deepStrictEqual(h.view(close).awards.recurve_outdoor.bestEnd, []);

  // Haftalık ayrımı olmayan eski oturum son atış haftasına yazılır
  profiles.eski = { id: 'eski', name: 'Eski', sessions: { x: { disciplineId: 'compound_indoor', updatedAt: new Date(close + HOUR).toISOString(), arrowsShot: 3, totalScore: 28, bestEndScore: 28 } } };
  assert.strictEqual(h.view(close + 2 * HOUR).week.compound_indoor.bestEnd[0].name, 'Eski');

  const older = { belts: { R: { profileId: 'ali', updatedAt: '2027-01-01' } }, awards: { 5: { publishedAt: '2027-01-02', kim: 'geç' } }, duels: { a: {} } };
  const newer = { belts: { R: { profileId: 'ece', updatedAt: '2027-01-02' } }, awards: { 5: { publishedAt: '2027-01-01', kim: 'ilk' } }, duels: { b: {} } };
  for (const m of [mergeHonors(older, newer), mergeHonors(newer, older)]) {
    assert.deepStrictEqual([m.belts.R.profileId, m.awards[5].kim, Object.keys(m.duels).length], ['ece', 'ilk', 2]);
  }
  console.log('✅ 1. Hafta sınırı, kategori ayrımı, sıralama kuralları ve dondurulan sonuç');
}

/** Salon ve açık havanın birlikte yarıştığı günlerin kaydı: kimse kemerini veya birinciliğini kaybetmez */
function upgrade() {
  const at = (day) => `2026-12-${day}T10:00:00.000Z`;
  const session = (disciplineId, day) => ({ disciplineId, updatedAt: at(day) });
  const profiles = {
    ali: { sessions: { 1: session('recurve_indoor', 10), 2: session('recurve_outdoor', 29) } },
    ece: { sessions: { 1: session('recurve_indoor', 28), 2: session('compound_outdoor', 30) } },
    can: {},
  };
  const awards = {
    5: {
      start: Date.parse(at(20)),
      publishedAt: at(27),
      R: { bestEnd: [{ profileId: 'ali', disciplineId: 'recurve_outdoor' }, { profileId: 'ece', disciplineId: 'recurve_indoor' }], improved: [], duels: [{ profileId: 'ece', wins: 2 }] },
      C: { bestEnd: [], improved: [], duels: [{ profileId: 'can', wins: 1 }] },
    },
  };
  const belts = { R: { profileId: 'ali', wonAt: at(30), defences: 2, past: [{ profileId: 'ece' }], updatedAt: at(30) }, C: { profileId: 'can', wonAt: at(30), defences: 0, past: [], updatedAt: at(30) } };
  const duels = { d1: { at: at(30), bow: 'R', winner: 'ali', loser: 'ece' }, d2: { at: at(28), bow: 'R', winner: 'ece', loser: 'can' } };
  const old = { profiles, honors: { awards, belts, duels } };

  // Düellonun kendisi duruyorsa kategori kesindir
  const exact = upgradeHonors({ ...old, duels: { d1: { disciplineId: 'recurve_indoor' } } }, DISCIPLINES);
  assert.deepStrictEqual(exact.belts, { recurve_indoor: belts.R, compound_indoor: belts.C }, 'kemer, savunma ve geçmişiyle taşınır');
  assert.deepStrictEqual(exact.duels.d1, { at: at(30), winner: 'ali', loser: 'ece', disciplineId: 'recurve_indoor' });
  // Silindiyse sporcunun o ana en yakın oturumu belirler
  const guessed = upgradeHonors(old, DISCIPLINES);
  assert.deepStrictEqual([guessed.belts.recurve_outdoor.profileId, guessed.duels.d2.disciplineId], ['ali', 'recurve_indoor']);
  const names = (id, kind) => exact.awards[5][id][kind].map((r) => r.profileId);
  assert.deepStrictEqual([names('recurve_indoor', 'bestEnd'), names('recurve_outdoor', 'bestEnd'), names('recurve_indoor', 'duels'), names('compound_indoor', 'duels')], [['ece'], ['ali'], ['ece'], ['can']]);
  // Boşa çıkarılmış kemer boş kalır, geçmişi durur
  const vacant = upgradeHonors({ honors: { belts: { R: { profileId: null, past: [{ profileId: 'ece', wonAt: at(28) }], updatedAt: at(30) } } }, profiles }, DISCIPLINES);
  assert.deepStrictEqual([vacant.belts.recurve_indoor.profileId, vacant.belts.recurve_indoor.past.length], [null, 1]);
  assert.deepStrictEqual(upgradeHonors({ honors: exact }, DISCIPLINES), exact, 'yeni kayıt değişmez');
  assert.deepStrictEqual([upgradeHonors(undefined, DISCIPLINES), upgradeHonors({}, DISCIPLINES)], [emptyHonors(), emptyHonors()]);
  console.log('✅ 2. Eski kemerler ve birincilikler kategorisine taşınıyor');
}

// ---- Sunucu ---------------------------------------------------------------
let server = null;
const sockets = [];

async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`Beklenen durum gelmedi: ${label}`);
}

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until(() => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false), 'sunucu');
}

async function call(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
}

const honorsNow = () => call('GET', '/api/honors');

/** username yoksa misafir */
async function archer(name, username, disciplineId = 'recurve_indoor') {
  const token = username && (await call('POST', '/api/profile/register', { username, password: 'gizli123', name })).token;
  assert.ok(!username || token, 'kayıt');
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(socket);
  const p = { name, state: null, proof: { deviceKey: name.repeat(40).slice(0, 48), ...(token ? { profileToken: token } : {}) } };
  socket.on('duel:state', (s) => (p.state = s));
  p.join = async (discipline = disciplineId, mode = 'training') => {
    const res = await socket.timeout(5000).emitWithAck('athlete:join', { name, mode, disciplineId: discipline, ...p.proof });
    assert.ok(res.ok, res.error);
    p.id = res.athlete.id;
  };
  p.ok = async (event, payload) => {
    const res = await socket.timeout(5000).emitWithAck(event, { athleteId: p.id, ...p.proof, ...payload });
    assert.ok(res.ok, `${event}: ${res.error}`);
  };
  p.duel = () => p.state.duels[0];
  await p.join();
  return p;
}

async function begin(a, b) {
  await a.ok('duel:invite', { opponentId: b.id });
  await b.ok('duel:invite', { opponentId: a.id });
  await until(() => a.state.duels.some((d) => !d.result) && b.state.duels.some((d) => !d.result), 'düello başladı');
}

/** winner bütün setleri alır; makaralıda 5, klasikte 3 set sürer */
async function beat(winner, loser, sets = 3) {
  await begin(winner, loser);
  const stake = winner.duel().belt;
  const duelId = winner.duel().id;
  for (let setIndex = 0; setIndex < sets; setIndex += 1) {
    await winner.ok('duel:submit', { duelId, setIndex, arrows: HIGH });
    await loser.ok('duel:submit', { duelId, setIndex, arrows: LOW });
  }
  await loser.ok('duel:submit', { duelId, setIndex: sets - 1, arrows: LOW }); // yanıtı kaybolan son istek
  await until(() => winner.duel().result === 'win' && loser.duel().result === 'loss', 'sonuç');
  return [stake, winner.duel().belt];
}

async function belts() {
  await startServer();
  const [ali, ece, guest, mert, naz] = [
    await archer('Ali Kaya', 'ali.kaya'),
    await archer('Ece Demir', 'ece.demir'),
    await archer('Misafir Can'),
    await archer('Mert Ak', 'mert.ak', 'compound_indoor'),
    await archer('Naz Er', 'naz.er', 'compound_indoor'),
  ];
  const holder = async (disciplineId) => (await honorsNow()).belts[disciplineId].holder;

  assert.deepStrictEqual(await beat(ali, guest), [null, null], 'misafirle düello kemeri belirlemez');
  await begin(ali, ece);
  assert.strictEqual(ali.duel().belt, 'vacant');
  await ece.ok('duel:leave', { duelId: ece.duel().id });
  await until(() => ali.duel().result === 'win', 'çekilme');
  assert.strictEqual(await holder('recurve_indoor'), null, 'boş kemer çekilmeyle verilmez');

  assert.deepStrictEqual(await beat(ali, ece), ['vacant', 'won']);
  assert.deepStrictEqual(await beat(ali, ece), ['title', 'kept']);
  assert.strictEqual((await holder('recurve_indoor')).defences, 1, 'yinelenen istek iki kez sayılmaz');
  assert.strictEqual(await holder('compound_indoor'), null, 'klasik düello makaralı kemerini etkilemez');
  // Aynı iki sporcu açık havada: ayrı kemer
  for (const p of [ali, ece]) await p.join('recurve_outdoor');
  assert.deepStrictEqual(await beat(ece, ali), ['vacant', 'won'], 'salon kemeri açık havada savunulmaz');
  for (const p of [ali, ece]) await p.join();
  assert.deepStrictEqual([(await holder('recurve_indoor')).name, (await holder('recurve_outdoor')).name], ['Ali Kaya', 'Ece Demir']);
  assert.deepStrictEqual(await beat(naz, mert, 5), ['vacant', 'won']);
  assert.deepStrictEqual([(await holder('recurve_indoor')).name, (await holder('compound_indoor')).name], ['Ali Kaya', 'Naz Er']);

  await begin(ece, ali);
  await ali.ok('duel:leave', { duelId: ali.duel().id });
  await until(() => ece.duel().result === 'win', 'sahibi çekildi');
  let view = await honorsNow();
  assert.strictEqual(view.belts.recurve_indoor.holder.name, 'Ece Demir', 'çekilen sahip kemeri kaybeder');
  assert.strictEqual(view.belts.recurve_indoor.past[0].name, 'Ali Kaya');
  assert.deepStrictEqual(view.week.recurve_indoor.duels.map((r) => [r.name, r.wins, r.losses]), [['Ali Kaya', 2, 0]]);
  assert.deepStrictEqual(view.week.compound_indoor.duels.map((r) => r.name), ['Naz Er']);
  const row = (await call('GET', '/api/leaderboards')).boards.training.recurve_indoor.find((r) => r.name === 'Ece Demir');
  assert.strictEqual(row.belt, true);
  // Aynı kişi makaralıya geçince klasik kemeri orada görünmez
  await ece.join('compound_indoor');
  assert.strictEqual((await call('GET', '/api/leaderboards')).boards.training.compound_indoor.find((r) => r.name === 'Ece Demir').belt, false);
  await ece.join();
  console.log('✅ 3. Kemer kategoriye göre ayrı el değiştiriyor');

  // Canlı haftalık tablo atışla güncellenir; misafir girmez
  const live = new Promise((resolve) => sockets[0].on('honors:state', (v) => v.week.recurve_indoor.bestEnd.length && resolve(v)));
  await guest.ok('score:submitEnd', { arrows: ['X', 'X', 'X'] });
  await ali.ok('score:submitEnd', { arrows: HIGH });
  assert.deepStrictEqual((await live).week.recurve_indoor.bestEnd.map((r) => [r.name, r.total, r.xs]), [['Ali Kaya', 30, 1]]);

  // Süren cezası olan sporcu kemer alamaz ve listeden çıkar
  const admin = { 'x-admin-token': (await call('POST', '/api/admin/login', { pin: '2026' })).token };
  assert.ok((await call('POST', '/api/admin/penalties', { athleteId: ali.id, points: 200 }, admin)).ok);
  assert.strictEqual((await honorsNow()).week.recurve_indoor.bestEnd.length, 0);
  assert.deepStrictEqual(await beat(ali, ece), [null, null]);
  assert.strictEqual((await holder('recurve_indoor')).name, 'Ece Demir');
  console.log('✅ 4. Canlı haftalık tablo, misafir ve ceza kuralı');

  // Yeniden başlatma ve antrenörün kemeri boşa çıkarması
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await gone;
  await startServer();
  view = await honorsNow();
  assert.deepStrictEqual([view.belts.recurve_indoor.holder.name, view.belts.compound_indoor.holder.name], ['Ece Demir', 'Naz Er']);
  assert.ok(view.awards, 'kapanan hafta açılışta hesaplanır');
  assert.strictEqual((await call('POST', '/api/admin/belts/recurve_indoor/vacate')).status, 401);
  assert.strictEqual((await call('POST', '/api/admin/belts/recurve_indoor/vacate', {}, admin)).ok, true);
  assert.strictEqual((await call('POST', '/api/admin/belts/recurve_indoor/vacate', {}, admin)).status, 404);
  assert.strictEqual((await call('POST', '/api/admin/belts/constructor/vacate', {}, admin)).status, 404);
  view = await honorsNow();
  assert.deepStrictEqual([view.belts.recurve_indoor.holder, view.belts.recurve_indoor.past[0].name, view.belts.compound_indoor.holder.name], [null, 'Ece Demir', 'Naz Er']);
  console.log('✅ 5. Yeniden başlatma ve kemeri boşa çıkarma');
}

(async () => {
  rules();
  upgrade();
  await belts();
})()
  .then(() => console.log('\n🎉 Kemer ve haftanın okçusu testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Test başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
