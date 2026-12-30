/* ==========================================================================
   Yeniden başlama testi: sunucu kapanırken, Drive yokken ve yedek yüklenirken
   hiçbir seri kaybolmaz. Kendi sunucusunu ve sahte Drive'ı kullanır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { csvCell } = require('../lib/csv');
const { buildProgress } = require('../lib/progress');

const PORT = 3966;
const DRIVE_PORT = 3967;
const BASE = `http://localhost:${PORT}`;
const HOUR = 60 * 60 * 1000;
const PIN = '4711';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-restart-'));
const clock = path.join(tmp, 'clock');
const dump = path.join(tmp, 'dump.json');
const seed = path.join(tmp, 'seed.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const sockets = [];
let server = null;
let boots = 0;

/** Her açılış Render'daki gibi boş diskle başlar; yalnızca Drive'daki dosyalar kalır. */
async function boot({ files, fault = '', preload = [], ready = true } = {}) {
  if (files) fs.writeFileSync(seed, JSON.stringify(files));
  const support = (name) => ['-r', path.join(__dirname, 'test-support', name)];
  boots += 1;
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), ...support('shift-clock.js'), ...preload.flatMap(support), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT, DATA_DIR: path.join(tmp, `disk${boots}`), CLOCK_FILE: clock, ADMIN_PIN: PIN, ATHLETE_APPROVAL: 'off', JOIN_CODE: '',
      GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec', FAKE_DRIVE_PORT: DRIVE_PORT, FAKE_DRIVE_FAULT: fault, FAKE_DRIVE_DUMP: dump,
      ...(files ? { FAKE_DRIVE_SEED: seed } : {}),
    },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until(async () => {
    const health = await fetch(`${BASE}/api/health`).then((r) => r.json(), () => null);
    return health && (!ready || health.driveBootRestoreDone);
  }, 'Sunucu açılmadı');
}

async function until(check, message, ms = 15000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, message);
    await wait(100);
  }
}

const stop = (signal = 'SIGKILL') =>
  new Promise((resolve) => {
    server.once('exit', resolve);
    server.kill(signal);
  });
const drive = async (query = '') => (await fetch(`http://localhost:${DRIVE_PORT}/${query}`)).json();
const backupIn = (files) => Object.values(files).find((f) => f?.backupState)?.backupState;
const driveEnds = async (id) => backupIn((await drive()).files)?.athletes[id]?.ends.length;

async function call(method, url, { body, token } = {}) {
  const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'x-admin-token': token || '' }, body: body && JSON.stringify(body) });
  const text = await resp.text();
  return { status: resp.status, ...(text.startsWith('{') ? JSON.parse(text) : { text }) };
}
const signIn = async (pin = PIN) => (await call('POST', '/api/admin/login', { body: { pin } })).token;

function phone(name, id) {
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(socket);
  const p = { id, socket };
  socket.on('brackets:update', (list) => (p.brackets = list));
  const deviceKey = Buffer.from(name).toString('hex').repeat(40).slice(0, 48);
  p.send = (event, data) => socket.timeout(8000).emitWithAck(event, { athleteId: p.id, deviceKey, ...data });
  p.tryJoin = async (extra = {}) => {
    const res = await p.send('athlete:join', { name, mode: 'competition', disciplineId: 'recurve_indoor', ...extra });
    if (res.ok) p.id = res.athlete.id;
    return res;
  };
  p.join = async (extra) => {
    const res = await p.tryJoin(extra);
    assert.ok(res.ok, res.error);
    return res.athlete;
  };
  p.trySend = (arrows = ['10', '9', '8']) => p.send('score:submitEnd', { arrows, clientEndId: `${name}-${Math.random()}` });
  p.shoot = async (arrows) => {
    const res = await p.trySend(arrows);
    assert.ok(res.ok, res.error);
    return res.athlete;
  };
  return p;
}

function rules() {
  assert.deepStrictEqual(['=1+1', '+90', '@a', '-SUM(A1)', '-', '-0.4', -3, 'Ali; Can', null].map(csvCell), ["'=1+1", "'+90", "'@a", "'-SUM(A1)", '-', '-0.4', '-3', '"Ali; Can"', '']);
  const at = new Date().toISOString();
  const session = (totalScore, arrowsShot) => ({ disciplineId: 'recurve_indoor', totalScore, arrowsShot, startedAt: at, updatedAt: at });
  const goal = (...sessions) =>
    buildProgress({ sessions: { ...sessions }, coach: { goalsSetAt: '2020-01-01', goals: { targetScores: { recurve_indoor: 500 } } } }, Date.now(), { recurve_indoor: { maxArrows: 60 } }).goals[0].value;
  assert.strictEqual(goal(session(700, 100)), 420, '100 oktaki 700 puan, 60 okta 420 eder');
  assert.strictEqual(goal(session(700, 100), session(480, 60)), 480, 'resmî tur olduğu gibi sayılır');
  console.log('✅ 1. Tablo metinleri ve hedef puanı');
}

async function shutdownFlush() {
  await boot();
  const efe = phone('Efe Kaya');
  await efe.join();
  await efe.shoot();
  await until(async () => (await driveEnds(efe.id)) === 1, 'İlk yedek alınmadı');
  await drive('?fault=slow_writes');
  await efe.shoot();
  await wait(1800); // bu serinin yedeği şimdi yolda
  await efe.shoot(['X', 'X', 'X']);
  await wait(1700); // son seri sırada bekliyor
  await stop('SIGTERM');
  const left = backupIn(JSON.parse(fs.readFileSync(dump, 'utf8'))).athletes[efe.id];
  assert.strictEqual(left.ends.length, 3, 'kapanırken sıradaki seri de Drive’a yazılır');
  console.log('✅ 2. Kapanırken yoldaki yedek beklenir, son seriler de yazılır');
}

async function retries() {
  await boot({ preload: ['fast-timers.js'] });
  const ece = phone('Ece Demir');
  await ece.join();
  await wait(2000);
  await drive('?fault=down');
  await ece.shoot();
  await wait(1500 + 1000 + 2000 + 1500); // 5 + 15 + 30 saniyelik denemeler çoktan bitti
  await drive('?fault=');
  await until(async () => (await driveEnds(ece.id)) === 1, 'Drive geri gelince seri yazılmadı', 10000);
  await stop();
  console.log('✅ 3. Drive uzun süre kapalı kalsa da denemeler sürer');
}

async function wakeUp() {
  await boot();
  const can = phone('Misafir Can');
  await can.join();
  await can.shoot();
  await until(async () => (await driveEnds(can.id)) === 1, 'Yedek alınmadı');
  const token = await signIn();
  const admin = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(admin);
  for (const data of [{ action: 'perArrow', seconds: 40 }, { action: 'collect', seconds: 120 }, { action: 'breakOn', on: true }]) {
    assert.ok((await admin.timeout(5000).emitWithAck('clock:admin', { token, ...data })).ok);
  }
  await until(async () => backupIn((await drive()).files).settings.clockBreak === true, 'Süre ayarı yedeklenmedi');
  const { files } = await drive();
  await stop();

  await boot({ files, fault: 'slow_reads', ready: false });
  const again = phone('Misafir Can', can.id);
  const early = await again.trySend(['9', '9', '9']);
  assert.deepStrictEqual([early.ok, early.notReady], [false, true], 'yedek yüklenirken gelen seri reddedilmez, bekletilir');
  const join = await again.tryJoin();
  assert.deepStrictEqual([join.ok, join.notReady], [false, true], 'yedek yüklenirken misafire boş kart açılmaz');
  await until(async () => (await again.tryJoin()).ok, 'Yedek yüklendikten sonra katılamadı');
  assert.strictEqual(again.id, can.id, 'eski kartına döner');
  assert.strictEqual((await again.shoot(['9', '9', '9'])).totalScore, 54);
  const { settings } = backupIn((await drive()).files);
  assert.deepStrictEqual([settings.clockPerArrowSec, settings.clockCollectSec, settings.clockBreak], [40, 120, true]);
  await until(async () => (await driveEnds(can.id)) === 2, 'Yeni yedek alınmadı');
  const after = backupIn((await drive()).files).settings;
  assert.deepStrictEqual([after.clockPerArrowSec, after.clockCollectSec, after.clockBreak], [40, 120, true], 'süre ayarları yeniden başlamada kalır');
  await stop();
  console.log('✅ 4. Yedek yüklenirken seri ve kart kaybolmaz, süre ayarları kalır');
}

async function competition() {
  await boot();
  const token = await signIn();
  const [ali, ayse, murat] = ['Ali Ak', 'Ayşe Bal', 'Murat Can'].map((name) => phone(name));
  for (const [p, arrows] of [[ali, ['10', '10', '9']], [ayse, ['9', '9', '9']]]) {
    await p.join();
    await p.shoot(arrows);
  }
  await murat.join({ disciplineId: 'recurve_outdoor' });
  await murat.shoot(['9', '9', '9', '9', '9', '9']);
  const made = await call('POST', '/api/admin/brackets', { token, body: { disciplineId: 'recurve_indoor', size: 2 } });
  assert.ok(made.ok, made.error);

  fs.writeFileSync(clock, String(23 * HOUR));
  const shotAt = (await murat.join({ disciplineId: 'recurve_outdoor' })).updatedAt;
  assert.ok(Date.now() - Date.parse(shotAt) < HOUR, 'kartı yeniden açmak son atış saatini değiştirmez');

  fs.writeFileSync(clock, String(25 * HOUR));
  const later = await signIn();
  assert.ok((await call('POST', '/api/admin/drive/archive', { token: later })).ok);
  const { athletes } = await call('GET', '/api/admin/overview', { token: later });
  assert.deepStrictEqual(Object.keys(athletes).sort(), [ali.id, ayse.id].sort(), 'eleme sürerken kartlar arşive gitmez, öbürü gider');
  const [bracket] = ali.brackets;
  const entered = await ali.send('match:submit', { bracketId: bracket.id, matchId: bracket.matches[0].id, setIndex: 0, arrows: ['10', '10', '10'] });
  assert.ok(entered.ok, entered.error);

  fs.writeFileSync(clock, String(9 * 24 * HOUR));
  assert.ok((await call('POST', '/api/admin/drive/archive', { token: await signIn() })).ok);
  assert.deepStrictEqual((await call('GET', '/api/admin/overview', { token: await signIn() })).athletes, {}, 'bir hafta dokunulmayan eleme kartı tutmaz');
  fs.rmSync(clock);
  await stop();
  console.log('✅ 5. Eleme sürerken sporcunun kartı silinmez, son atış saati kaymaz');
}

async function access() {
  await boot();
  const token = await signIn();
  const [x, ten] = [phone('Xli Sporcu'), phone('Onlu Sporcu')];
  for (const [p, arrow] of [[x, 'X'], [ten, '10']]) {
    await p.join({ disciplineId: 'compound_indoor' });
    await p.shoot([arrow, arrow, arrow]);
  }
  const board = (await call('GET', '/api/leaderboards')).boards.competition.compound_indoor;
  assert.deepStrictEqual(board.map((r) => r.rank), [1, 1], 'makaralı salonda X ile 10 aynı halkadır');

  const settings = (body, as = token) => call('PUT', '/api/admin/settings', { token: as, body });
  await settings({ joinCode: 'GIZLI7', requireJoinCode: true });
  assert.doesNotMatch((await call('GET', '/api/qr')).url, /GIZLI7/, 'katılım şifresi herkese açık karekodda yok');
  assert.match((await call('GET', '/api/qr', { token })).url, /GIZLI7/, 'antrenörün karekodunda var');
  const guess = (code) => call('POST', '/api/verify-join-code', { body: { code } });
  assert.strictEqual((await guess('gizli7')).status, 200);
  for (let i = 0; i < 100; i += 1) assert.strictEqual((await guess(`YANLIS${i}`)).status, 401);
  assert.strictEqual((await guess('GIZLI7')).status, 429, 'şifre deneye deneye bulunamaz');
  assert.ok((await x.join({ disciplineId: 'compound_indoor' })).id, 'kartı olan sporcu etkilenmez');

  const panel = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(panel);
  assert.ok((await panel.timeout(5000).emitWithAck('admin:subscribe', { token })).ok);
  await wait(300);
  let heard = 0;
  panel.on('admin:meta', () => (heard += 1));
  panel.on('admin:scorePulse', () => (heard += 1));
  const changed = await settings({ newPin: 'yeni99' });
  assert.ok(changed.ok && changed.token);
  await wait(300);
  await x.shoot(['9', '9', '9']);
  await wait(500);
  assert.strictEqual(heard, 0, 'eski şifreyle açılmış panel canlı veri almaz');
  await stop();
  console.log('✅ 6. Makaralı eşitliği, katılım şifresi ve eski paneller');
}

(async () => {
  try {
    rules();
    await shutdownFlush();
    await retries();
    await wakeUp();
    await competition();
    await access();
    console.log('Yeniden başlama testleri geçti.');
  } catch (err) {
    console.error('❌', err);
    process.exitCode = 1;
  } finally {
    sockets.forEach((s) => s.close());
    if (server && server.exitCode === null && server.signalCode === null) await stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
