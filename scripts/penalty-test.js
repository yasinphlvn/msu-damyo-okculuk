/* ==========================================================================
   Ceza puanı testi: kendi sunucusunu geçici klasörde başlatır.
   Borcun oklarla kapanması, yönetici onayı, iptal, kart değişimi ve kalıcılık.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3998;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-penalty-'));
const board = { mode: 'competition', disciplineId: 'recurve_indoor' };
const MINE = 'a'.repeat(48);
const OTHER = 'b'.repeat(48);

let server;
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

const sockets = [];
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

async function call(method, url, { body, admin } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(admin ? { 'x-admin-token': admin } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

async function run() {
  await start();
  const admin = (await call('POST', '/api/admin/login', { body: { pin: '2026' } })).token;
  const rows = async ({ mode, disciplineId } = board) => (await call('GET', '/api/leaderboards')).boards[mode][disciplineId];
  const row = async (id, b) => (await rows(b)).find((r) => r.id === id);
  const give = (body) => call('POST', '/api/admin/penalties', { admin, body });
  const act = (id, action) => call('POST', `/api/admin/penalties/${id}/${action}`, { admin });

  const s1 = connect();
  const s2 = connect();
  const me = (await emit(s1, 'athlete:join', { name: 'Deniz Demir', ...board, deviceKey: MINE })).athlete.id;
  const rival = (await emit(s2, 'athlete:join', { name: 'Mert Kaya', ...board, deviceKey: OTHER })).athlete.id;
  const shoot = (arrows, athleteId = me) => emit(s1, 'score:submitEnd', { athleteId, arrows, deviceKey: MINE });
  await shoot(['10', '10', '10']);
  await emit(s2, 'score:submitEnd', { athleteId: rival, arrows: ['7', '7', '7'], deviceKey: OTHER });

  // 1. Cezayı yalnızca yönetici verir; geçersiz puan kabul edilmez
  assert.strictEqual((await call('POST', '/api/admin/penalties', { body: { athleteId: me, points: 50 } })).status, 401);
  for (const points of [0, 1.5, 'abc', 99999]) assert.strictEqual((await give({ athleteId: me, points })).status, 400);
  assert.strictEqual((await give({ athleteId: 'yok', points: 50 })).status, 404);
  const pushed = new Promise((resolve) => s1.once('penalty:mine', resolve));
  const first = (await give({ athleteId: me, points: -50, reason: 'Güvenlik ihlali' })).penalties[0];
  assert.ok(!('ownerKeyHash' in first));
  assert.deepStrictEqual((await pushed).penalty, { status: 'active', points: 50, remaining: 50, deducted: 0, reasons: ['Güvenlik ihlali'] });
  console.log('✅ 1. Ceza yönetici yetkisiyle veriliyor ve sporcuya anında ulaşıyor');

  // 2. Cezalı sporcu daha yüksek puanla bile sıralama dışıdır; gerekçe herkese açılmaz
  let list = await rows();
  assert.deepStrictEqual(list.map((r) => [r.id, r.rank]), [[rival, 1], [me, null]]);
  assert.ok(!JSON.stringify(list).includes('Güvenlik'));
  assert.ok(!JSON.stringify(await call('GET', `/api/athletes/${me}`)).includes('Güvenlik'));
  const bracket = await call('POST', '/api/admin/brackets', { admin, body: { ...board, size: 4, firstTarget: 1 } });
  assert.notStrictEqual(bracket.status, 200, 'Tek cezasız sporcuyla tablo kurulamaz');
  console.log('✅ 2. Cezalı sporcu sıralama ve eleme dışında');

  // 3. Önceki puan borcu kapatmaz; yeni oklar kapatır, artan puan sporcuda kalır
  let res = await shoot(['10', '10', '9']);
  assert.deepStrictEqual([res.rankInfo.rank, res.rankInfo.penalty.remaining], [null, 21]);
  assert.strictEqual((await act(first.id, 'approve')).status, 409, 'Borç bitmeden onay verilemez');
  res = await shoot(['10', '10', '10']);
  assert.deepStrictEqual([res.rankInfo.rank, res.rankInfo.penalty.status], [null, 'awaiting'], 'Onaysız normal sonuca dönülmez');
  await emit(s1, 'score:deleteLastEnd', { athleteId: me, deviceKey: MINE });
  assert.strictEqual((await row(me)).penalty.status, 'active', 'Seri silinince borç geri gelir');
  await shoot(['10', '10', '10']);
  console.log('✅ 3. Oklar borcu kapatıyor, ceza onay bekliyor');

  // 4. Onaydan sonra ceza düşülmüş puanla sıralamaya döner, ham kart değişmez
  assert.strictEqual((await act(first.id, 'approve')).status, 200);
  let mine = await row(me);
  assert.deepStrictEqual([mine.rank, mine.totalScore, mine.penalty], [1, 39, { status: 'cleared', points: 0, remaining: 0, deducted: 50 }]);
  assert.strictEqual((await call('GET', `/api/athletes/${me}`)).athlete.totalScore, 89);
  assert.strictEqual((await act(first.id, 'cancel')).status, 409);
  const csv = await (await fetch(`${BASE}/api/admin/export/csv`, { headers: { 'x-admin-token': admin } })).text();
  assert.match(csv, /Deniz Demir;;39;.*;-50/);
  console.log('✅ 4. Yönetici onayıyla normal sonuca dönüyor');

  // 5. İkinci ceza ilkinin puanlarını kullanamaz; iptal edilince düşülen puan geri gelir
  const second = (await give({ athleteId: me, points: 40 })).penalties[0];
  assert.strictEqual((await row(me)).penalty.remaining, 40);
  await shoot(['5', '5', '5']);
  assert.deepStrictEqual((await row(me)).penalty, { status: 'active', points: 40, remaining: 25, deducted: 65 });
  await act(second.id, 'cancel');
  mine = await row(me);
  assert.deepStrictEqual([mine.rank, mine.totalScore], [1, 54]);
  console.log('✅ 5. İptal edilen cezanın puanı geri geliyor');

  // 6. Yeni kart açmak borçtan kurtarmaz; başka sporcuyu etkilemez
  const third = (await give({ athleteId: me, points: 45 })).penalties[0];
  await shoot(['10', '10', '10']);
  const practice = { mode: 'training', disciplineId: 'recurve_indoor' };
  const next = await emit(s1, 'athlete:join', { name: 'Deniz Demir', ...practice, deviceKey: MINE });
  assert.strictEqual(next.rankInfo.penalty.remaining, 15);
  assert.strictEqual((await row(rival)).penalty, null);
  await call('DELETE', `/api/admin/athletes/${me}`, { admin });
  assert.strictEqual((await row(next.athlete.id, practice)).penalty.remaining, 15, 'Arşivlenen kartta ödenen puan silinmez');
  await shoot(['10', '10', '10'], next.athlete.id);
  assert.strictEqual((await row(next.athlete.id, practice)).penalty.status, 'awaiting');
  console.log('✅ 6. Ceza sporcunun sonraki kartında sürüyor');

  // 7. Profile verilen ceza, kart açık değilken de geçerlidir ve yeniden başlatmadan sonra durur
  const { token } = await call('POST', '/api/profile/register', { body: { username: 'ayse', password: 'okcu-123', name: 'Ayşe Ak' } });
  const { profiles } = await call('GET', '/api/admin/penalties', { admin });
  assert.strictEqual((await give({ profileId: profiles[0].id, points: 200 })).status, 200);
  server.kill('SIGKILL');
  await start();
  const ayse = await emit(connect(), 'athlete:join', { ...board, profileToken: token });
  assert.deepStrictEqual([ayse.rankInfo.rank, ayse.rankInfo.penalty.remaining], [null, 200]);
  assert.strictEqual((await act(third.id, 'approve')).status, 200);
  const back = await row(next.athlete.id, practice);
  assert.deepStrictEqual([back.rank, back.totalScore], [1, 15]);
  console.log('✅ 7. Profil cezası ve yeniden başlatma');
}

run()
  .then(() => console.log('\n🎉 Ceza puanı testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Ceza puanı testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
