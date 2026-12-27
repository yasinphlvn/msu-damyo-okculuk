/* ==========================================================================
   Akıllı saat testi: kendi sunucusunu geçici klasörde başlatır.
   Eşleştirme, saatten puan, nabız izni ve gizliliği, saatin kaldırılması.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { analyzePoints, buildPulseAnalysis } = require('../lib/pulse-analysis');

const PORT = 3991;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-watch-'));
const endId = (n) => String(n).padStart(24, '0');

let server;
const sockets = [];

async function start() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; ; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    assert.ok(i < 100, 'Sunucu açılmadı');
    await new Promise((r) => setTimeout(r, 100));
  }
}

function connect() {
  const s = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
}

function emit(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Yanıt yok: ${event}`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(t);
      resolve(res);
    });
  });
}

async function call(method, url, { body, token } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

const register = async (username, name) =>
  (await call('POST', '/api/profile/register', { body: { username, password: 'okcu-123', name } })).token;

async function pair(profileToken, pulseConsent) {
  const { pairId, code } = await call('POST', '/api/watch/pair/start');
  const waiting = await call('POST', '/api/watch/pair/poll', { body: { pairId } });
  assert.deepStrictEqual([waiting.status, waiting.token], [200, null]);
  const linked = await call('POST', '/api/profile/watch', { token: profileToken, body: { code, pulseConsent } });
  assert.strictEqual(linked.status, 200);
  assert.strictEqual(linked.watch.pulseConsent, pulseConsent);
  const again = await call('POST', '/api/profile/watch', { token: profileToken, body: { code, pulseConsent } });
  assert.strictEqual(again.status, 404, 'Kod bir kez kullanılabilmeli');
  return (await call('POST', '/api/watch/pair/poll', { body: { pairId } })).token;
}

const lastPulse = async (token) => (await call('GET', '/api/profile/me', { token })).stats.sessions[0].pulse;

function testAnalysis() {
  const points = (list) => list.map(([bpm, average]) => ({ bpm, average }));
  const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  const calmBetter = points([
    ...repeat(5, (i) => [80 + i, i % 2 ? 9 : 9.33]),
    ...repeat(5, (i) => [95 + i, i % 2 ? 8.67 : 9]),
    ...repeat(5, (i) => [110 + i, i % 2 ? 8 : 8.33]),
  ]);
  const result = analyzePoints(calmBetter);
  assert.deepStrictEqual([result.status, result.better], ['ready', 'low']);
  assert.deepStrictEqual(result.groups.map((g) => [g.key, g.ends, g.minBpm, g.maxBpm, g.average]), [
    ['low', 5, 80, 84, 9.2],
    ['mid', 5, 95, 99, 8.87],
    ['high', 5, 110, 114, 8.2],
  ]);
  const mirrored = calmBetter.map((p) => ({ ...p, bpm: 200 - p.bpm }));
  assert.strictEqual(analyzePoints(mirrored).better, 'high');
  const noisy = points(repeat(15, (i) => [80 + i * 2, i % 2 ? 7 : 10]));
  assert.deepStrictEqual([analyzePoints(noisy).status, analyzePoints(noisy).better], ['ready', null], 'Rastlantı fark diye sunulmamalı');
  assert.strictEqual(analyzePoints(calmBetter.slice(0, 11)).status, 'few');
  assert.strictEqual(analyzePoints(points(repeat(15, (i) => [90, i % 2 ? 7 : 10]))).status, 'narrow');
  assert.strictEqual(analyzePoints(points(repeat(15, (i) => [90 + (i % 3), 9]))).status, 'narrow');

  // Kategoriler karışmaz, ölçülemeyen atış ortalamaya girmez, en son atılan kategori başta gelir
  const end = (endTotal, shots) => ({ endNumber: 1, endTotal, shots });
  const disciplines = { a: { id: 'a', arrowsPerEnd: 3 }, b: { id: 'b', arrowsPerEnd: 6 } };
  const views = buildPulseAnalysis({ sessions: {
    1: { disciplineId: 'a', updatedAt: '2026-01-01T00:00:00Z', pulse: { x: end(27, [90, null, 100]) } },
    2: { disciplineId: 'b', updatedAt: '2026-01-02T00:00:00Z', pulse: { y: end(48, [80, 80, 80, 80, 80, 80]) } },
    3: { disciplineId: 'a', updatedAt: '2026-01-03T00:00:00Z' },
  } }, disciplines);
  assert.deepStrictEqual(views.map((v) => [v.disciplineId, v.points[0].bpm, v.points[0].average]), [['b', 80, 8], ['a', 95, 9]]);
  console.log('✅ 0. Nabız ve puan analizi hesabı');
}

async function run() {
  testAnalysis();
  await start();
  const deniz = await register('deniz', 'Deniz Demir');
  const mert = await register('mert', 'Mert Kaya');

  // 1. Eşleştirme
  let watch = await pair(deniz, true);
  let view = await call('GET', '/api/watch/state', { token: watch });
  assert.deepStrictEqual([view.name, view.card, view.reason], ['Deniz Demir', null, 'none']);
  assert.strictEqual((await call('GET', '/api/watch/state', { token: `${watch}x` })).status, 401);
  assert.strictEqual((await call('GET', '/api/watch/state')).status, 401);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: watch })).status, 401, 'Saat anahtarı profile giriş sayılmamalı');
  console.log('✅ 1. Saat kodla profile bağlanıyor');

  // 2. Saat, telefonda açılan antrenman kartına yazar; telefon anında görür
  const phone = connect();
  const board = { mode: 'training', disciplineId: 'recurve_indoor', profileToken: deniz };
  const { athlete } = await emit(phone, 'athlete:join', board);
  view = await call('GET', '/api/watch/state', { token: watch });
  assert.deepStrictEqual([view.card.id, view.card.arrowsPerEnd, view.card.endsCompleted], [athlete.id, 3, 0]);
  const synced = new Promise((resolve) => phone.once('athlete:sync', resolve));
  const first = { cardId: athlete.id, clientEndId: endId(1), arrows: ['9', 'X', '10'], shots: [92, null, 95] };
  const saved = await call('POST', '/api/watch/end', { token: watch, body: first });
  assert.deepStrictEqual([saved.status, saved.endTotal, saved.card.totalScore], [200, 29, 29]);
  assert.strictEqual((await synced).athlete.totalScore, 29);
  const resent = await call('POST', '/api/watch/end', { token: watch, body: first });
  assert.deepStrictEqual([resent.status, resent.card.endsCompleted], [200, 1], 'Yeniden gönderilen seri iki kez sayılmamalı');
  for (const bad of [{ arrows: ['9', '9'] }, { arrows: ['9', '9', '11'] }, { clientEndId: '__proto__' }]) {
    const res = await call('POST', '/api/watch/end', { token: watch, body: { ...first, clientEndId: endId(2), ...bad } });
    assert.ok(res.status === 422 || res.status === 400);
  }
  console.log('✅ 2. Saatten puan girişi');

  // 3. Başkasının kartına yazamaz
  const other = connect();
  const theirs = await emit(other, 'athlete:join', { ...board, profileToken: mert });
  const intruder = await call('POST', '/api/watch/end', {
    token: watch,
    body: { ...first, cardId: theirs.athlete.id, clientEndId: endId(3) },
  });
  assert.strictEqual(intruder.status, 409);
  console.log('✅ 3. Saat başkasının kartına yazamıyor');

  // 4. Nabız yalnızca sahibine görünür; düzeltme ve silmeyi izler
  assert.deepStrictEqual(await lastPulse(deniz), { [endId(1)]: { endNumber: 1, endTotal: 29, shots: [92, null, 95] } });
  const publicViews = JSON.stringify([
    await call('GET', `/api/athletes/${athlete.id}`),
    await call('GET', '/api/leaderboards'),
  ]);
  assert.ok(!/pulse|shots"/.test(publicViews), 'Nabız herkese açık yanıtta olmamalı');
  const proof = { athleteId: athlete.id, profileToken: deniz };
  const analysis = async () => (await call('GET', '/api/profile/me', { token: deniz })).pulseAnalysis;
  assert.deepStrictEqual((await analysis()).map((a) => [a.status, a.points[0].bpm, a.points[0].average]), [['few', 94, 9.67]]);
  const { token: admin } = await call('POST', '/api/admin/login', { body: { pin: '2026' } });
  const adminView = await call('GET', '/api/admin/profiles', { token: admin });
  assert.strictEqual(adminView.profiles.length, 2);
  assert.ok(!/pulse|bpm/i.test(JSON.stringify(adminView)), 'Antrenör nabzı görmemeli');
  await emit(phone, 'score:updateEnd', { ...proof, endNumber: 1, arrows: ['9', '9', '9'] });
  assert.strictEqual((await lastPulse(deniz))[endId(1)].endTotal, 27);
  const odd = { ...first, clientEndId: endId(4), shots: [500, '90', 101, 102] };
  await call('POST', '/api/watch/end', { token: watch, body: odd });
  assert.deepStrictEqual((await lastPulse(deniz))[endId(4)].shots, [null, null, 101]);
  await emit(phone, 'score:deleteLastEnd', proof);
  assert.deepStrictEqual(Object.keys(await lastPulse(deniz)), [endId(1)]);
  console.log('✅ 4. Nabız gizli ve seriyle birlikte güncelleniyor');

  // 5. İzin geri alınınca nabız yazılmaz; kayıtlar silinebilir
  await call('PUT', '/api/profile/watch', { token: deniz, body: { pulseConsent: false } });
  const noPulse = await call('POST', '/api/watch/end', { token: watch, body: { ...first, clientEndId: endId(5) } });
  assert.deepStrictEqual([noPulse.status, noPulse.pulseConsent], [200, false]);
  assert.deepStrictEqual(Object.keys(await lastPulse(deniz)), [endId(1)]);
  await call('DELETE', '/api/profile/pulse', { token: deniz });
  assert.strictEqual(await lastPulse(deniz), undefined);
  assert.deepStrictEqual(await analysis(), []);
  console.log('✅ 5. Nabız izni ve silme');

  // 6. Müsabakada saat kapalı, sunucu yeniden başlayınca bağlantı sürüyor
  await emit(phone, 'athlete:join', { ...board, mode: 'competition' });
  view = await call('GET', '/api/watch/state', { token: watch });
  assert.deepStrictEqual([view.card, view.reason], [null, 'competition']);
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await gone;
  await start();
  assert.strictEqual((await call('GET', '/api/watch/state', { token: watch })).status, 200);
  console.log('✅ 6. Müsabaka engeli ve yeniden başlatma');

  // 7. Saat kaldırılınca, yeni saat bağlanınca veya şifre değişince eski saat düşer
  const status = async () => (await call('GET', '/api/watch/state', { token: watch })).status;
  await call('DELETE', '/api/profile/watch', { token: deniz });
  assert.strictEqual(await status(), 401);
  watch = await pair(deniz, false);
  const newer = await pair(deniz, false);
  assert.strictEqual(await status(), 401);
  watch = newer;
  assert.strictEqual(await status(), 200);
  await call('PUT', '/api/profile/me', { token: deniz, body: { currentPassword: 'okcu-123', newPassword: 'okcu-456' } });
  assert.strictEqual(await status(), 401);
  console.log('✅ 7. Saatin bağlantısı kesilebiliyor');

  // 8. Kod tahmini sınırlı
  for (let i = 0; i < 8; i += 1) {
    assert.strictEqual((await call('POST', '/api/profile/watch', { token: mert, body: { code: 'yok' } })).status, 404);
  }
  assert.strictEqual((await call('POST', '/api/profile/watch', { token: mert, body: { code: 'yok' } })).status, 429);
  console.log('✅ 8. Kod deneme sınırı');
}

run()
  .then(() => console.log('\n🎉 Akıllı saat testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Akıllı saat testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
