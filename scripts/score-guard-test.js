/* ==========================================================================
   Puan güvenliği testi: kendi sunucusunu geçici klasörde başlatır.
   Kart sahipliği, cihaz değişimi, düzeltme kaydı ve PIN deneme sınırı.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3988;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-guard-'));
const board = { mode: 'competition', disciplineId: 'recurve_indoor' };
const OWNER = 'a'.repeat(48);
const OTHER = 'b'.repeat(48);
const NEW_PHONE = 'c'.repeat(48);

const server = spawn(process.execPath, ['server.js'], {
  cwd: path.join(__dirname, '..'),
  env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
  stdio: process.env.DEBUG ? 'inherit' : 'ignore',
});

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

async function call(method, url, { body, admin, ip } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(admin ? { 'x-admin-token': admin } : {}),
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

const login = (pin, ip) => call('POST', '/api/admin/login', { body: { pin }, ip });

async function run() {
  for (let i = 0; ; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    assert.ok(i < 100, 'Sunucu açılmadı');
    await new Promise((r) => setTimeout(r, 100));
  }

  // 1. Kart kimliğini veya adı bilmek başkasının puanına dokunmaya yetmez
  const s1 = connect();
  const mine = await emit(s1, 'athlete:join', { name: 'Deniz Demir', ...board, deviceKey: OWNER });
  const athleteId = mine.athlete.id;
  assert.strictEqual((await emit(s1, 'score:submitEnd', { athleteId, arrows: ['X', '10', '9'], deviceKey: OWNER })).ok, true);
  const s2 = connect();
  await emit(s2, 'athlete:join', { name: 'Mert Kaya', ...board, deviceKey: OTHER });
  for (const deviceKey of [OTHER, undefined]) {
    const proof = { athleteId, deviceKey };
    assert.strictEqual((await emit(s2, 'score:submitEnd', { ...proof, arrows: ['M', 'M', 'M'] })).ok, false);
    assert.strictEqual((await emit(s2, 'score:updateEnd', { ...proof, endNumber: 1, arrows: ['M', 'M', 'M'] })).ok, false);
    assert.strictEqual((await emit(s2, 'score:deleteLastEnd', proof)).ok, false);
  }
  const s3 = connect();
  for (const deviceKey of [OTHER, undefined]) {
    const byName = await emit(s3, 'athlete:join', { name: 'deniz  DEMİR', ...board, athleteId, deviceKey });
    assert.strictEqual(byName.cardOwned, true, 'Aynı adla başkasının kartı açılamamalı');
  }
  const renamed = await emit(s3, 'athlete:join', { name: 'Sahte Ad', ...board, athleteId, deviceKey: OTHER });
  assert.notStrictEqual(renamed.athlete.id, athleteId, 'Kimlikle başkasının kartı açılamamalı');
  let card = await call('GET', `/api/athletes/${athleteId}`);
  assert.deepStrictEqual([card.athlete.name, card.athlete.totalScore], ['Deniz Demir', 29]);
  assert.strictEqual(card.athlete.deviceLocked, true);
  assert.ok(!('ownerKeyHash' in card.athlete));
  console.log('✅ 1. Başkasının kartı değiştirilemiyor');

  // 2. Bağlantı kopunca, yeniden katılmadan önce gönderilen seri de kabul edilir
  s1.disconnect();
  const s4 = connect();
  assert.strictEqual((await emit(s4, 'score:submitEnd', { athleteId, arrows: ['9', '9', '9'], deviceKey: OWNER })).ok, true);
  const back = await emit(s4, 'athlete:join', { name: 'Deniz Demir', ...board, athleteId, deviceKey: OWNER });
  assert.deepStrictEqual([back.athlete.id, back.athlete.totalScore], [athleteId, 56]);
  console.log('✅ 2. Sahibi yeniden bağlanınca devam ediyor');

  // 3. Düzeltmeler ve silmeler kayda geçer, geçmiş kaydına da taşınır
  const edit = (arrows) => emit(s4, 'score:updateEnd', { athleteId, endNumber: 2, arrows, deviceKey: OWNER });
  assert.strictEqual((await edit(['9', '9', '9'])).ok, true); // değişiklik yok, kayıt da yok
  assert.strictEqual((await edit(['9', 'X', '9'])).ok, true);
  assert.strictEqual((await emit(s4, 'score:deleteLastEnd', { athleteId, deviceKey: OWNER })).ok, true);
  card = await call('GET', `/api/athletes/${athleteId}`);
  assert.deepStrictEqual(
    card.athlete.corrections.map(({ at, ...c }) => c),
    [
      { action: 'edit', endNumber: 2, before: ['9', '9', '9'], after: ['X', '9', '9'], by: 'athlete' },
      { action: 'delete', endNumber: 2, before: ['X', '9', '9'], after: null, by: 'athlete' },
    ]
  );
  const admin = (await login('2026')).token;
  const backup = await call('GET', '/api/admin/export/json', { admin });
  const history = (backup.state || backup.backupState || backup).history;
  assert.strictEqual(history[athleteId].corrections.length, 2);
  console.log('✅ 3. Düzeltme kaydı tutuluyor');

  // 4. Yönetici izin verince yeni telefon kartı devralır, eskisi giremez
  const url = `/api/admin/athletes/${athleteId}/release-device`;
  assert.strictEqual((await call('POST', url)).status, 401);
  assert.strictEqual((await call('POST', url, { admin })).status, 200);
  const s5 = connect();
  const moved = await emit(s5, 'athlete:join', { name: 'Deniz Demir', ...board, deviceKey: NEW_PHONE });
  assert.strictEqual(moved.athlete.id, athleteId);
  const s6 = connect();
  assert.strictEqual((await emit(s6, 'athlete:join', { name: 'Deniz Demir', ...board, athleteId, deviceKey: OWNER })).cardOwned, true);
  console.log('✅ 4. Yönetici izniyle cihaz değişimi');

  // 5. Misafir kartını yalnızca sahibi profiline bağlayabilir; profil kartını anahtarı korur
  const register = async (username, name) =>
    (await call('POST', '/api/profile/register', { body: { username, password: 'okcu-123', name } })).token;
  const thief = await register('sahte', 'Deniz Demir');
  const stolen = await emit(s6, 'athlete:join', { ...board, athleteId, profileToken: thief, deviceKey: OTHER });
  assert.notStrictEqual(stolen.athlete.id, athleteId, 'Aynı adlı profil misafir kartını alamamalı');
  const owner = await register('deniz', 'Deniz Demir');
  const linked = await emit(connect(), 'athlete:join', { ...board, athleteId, profileToken: owner, deviceKey: NEW_PHONE });
  assert.strictEqual(linked.athlete.id, athleteId);
  const s7 = connect();
  const shot = { athleteId, arrows: ['8', '8', '8'] };
  assert.strictEqual((await emit(s7, 'score:submitEnd', { ...shot, profileToken: thief, deviceKey: NEW_PHONE })).ok, false);
  assert.strictEqual((await emit(s7, 'score:submitEnd', { ...shot, profileToken: owner })).ok, true);
  console.log('✅ 5. Profil kartları yalnızca profil sahibine açık');

  // 6. PIN denemeleri: adres başına 8, adres değiştirilse de toplam 30
  for (let i = 0; i < 8; i += 1) assert.strictEqual((await login('0000', '10.1.1.1')).status, 401);
  assert.strictEqual((await login('2026', '10.1.1.1')).status, 429, 'Sınırdan sonra doğru PIN de beklemeli');
  assert.strictEqual((await login('2026', '10.1.1.2')).status, 200, 'Başka cihaz etkilenmemeli');
  for (let i = 0; i < 22; i += 1) assert.strictEqual((await login('0000', `10.2.0.${i}`)).status, 401);
  assert.strictEqual((await login('0000', '10.3.0.1')).status, 429, 'Adres değiştirerek sınır aşılamamalı');
  assert.strictEqual((await call('GET', '/api/admin/overview', { admin })).status, 200, 'Açık yönetici oturumu sürmeli');
  console.log('✅ 6. PIN deneme sınırı');
}

run()
  .then(() => console.log('\n🎉 Puan güvenliği testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Puan güvenliği testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
