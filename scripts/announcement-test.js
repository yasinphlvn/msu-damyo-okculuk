/* ==========================================================================
   Duyuru testi: alıcı seçimi, gizlilik, okundu bilgisi, süre ve kalıcılık.
   Kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { mergeAnnouncements } = require('../lib/announcements');

const PORT = 3996;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-duyuru-'));
const DB = path.join(TMP, 'archery-db.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let server;
const sockets = [];

async function start() {
  server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 150; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await wait(100);
  }
  throw new Error('Sunucu açılmadı');
}

async function stop() {
  while (sockets.length) sockets.pop().close();
  const closed = new Promise((r) => server.once('exit', r));
  server.kill();
  await closed;
}

async function until(check, label) {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail(`beklenen olmadı: ${label}`);
}

const call = async (method, url, body, headers = {}) => {
  const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: resp.status, ...(await resp.json()) };
};

/** Sporcu telefonu: duyuru akışını dinler */
function phone(proof) {
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(socket);
  const me = { socket, proof, feed: null };
  socket.on('announcements:mine', (list) => {
    me.feed = list;
  });
  me.subscribe = () => socket.emit('announcements:subscribe', me.proof);
  me.join = (name) => socket.timeout(5000).emitWithAck('athlete:join', { ...me.proof, name, mode: 'training', disciplineId: 'recurve_indoor' });
  me.titles = () => (me.feed || []).map((a) => a.title);
  socket.on('connect', me.subscribe);
  return me;
}

function testMerge() {
  const a = { id: 'a', title: 'A', text: 'x', createdAt: '2026-12-28T10:00:00Z', targets: null };
  const merged = mergeAnnouncements({ a: { ...a, seen: { 'p:1': { name: 'Bir' } } } }, { a: { ...a, seen: { 'p:2': { name: 'İki' } } }, b: { ...a, id: 'b' }, bad: { id: 'bad' }, no: null });
  assert.deepStrictEqual(Object.keys(merged), ['a', 'b'], 'bozuk kayıt alınmaz');
  assert.deepStrictEqual(Object.keys(merged.a.seen).sort(), ['p:1', 'p:2'], 'iki kopyadaki okuma bilgisi birleşir');
  assert.deepStrictEqual(merged.b.seen, {});
}

async function testServer() {
  await start();
  const register = (username, name) => call('POST', '/api/profile/register', { username, password: 'parola1', name });
  const ayse = await register('ayse', 'Ayşe Demir');
  const mert = await register('mert', 'Mert Kaya');
  const guestKey = 'g'.repeat(40);

  const admin = { 'x-admin-token': (await call('POST', '/api/admin/login', { pin: '2026' })).token };
  const list = () => call('GET', '/api/admin/announcements', null, admin);
  const send = (body) => call('POST', '/api/admin/announcements', { title: 'Başlık', text: 'Metin', days: 7, to: 'all', ...body }, admin);

  const p1 = phone({ profileToken: ayse.token, deviceKey: guestKey });
  const p2 = phone({ profileToken: mert.token });
  const guest = phone({ deviceKey: guestKey });
  const stranger = phone({ deviceKey: 's'.repeat(40) });
  await until(() => [p1, p2, guest, stranger].every((p) => p.feed), 'akışlar açılır');
  await guest.join('Misafir Can');
  assert.strictEqual((await guest.socket.timeout(5000).emitWithAck('athlete:join', { ...guest.proof, name: 'Misafir Can', mode: 'competition', disciplineId: 'recurve_indoor' })).ok, true);

  // Yetki ve geçersiz girişler
  assert.strictEqual((await call('GET', '/api/admin/announcements')).status, 401);
  assert.strictEqual((await call('POST', '/api/admin/announcements', { title: 'a', text: 'b', days: 7, to: 'all' })).status, 401);
  for (const bad of [{ title: ' ' }, { text: '' }, { title: 'a'.repeat(81) }, { text: 'a'.repeat(1001) }, { days: 3 }, { to: [] }, { to: undefined }]) {
    assert.strictEqual((await send(bad)).status, 400, JSON.stringify(bad).slice(0, 40));
  }
  assert.strictEqual((await send({ to: ['p:yok'] })).status, 409);

  // Alıcı listesi: iki profil ve iki kartı olan tek misafir; cihaz anahtarı özeti görünmez
  let view = await list();
  assert.deepStrictEqual(view.people.map((p) => p.name), ['Ayşe Demir', 'Mert Kaya', 'Misafir Can']);
  assert.ok(!JSON.stringify(view).includes('d:'));
  const idOf = (name) => view.people.find((p) => p.name === name).id;

  // Herkese
  view = await send({ title: '  Yarın   antrenman ', text: ' Saat 14.00\r\nSalon A ' });
  assert.strictEqual(view.announcements[0].title, 'Yarın antrenman');
  await until(() => [p1, p2, guest].every((p) => p.feed.length === 1), 'herkese duyuru anında gelir');
  assert.strictEqual(p1.feed[0].text, 'Saat 14.00\nSalon A');
  assert.deepStrictEqual([p1.feed[0].personal, p1.feed[0].seen], [false, false]);
  assert.deepStrictEqual(stranger.feed, [], 'kartı ve profili olmayan görmez');

  // Bireysel: yalnızca seçilen görür; aynı telefondaki misafir kimliği karışmaz
  await send({ title: 'Ayşe için', to: [idOf('Ayşe Demir')] });
  view = await send({ title: 'Can için', to: [idOf('Misafir Can')] });
  await until(() => p1.feed.length === 2 && guest.feed.length === 2, 'bireysel duyuru gelir');
  assert.deepStrictEqual([p1.titles(), p2.titles(), guest.titles()], [['Ayşe için', 'Yarın antrenman'], ['Yarın antrenman'], ['Can için', 'Yarın antrenman']]);
  assert.strictEqual(p1.feed[0].personal, true);

  // Okundu: başkasının duyurusu işaretlenemez, tekrar okuma ilk zamanı değiştirmez
  const personal = view.announcements.find((a) => a.title === 'Ayşe için');
  p2.socket.emit('announcements:seen', [personal.id, '__proto__', 5]);
  p2.socket.emit('announcements:seen', 'bozuk');
  p1.socket.emit('announcements:seen', p1.feed.map((a) => a.id));
  await until(() => p1.feed.every((a) => a.seen), 'okundu bilgisi döner');
  view = await list();
  const found = (title) => view.announcements.find((a) => a.title === title);
  assert.deepStrictEqual([found('Ayşe için').readers.map((r) => r.name), found('Ayşe için').unread], [['Ayşe Demir'], []]);
  assert.deepStrictEqual([found('Yarın antrenman').readers.length, found('Yarın antrenman').unread.sort()], [1, ['Mert Kaya', 'Misafir Can']]);
  const firstRead = found('Ayşe için').readers[0].at;
  p1.socket.emit('announcements:seen', [personal.id]);
  await wait(150);
  view = await list();
  assert.strictEqual(found('Ayşe için').readers[0].at, firstRead);

  // Şifresi sıfırlanan cihaz artık duyuru almaz
  await call('POST', `/api/admin/profiles/${mert.profile.id}/reset-password`, {}, admin);
  await send({ title: 'Sıfırlamadan sonra' });
  await until(() => p1.feed.length === 3 && p2.feed.length === 0, 'eski giriş akış almaz');

  // Silinen duyuru ekrandan kalkar
  view = await list();
  assert.strictEqual((await call('DELETE', `/api/admin/announcements/${found('Sıfırlamadan sonra').id}`, null, admin)).status, 200);
  assert.strictEqual((await call('DELETE', '/api/admin/announcements/__proto__', null, admin)).status, 404);
  await until(() => p1.feed.length === 2, 'silinen duyuru kalkar');

  // Yeniden başlatma: duyuru ve okuma bilgisi kalır; süresi dolan sporcuya gitmez
  await wait(400);
  await stop();
  const db = JSON.parse(fs.readFileSync(DB, 'utf8'));
  Object.values(db.announcements).find((a) => a.title === 'Yarın antrenman').expiresAt = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(DB, JSON.stringify(db));
  await start();
  const again = phone({ profileToken: ayse.token });
  await until(() => again.feed, 'yeniden bağlanır');
  assert.deepStrictEqual(again.feed.map((a) => [a.title, a.seen]), [['Ayşe için', true]]);
  view = await list();
  assert.strictEqual(found('Yarın antrenman').active, false, 'yönetici eski duyuruyu görmeye devam eder');

  // Yedekten geri alma duyuruları da getirir
  const backup = (await call('GET', '/api/admin/export/json', null, admin));
  await call('DELETE', `/api/admin/announcements/${personal.id}`, null, admin);
  assert.strictEqual((await call('POST', '/api/admin/import/json', { ...backup, athletes: backup.athletes || backup.backupState?.athletes }, admin)).status, 200);
  await until(() => again.titles().includes('Ayşe için'), 'yedekten gelen duyuru');
}

(async () => {
  testMerge();
  await testServer();
  await stop();
  console.log('Duyuru testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  server?.kill();
  process.exit(1);
});
