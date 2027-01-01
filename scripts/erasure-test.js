/* ==========================================================================
   Hesap silme testi: silinen sporcunun adı ve verisi sunucudan, Drive yedeğinden,
   arşivden ve eski kopyalardan çıkar; hiçbir yedek hesabı geri getiremez.
   Kendi sunucusunu ve gerçek Apps Script'i çalıştıran sahte Drive'ı kullanır.
   ========================================================================== */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3976;
const DRIVE_PORT = 3977;
const BASE = `http://localhost:${PORT}`;
const PIN = '4711';
const PASSWORD = 'gizli-sifre';
const HOUR = 60 * 60 * 1000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-erasure-'));
const clock = path.join(tmp, 'clock');
const seed = path.join(tmp, 'seed.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const clone = (value) => JSON.parse(JSON.stringify(value));

const ADA = 'aaaaaaaa-0000-4000-8000-000000000001';
const BORA = 'bbbbbbbb-0000-4000-8000-000000000002';
const NAME = 'Ada Silinecek';
const BACKUP = 'okzar_latest_backup.json';

let server = null;
let boots = 0;

async function until(check, message, ms = 20000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, message);
    await wait(100);
  }
}

/** Her açılış Render'daki gibi boş diskle başlar. */
async function boot(files) {
  fs.writeFileSync(seed, JSON.stringify(files));
  boots += 1;
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), '-r', path.join(__dirname, 'test-support', 'shift-clock.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT, DATA_DIR: path.join(tmp, `disk${boots}`), CLOCK_FILE: clock, ADMIN_PIN: PIN, ATHLETE_APPROVAL: 'off', JOIN_CODE: '',
      GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec', FAKE_DRIVE_PORT: DRIVE_PORT, FAKE_DRIVE_FAULT: '', FAKE_DRIVE_SEED: seed,
    },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until(async () => (await fetch(`${BASE}/api/health`).then((r) => r.json(), () => null))?.driveBootRestoreDone, 'Sunucu açılmadı');
}
const stop = () =>
  new Promise((resolve) => {
    server.once('exit', resolve);
    server.kill('SIGKILL');
  });
const drive = async (query = '') => (await fetch(`http://localhost:${DRIVE_PORT}/${query}`)).json();

async function call(method, url, { body, token, admin } = {}) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(admin ? { 'x-admin-token': admin } : {}) };
  const resp = await fetch(BASE + url, { method, headers, body: body && JSON.stringify(body) });
  const text = await resp.text();
  return { status: resp.status, ...(text.startsWith('{') ? JSON.parse(text) : { text }) };
}
const login = (username) => call('POST', '/api/profile/login', { body: { username, password: PASSWORD } });
const erase = (token, password = PASSWORD) => call('POST', '/api/profile/delete', { token, body: { password } });

function card(id, name, profileId, hours) {
  const at = ago(hours);
  return { id, name, profileId, rankTitle: '', mode: 'competition', disciplineId: 'recurve_indoor', trainingTargetEnds: 0, createdAt: at, updatedAt: at, ends: [{ arrows: ['X', '10', '9'], recordedAt: at, editedAt: null, endTotal: 29 }] };
}

function profile(id, username, name, cards) {
  const salt = '00'.repeat(16);
  const sessions = Object.fromEntries(cards.map((c) => [c.id, { id: c.id, mode: c.mode, disciplineId: c.disciplineId, createdAt: c.createdAt, updatedAt: c.updatedAt, totalScore: 29, arrowsShot: 3, bestEndScore: 29, hits: {}, run: null, pulse: { s1: { endNumber: 1, endTotal: 29, shots: [99, 101, 103] } } }]));
  return { id, username, name, createdAt: ago(900), updatedAt: ago(1), passwordSalt: salt, passwordHash: crypto.scryptSync(PASSWORD, salt, 32).toString('hex'), tokenKey: 'ab'.repeat(24), sessions };
}

/** Ada'nın izinin bulunabildiği her kayıt türü */
function fullBackup() {
  const live = card('card-ada', NAME, ADA, 1);
  const rival = card('card-bora', 'Bora Kalan', BORA, 1);
  const old = card('old-ada', NAME, ADA, 50);
  const match = { id: 'm1', round: 2, slot: 0, targets: [1, 2], a: { athleteId: 'card-ada', name: NAME, seed: 1 }, b: { athleteId: 'card-bora', name: 'Bora Kalan', seed: 2 }, sets: [], shootOffs: [], winner: null, decidedBy: null };
  const table = (id, extra) => ({ id, disciplineId: 'recurve_indoor', title: 'Final', size: 2, setSystem: true, matches: [clone(match)], createdAt: ago(1), updatedAt: ago(1), ...extra });
  return {
    version: 2,
    settings: { sessionTitle: 'Deneme' },
    athletes: { 'card-ada': live, 'card-bora': rival },
    history: { 'card-ada': { ...live, status: 'active' }, 'card-bora': { ...rival, status: 'active' } },
    archives: [{ id: 'arch', title: 'Eski', archivedAt: ago(2), athletes: { 'card-ada': live } }],
    profiles: { [ADA]: profile(ADA, 'ada', NAME, [live, old]), [BORA]: profile(BORA, 'bora', 'Bora Kalan', [rival]) },
    brackets: { br: table('br') },
    duels: { du: table('du', { selfJudged: true }) },
    ghostDuels: { gh: table('gh', { ghost: { kind: 'belt', profileId: ADA, arrows: ['X'], total: 10, xs: 1 } }) },
    penalties: { pe: { id: 'pe', athleteId: 'card-ada', profileId: ADA, name: NAME, points: 5, reason: 'Geç kaldı', status: 'active', payments: {}, createdAt: ago(1), updatedAt: ago(1) } },
    honors: {
      belts: { recurve_indoor: { profileId: ADA, wonAt: ago(30), defences: 2, past: [{ profileId: BORA, wonAt: ago(60), lostAt: ago(30) }], updatedAt: ago(30) } },
      duels: { hd: { at: ago(30), disciplineId: 'recurve_indoor', winner: BORA, loser: ADA } },
      awards: {},
    },
    announcements: {
      all: { id: 'all', title: 'Herkese', text: 'Merhaba', createdAt: ago(3), expiresAt: ago(-50), targets: null, seen: { [`p:${ADA}`]: { name: NAME, at: ago(2) } } },
      her: { id: 'her', title: 'Sana özel', text: 'Özel not', createdAt: ago(3), expiresAt: ago(-50), targets: [{ key: `p:${ADA}`, name: NAME }], seen: {} },
    },
    attendance: { '2026-12-30': { day: '2026-12-30', openedAt: ago(40), updatedAt: ago(40), marks: { [ADA]: { status: 'came', at: ago(40) }, [BORA]: { status: 'came', at: ago(40) } } } },
    reports: {
      about: { id: 'about', status: 'open', target: `p:${ADA}`, name: NAME, kind: 'name', photoId: null, reporters: [{ key: `p:${BORA}`, name: 'Bora Kalan', note: '', at: ago(3) }], createdAt: ago(3), updatedAt: ago(3) },
      by: { id: 'by', status: 'open', target: `p:${BORA}`, name: 'Bora Kalan', kind: 'behavior', photoId: null, reporters: [{ key: `p:${ADA}`, name: NAME, note: 'rahatsız etti', at: ago(3) }], createdAt: ago(3), updatedAt: ago(3) },
    },
    blocks: { [`p:${BORA}>p:${ADA}`]: { from: `p:${BORA}`, to: `p:${ADA}`, name: NAME, removed: false, updatedAt: ago(3) } },
    pushDevices: { telefon: { key: `p:${ADA}`, lang: 'tr', at: ago(3) } },
    activity: [{ id: 'ac', at: ago(3), by: 'coach', action: 'Ceza verdi', subject: NAME }],
  };
}

function driveFiles() {
  const state = fullBackup();
  const old = { ...card('old-ada', NAME, ADA, 50), status: 'archived', arrowsShot: 3 };
  const oldBora = { ...card('old-bora', 'Bora Kalan', BORA, 50), status: 'archived', arrowsShot: 3 };
  const month = new Date(old.createdAt).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
  const records = { 'old-ada': old, 'old-bora': oldBora };
  return {
    [BACKUP]: { syncedAt: ago(1), backupState: state },
    [`Atis_Arsivi_${month}.json`]: { archiveVersion: 1, month, records },
    'Arsiv_2026-12-27_00-34.json': { rows: [{ name: NAME }], backupState: clone(state) },
    'Kurulum_oncesi_atislar.json': { month, records: clone(records) },
  };
}

/** İşaretteki rastgele numaralar dışında Ada'dan hiçbir iz kalmamalı */
function assertNoTrace(files, where) {
  for (const [name, content] of Object.entries(files)) {
    const text = JSON.stringify(content, (key, value) => (key === 'erasures' ? undefined : value));
    assert.ok(!text.includes(NAME), `${where}: ${name} içinde ad kaldı`);
    assert.ok(!text.includes(ADA), `${where}: ${name} içinde profil kimliği kaldı`);
    assert.ok(!text.includes('Geç kaldı') && !text.includes('Özel not'), `${where}: ${name} içinde kişisel kayıt kaldı`);
  }
}
const hasTrace = (files) => {
  try {
    assertNoTrace(files, '');
    return false;
  } catch {
    return true;
  }
};

async function main() {
  await boot(driveFiles());
  const { clubs } = await call('POST', '/api/athlete/find-club', { body: { username: 'ada', password: PASSWORD } });
  const { token } = clubs[0];
  const bora = (await login('bora')).token;
  for (const page of ['/gizlilik', '/kvkk', '/acik-riza', '/hesap-sil']) assert.match((await call('GET', page)).text || '', /OKZAR/, `${page} girişsiz açılmalı`);

  assert.strictEqual((await erase('')).status, 401);
  assert.strictEqual((await erase(token, 'yanlis')).status, 403);
  assert.strictEqual((await login('ada')).status, 200, 'yanlış şifre hesabı silmemeli');
  console.log('✅ 1. Yasal sayfalar girişsiz açık; silme giriş ve şifre ister');

  await drive('?fault=down');
  const refused = await erase(token);
  assert.strictEqual(refused.status, 503, 'Drive yokken silindi denmemeli');
  assert.strictEqual((await login('ada')).status, 200, 'silinemeyen hesap durmalı');
  await drive('?fault=');
  console.log('✅ 2. Yedeğe yazılamıyorsa hesap silinmez ve bu söylenir');

  const removed = [];
  const screen = io(BASE, { transports: ['websocket'] });
  screen.on('athlete:removed', (e) => removed.push(e));
  await new Promise((r) => screen.on('connect', r));
  const done = await erase(`${token}`);
  assert.strictEqual(done.status, 200, done.error);
  const admin = (await call('POST', '/api/admin/login', { body: { pin: PIN } })).token;
  assert.strictEqual((await login('ada')).status, 401);
  assert.strictEqual((await call('GET', '/api/profile/me', { token })).status, 401, 'eski giriş düşmeli');
  assert.strictEqual((await call('GET', '/api/profile/me', { token: bora })).status, 200);
  await until(() => removed.some((e) => e.athleteId === 'card-ada' && e.reason === 'account_deleted'), 'açık ekrana haber gitmedi');
  screen.close();
  const views = {};
  for (const url of ['/api/leaderboards', '/api/honors', '/api/brackets', '/api/admin/overview', '/api/admin/profiles', '/api/admin/history?days=all', '/api/admin/analytics?days=all', '/api/admin/penalties']) {
    views[url] = await call('GET', url, { admin });
  }
  assertNoTrace(views, 'Sunucu');
  assert.ok(JSON.stringify(views).includes('Bora Kalan'), 'diğer sporcu durmalı');
  console.log('✅ 3. Hesap silinince ekranlarda ve raporlarda iz kalmaz, diğer sporcular durur');

  await until(async () => !hasTrace((await drive()).files), 'Drive temizlenmedi').catch(async () => assertNoTrace((await drive()).files, 'Drive'));
  const after = await drive();
  assertNoTrace({ tabs: after.tabs || {} }, 'E-tablo');
  const state = after.files[BACKUP].backupState;
  assert.ok(state.erasures[ADA]);
  assert.deepStrictEqual([Object.keys(state.reports), Object.keys(state.blocks)], [['by'], []], 'hakkındaki şikâyet ve engel silinmeli');
  assert.strictEqual(state.brackets.br.matches[0].a.name, 'Silinen sporcu');
  assert.deepStrictEqual([state.honors.duels.hd.winner, state.honors.duels.hd.loser], [BORA, 'silindi'], 'rakibin galibiyeti durmalı');
  assert.strictEqual(state.honors.belts.recurve_indoor.profileId, null, 'kemer boşa çıkmalı');
  const archive = Object.entries(after.files).find(([name]) => name.startsWith('Atis_Arsivi_'))[1];
  assert.deepStrictEqual(Object.keys(archive.records), ['old-bora']);
  assert.ok(after.files['Arsiv_2026-12-27_00-34.json'].backupState.profiles[BORA]);
  assert.deepStrictEqual(Object.keys(after.files['Kurulum_oncesi_atislar.json'].records), ['old-bora']);
  console.log('✅ 4. Güncel yedek, atış arşivi, e-tablo ve eski kopyalar temizlenir');

  // Eski tam yedek elle geri yüklenirse
  const old = await call('POST', '/api/admin/import/json', { admin, body: { backupState: fullBackup() } });
  assert.strictEqual(old.status, 200, old.error);
  assert.strictEqual((await login('ada')).status, 401, 'eski yedek hesabı geri getirdi');
  assertNoTrace(await call('GET', '/api/admin/overview', { admin }), 'İçe aktarma');
  await stop();

  await boot(after.files);
  assert.deepStrictEqual([(await login('ada')).status, (await login('bora')).status], [401, 200]);
  await stop();
  console.log('✅ 5. Yeniden başlatma ve eski yedeği geri yükleme hesabı geri getirmez');

  // Sunucu, emir Drive'a yazıldıktan hemen sonra kapanırsa kalan iş açılışta tamamlanır
  const interrupted = driveFiles();
  interrupted[BACKUP].backupState.erasures = { [ADA]: { at: ago(0), cards: ['card-ada', 'old-ada'], doneAt: null } };
  fs.writeFileSync(clock, String(11 * 60 * 1000));
  await boot(interrupted);
  assert.strictEqual((await login('ada')).status, 401);
  await until(async () => !hasTrace((await drive()).files), 'yarım kalan silme tamamlanmadı');
  const half = (await drive()).files;
  await stop();
  await boot(half);
  await until(async () => (await drive()).files[BACKUP].backupState.erasures[ADA].doneAt, 'iş bitti işareti konmadı');
  await stop();
  console.log('✅ 6. Yarım kalan silme yeniden başlayınca tamamlanır');

  // Kulübe katılan bireysel okçu iki yerde kayıtlıdır; hangisinden silerse silsin ikisi birlikte gider
  const SOLO = '/k/BIREYSEL';
  const signIn = (base) => call('POST', `${base}/api/profile/login`, { body: { username: 'cem', password: PASSWORD } });
  for (const from of [SOLO, '']) {
    await boot(driveFiles());
    const made = await call('POST', `${SOLO}/api/profile/register`, { body: { username: 'cem', password: PASSWORD, name: 'Cem Bireysel' } });
    await call('POST', `${SOLO}/api/profile/register`, { body: { username: 'derya', password: PASSWORD, name: 'Derya Kalan' } });
    const { id } = made.profile;
    const phone = io(BASE + SOLO, { transports: ['websocket'] });
    const ask = (event, payload) => new Promise((r) => phone.emit(event, payload, r));
    const { athlete } = await ask('athlete:join', { mode: 'training', disciplineId: 'recurve_indoor', profileToken: made.token });
    assert.strictEqual((await ask('score:submitEnd', { athleteId: athlete.id, arrows: ['X', '9', '9'], profileToken: made.token })).ok, true);
    assert.strictEqual((await call('POST', '/api/athlete/join-club', { token: made.token, body: { code: 'DAMYO' } })).joinedClub?.status, 'member');
    const saved = async () => (await drive()).files[BACKUP].backupState;
    await until(async () => (await saved()).profiles[id] && (await saved()).site.solo?.athletes[athlete.id], 'iki kayıt da yedeğe gitmeli');
    const copy = (await drive()).files;
    await stop();

    await boot({ ...copy, 'Eski_yedek.json': { rows: [], backupState: copy[BACKUP].backupState } });
    const session = (await signIn(from)).token;
    const remove = () => call('POST', `${from}/api/profile/delete`, { token: session, body: { password: PASSWORD } });
    await drive('?fault=down');
    assert.strictEqual((await remove()).status, 503);
    assert.deepStrictEqual([(await signIn(SOLO)).status, (await signIn('')).status], [200, 200], 'silinemeyen hesap iki yerde de durmalı');
    await drive('?fault=');
    assert.strictEqual((await remove()).status, 200);
    assert.deepStrictEqual([(await signIn(SOLO)).status, (await signIn('')).status], [401, 401], 'hesap iki yerden de silinmeli');
    const text = async () => JSON.stringify((await drive()).files);
    await until(async () => !(await text()).includes('Cem Bireysel'), "bireysel kayıt Drive'da kaldı");
    assert.ok((await text()).includes('Derya Kalan'), 'diğer bireysel okçu durmalı');
    phone.close();
    const clean = (await drive()).files;
    await stop();
    await boot({ ...clean, [BACKUP]: { ...clean[BACKUP], backupState: { ...clean[BACKUP].backupState, site: { ...copy[BACKUP].backupState.site, solo: { ...copy[BACKUP].backupState.site.solo, erasures: clean[BACKUP].backupState.site.solo.erasures } } } } });
    assert.deepStrictEqual([(await signIn(SOLO)).status, (await signIn('')).status], [401, 401], 'yeniden başlayınca dönmemeli');
    await stop();
  }
  console.log('✅ 7. Bireysel hesap ve kulüpteki kopyası birlikte silinir');
}

main()
  .then(() => console.log('\nHesap silme testi başarılı.'))
  .catch((err) => {
    console.error('❌', err);
    process.exitCode = 1;
  })
  .finally(() => {
    server?.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
    setTimeout(() => process.exit(), 200);
  });
