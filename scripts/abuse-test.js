// Yabancıların kötü niyetli veya bozuk istekleri siteyi kapatmamalı, başkalarını dışarıda bırakmamalı.
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { createAttemptLimiter } = require('../lib/score-guard');

const PORT = 4021;
const URL = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const post = (url, body, headers = {}) =>
  fetch(URL + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

const KEY = 'k'.repeat(40);
const BAD = [
  null, undefined, 0, 'x', [], [null], {}, { token: {} }, { token: 'e30.x' }, { adminToken: {} }, { athleteId: '__proto__' },
  { athleteId: 'constructor', profileToken: {} }, { profileToken: '__proto__.1.a' }, { deviceKey: KEY, name: { a: 1 }, disciplineId: 'recurve_indoor' },
  { deviceKey: KEY, name: 'Ali Veli', disciplineId: 'constructor', mode: 'training' }, { bracketId: '__proto__', matchId: 'x' }, { duelId: '__proto__' },
];

(async () => {
  const source = fs.readdirSync(path.join(ROOT, 'lib')).map((f) => fs.readFileSync(path.join(ROOT, 'lib', f), 'utf8')).join('\n');
  const events = [...new Set([...source.matchAll(/(?:\.on|onAthleteAction)\('([a-z]+:[A-Za-z]+)'/g)].map((m) => m[1]))];
  assert.ok(events.length > 20, 'olay adları bulunur');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-abuse-'));
  let log = '';
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: dir, RENDER: '1', ADMIN_PIN: 'dogru-sifre', DATABASE_URL: '', GDRIVE_WEBHOOK_URL: '' } });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => (log += d));
  try {
    for (let i = 0; i < 100 && !(await fetch(`${URL}/api/health`).catch(() => null))?.ok; i += 1) await wait(100);

    for (const space of ['/', '/k/BIREYSEL']) {
      await Promise.all(events.map(async (event) => {
        for (const payload of BAD) {
          const socket = io(URL + space, { transports: ['websocket'], reconnection: false, forceNew: true });
          await new Promise((resolve) => socket.on('connect', resolve).on('connect_error', resolve));
          socket.emit(event, payload, () => {});
          socket.emit(event, payload);
          socket.emit(event);
          await wait(10);
          socket.close();
        }
      }));
    }
    await wait(300);
    assert.strictEqual(child.exitCode, null, `sunucu kapandı: ${log.slice(0, 800)}`);
    assert.ok(!log.includes('[HATA]'), `yakalanmayan hata: ${log.slice(0, 800)}`);
    console.log(`✅ 1. ${events.length} olayın her birine ${BAD.length} bozuk istek: site ayakta, yakalanmayan hata yok.`);

    const from = (ip, forged) => ({ 'cf-connecting-ip': ip, ...(forged && { 'x-forwarded-for': forged }) });
    const login = async (pin, headers) => (await post('/api/admin/login', { pin }, headers)).status;
    assert.strictEqual(await login('dogru-sifre', from('10.0.0.1')), 200);
    for (let i = 0; i < 8; i += 1) assert.strictEqual(await login('yanlis', from('10.0.0.2', `1.1.1.${i}`)), 401);
    assert.strictEqual(await login('yanlis', from('10.0.0.2', '9.9.9.9')), 429, 'uydurma adres sınırı sıfırlamaz');
    for (let i = 0; i < 30; i += 1) await login('yanlis', from(`10.0.1.${i}`));
    assert.strictEqual(await login('dogru-sifre', from('10.0.0.3')), 429, 'toplam sınır yeni gelenleri bekletir');
    assert.strictEqual(await login('dogru-sifre', from('10.0.0.1')), 200, 'daha önce giren antrenör dışarıda kalmaz');
    console.log('✅ 2. Şifre denemeleri: adres uydurulamaz, yabancı denemeler antrenörü kilitlemez.');

    assert.strictEqual((await post('/api/system/public-url', { url: 'https://sahte.example' }, from('10.0.0.9'))).status, 403);
    const page = await fetch(`${URL}/js/app.js`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.strictEqual(page.headers.get('content-encoding'), 'gzip');
    assert.strictEqual(page.headers.get('x-powered-by'), null);
    console.log('✅ 3. Site adresi dışarıdan değiştirilemez; sayfalar sıkıştırılmış gider.');

    const limiter = createAttemptLimiter({ windowMs: 60000, maxPerClient: 3, maxTotal: 5 });
    limiter.succeed('a');
    for (let i = 0; i < 3; i += 1) limiter.fail('a');
    assert.ok(limiter.blockedFor('a') > 0, 'tanınan cihaz da kendi sınırına takılır');
    console.log('✅ 4. Tanınan cihazın kendi deneme sınırı sürer.');
  } finally {
    child.kill('SIGKILL');
    await wait(200);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
