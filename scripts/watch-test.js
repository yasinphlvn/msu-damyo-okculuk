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
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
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

async function call(method, url, { body, token, version = '5' } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(version ? { 'X-Okzar-Watch': version } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

async function until(check) {
  for (let i = 0; !check(); i += 1) {
    assert.ok(i < 100, 'Beklenen durum gelmedi');
    await new Promise((r) => setTimeout(r, 20));
  }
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
  const state = () => call('GET', '/api/watch/state', { token: watch });
  let view = await state();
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

  // 5. İzin geri alınınca nabız yazılmaz ve eski kayıtlar silinir; kayıtlar izin sürerken de silinebilir
  await call('PUT', '/api/profile/watch', { token: deniz, body: { pulseConsent: false } });
  const noPulse = await call('POST', '/api/watch/end', { token: watch, body: { ...first, clientEndId: endId(5) } });
  assert.deepStrictEqual([noPulse.status, noPulse.pulseConsent], [200, false]);
  assert.strictEqual(await lastPulse(deniz), undefined, 'izin geri alınınca kayıtlar silinmeli');
  await call('PUT', '/api/profile/watch', { token: deniz, body: { pulseConsent: true } });
  await call('POST', '/api/watch/end', { token: watch, body: { ...first, clientEndId: endId(8) } });
  assert.deepStrictEqual(Object.keys(await lastPulse(deniz)), [endId(8)]);
  await call('DELETE', '/api/profile/pulse', { token: deniz });
  assert.strictEqual(await lastPulse(deniz), undefined);
  assert.deepStrictEqual(await analysis(), []);
  console.log('✅ 5. Nabız izni ve silme');

  // 6. Müsabaka: resmî seri sayısı ve yönetici kilidi
  await call('PUT', '/api/profile/watch', { token: deniz, body: { pulseConsent: true } });
  const comp = (await emit(phone, 'athlete:join', { ...board, mode: 'competition' })).athlete;
  const sendEnd = (body, options = {}) => call('POST', '/api/watch/end', { token: watch, body, ...options });
  const compEnd = { cardId: comp.id, clientEndId: endId(6), arrows: ['10', '9', '9'], shots: [110, 112, 114] };
  view = await sendEnd(compEnd);
  assert.deepStrictEqual([view.status, view.card.kind, view.card.targetEnds, view.card.totalScore], [200, 'competition', 20, 28]);
  assert.deepStrictEqual((await call('GET', '/api/profile/me', { token: deniz })).latestPulse.kind, 'competition');
  await call('PUT', '/api/admin/settings', { token: admin, body: { competitionLocked: true } });
  view = await state();
  assert.strictEqual(view.card.locked, true);
  assert.match((await sendEnd({ ...compEnd, clientEndId: endId(7) })).error, /kilitlendi/);
  await call('PUT', '/api/admin/settings', { token: admin, body: { competitionLocked: false } });
  console.log('✅ 6. Müsabaka ve yönetici kilidi');

  // 7. Düello: saatten set, rakibin okları ve nabız gizli, sonuç saate gelir
  const rival = (await emit(other, 'athlete:join', { ...board, mode: 'competition', profileToken: mert })).athlete;
  const theirProof = { athleteId: rival.id, profileToken: mert };
  const myProof = { athleteId: comp.id, profileToken: deniz };
  let rivalDuels = [];
  other.on('duel:state', (s) => (rivalDuels = s.duels));
  await emit(other, 'duel:invite', { ...theirProof, opponentId: comp.id });
  await emit(phone, 'duel:invite', { ...myProof, opponentId: rival.id });
  view = await state();
  const duelCard = view.card;
  assert.deepStrictEqual(
    [duelCard.kind, duelCard.round, duelCard.arrowsPerEnd, duelCard.status, duelCard.opponent],
    ['duel', 'set:0', 3, 'shoot', 'Mert Kaya']
  );
  const duelId = duelCard.id.slice(5);
  const old = await call('GET', '/api/watch/state', { token: watch, version: null });
  assert.strictEqual(old.card.id, comp.id, 'Eski saat uygulaması maç kartını tanımaz');
  // Arkada açık kalan antrenman sekmesi yeniden bağlansa da saat düelloda kalır
  const oldTab = connect();
  const { athlete: idle } = await emit(oldTab, 'athlete:join', board);
  assert.notStrictEqual(idle.id, comp.id);
  assert.strictEqual((await state()).card.id, duelCard.id, 'Saat antrenman kartına dönmemeli');
  oldTab.disconnect();
  await emit(other, 'duel:submit', { ...theirProof, duelId, setIndex: 0, arrows: ['8', '8', '8'] });
  assert.ok(!JSON.stringify(await state()).includes('"8"'), 'Rakibin okları saate erken gelmemeli');
  const duelSet = { cardId: duelCard.id, round: 'set:0', clientEndId: endId(8), arrows: ['9', '10', 'X'], shots: [120, 121, 122] };
  assert.strictEqual((await sendEnd({ ...duelSet, cardId: `duel:${comp.id}` })).status, 409);
  assert.strictEqual((await sendEnd({ ...duelSet, round: '__proto__' })).status, 409);
  const mertWatch = await pair(mert, false);
  const guest = connect();
  await emit(guest, 'athlete:join', { ...board, mode: 'training', profileToken: mert });
  view = await sendEnd(duelSet);
  assert.deepStrictEqual([view.status, view.endTotal, view.card.round, view.card.score], [200, 29, 'set:1', { me: 2, opponent: 0 }]);
  assert.strictEqual((await sendEnd(duelSet)).status, 200, 'Yeniden gönderilen set hata vermemeli');
  assert.strictEqual((await sendEnd({ ...duelSet, arrows: ['1', '1', '1'] })).status, 400, 'Kaydedilen set değişmemeli');
  await until(() => rivalDuels[0]?.sets[0]?.opponent);
  assert.ok(!/\b12[012]\b|shots|pulse/.test(JSON.stringify([rivalDuels, await call('GET', '/api/leaderboards')])), 'Rakip nabzı görmemeli');
  view = await sendEnd({ ...duelSet, round: 'set:1', clientEndId: endId(9) });
  assert.strictEqual(view.card.status, 'waiting');
  // Rakip kendi saatinden oynar; telefonu başka kartta olsa da set doğru maça yazılır
  assert.strictEqual((await sendEnd({ ...duelSet, round: 'set:1', arrows: ['7', '7', '7'] }, { token: mertWatch })).status, 200);
  await sendEnd({ ...duelSet, round: 'set:2', arrows: ['7', '7', '7'] }, { token: mertWatch });
  view = await sendEnd({ ...duelSet, round: 'set:2', clientEndId: endId(10) });
  assert.deepStrictEqual([view.card.id, view.finished], [
    comp.id,
    [{ id: duelCard.id, won: true, forfeit: false, opponent: 'Mert Kaya', score: { me: 6, opponent: 0 } }],
  ]);
  let me = await call('GET', '/api/profile/me', { token: deniz });
  assert.deepStrictEqual(me.latestPulse.rows.map((r) => [r.label, r.endTotal]), [['1. set', 29], ['2. set', 29], ['3. set', 29]]);
  assert.deepStrictEqual(me.pulseAnalysis[0].points.map((p) => p.label), ['düello, 3. set', 'düello, 2. set', 'düello, 1. set', '1. seri']);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: mert })).latestPulse, null, 'İzin yoksa maç nabzı yazılmaz');
  assert.ok(!/pulse|bpm/i.test(JSON.stringify(await call('GET', '/api/admin/profiles', { token: admin }))));
  console.log('✅ 7. Düello saatten oynanıyor');

  // 7b. Davet, kabul ve vazgeçme saatten
  await emit(phone, 'athlete:join', { ...board, mode: 'competition' });
  const theirSocket = connect();
  await emit(theirSocket, 'athlete:join', { ...board, mode: 'competition', profileToken: mert });
  const duelCall = (token, body) => call('POST', '/api/watch/duel', { token, body });
  const ownTab = connect();
  await emit(ownTab, 'athlete:join', board);
  await emit(phone, 'athlete:join', { ...board, mode: 'competition' });
  const { rivals } = await call('GET', '/api/watch/rivals', { token: watch });
  assert.ok(rivals.some((r) => r.id === rival.id && !r.inDuel));
  assert.ok(!rivals.some((r) => r.name === 'Deniz Demir'), 'Kendi kartları rakip sayılmaz');
  ownTab.disconnect();
  view = await duelCall(watch, { action: 'invite', opponentId: rival.id });
  assert.deepStrictEqual([view.status, view.duel.outgoing.name], [200, 'Mert Kaya']);
  let theirView = await call('GET', '/api/watch/state', { token: mertWatch });
  assert.strictEqual(theirView.duel.incoming.name, 'Deniz Demir');
  await duelCall(watch, { action: 'cancel' });
  assert.strictEqual((await state()).duel.outgoing, null);
  assert.strictEqual((await duelCall(mertWatch, { action: 'accept', inviteId: theirView.duel.incoming.id })).status, 400);
  await duelCall(watch, { action: 'invite', opponentId: rival.id });
  theirView = await call('GET', '/api/watch/state', { token: mertWatch });
  theirView = await duelCall(mertWatch, { action: 'accept', inviteId: theirView.duel.incoming.id });
  assert.strictEqual(theirView.card.kind, 'duel');
  view = await state();
  assert.deepStrictEqual([view.card.kind, view.duel], ['duel', { incoming: null, outgoing: null }]);
  assert.strictEqual((await duelCall(watch, { action: 'x' })).status, 400);
  await emit(phone, 'duel:leave', { ...myProof, duelId: view.card.id.slice(5) });
  assert.strictEqual((await state()).card.id, comp.id);
  theirSocket.disconnect();
  console.log('✅ 7b. Düello saatten başlatılıyor ve kabul ediliyor');

  // 8. Eleme: setler, tek ok, hakem kararı ve sonuç
  await emit(other, 'athlete:join', { ...board, mode: 'competition', profileToken: mert });
  await emit(other, 'score:submitEnd', { ...theirProof, arrows: ['8', '8', '8'] });
  const { id: bracketId } = await call('POST', '/api/admin/brackets', { token: admin, body: { disciplineId: 'recurve_indoor', size: 2 } });
  view = await state();
  const matchCard = view.card;
  assert.deepStrictEqual([matchCard.id, matchCard.title, matchCard.target], [`match:${bracketId}:r2-1`, 'Final', 1]);
  const both = async (round, arrows, theirs) => {
    const res = await sendEnd({ cardId: matchCard.id, round, clientEndId: endId(11), arrows, shots: [130] });
    assert.strictEqual(res.status, 200, res.error);
    const them = await sendEnd({ cardId: matchCard.id, round, clientEndId: endId(12), arrows: theirs }, { token: mertWatch });
    assert.strictEqual(them.status, 200, them.error);
  };
  for (let i = 0; i < 5; i += 1) await both(`set:${i}`, ['9', '9', '9'], ['9', '9', '9']);
  view = await state();
  assert.deepStrictEqual([view.card.round, view.card.arrowsPerEnd, view.card.score], ['shootoff:0', 1, { me: 5, opponent: 5 }]);
  await both('shootoff:0', ['10'], ['10']);
  assert.strictEqual((await state()).card.status, 'judge');
  await call('POST', `/api/admin/brackets/${bracketId}/matches/r2-1/winner`, { token: admin, body: { side: 'b' } });
  view = await state();
  assert.strictEqual(view.card.id, comp.id);
  assert.strictEqual(view.finished.find((m) => m.id === matchCard.id).won, false);
  me = await call('GET', '/api/profile/me', { token: deniz });
  assert.deepStrictEqual([me.latestPulse.kind, me.latestPulse.rows.at(-1).label], ['match', 'Tek ok']);
  await call('DELETE', '/api/profile/pulse', { token: deniz });
  assert.strictEqual((await call('GET', '/api/profile/me', { token: deniz })).latestPulse, null);
  console.log('✅ 8. Eleme maçı saatten oynanıyor');

  // 9. Bekletilen soru: değişiklik olmadan yanıtlanmaz, olunca hemen yanıtlanır
  view = await state();
  assert.strictEqual(view.clock, null);
  const asked = Date.now();
  const held = call('GET', `/api/watch/state?seen=${view.version}`, { token: watch }).then((v) => ({ ...v, tookMs: Date.now() - asked }));
  await new Promise((r) => setTimeout(r, 2500));
  await emit(phone, 'score:submitEnd', { ...myProof, arrows: ['9', '9', '9'] });
  const woken = await held;
  assert.ok(woken.tookMs >= 2500 && woken.tookMs < 5000, `Yanıt süresi: ${woken.tookMs}`);
  assert.strictEqual(woken.card.endsCompleted, 2);
  assert.strictEqual((await call('POST', '/api/watch/shot', { token: watch, body: {} })).passed, false);
  console.log('✅ 9. Değişiklik saate beklemeden ulaşıyor');

  // 10. Sunucu yeniden başlayınca bağlantı sürüyor
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await gone;
  await start();
  assert.strictEqual((await state()).status, 200);
  console.log('✅ 10. Yeniden başlatma');

  // 11. Saat kaldırılınca, yeni saat bağlanınca veya şifre değişince eski saat düşer
  const status = async () => (await call('GET', '/api/watch/state', { token: watch })).status;
  const gradle = fs.readFileSync(path.join(__dirname, '../wear/app/build.gradle.kts'), 'utf8');
  const isOutdated = async () => (await call('GET', '/api/profile/me', { token: deniz })).watch.outdated;
  await call('GET', '/api/watch/state', { token: watch, version: gradle.match(/versionCode = (\d+)/)[1] });
  assert.strictEqual(await isOutdated(), false, 'LATEST_WATCH_APP güncel sürümle aynı olmalı');
  await call('GET', '/api/watch/state', { token: watch, version: null });
  assert.strictEqual(await isOutdated(), true);
  await call('DELETE', '/api/profile/watch', { token: deniz });
  assert.strictEqual(await status(), 401);
  watch = await pair(deniz, false);
  const newer = await pair(deniz, false);
  assert.strictEqual(await status(), 401);
  watch = newer;
  assert.strictEqual(await status(), 200);
  await call('PUT', '/api/profile/me', { token: deniz, body: { currentPassword: 'okcu-123', newPassword: 'okcu-456' } });
  assert.strictEqual(await status(), 401);
  console.log('✅ 11. Saatin bağlantısı kesilebiliyor');

  // 12. Kod tahmini sınırlı
  for (let i = 0; i < 8; i += 1) {
    assert.strictEqual((await call('POST', '/api/profile/watch', { token: mert, body: { code: 'yok' } })).status, 404);
  }
  assert.strictEqual((await call('POST', '/api/profile/watch', { token: mert, body: { code: 'yok' } })).status, 429);
  console.log('✅ 12. Kod deneme sınırı');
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
