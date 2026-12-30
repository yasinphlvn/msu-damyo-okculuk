/* ==========================================================================
   Yoklama testi: değişen kod, süresi, kimlik, elle düzeltme, günler, devam
   oranı, birleştirme ve kalıcılık. Kendi sunucusunu geçici klasörde başlatır;
   saat, test yardımcısıyla ileri alınır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { mergeAttendance } = require('../lib/attendance');

const PORT = 3971;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-yoklama-'));
const CLOCK_FILE = path.join(TMP, 'saat');
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const istanbulDay = (time) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(time));

let server;
// Test gece yarısına denk gelmesin: sunucunun saati İstanbul'da öğleden başlar
const NOON = Date.parse(`${istanbulDay(Date.now())}T12:00:00+03:00`) - Date.now();
let shift = NOON;
const setShift = (ms) => {
  shift = ms;
  fs.writeFileSync(CLOCK_FILE, String(ms));
};
const today = () => istanbulDay(Date.now() + shift);

async function start() {
  server = spawn('node', ['-r', './scripts/test-support/shift-clock.js', 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, CLOCK_FILE, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'on' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 150; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await wait(100);
  }
  throw new Error('Sunucu açılmadı');
}

async function stop() {
  const closed = new Promise((r) => server.once('exit', r));
  server.kill();
  await closed;
}

const call = async (method, url, body, headers = {}) => {
  const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: resp.status, ...(await resp.json()) };
};

function testMerge() {
  const mark = (status, at) => ({ status, at });
  const local = { '2026-12-30': { openedAt: '2026-12-30T10', marks: { a: mark('came', '2026-12-30T11'), b: mark('absent', '2026-12-30T14') } } };
  const cloud = {
    '2026-12-30': { openedAt: '2026-12-30T09', marks: { b: mark('came', '2026-12-30T12'), c: mark('came', '2026-12-30T12'), d: mark('bozuk', '2026-12-30T12') } },
    '2026-12-31': { openedAt: '2026-12-31T09', marks: {} },
    __proto__x: { openedAt: 'x' },
    '2026-02-31': { openedAt: 'x', marks: {} },
    '2026-12-29': null,
  };
  const merged = mergeAttendance(local, cloud);
  assert.deepStrictEqual(Object.keys(merged), ['2026-12-30', '2026-12-31'], 'bozuk günler alınmaz');
  assert.deepStrictEqual(Object.entries(merged['2026-12-30'].marks).map(([id, m]) => [id, m.status]), [['a', 'came'], ['b', 'absent'], ['c', 'came']], 'son işaret geçerlidir');
  // Silinen gün eski yedekten geri gelmez, yeniden açılınca eski işaretler dönmez
  const removed = { '2026-12-30': { openedAt: '2026-12-30T10', removedAt: '2026-12-30T15', marks: {} } };
  assert.deepStrictEqual(mergeAttendance(removed, local), removed);
  assert.deepStrictEqual(mergeAttendance(local, removed), removed);
  const reopened = { '2026-12-30': { openedAt: '2026-12-30T16', removedAt: '2026-12-30T15', marks: {} } };
  assert.deepStrictEqual(mergeAttendance(local, reopened), reopened);
}

async function testServer() {
  setShift(NOON);
  await start();
  const admin = { 'x-admin-token': (await call('POST', '/api/admin/login', { pin: '2026' })).token };
  const register = async (username, name, approve = true) => {
    const { token, profile } = await call('POST', '/api/profile/register', { username, password: 'parola1', name });
    if (approve) assert.strictEqual((await call('POST', `/api/admin/profiles/${profile.id}/approve`, {}, admin)).status, 200);
    return { id: profile.id, headers: { Authorization: `Bearer ${token}` } };
  };
  const ayse = await register('ayse', 'Ayşe Demir');
  const mert = await register('mert', 'Mert Kaya');
  const yeni = await register('yeni', 'Yeni Sporcu', false);
  const own = (who) => call('GET', '/api/profile/attendance', null, who.headers);
  const scan = (who, code) => call('POST', '/api/profile/attendance', { code }, who.headers);
  const list = (day = '') => call('GET', `/api/admin/attendance?day=${day}`, null, admin);
  const open = (day) => call('POST', '/api/admin/attendance/open', { day }, admin);
  const mark = (who, status, day = today()) => call('PUT', `/api/admin/attendance/marks/${who.id}`, { day, status }, admin);
  const getCode = () => call('GET', '/api/admin/attendance/code', null, admin);
  const row = (view, who) => view.athletes.find((a) => a.id === who.id);

  // Yetki: antrenör uçları girişsiz ve sporcu girişiyle kapalıdır
  for (const [method, url] of [['GET', ''], ['POST', '/open'], ['GET', '/code'], ['PUT', `/marks/${ayse.id}`], ['DELETE', `/days/${today()}`]]) {
    for (const headers of [{}, ayse.headers]) assert.strictEqual((await call(method, `/api/admin/attendance${url}`, method === 'GET' ? null : {}, headers)).status, 401, `${method} ${url}`);
  }
  assert.strictEqual((await call('POST', '/api/profile/attendance', { code: '123456' })).status, 401);

  // Yoklama açılmadan kod yoktur, sporcu giremez
  assert.strictEqual((await getCode()).status, 409);
  assert.strictEqual((await scan(ayse, '000000')).status, 409);
  assert.strictEqual((await own(ayse)).attendance.open, false);

  // Açılınca telefonlara haber gider
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise((r) => socket.once('connect', r));
  const heard = new Promise((r) => socket.once('attendance:day', r));
  let view = await open();
  await Promise.race([heard, wait(3000).then(() => assert.fail('yoklama haberi gelmedi'))]);
  socket.close();
  assert.deepStrictEqual([view.day, view.opened, view.athletes.map((a) => [a.name, a.status, a.marked])], [today(), true, [['Ayşe Demir', 'absent', false], ['Mert Kaya', 'absent', false]]], 'onaysız sporcu listede yok');

  // Geçerli kod
  const qr = await getCode();
  assert.match(qr.code, /^\d{6}$/);
  assert.ok(qr.url.endsWith(`/?k=DAMYO&yoklama=${qr.code}`), qr.url);
  assert.ok(qr.qrDataUrl.startsWith('data:image/png') && qr.refreshMs > 0 && qr.refreshMs <= 30000);
  assert.strictEqual((await scan(yeni, qr.code)).status, 403, 'onaysız sporcu giremez');
  const first = await scan(ayse, ` ${qr.code.slice(0, 3)} ${qr.code.slice(3)}`);
  assert.deepStrictEqual([first.status, first.attendance.status, first.attendance.came, first.attendance.held], [200, 'came', 1, 1]);
  const again = await scan(ayse, qr.code);
  assert.strictEqual(again.attendance.scannedAt, first.attendance.scannedAt, 'ikinci okutma saati değiştirmez');
  view = await list();
  assert.deepStrictEqual([row(view, ayse).status, row(view, ayse).scannedAt, row(view, mert).status], ['came', first.attendance.scannedAt, 'absent']);

  // Kod değişir; eskisi 2 dakika sonra geçerli, 3 dakika sonra geçersizdir
  setShift(NOON + 2 * MINUTE);
  assert.notStrictEqual((await getCode()).code, qr.code);
  setShift(NOON + 3 * MINUTE + 1000);
  const late = await scan(mert, qr.code);
  assert.deepStrictEqual([late.status, late.expired], [400, true], 'fotoğrafla gönderilen kodun süresi dolar');
  assert.strictEqual((await scan(mert, (await getCode()).code)).status, 200);

  // Elle düzeltme
  assert.strictEqual(row(await mark(mert, 'absent'), mert).status, 'absent');
  assert.strictEqual(row(await mark(mert, 'excused'), mert).status, 'excused');
  assert.deepStrictEqual([(await own(mert)).attendance.came, (await own(mert)).attendance.held], [0, 0], 'izinli gün sayılmaz');
  assert.strictEqual((await mark(mert, 'belki')).status, 400);
  assert.strictEqual((await mark(yeni, 'came')).status, 404);
  assert.strictEqual((await mark({ id: '__proto__' }, 'came')).status, 404);

  // Deneyerek kod bulmak sınırlıdır; başkası etkilenmez
  let blocked = 0;
  for (let i = 0; i < 12; i += 1) blocked += (await scan(mert, 'abcdef')).status === 429 ? 1 : 0;
  assert.ok(blocked >= 1, 'çok deneme durur');
  assert.strictEqual((await scan(ayse, 'abcdef')).status, 400);

  // Ertesi gün: yoklama yeniden açılır, dünkü kod ve kayıt karışmaz
  const dayOne = today();
  setShift(NOON + DAY);
  assert.deepStrictEqual([(await own(ayse)).attendance.open, (await own(ayse)).attendance.status], [false, null]);
  assert.strictEqual((await getCode()).status, 409);
  await open();
  view = await list();
  assert.deepStrictEqual(view.days, [today(), dayOne]);
  assert.deepStrictEqual([row(view, ayse).came, row(view, ayse).held], [1, 1], 'henüz işaretlenmediği bugün oranı düşürmez');
  setShift(NOON + 2 * DAY);
  const dayThree = await list();
  assert.deepStrictEqual([row(await list(dayOne), ayse).status, dayThree.opened], ['came', false]);
  assert.deepStrictEqual([(await own(ayse)).attendance.came, (await own(ayse)).attendance.held], [1, 2], 'geçen günde işareti olmayan gelmemiştir');

  // Geçmiş gün: kayıttan önceki güne sporcu yazılmaz, sınır dışı günler açılmaz
  const before = istanbulDay(Date.now() + NOON - 5 * DAY);
  view = await open(before);
  assert.deepStrictEqual([view.opened, view.athletes.length], [true, 0]);
  assert.strictEqual((await call('DELETE', `/api/admin/attendance/days/${before}`, null, admin)).opened, false);
  for (const day of [istanbulDay(Date.now() + shift + DAY), istanbulDay(Date.now() + shift - 40 * DAY), 'bozuk', '2026-02-31']) {
    assert.strictEqual((await open(day)).status, 400, day);
  }

  // Yeniden başlatma, yedek ve silme
  await wait(400);
  await stop();
  await start();
  view = await list(dayOne);
  assert.deepStrictEqual([row(view, ayse).status, row(view, mert).status], ['came', 'excused']);
  const backup = await call('GET', '/api/admin/export/json', null, admin);
  assert.ok((backup.attendance || backup.backupState?.attendance)[dayOne]);
  await call('DELETE', `/api/admin/profiles/${mert.id}`, null, admin);
  view = await list(dayOne);
  assert.deepStrictEqual(view.athletes.map((a) => a.name), ['Ayşe Demir'], 'silinen profilin yoklaması da silinir');
  await call('DELETE', `/api/admin/attendance/days/${dayOne}`, null, admin);
  assert.strictEqual((await list(dayOne)).opened, false);
  await call('POST', '/api/admin/import/json', { ...backup, athletes: backup.athletes || backup.backupState?.athletes }, admin);
  assert.strictEqual((await list(dayOne)).opened, false, 'bilerek silinen gün yedekten geri gelmez');
}

(async () => {
  testMerge();
  await testServer();
  await stop();
  console.log('Yoklama testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  server?.kill();
  process.exit(1);
});
