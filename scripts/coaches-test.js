/* ==========================================================================
   Antrenör hesapları testi: ortak şifreyle açılmış oturumlar ve girişler sürer,
   her antrenör kendi hesabıyla girer, işlemler adıyla görünür, hesaplar silinen
   diskten sonra Drive'dan döner. `npm run test:coaches`
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3944;
const DRIVE_PORT = 3945;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-coaches-'));
const SHARED = 'ortak-sifre';
const LATEST = 'okzar_latest_backup.json';

let server = null;
let diskNo = 0;
const sockets = [];

async function until(label, fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await fn().catch(() => false);
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Zaman aşımı: ${label}`);
}

async function call(method, url, { body, token, admin } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(admin ? { 'x-admin-token': admin } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json().catch(() => ({}))) };
}
const drive = async () => (await fetch(`http://127.0.0.1:${DRIVE_PORT}/`)).json();

async function start(files, env = {}) {
  diskNo += 1;
  const seed = path.join(TMP, `seed${diskNo}.json`);
  fs.writeFileSync(seed, JSON.stringify(files || {}));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT, DATA_DIR: path.join(TMP, `disk${diskNo}`), ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '',
      FAKE_DRIVE_PORT: DRIVE_PORT, FAKE_DRIVE_SEED: seed, GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/gizli/exec', ...env,
    },
    stdio: process.env.DEBUG ? 'inherit' : ['ignore', 'ignore', 'inherit'],
  });
  await until('sunucu açılışı', async () => (await call('GET', '/api/health')).driveBootRestoreDone);
}

async function restart(edit = (files) => files, env) {
  for (const s of sockets.splice(0)) s.disconnect();
  const { files } = await drive();
  const closed = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await closed;
  await start(edit(files), env);
}

async function connect() {
  const socket = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}
const ask = (socket, event, payload) => new Promise((r) => socket.emit(event, payload, r));
const signIn = (password, username) => call('POST', '/api/coach/login', { body: { code: 'DAMYO', password, ...(username === undefined ? {} : { username }) } });
const isOpen = async (admin) => (await call('GET', '/api/admin/overview', { admin })).status === 200;
const manage = (admin, method, url, body) => call(method, `/api/admin/${url}`, { admin, body });
const backup = async () => (await drive()).files[LATEST]?.backupState;

async function main() {
  await start();
  const { token: first } = await signIn('2026');
  const old = (await manage(first, 'PUT', 'settings', { newPin: SHARED })).token;
  const owner = (await call('POST', '/api/owner/setup', { body: { adminPin: SHARED, password: 'yonetici sifresi' } })).token;
  assert.ok(old && owner);

  // ---- 1. Yayından önceki yedek ve oturum -----------------------------------
  await until('yedek', async () => (await backup())?.site?.owner);
  await restart((files) => {
    const { security } = files[LATEST].backupState;
    delete security.coaches; // bu özellikten önceki yedekte bu alanlar yoktu
    delete security.sharedLogin;
    return files;
  });
  assert.ok(await isOpen(old), 'yayından önce açılmış ortak oturum sürer');
  assert.ok((await signIn(SHARED)).token, 'kullanıcı adı göndermeyen eski sayfa girer');
  assert.ok((await signIn(SHARED, '')).token);
  assert.ok((await signIn(SHARED, 'DAMYO')).token, 'tarayıcının yazdığı kulüp kodu girişi bozmaz');
  assert.strictEqual((await signIn('yanlis')).error, 'Kulüp şifresi hatalı.');
  assert.deepStrictEqual((await manage(old, 'GET', 'coaches')).me, { by: 'coach', isShared: true });
  console.log('✅ 1. Eski yedek, açık oturum ve ortak şifre yayından sonra da çalışır.');

  // ---- 2. Hesap açma ve yetkiler --------------------------------------------
  const ada = { name: 'Ada Yılmaz', username: 'Ada', password: 'ada-123' };
  assert.strictEqual((await manage(old, 'POST', 'coaches', ada)).status, 403, 'ortak girişle başkasına hesap açılmaz');
  assert.strictEqual((await manage(old, 'POST', 'coaches/me', { ...ada, username: 'damyo' })).status, 400);
  assert.strictEqual((await manage(old, 'POST', 'coaches/me', { ...ada, password: 'kisa' })).status, 400);
  assert.strictEqual((await call('POST', '/api/admin/coaches/me', { body: ada })).status, 401);
  const made = await manage(old, 'POST', 'coaches/me', ada);
  assert.strictEqual(made.isLead, true, 'ilk hesap baş antrenördür');
  const lead = made.token;
  assert.ok(await isOpen(old), 'başkasının ortak oturumu sürer');
  assert.strictEqual((await manage(old, 'POST', 'coaches/me', { ...ada, username: 'ADA' })).status, 409);
  const added = await manage(lead, 'POST', 'coaches', { name: 'Can Demir', username: 'can' });
  assert.match(added.temporaryPassword, /^\d{8}$/);
  assert.strictEqual((await signIn('yanlis', 'can')).status, 401);
  assert.strictEqual((await signIn(SHARED, 'can')).status, 401, 'ortak şifre kişisel hesabı açmaz');
  let can = (await signIn(added.temporaryPassword, 'CAN')).token;
  assert.strictEqual((await manage(can, 'GET', 'coaches')).me.mustChange, true);
  assert.strictEqual((await manage(can, 'PUT', 'coaches/me', { currentPassword: 'yanlis', newPassword: 'can-1234' })).status, 400);
  const before = can;
  can = (await manage(can, 'PUT', 'coaches/me', { currentPassword: added.temporaryPassword, newPassword: 'can-1234' })).token;
  assert.deepStrictEqual([await isOpen(before), await isOpen(can)], [false, true]);

  const list = await manage(can, 'GET', 'coaches');
  assert.ok(!list.canManage && !('activity' in list) && !JSON.stringify(list).includes('username'));
  const { coaches } = await manage(lead, 'GET', 'coaches');
  assert.ok(!/salt|hash|secret/.test(JSON.stringify(coaches)), 'şifre özeti gönderilmez');
  const idOf = Object.fromEntries(coaches.map((c) => [c.username, c.id]));
  for (const [method, url, body] of [['POST', 'coaches', ada], ['POST', `coaches/${idOf.ada}/reset-password`], ['PUT', `coaches/${idOf.ada}`, { closed: true }], ['PUT', 'shared-login', { open: false }], ['PUT', 'settings', { newPin: 'baska-1' }]]) {
    assert.strictEqual((await manage(can, method, url, body)).status, 403, url);
  }
  assert.strictEqual((await manage(lead, 'PUT', `coaches/${idOf.ada}`, { closed: true })).status, 400, 'kendi hesabını kapatamaz');
  assert.strictEqual((await manage(lead, 'GET', 'export/json')).status, 403, 'sistem ayarları yöneticide kalır');
  console.log('✅ 2. Baş antrenör hesap açar; antrenör yalnızca kendi şifresini değiştirir.');

  // ---- 3. Kim ne yaptı ------------------------------------------------------
  const athlete = await connect();
  const { token: profile } = await call('POST', '/api/profile/register', { body: { username: 'efe', password: 'okcu1234', name: 'Efe Okçu', rankTitle: '' } });
  const { athlete: card } = await ask(athlete, 'athlete:join', { mode: 'training', disciplineId: 'recurve_indoor', profileToken: profile });
  assert.ok((await ask(athlete, 'score:submitEnd', { arrows: ['9', '8', '7'] })).ok);
  assert.ok((await ask(athlete, 'score:updateEnd', { endNumber: 1, arrows: ['9', '8', '8'] })).ok);
  const panel = await connect();
  const edit = (adminToken, arrows) => ask(panel, 'score:updateEnd', { athleteId: card.id, endNumber: 1, arrows, adminToken });
  assert.ok((await edit(can, ['10', '8', '8'])).ok);
  assert.ok((await edit(old, ['X', '8', '8'])).ok);
  await manage(owner, 'PUT', 'settings', { sessionTitle: 'Kupa' });
  const { activity } = await manage(lead, 'GET', 'coaches');
  const lines = activity.map((e) => `${e.by}/${e.name || '-'}: ${e.action} (${e.subject})`);
  for (const line of [
    'coach/Can Demir: 1. seriyi düzeltti: 9 8 8 → 10 8 8 (Efe Okçu)',
    'coach/-: 1. seriyi düzeltti: 10 8 8 → X 8 8 (Efe Okçu)',
    'owner/-: Kulüp ayarlarını kaydetti ()',
    'coach/Ada Yılmaz: Antrenör hesabı açtı (Can Demir)',
    'coach/Can Demir: Panele giriş yaptı ()',
  ]) assert.ok(lines.includes(line), `${line}\n${lines.join('\n')}`);
  assert.strictEqual(lines.filter((l) => l.includes('seriyi düzeltti')).length, 2, 'sporcunun kendi düzeltmesi yazılmaz');
  assert.ok(!/can-1234|ada-123/.test(JSON.stringify(activity)) && !JSON.stringify(activity).includes(added.temporaryPassword));
  console.log('✅ 3. Puan düzeltmesi ve diğer işlemler yapan antrenörün adıyla görünür.');

  // ---- 4. Şifresini unutan antrenör ------------------------------------------
  const forgot = (username) => call('POST', '/api/coach/forgot', { body: { code: 'damyo', username } });
  const club = async () => (await call('GET', '/api/owner/clubs', { token: owner })).clubs[0];
  assert.strictEqual((await forgot('yok')).status, 404);
  assert.strictEqual((await forgot('can')).ok, true);
  assert.deepStrictEqual([(await club()).coachResets, (await club()).resetAskedAt], [['Can Demir'], null]);
  assert.strictEqual((await manage(lead, 'GET', 'overview')).meta.coachResets, 1);
  assert.ok(await isOpen(can), 'istek şifreyi değiştirmez');
  const live = await connect();
  assert.ok((await ask(live, 'admin:subscribe', { token: can })).ok);
  const dropped = new Promise((r) => live.once('disconnect', r));
  const fresh = await manage(lead, 'POST', `coaches/${idOf.can}/reset-password`);
  await dropped;
  assert.deepStrictEqual([await isOpen(can), (await club()).coachResets], [false, []]);
  can = (await signIn(fresh.temporaryPassword, 'can')).token;
  assert.ok(can);
  console.log('✅ 4. Unutulan şifreyi baş antrenör veya yönetici yeniler, eski oturum düşer.');

  // ---- 5. Ortak girişi kapatma, disk silinmesi --------------------------------
  assert.strictEqual((await manage(lead, 'PUT', 'shared-login', { open: false })).ok, true);
  assert.deepStrictEqual([await isOpen(old), await isOpen(lead), await isOpen(can)], [false, true, true]);
  assert.match((await signIn(SHARED)).error, /ortak şifreyle giriş kapalı/);
  await until('hesaplar yedekte', async () => (await backup()).security.sharedLogin?.open === false);
  await restart();
  assert.deepStrictEqual([await isOpen(old), await isOpen(lead), await isOpen(can)], [false, true, true], 'oturumlar disk silinince sürer');
  assert.strictEqual((await signIn(SHARED)).status, 401);
  assert.ok((await signIn('ada-123', 'ada')).token);
  assert.strictEqual((await manage(lead, 'PUT', `coaches/${idOf.can}`, { closed: true })).ok, true);
  assert.deepStrictEqual([await isOpen(can), (await signIn(fresh.temporaryPassword, 'can')).status], [false, 401]);
  assert.strictEqual((await manage(owner, 'PUT', `coaches/${idOf.ada}`, { closed: true })).status, 409, 'son hesap kapanıp kulüp kilitlenmez');
  await manage(lead, 'PUT', `coaches/${idOf.can}`, { closed: false });
  assert.strictEqual(await isOpen(can), false, 'yeniden açılan hesapta eski oturum geri gelmez');
  console.log("✅ 5. Ortak giriş kapanınca yalnızca hesaplar girer; hepsi Drive'dan döner.");

  // ---- 6. Kurtarma yolları ----------------------------------------------------
  assert.strictEqual((await call('PUT', '/api/owner/clubs/DAMYO', { token: owner, body: { pin: 'yeni-ortak' } })).ok, true);
  assert.ok((await signIn('yeni-ortak')).token, 'yönetici ortak şifreyi yenileyince ortak giriş yeniden açılır');
  assert.ok(await isOpen(lead), 'ortak şifre değişince kişisel oturum sürer');
  const [mine, shared] = [await connect(), await connect()];
  assert.ok((await ask(mine, 'admin:subscribe', { token: lead })).ok);
  assert.ok((await ask(shared, 'admin:subscribe', { token: (await signIn('yeni-ortak')).token })).ok);
  const metas = { mine: 0, shared: 0 };
  mine.on('admin:meta', () => (metas.mine += 1));
  shared.on('admin:meta', () => (metas.shared += 1));
  assert.strictEqual((await manage(lead, 'PUT', 'settings', { newPin: 'yeni-ortak-2' })).token, undefined, 'kişisel oturum ortak oturuma dönmez');
  await until('kişisel panel canlı', async () => metas.mine > 0);
  assert.strictEqual(metas.shared, 0, 'eski ortak şifreyle açılmış panel canlı yayını almaz');
  await call('POST', '/api/owner/clubs/DAMYO/signout', { token: owner });
  assert.strictEqual(await isOpen(lead), false);
  const again = (await signIn('ada-123', 'ada')).token;
  await manage(again, 'PUT', 'shared-login', { open: false });
  await until('kapalı durum yedekte', async () => (await backup()).security.sharedLogin?.open === false);
  await restart(undefined, { ADMIN_PIN_FORCE: 'acil-123' });
  assert.ok((await signIn('acil-123')).token, 'acil PIN her durumda girer');
  console.log('✅ 6. Yönetici ve acil PIN kulübü her durumda açar.');

  console.log('\n🎉 Antrenör hesapları testleri geçti.');
}

main()
  .catch((err) => {
    console.error('❌', err);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const s of sockets) s.disconnect();
    server?.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
  });
