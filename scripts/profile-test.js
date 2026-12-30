/* ==========================================================================
   Kalıcı sporcu profili testi: kendi sunucusunu geçici klasörde başlatır,
   Render yeniden başlatmasını (silinen disk) ve Drive kesintisini canlandırır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3987;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-profile-'));
const DRIVE = path.join(TMP, 'drive.json');
const DOWN = `${DRIVE}.down`;
const WEBHOOK = 'https://script.google.com/macros/s/test/exec';

let server = null;
let diskNo = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(label, fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await sleep(100);
  }
  throw new Error(`Zaman aşımı: ${label}`);
}

async function start({ freshDisk = true, webhook = WEBHOOK } = {}) {
  if (freshDisk) diskNo += 1;
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'test-support', 'mock-drive.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: path.join(TMP, `disk${diskNo}`),
      MOCK_DRIVE_FILE: DRIVE,
      GDRIVE_WEBHOOK_URL: webhook,
      ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off',
      JOIN_CODE: '',
    },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until('sunucu açılışı', async () => (await fetch(`${BASE}/api/health`)).ok);
}

// SIGKILL: kapanış yedeği alınamadan durma (en kötü durum)
async function stop(signal = 'SIGKILL') {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill(signal);
  await gone;
}

const restored = () => until('Drive geri yüklemesi', async () => (await (await fetch(`${BASE}/api/health`)).json()).driveBootRestoreDone);
const drive = () => JSON.parse(fs.readFileSync(DRIVE, 'utf8')).backupState;

async function call(method, url, { body, token, admin } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(admin ? { 'x-admin-token': admin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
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

async function run() {
  const sockets = [];
  const connect = () => {
    const s = io(BASE, { transports: ['websocket'], forceNew: true });
    sockets.push(s);
    return s;
  };
  const adminLogin = async () => (await call('POST', '/api/admin/login', { body: { pin: '2026' } })).token;
  const board = { mode: 'training', disciplineId: 'recurve_indoor' };

  // 1. Kayıt ve giriş
  await start();
  await restored();
  const reg = await call('POST', '/api/profile/register', {
    body: { username: ' Çağrı.Işık ', password: 'okcu-123', name: 'Çağrı Işık', rankTitle: '2. Snf' },
  });
  assert.strictEqual(reg.status, 201, reg.error);
  assert.strictEqual(reg.profile.username, 'cagri.isik');
  assert.ok(!JSON.stringify(reg).includes('password'), 'Şifre alanları dışarı çıkmamalı');
  const dup = await call('POST', '/api/profile/register', { body: { username: 'cagri.isik', password: 'baska-1', name: 'Başka Kişi' } });
  assert.strictEqual(dup.status, 409);
  const again = await call('POST', '/api/profile/register', { body: { username: 'cagri.isik', password: 'okcu-123', name: 'Çağrı Işık' } });
  if (!process.env.SKIP1)   assert.deepStrictEqual([again.status, again.profile?.id], [200, reg.profile.id], 'Kendi bilgileriyle yeniden kaydolan kişi hesabına girmeli');
  assert.strictEqual((await call('POST', '/api/profile/register', { body: { username: 'kisa', password: '123', name: 'Kısa' } })).status, 400);
  assert.strictEqual((await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'yanlis' } })).status, 401);
  assert.strictEqual((await call('POST', '/api/profile/login', { body: { username: 'ÇAĞRI.IŞIK', password: 'okcu-123' } })).status, 200);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: `${reg.token}x` })).status, 401);
  console.log('✅ 1. Kayıt, giriş ve doğrulama');

  // 2. Atışlar profile işlenir; aynı adlı misafir profilin kartına giremez
  const s1 = connect();
  const guest = await emit(s1, 'athlete:join', { name: 'Çağrı Işık', ...board });
  const mine = await emit(s1, 'athlete:join', { ...board, athleteId: guest.athlete.id, profileToken: reg.token });
  assert.strictEqual(mine.athlete.id, guest.athlete.id, 'Açık misafir kartı profile bağlanmalı');
  assert.strictEqual((await emit(s1, 'score:submitEnd', { athleteId: mine.athlete.id, arrows: ['X', '10', '9'] })).ok, true);
  const s2 = connect();
  const impostor = await emit(s2, 'athlete:join', { name: 'Çağrı Işık', ...board, athleteId: mine.athlete.id });
  assert.notStrictEqual(impostor.athlete.id, mine.athlete.id, 'Misafir, profil kartını açamamalı');
  const otherDevice = await emit(s2, 'athlete:join', { ...board, profileToken: reg.token });
  assert.strictEqual(otherDevice.athlete.id, mine.athlete.id, 'Aynı profil ikinci cihazda aynı kartı açmalı');
  let me = await call('GET', '/api/profile/me', { token: reg.token });
  assert.deepStrictEqual([me.stats.totals.arrows, me.stats.totals.score, me.stats.totals.xs], [3, 29, 1]);
  console.log('✅ 2. Atışlar profile bağlanıyor');

  // 3. Disk silinip sunucu yeniden başlasa da profil, şifre ve açık giriş kalır
  await until('Drive yedeği', async () => Object.values(drive().profiles)[0].sessions[mine.athlete.id].arrowsShot === 3);
  await stop();
  await start();
  await restored();
  me = await call('GET', '/api/profile/me', { token: reg.token });
  assert.strictEqual(me.status, 200, 'Eski giriş anahtarı geçerli kalmalı');
  assert.strictEqual(me.stats.totals.score, 29);
  assert.strictEqual((await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'okcu-123' } })).status, 200);
  console.log('✅ 3. Yeniden başlatmada (silinen disk) profil korunuyor');

  // 4. Ham atışlar üç yerden de silinse profil özeti kalır
  await stop();
  const backup = JSON.parse(fs.readFileSync(DRIVE, 'utf8'));
  Object.assign(backup.backupState, { athletes: {}, history: {}, archives: [] });
  fs.writeFileSync(DRIVE, JSON.stringify(backup));
  await start();
  await restored();
  me = await call('GET', '/api/profile/me', { token: reg.token });
  assert.deepStrictEqual([me.stats.totals.sessions, me.stats.totals.score, me.stats.hits.X], [1, 29, 1]);
  console.log('✅ 4. Atışlar silindikten sonra profil istatistikleri kalıyor');

  // 5. Drive açılışta okunamazsa yedek ezilmez, sonra kendiliğinden yüklenir
  await stop();
  fs.writeFileSync(DOWN, '');
  await start();
  const early = await call('POST', '/api/profile/register', { body: { username: 'cagri.isik', password: 'calinti-1', name: 'Başkası' } });
  assert.strictEqual(early.status, 503, 'Yedek yüklenmeden kayıt alınmamalı');
  assert.strictEqual((await call('GET', '/api/profile/me', { token: reg.token })).status, 503, 'Giriş düşürülmemeli');
  const s3 = connect();
  assert.strictEqual((await emit(s3, 'athlete:join', { ...board, profileToken: reg.token })).notReady, true);
  assert.strictEqual((await emit(s3, 'athlete:join', { name: 'Misafir Okçu', ...board })).ok, true, 'Misafir atışı sürmeli');
  let admin = await adminLogin();
  assert.strictEqual((await call('POST', '/api/admin/drive/sync', { admin, body: {} })).status, 400);
  assert.strictEqual(Object.keys(drive().profiles).length, 1);
  fs.rmSync(DOWN);
  await restored();
  await until('bekleyen yedek', async () => Object.values(drive().athletes).some((a) => a.name === 'Misafir Okçu'));
  assert.strictEqual(Object.keys(drive().profiles).length, 1, 'Yedekteki profil korunmalı');
  assert.strictEqual((await call('GET', '/api/profile/me', { token: reg.token })).status, 200);
  console.log('✅ 5. Drive kesintisinde yedek ezilmiyor');

  // 5b. Yedek yüklenmeden çöken sunucu aynı diskle açılırsa boş veritabanını gerçek saymamalı
  await stop();
  fs.writeFileSync(DOWN, '');
  await start();
  await stop();
  await start({ freshDisk: false });
  assert.strictEqual((await call('GET', '/api/profile/me', { token: reg.token })).status, 503, 'Giriş düşürülmemeli');
  fs.rmSync(DOWN);
  await restored();

  // 5c. Yayın geçişinde eski sunucunun Drive'a yazdığı kayıt, yeni sunucunun yedeğiyle ezilmemeli
  const overlap = JSON.parse(fs.readFileSync(DRIVE, 'utf8'));
  const late = { ...Object.values(overlap.backupState.profiles)[0], id: 'eski-sunucu-kaydi', username: 'gec.kayit', sessions: {} };
  overlap.backupState.profiles[late.id] = late;
  const at = new Date().toISOString();
  overlap.backupState.athletes['gec-kart'] = {
    id: 'gec-kart', name: 'Geç Kart', mode: 'training', disciplineId: 'recurve_indoor', createdAt: at, updatedAt: at,
    ends: [{ arrows: ['10', '9', '8'], recordedAt: at }],
  };
  fs.writeFileSync(DRIVE, JSON.stringify(overlap));
  const fresh = await call('POST', '/api/profile/register', { body: { username: 'yeni.kayit', password: 'okcu-456', name: 'Yeni Kayıt' } });
  await until('iki kaydın birleşmesi', async () => {
    const names = Object.values(drive().profiles).map((p) => p.username);
    return names.includes('gec.kayit') && names.includes('yeni.kayit') && drive().athletes['gec-kart']?.totalScore === 27;
  });
  admin = await adminLogin();
  await call('DELETE', `/api/admin/profiles/${late.id}`, { admin });
  await call('DELETE', `/api/admin/profiles/${fresh.profile.id}`, { admin });
  await until('silinen profillerin geri gelmemesi', async () => Object.keys(drive().profiles).length === 1);
  console.log('✅ 5b. Yarım açılış ve yayın geçişinde profil kaybolmuyor');

  // 6. Drive adresi panelden sonradan girilirse önce yedek yüklenir
  await stop();
  await start({ webhook: '' });
  admin = await adminLogin();
  await call('PUT', '/api/admin/settings', { admin, body: { driveWebhookUrl: WEBHOOK } });
  await restored();
  assert.strictEqual((await call('GET', '/api/profile/me', { token: reg.token })).status, 200);
  console.log('✅ 6. Panelden bağlanan Drive önce okunuyor');

  // 7. Profil düzenleme, yönetici şifre sıfırlama ve silme
  assert.strictEqual((await call('GET', '/api/admin/profiles')).status, 401);
  const badChange = await call('PUT', '/api/profile/me', { token: reg.token, body: { currentPassword: 'yanlis', newPassword: 'yeni-sifre' } });
  assert.strictEqual(badChange.status, 400);
  const edited = await call('PUT', '/api/profile/me', {
    token: reg.token,
    body: { name: 'Çağrı Işık Kaya', currentPassword: 'okcu-123', newPassword: 'yeni-sifre' },
  });
  assert.strictEqual(edited.profile.name, 'Çağrı Işık Kaya');
  assert.strictEqual((await call('GET', '/api/profile/me', { token: reg.token })).status, 401, 'Şifre değişince eski giriş düşmeli');
  admin = await adminLogin();
  const list = await call('GET', '/api/admin/profiles', { admin });
  assert.strictEqual(list.profiles.length, 1);
  assert.ok(!/passwordHash|tokenKey/.test(JSON.stringify(list)));

  // 7b. Sporcu ve yönetici ad, bölüm, branş ve sınıfı değiştirir; atışlar ve giriş aynı kalır
  const login2 = await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'yeni-sifre' } });
  const before = login2.stats;
  const own = await call('PUT', '/api/profile/me', { token: login2.token, body: { department: ' Makine ', branch: 'Motor', rankTitle: '1. Sınıf' } });
  assert.deepStrictEqual([own.profile.department, own.profile.branch, own.profile.rankTitle], ['Makine', 'Motor', '1. Sınıf']);
  const s4 = connect();
  const card = await emit(s4, 'athlete:join', { ...board, profileToken: login2.token });
  await emit(s4, 'score:submitEnd', { athleteId: card.athlete.id, arrows: ['10', '9', '8'] });
  const told = new Promise((r) => s4.once('profile:edited', r));
  const url = `/api/admin/profiles/${reg.profile.id}`;
  assert.strictEqual((await call('PUT', url, { body: { name: 'Kötü Niyet' } })).status, 401);
  assert.strictEqual((await call('PUT', url, { token: login2.token, body: { name: 'Kötü Niyet' } })).status, 401);
  assert.strictEqual((await call('PUT', url, { admin, body: { name: 'A' } })).status, 400);
  assert.strictEqual((await call('PUT', '/api/admin/profiles/yok', { admin, body: { name: 'Yok Kişi' } })).status, 404);
  const byAdmin = await call('PUT', url, { admin, body: { name: 'Çağrı Kaya', department: 'Elektrik', branch: '', rankTitle: '2. Sınıf', newPassword: 'gizli-degisim', username: 'baska' } });
  assert.strictEqual(byAdmin.status, 200, byAdmin.error);
  assert.deepStrictEqual(await told, { athleteId: card.athlete.id, name: 'Çağrı Kaya', rankTitle: '2. Sınıf' });
  me = await call('GET', '/api/profile/me', { token: login2.token });
  assert.strictEqual(me.status, 200, 'Yönetici düzenleyince sporcunun girişi düşmemeli');
  assert.deepStrictEqual(
    [me.profile.username, me.profile.name, me.profile.department, me.profile.branch, me.profile.rankTitle],
    ['cagri.isik', 'Çağrı Kaya', 'Elektrik', '', '2. Sınıf']
  );
  assert.deepStrictEqual([me.stats.totals.arrows, me.stats.totals.score], [before.totals.arrows + 3, before.totals.score + 27], 'Geçmiş atışlar korunmalı');
  assert.strictEqual((await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'yeni-sifre' } })).status, 200, 'Yönetici bu yoldan şifre değiştirememeli');
  await until('düzenlenen bilgilerin yedeklenmesi', async () => Object.values(drive().profiles)[0].department === 'Elektrik');
  console.log('✅ 7b. Sporcu ve yönetici bilgileri değiştirebiliyor, atışlar korunuyor');
  const forgot = (username) => call('POST', '/api/profile/forgot', { body: { username } });
  const asks = async () => (await call('GET', '/api/admin/profiles', { admin })).profiles[0].resetAsked;
  assert.strictEqual((await forgot('hic.yok')).status, 404);
  assert.strictEqual((await forgot('Cagri.Isik')).status, 200);
  assert.strictEqual(await asks(), true);
  assert.strictEqual((await call('DELETE', `/api/admin/profiles/${reg.profile.id}/reset-request`)).status, 401);
  await call('DELETE', `/api/admin/profiles/${reg.profile.id}/reset-request`, { admin });
  assert.strictEqual(await asks(), false);
  await forgot('cagri.isik');
  const reset = await call('POST', `/api/admin/profiles/${reg.profile.id}/reset-password`, { admin });
  assert.strictEqual(await asks(), false, 'sıfırlanınca istek kapanır');
  const relog = await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: reset.temporaryPassword } });
  assert.strictEqual(relog.status, 200);
  for (let i = 0; i < 8; i += 1) await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'deneme' } });
  assert.strictEqual((await call('POST', '/api/profile/login', { body: { username: 'cagri.isik', password: 'deneme' } })).status, 429);
  assert.strictEqual((await call('DELETE', `/api/admin/profiles/${reg.profile.id}`, { admin })).status, 200);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: relog.token })).status, 401);
  console.log('✅ 7. Profil düzenleme, şifre sıfırlama, deneme sınırı ve silme');

  sockets.forEach((s) => s.disconnect());
}

run()
  .then(() => console.log('\n🎉 Profil testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Profil testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
