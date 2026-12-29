/* ==========================================================================
   Eleme maçları, hedef/rozet hesabı ve tekrar gönderilen seri testi.
   Kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { createMatchEngine, mergeBrackets, seedOrder } = require('../lib/matches');
const { buildProgress, weekStart } = require('../lib/progress');

const PORT = 3989;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-features-'));
const VALID = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'];
const points = (a) => (a === 'X' ? 10 : a === 'M' ? 0 : Number(a));

const engine = createMatchEngine({
  points,
  normalizeArrow: (a) => (VALID.includes(String(a)) ? String(a) : null),
  sortArrows: (list) => [...list].sort((a, b) => points(b) - points(a)),
  disciplines: { r: { bowCode: 'R', validValues: VALID }, c: { bowCode: 'C', validValues: VALID } },
});
const HIGH = ['10', '10', '10'];
const LOW = ['8', '8', '8'];
const table = (disciplineId, count, size) =>
  engine.create({ disciplineId, size, firstTarget: 5, title: 't', ranked: Array.from({ length: count }, (_, i) => ({ id: `s${i + 1}`, name: `S${i + 1}` })) });
const play = (b, id, i, a, c) => {
  engine.submit(b, id, 'a', { setIndex: i, arrows: a });
  engine.submit(b, id, 'b', { setIndex: i, arrows: c });
};
const get = (b, id) => engine.view(b).matches.find((m) => m.id === id);

function testEngine() {
  assert.deepStrictEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);

  // Klasik: 3 set üst üste 6-0 bitirir, sonraki set girilemez
  let b = table('r', 4, 4);
  assert.deepStrictEqual([get(b, 'r4-1').a.seed, get(b, 'r4-1').b.seed, get(b, 'r4-2').targets], [1, 4, [7, 8]]);
  for (let i = 0; i < 3; i += 1) play(b, 'r4-1', i, HIGH, LOW);
  assert.deepStrictEqual([get(b, 'r4-1').winner, get(b, 'r4-1').status.score], ['a', { a: 6, b: 0 }]);
  assert.throws(() => engine.submit(b, 'r4-1', 'a', { setIndex: 3, arrows: HIGH }), /sonuçlandı/);
  assert.strictEqual(get(b, 'r2-1').a.name, 'S1');
  assert.strictEqual(get(b, 'bronze').a.name, 'S4');

  // 5-5 eşitlik, iki ıska, sonra eşit ok: hakem kararı
  for (let i = 0; i < 5; i += 1) play(b, 'r4-2', i, HIGH, HIGH);
  assert.strictEqual(get(b, 'r4-2').status.phase, 'shootoff');
  const shoot = (i, x, y) => {
    engine.submit(b, 'r4-2', 'a', { shootOff: true, setIndex: i, arrows: [x] });
    engine.submit(b, 'r4-2', 'b', { shootOff: true, setIndex: i, arrows: [y] });
  };
  shoot(0, 'M', 'M');
  assert.strictEqual(get(b, 'r4-2').status.setIndex, 1);
  shoot(1, 'X', '10');
  assert.strictEqual(get(b, 'r4-2').status.phase, 'judge', 'X ve 10 aynı puandır; yakınlığı hakem belirler');
  engine.decide(b, 'r4-2', 'b');
  assert.strictEqual(get(b, 'r2-1').b.name, 'S3');

  // Düzeltme kazananı değiştirebilir; sonraki tur başladıysa engellenir
  engine.correct(b, 'r4-1', { sets: [0, 1, 2].map(() => ({ a: LOW, b: HIGH })) });
  assert.strictEqual(get(b, 'r2-1').a.name, 'S4');
  engine.submit(b, 'r2-1', 'a', { setIndex: 0, arrows: HIGH });
  assert.throws(() => engine.correct(b, 'r4-1', { sets: [] }), /artık değiştirilemez/);
  assert.throws(() => engine.submit(b, 'r2-1', 'b', { setIndex: 0, arrows: ['11', '1', '1'] }), /geçerli ok/);

  // Makaralı: set sayısı değil toplam puan belirler
  b = table('c', 2, 2);
  for (let i = 0; i < 4; i += 1) play(b, 'r2-1', i, ['10', '10', '9'], HIGH);
  assert.strictEqual(get(b, 'r2-1').winner, null);
  play(b, 'r2-1', 4, HIGH, ['M', '10', '10']);
  assert.deepStrictEqual([get(b, 'r2-1').winner, get(b, 'r2-1').status.score], ['a', { a: 146, b: 140 }]);

  // Eksik sporcu: üst sıralar maçsız geçer, tablo gereksiz büyümez
  b = table('r', 5, 16);
  assert.strictEqual(b.size, 8);
  assert.strictEqual(get(b, 'r4-1').a.name, 'S1');
  assert.strictEqual(get(b, 'r8-2').winner, null);
  b = table('r', 3, 4);
  for (let i = 0; i < 3; i += 1) play(b, 'r4-2', i, HIGH, LOW);
  assert.strictEqual(get(b, 'bronze').winner && get(b, 'bronze')[get(b, 'bronze').winner].name, 'S3');
  assert.throws(() => table('r', 1, 4), /en az 2/);

  const newer = { ...b, updatedAt: '2999-01-01T00:00:00.000Z', title: 'yeni' };
  assert.strictEqual(mergeBrackets({ [b.id]: b }, { [b.id]: newer })[b.id].title, 'yeni');
  assert.strictEqual(mergeBrackets({ [b.id]: newer }, { [b.id]: b })[b.id].title, 'yeni');
  console.log('✅ 1. Eleme kuralları, eşleşme, düzeltme ve hakem kararı');
}

function testProgress() {
  const now = Date.parse('2026-12-23T12:00:00Z'); // çarşamba
  assert.strictEqual(new Date(weekStart(now)).toISOString(), '2026-12-20T21:00:00.000Z', 'Hafta Türkiye saatiyle pazartesi başlar');
  assert.strictEqual(weekStart(Date.parse('2026-12-20T21:30:00Z')), weekStart(now));
  assert.notStrictEqual(weekStart(Date.parse('2026-12-20T20:30:00Z')), weekStart(now));
  const session = (daysAgo, totalScore, arrowsShot, extra) => ({
    disciplineId: 'recurve_indoor', mode: 'training', totalScore, arrowsShot, xs: 0, bestEndScore: 28,
    updatedAt: new Date(now - daysAgo * 864e5).toISOString(), ...extra,
  });
  const list = [session(0, 270, 30, { bestEndScore: 30 }), session(1, 90, 10), session(40, 80, 10)];
  const p = buildProgress(
    {
      sessions: Object.fromEntries(list.map((s, i) => [i, s])),
      coach: { goalsSetAt: new Date(now - 2 * 864e5).toISOString(), goals: { weeklyArrows: 100, targetScores: { recurve_indoor: 500 } }, note: 'n' },
    },
    now
  );
  assert.deepStrictEqual([p.last30, p.previous30, p.weekly.length, p.weekly[11].arrows], [9, 8, 12, 40]);
  assert.deepStrictEqual(p.goals.map((g) => [g.value, g.target]), [[40, 100], [270, 500]]);
  const earned = p.badges.filter((x) => x.earned).map((x) => x.name);
  assert.deepStrictEqual(earned, ['İlk Atış', 'Kusursuz Seri']);
  console.log('✅ 2. Hedef, haftalık ortalama ve rozet hesabı');
}

let server = null;
const sockets = [];
const connect = () => {
  const s = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
};
const emit = (s, event, payload) => s.timeout(5000).emitWithAck(event, payload);
async function call(method, url, body, headers = {}) {
  const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: resp.status, ...(await resp.json()) };
}

async function testServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) {
    assert.ok(i < 100, 'Sunucu açılmadı');
    await new Promise((r) => setTimeout(r, 100));
  }
  const admin = { 'x-admin-token': (await call('POST', '/api/admin/login', { pin: '2026' })).token };

  // Yanıtı kaybolan seri aynı kimlikle yeniden gelince ikinci kez sayılmaz, kilit de engellemez
  const phones = [];
  for (const [i, arrows] of [HIGH, ['9', '9', '9'], LOW].entries()) {
    const s = connect();
    const deviceKey = String(i).repeat(48);
    const { athlete } = await emit(s, 'athlete:join', { name: `Sporcu ${i + 1}`, mode: 'competition', disciplineId: 'recurve_indoor', deviceKey });
    const end = { athleteId: athlete.id, arrows, clientEndId: `seri-${i}`, deviceKey };
    assert.strictEqual((await emit(s, 'score:submitEnd', end)).athlete.ends.length, 1);
    phones.push({ s, id: athlete.id, deviceKey, end });
  }
  await call('PUT', '/api/admin/settings', { competitionLocked: true }, admin);
  const again = await emit(phones[0].s, 'score:submitEnd', phones[0].end);
  assert.deepStrictEqual([again.ok, again.duplicate, again.athlete.ends.length], [true, true, 1]);
  assert.strictEqual((await emit(phones[0].s, 'score:submitEnd', { ...phones[0].end, clientEndId: 'yeni' })).ok, false);
  console.log('✅ 3. Tekrar gönderilen seri bir kez sayılıyor');

  // Tablo sıralamadan kurulur; sporcu yalnızca kendi maçına ve kendi tarafına yazar
  assert.strictEqual((await call('POST', '/api/admin/brackets', {})).status, 401);
  const made = await call('POST', '/api/admin/brackets', { disciplineId: 'recurve_indoor', size: 4, firstTarget: 1 }, admin);
  assert.strictEqual(made.ok, true, made.error);
  const current = async () => (await call('GET', '/api/brackets')).brackets[0];
  let b = await current();
  const semi = b.matches.find((m) => m.id === 'r4-2');
  assert.deepStrictEqual([semi.a.name, semi.b.name], ['Sporcu 2', 'Sporcu 3']);
  const entry = (p, i, arrows) => ({ bracketId: made.id, matchId: 'r4-2', setIndex: i, arrows, deviceKey: p.deviceKey });
  assert.strictEqual((await emit(phones[0].s, 'match:submit', entry(phones[0], 0, HIGH))).ok, false, 'Maçta olmayan yazamaz');
  assert.strictEqual((await emit(connect(), 'match:submit', entry({ deviceKey: 'z'.repeat(48) }, 0, HIGH))).ok, false);
  for (let i = 0; i < 3; i += 1) {
    assert.strictEqual((await emit(phones[1].s, 'match:submit', entry(phones[1], i, LOW))).ok, true);
    assert.strictEqual((await emit(phones[1].s, 'match:submit', entry(phones[1], i, LOW))).ok, true, 'Aynı istek zararsız olmalı');
    assert.strictEqual((await emit(phones[2].s, 'match:submit', entry(phones[2], i, HIGH))).ok, true);
  }
  b = await current();
  assert.deepStrictEqual([b.matches.find((m) => m.id === 'r2-1').b.name, b.matches.find((m) => m.id === 'r4-2').status.score.b], ['Sporcu 3', 6]);
  const win = `/api/admin/brackets/${made.id}/matches/r2-1/winner`;
  assert.strictEqual((await call('POST', win, { side: 'a' })).status, 401);
  assert.strictEqual((await call('POST', win, { side: 'a' }, admin)).ok, true);
  const backup = await call('GET', '/api/admin/export/json', null, admin);
  assert.ok((backup.backupState || backup.state || backup).brackets[made.id], 'Tablo yedeğe girmeli');
  assert.strictEqual((await call('DELETE', `/api/admin/brackets/${made.id}`, null, admin)).ok, true);
  assert.strictEqual(await current(), undefined);
  console.log('✅ 4. Eleme maçı telefondan yazılıyor, yetkisizler engelleniyor');

  // Antrenör hedefi sporcunun profilinde görünür
  const reg = await call('POST', '/api/profile/register', { username: 'deniz', password: 'okcu-123', name: 'Deniz Demir' });
  const url = `/api/admin/profiles/${reg.profile.id}/coach`;
  assert.strictEqual((await call('PUT', url, { weeklyArrows: 100 })).status, 401);
  assert.strictEqual((await call('PUT', url, { targetScores: { recurve_indoor: 601 } }, admin)).status, 400);
  assert.strictEqual((await call('PUT', url, { weeklyArrows: '100', targetScores: { recurve_indoor: '540' }, note: 'Nefesine dikkat' }, admin)).ok, true);
  const me = await call('GET', '/api/profile/me', null, { Authorization: `Bearer ${reg.token}` });
  assert.deepStrictEqual([me.progress.coachNote, me.progress.goals.map((g) => g.target)], ['Nefesine dikkat', [100, 540]]);
  console.log('✅ 5. Antrenör hedefi ve notu sporcuya ulaşıyor');
}

testEngine();
testProgress();
testServer()
  .then(() => console.log('\n🎉 Yeni özellik testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Yeni özellik testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
