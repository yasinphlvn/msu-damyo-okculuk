/* ==========================================================================
   Malzeme bakımı testi: süre ve ok sınırları, hatırlatmalar, kayıt ve antrenör.
   Sunucu bölümü kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const G = require('../public/js/gear-rules');
const R = require('../public/js/training-rules');

const PORT = 3979;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-gear-'));
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-30T10:00:00Z');
const ago = (n) => R.dayOf(NOW - n * DAY);
const shot = (type, n, arrows) => ({ disciplineId: `${type}_indoor`, days: { [ago(n)]: arrows } });
const states = (type, care, sessions = [], diary = {}) =>
  Object.fromEntries(G.assess({ type, care, sessions, diary, now: NOW }).map((i) => [i.id, i.state]));

function testRules() {
  assert.deepStrictEqual(states('recurve'), { check: 'today', string: 'unknown', wax: 'unknown' });
  assert.deepStrictEqual(Object.keys(states('compound')), ['check', 'string', 'wax', 'service']);
  assert.strictEqual(states('recurve', { check: ago(0) }).check, 'ok');
  assert.strictEqual(states('recurve', { check: ago(1) }).check, 'today', 'kontrol her gün yenilenir');

  // Süre sınırı
  const string = (type, n, sessions, diary) => states(type, { string: ago(n) }, sessions, diary).string;
  assert.deepStrictEqual([699, 700, 729, 730].map((n) => string('recurve', n)), ['ok', 'soon', 'soon', 'due']);
  assert.deepStrictEqual([334, 335, 365].map((n) => states('compound', { service: ago(n) }).service), ['ok', 'soon', 'due']);

  // Ok sınırı yalnızca makaralıda
  const arrows = (type, n) => string(type, 100, [shot(type, 50, n)]);
  assert.deepStrictEqual([1799, 1800, 1999, 2000].map((n) => arrows('compound', n)), ['ok', 'soon', 'soon', 'due']);
  assert.strictEqual(arrows('recurve', 9000), 'ok');
  assert.strictEqual(string('compound', 100, [shot('recurve', 50, 5000)]), 'ok', 'diğer yayın okları sayılmaz');
  assert.strictEqual(string('compound', 100, [shot('compound', 101, 5000)]), 'ok', 'değişimden önceki oklar sayılmaz');
  assert.strictEqual(string('compound', 100, [], { [ago(3)]: { extra: 1500, pressure: 500 } }), 'due', 'elle eklenen oklar da sayılır');

  // Mum: iki hafta geçmiş ve son iki haftada atılmış olmalı
  const wax = (n, sessions) => states('recurve', { wax: ago(n) }, sessions).wax;
  assert.strictEqual(wax(13, [shot('recurve', 1, 60)]), 'ok');
  assert.strictEqual(wax(14, [shot('recurve', 1, 60)]), 'due');
  assert.strictEqual(wax(60, [shot('recurve', 20, 60)]), 'ok', 'ara veren sporcuya hatırlatılmaz');

  const flags = (care, sessions = []) => G.coachFlags({ care, sessions, now: NOW });
  assert.deepStrictEqual(flags(undefined), []);
  assert.deepStrictEqual(flags({ recurve: { wax: ago(20) } }, [shot('recurve', 1, 60)]), [], 'mum antrenöre gitmez');
  assert.deepStrictEqual(flags({ compound: { string: ago(800), service: ago(400) } }), ['Kiriş ve kabloların değişim zamanı geldi', 'Yayın yıllık servis zamanı geldi']);
}

function testDiary() {
  const diary = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [ago(i), { extra: 10, shoulder: 1 }]));
  diary[ago(200)] = { shoulder: 2 };
  const kept = R.trimDiary(diary);
  assert.ok(Object.keys(kept).length > 730 && Object.keys(kept).length <= 760);
  assert.strictEqual(Object.values(kept).filter((e) => e.shoulder !== undefined).length, 90, 'omuz kaydı 90 günden uzun kalmaz');
  assert.ok(!(ago(200) in kept));
  assert.deepStrictEqual(kept[ago(500)], { extra: 10 });
}

async function testServer() {
  const server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    for (let i = 0; i < 150; i += 1) {
      if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const call = async (method, url, body, headers = {}) => {
      const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
      return { status: resp.status, ...(await resp.json()) };
    };
    const { token, profile, training } = await call('POST', '/api/profile/register', { username: 'bakimci', password: 'parola1', name: 'Bakım Test' });
    assert.deepStrictEqual(training.care, {});
    const auth = { Authorization: `Bearer ${token}` };
    const save = (type, item, date) => call('PUT', `/api/profile/care/${type}`, { item, date }, auth);
    const day = (n) => R.dayOf(Date.now() - n * DAY);

    assert.deepStrictEqual((await save('recurve', 'wax', day(0))).training.care, { recurve: { wax: day(0) } });
    assert.deepStrictEqual((await save('compound', 'string', day(740))).training.care.compound, { string: day(740) });
    assert.deepStrictEqual((await save('recurve', 'wax', '')).training.care.recurve, {}, 'boş tarih kaydı siler');
    assert.strictEqual((await save('recurve', 'service', day(0))).status, 404, 'klasikte servis süresi yok');
    assert.strictEqual((await save('__proto__', 'string', day(0))).status, 404);
    assert.strictEqual((await save('recurve', 'constructor', day(0))).status, 404);
    for (const bad of [day(-1), day(4000), '2026-02-30', 'dün']) assert.strictEqual((await save('recurve', 'string', bad)).status, 400, bad);
    assert.strictEqual((await call('PUT', '/api/profile/care/recurve', { item: 'wax', date: day(0) })).status, 401);

    // Yay kartını kaydetmek bakım kaydını bozmaz
    await call('PUT', '/api/profile/bows/compound', { values: { restSide: 12 } }, auth);
    assert.deepStrictEqual((await call('GET', '/api/profile/me', null, auth)).training.care.compound, { string: day(740) });

    const admin = { 'x-admin-token': (await call('POST', '/api/admin/login', { pin: '2026' })).token };
    assert.deepStrictEqual((await call('GET', '/api/admin/profiles', null, admin)).profiles[0].flags, ['Kiriş ve kabloların değişim zamanı geldi']);
    assert.deepStrictEqual((await call('GET', `/api/admin/profiles/${profile.id}/training`, null, admin)).athlete.care.compound, { string: day(740) });
  } finally {
    server.kill();
  }
}

(async () => {
  testRules();
  testDiary();
  await testServer();
  console.log('Malzeme bakımı testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
