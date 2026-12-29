/* ==========================================================================
   Profil fotoğrafı testi: kendi sunucusunu geçici klasörde başlatır, onay
   akışını ve silinen diskten sonra fotoğrafın Drive'dan dönmesini dener.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3981;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-photo-'));
const DRIVE = path.join(TMP, 'drive.json');

let server = null;
let socket = null;
let diskNo = 0;

async function until(label, fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Zaman aşımı: ${label}`);
}

async function start() {
  diskNo += 1; // Render gibi: her açılışta boş disk
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'test-support', 'mock-drive.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: path.join(TMP, `disk${diskNo}`),
      MOCK_DRIVE_FILE: DRIVE,
      GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec',
      ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off',
      JOIN_CODE: '',
    },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until('sunucu açılışı', async () => (await (await fetch(`${BASE}/api/health`)).json()).driveBootRestoreDone);
}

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

/** Sunucunun denetlediği kadar JPEG: başlık, boyut ve ayırt edici son bayt */
function jpeg({ width = 256, height = 256, mark = 1, padding = 0 } = {}) {
  const frame = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 13);
  frame.writeUInt16BE(width, 15);
  return Buffer.concat([frame, Buffer.alloc(padding), Buffer.from([mark, 0xff, 0xd9])]);
}
const dataUrl = (buf, type = 'image/jpeg') => `data:${type};base64,${buf.toString('base64')}`;

async function run() {
  await start();
  const { token, profile } = await call('POST', '/api/profile/register', {
    body: { username: 'foto.sporcu', password: 'okcu-123', name: 'Foto Sporcu' },
  });
  const adminLogin = async () => (await call('POST', '/api/admin/login', { body: { pin: '2026' } })).token;
  let admin = await adminLogin();
  socket = io(BASE, { transports: ['websocket'] });
  const joined = await new Promise((resolve) =>
    socket.emit('athlete:join', { mode: 'competition', disciplineId: 'recurve_indoor', profileToken: token }, resolve)
  );
  assert.ok(joined.ok, joined.error);
  const notices = [];
  socket.on('profile:photo', (n) => notices.push(n.message));

  const send = (image, as = token) => call('PUT', '/api/profile/photo', { token: as, body: { image } });
  const queue = async () => (await call('GET', '/api/admin/photos', { admin })).photos;
  const boardText = async () => (await fetch(`${BASE}/api/leaderboards`)).text();
  const boardPhoto = async () => JSON.parse(await boardText()).boards.competition.recurve_indoor[0].photo;

  // 1. Yalnızca giriş yapan sporcu, yalnızca küçültülmüş JPEG gönderebilir
  assert.strictEqual((await send(dataUrl(jpeg()), 'gecersiz')).status, 401);
  assert.strictEqual((await send(dataUrl(Buffer.from('<svg/>'), 'image/svg+xml'))).status, 400);
  assert.strictEqual((await send(dataUrl(Buffer.from('<script>alert(1)</script>')))).status, 400);
  assert.strictEqual((await send(dataUrl(jpeg({ width: 20000, height: 20000 })))).status, 400);
  assert.strictEqual((await send(dataUrl(jpeg({ padding: 31 * 1024 })))).status, 400);
  assert.strictEqual((await send(undefined)).status, 400);
  assert.strictEqual((await queue()).length, 0);
  console.log('✅ 1. Geçersiz dosyalar alınmıyor');

  // 2. Onaylanmadan hiçbir herkese açık yerde görünmez
  const first = await send(dataUrl(jpeg({ mark: 1 })));
  assert.deepStrictEqual([first.status, first.photo], [200, null]);
  const [waiting] = await queue();
  assert.strictEqual(waiting.name, 'Foto Sporcu');
  assert.strictEqual(await boardPhoto(), undefined);
  assert.ok(!(await boardText()).includes(waiting.id));
  assert.strictEqual((await fetch(`${BASE}/api/photos/${waiting.id}`)).status, 404, 'Bekleyen fotoğraf adresinden açılmamalı');
  for (const [method, url] of [['GET', '/api/admin/photos'], ['POST', `/api/admin/photos/${waiting.id}/approve`], ['DELETE', `/api/admin/profiles/${profile.id}/photo`]]) {
    assert.strictEqual((await call(method, url, { token })).status, 401, `${url} yönetici ister`);
  }
  console.log('✅ 2. Onay bekleyen fotoğrafı yalnızca sahibi ve yönetici görüyor');

  // 3. Yönetici bakarken değiştirilen fotoğraf, eskisinin onayıyla yayına girmez
  await send(dataUrl(jpeg({ mark: 2 })));
  assert.strictEqual((await call('POST', `/api/admin/photos/${waiting.id}/approve`, { admin })).status, 409);
  const [current] = await queue();
  assert.strictEqual((await call('POST', `/api/admin/photos/${current.id}/approve`, { admin })).status, 200);
  const url = await boardPhoto();
  const shown = await fetch(BASE + url);
  assert.strictEqual(shown.headers.get('content-type'), 'image/jpeg');
  assert.deepStrictEqual(Buffer.from(await shown.arrayBuffer()), jpeg({ mark: 2 }));
  await until('sporcuya haber', async () => notices.some((m) => m.includes('onaylandı')));
  console.log('✅ 3. Onaylanan fotoğraf yayında');

  // 4. Yeni fotoğraf beklerken veya reddedilince eskisi yayında kalır
  await send(dataUrl(jpeg({ mark: 3 })));
  assert.strictEqual(await boardPhoto(), url);
  await call('POST', `/api/admin/photos/${(await queue())[0].id}/reject`, { admin });
  let me = await call('GET', '/api/profile/me', { token });
  assert.deepStrictEqual([me.profile.photo, me.photoStatus], [url, { pending: null, rejected: true }]);
  await send(dataUrl(jpeg({ mark: 4 })));
  assert.strictEqual((await call('DELETE', '/api/profile/photo/pending', { token })).photo, url);
  assert.strictEqual((await queue()).length, 0);
  console.log('✅ 4. Ret ve geri çekme yayındaki fotoğrafı bozmuyor');

  // 5. Disk silinse de yayındaki ve bekleyen fotoğraf Drive yedeğinden döner
  await send(dataUrl(jpeg({ mark: 5 })));
  await until('Drive yedeği', async () => {
    const [saved] = Object.values(JSON.parse(fs.readFileSync(DRIVE, 'utf8')).backupState.profiles);
    return saved.photo && saved.photoPending?.data === jpeg({ mark: 5 }).toString('base64');
  });
  const exited = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await exited;
  await start();
  admin = await adminLogin();
  assert.deepStrictEqual(Buffer.from(await (await fetch(BASE + url)).arrayBuffer()), jpeg({ mark: 2 }));
  assert.strictEqual((await queue()).length, 1);
  console.log('✅ 5. Yeniden başlatmada fotoğraflar korunuyor');

  // 6. Yönetici veya sporcu yayından kaldırabilir
  assert.strictEqual((await call('DELETE', `/api/admin/profiles/${profile.id}/photo`, { admin })).status, 200);
  assert.strictEqual((await fetch(BASE + url)).status, 404);
  await call('POST', `/api/admin/photos/${(await queue())[0].id}/approve`, { admin });
  assert.strictEqual((await call('DELETE', '/api/profile/photo', { token })).photo, null);
  assert.strictEqual(await boardPhoto(), undefined);
  console.log('✅ 6. Yayından kaldırma');
}

run()
  .then(() => console.log('\n🎉 Profil fotoğrafı testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Profil fotoğrafı testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    socket?.disconnect();
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
