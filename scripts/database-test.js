/* ==========================================================================
   Kalıcı veritabanı testi: gerçek PostgreSQL, sahte Drive ve her açılışta boş disk.
   TEST_DATABASE_URL ister (boş bir deneme veritabanı; canlı adresi YAZMAYIN):
     TEST_DATABASE_URL=postgres://okzar:okzar@127.0.0.1:5432/okzar_test npm run test:database
   Her çalışma kendi şemasını açar ve sonunda siler.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { Client } = require('pg');

const REAL_URL = process.env.TEST_DATABASE_URL;
if (!REAL_URL) {
  console.log('⏭️  TEST_DATABASE_URL tanımlı değil, veritabanı testi atlandı.');
  process.exit(0);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-database-'));
const PROXY_PORT = 3930;
const HOUR = 60 * 60 * 1000;
const servers = new Set();
const sockets = [];
let runNo = 0;

async function until(label, fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await Promise.resolve().then(fn).catch(() => false);
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Zaman aşımı: ${label}`);
}

// ---- Veritabanının önündeki kapı: kapatılınca veritabanı ulaşılamaz olur ----
const gate = { open: true, bytes: 0, pipes: new Set() };
const target = new URL(REAL_URL);
const proxy = net.createServer((incoming) => {
  if (!gate.open) return incoming.destroy();
  const outgoing = net.connect(Number(target.port) || 5432, target.hostname);
  incoming.on('data', (chunk) => (gate.bytes += chunk.length));
  for (const [from, to] of [[incoming, outgoing], [outgoing, incoming]]) {
    gate.pipes.add(from);
    from.pipe(to);
    from.on('error', () => to.destroy());
    from.on('close', () => gate.pipes.delete(from) && to.destroy());
  }
});
function setGate(open) {
  gate.open = open;
  if (!open) for (const pipe of gate.pipes) pipe.destroy();
}

const db = new Client({ connectionString: REAL_URL });
const newSchema = async (name) => {
  await db.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
  await db.query(`CREATE SCHEMA ${name}`);
  const url = new URL(REAL_URL);
  url.hostname = '127.0.0.1';
  url.port = String(PROXY_PORT);
  url.searchParams.set('options', `-c search_path=${name}`);
  return { name, url: url.href };
};
const ids = async (schema, kind, club = 'DAMYO') =>
  (await db.query(`SELECT id FROM ${schema.name}.okzar_records WHERE club = $1 AND kind = $2 ORDER BY id`, [club, kind])).rows.map((r) => r.id);

// ---- Sunucular ------------------------------------------------------------
async function start({ files = {}, schema = null, fault = '', port = 3931, drive = true }) {
  runNo += 1;
  const seed = path.join(TMP, `seed${runNo}.json`);
  fs.writeFileSync(seed, JSON.stringify(files));
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, PORT: port, DATA_DIR: path.join(TMP, `disk${runNo}`), ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '',
    DRIVE_BACKUP_MIN_MS: '0', FAKE_DRIVE_PORT: port + 1, FAKE_DRIVE_SEED: seed, FAKE_DRIVE_FAULT: fault, GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/gizli/exec',
  };
  delete env.DATABASE_URL;
  if (schema) env.DATABASE_URL = schema.url;
  if (!drive) env.GDRIVE_WEBHOOK_URL = '';
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), path.join(__dirname, '..', 'server.js')], {
    env, stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  servers.add(child);
  const app = {
    base,
    drive: async (query = '') => (await fetch(`http://127.0.0.1:${port + 1}/${query}`)).json(),
    async call(method, url, { body, token, admin } = {}) {
      const resp = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(admin ? { 'x-admin-token': admin } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: resp.status, ...(await resp.json().catch(() => ({}))) };
    },
    health: () => app.call('GET', '/api/health'),
    /** Render'ın ani kapanışı: veda yazması yok */
    async kill(signal = 'SIGKILL') {
      const closed = new Promise((r) => child.once('exit', r));
      child.kill(signal);
      await closed;
      servers.delete(child);
    },
    async socket(club = '') {
      const socket = io(base + club, { transports: ['websocket'], forceNew: true, reconnection: false });
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return (event, payload) => new Promise((r) => socket.emit(event, payload, r));
    },
    login: async (pin, club = '') => (await app.call('POST', `${club}/api/admin/login`, { body: { pin } })).token,
    register: async (username, club = '') => (await app.call('POST', `${club}/api/profile/register`, { body: { username, password: 'okcu1234', name: `Sporcu ${username}`, rankTitle: '' } })).token,
    signIn: async (username, club = '') => (await app.call('POST', `${club}/api/profile/login`, { body: { username, password: 'okcu1234' } })).ok === true,
    names: async (admin, club = '') => (await app.call('GET', `${club}/api/admin/profiles`, { admin })).profiles.map((p) => p.username).sort(),
  };
  await until('sunucu açılışı', async () => {
    const health = await app.health();
    return fault ? health.database === 'ok' && health.uptime >= 1 : health.driveBootRestoreDone;
  });
  return app;
}
const saved = (app) => until('veritabanı yazması', async () => {
  const before = gate.bytes;
  await new Promise((r) => setTimeout(r, 500));
  return gate.bytes === before;
});
const driveHas = (app, username) => until(`Drive yedeğinde ${username}`, async () => {
  const { files } = await app.drive();
  const backup = Object.entries(files).find(([name, f]) => !name.includes('/') && f?.backupState?.profiles);
  return backup && Object.values(backup[1].backupState.profiles).some((p) => p.username === username) && files;
});

const card = { mode: 'training', disciplineId: 'recurve_indoor' };
const PIN = 'ilk-kulup-7';
const SOLO = '/k/BIREYSEL';
const COACH = { username: 'hoca', name: 'Hoca Deneme', password: 'hoca1234' };
const coachEnters = async (app) => (await app.call('POST', '/api/admin/login', { body: { username: COACH.username, pin: COACH.password } })).ok === true;

async function main() {
  await db.connect();
  await new Promise((r) => proxy.listen(PROXY_PORT, '127.0.0.1', r));
  const main1 = await newSchema('okzar_test_main');

  // ---- 1. Taşıma: bugünkü düzen (yalnızca Drive) -> boş veritabanı --------
  let app = await start({});
  let admin = await app.login('2026');
  admin = (await app.call('PUT', '/api/admin/settings', { admin, body: { newPin: PIN, sessionTitle: 'Kış Kupası' } })).token;
  const owner = (await app.call('POST', '/api/owner/setup', { body: { adminPin: PIN, password: 'site sahibi 1' } })).token;
  assert.strictEqual((await app.call('POST', '/api/owner/clubs', { token: owner, body: { code: 'KARTAL', name: 'Kartal', pin: '654321' } })).ok, true);
  await until('kulüp', async () => (await app.call('GET', '/k/KARTAL/api/health')).driveBootRestoreDone);
  await app.register('kartalli', '/k/KARTAL');
  const ayse = await app.register('ayse');
  await app.register('kulupsuz', SOLO);
  const coach = await app.call('POST', '/api/admin/coaches/me', { admin, body: COACH });
  assert.strictEqual(coach.ok, true, coach.error);
  let ask = await app.socket();
  const joined = await ask('athlete:join', { ...card, profileToken: ayse });
  assert.strictEqual((await ask('score:submitEnd', { arrows: ['X', '10', '9'] })).ok, true);
  await driveHas(app, 'ayse');
  await new Promise((r) => setTimeout(r, 2500)); // son Drive yazması
  let { files } = await app.drive();
  await app.kill();
  const oldAt = new Date(Date.now() - 50 * HOUR).toISOString();
  const month = oldAt.slice(0, 7);
  files[`Atis_Arsivi_${month}.json`] = { month, records: { 'eski-1': { id: 'eski-1', name: 'Eski Sporcu', nameKey: 'eski sporcu', mode: 'training', disciplineId: 'recurve_indoor', status: 'archived', arrowsShot: 3, totalScore: 27, ends: [{ endNumber: 1, arrows: ['9', '9', '9'], endTotal: 27, recordedAt: oldAt }], createdAt: oldAt, updatedAt: oldAt } } };

  app = await start({ files, schema: main1 });
  await until('arşiv kopyası', async () => (await ids(main1, 'shot_archive')).length === 1);
  await saved(app);
  assert.strictEqual((await app.health()).database, 'ok');
  assert.strictEqual((await ids(main1, 'profiles')).length, 1);
  assert.strictEqual((await ids(main1, 'profiles', 'KARTAL')).length, 1);
  assert.strictEqual((await ids(main1, 'profiles', 'BIREYSEL')).length, 1, 'kulüpsüz okçu kendi alanına taşınır');
  assert.strictEqual((await ids(main1, 'coaches')).length, 1);
  assert.deepStrictEqual(await ids(main1, 'athletes'), [joined.athlete.id]);
  assert.ok((await app.drive()).files[`Atis_Arsivi_${month}.json`].records['eski-1'], 'Drive arşivi yerinde kalır');
  console.log('✅ 1. Drive yedeği boş veritabanına kendiliğinden taşınır; Drive dosyaları yerinde kalır.');

  // ---- 2. Değişiklik yokken veritabanı uyuyabilir --------------------------
  const idle = gate.bytes;
  await new Promise((r) => setTimeout(r, 3000));
  assert.strictEqual(gate.bytes, idle, 'boşta sorgu gitmemeli');
  console.log('✅ 2. Değişiklik yokken veritabanına hiç sorgu gitmez.');

  // ---- 3. Ani kapanış + boş disk + Drive kapalı ----------------------------
  ask = await app.socket();
  assert.ok((await ask('athlete:join', { ...card, profileToken: ayse })).ok);
  assert.strictEqual((await ask('score:submitEnd', { arrows: ['X', 'X', 'X'] })).ok, true);
  await new Promise((r) => setTimeout(r, 700)); // Drive yazması 1,5 saniye sonra başlar
  await app.kill();
  app = await start({ schema: main1, fault: 'down' });
  assert.strictEqual((await app.health()).driveBootRestoreDone, false);
  admin = await app.login(PIN);
  assert.ok(admin, 'değiştirilen kulüp şifresi durur');
  assert.strictEqual(await app.login('2026'), undefined);
  assert.deepStrictEqual(await app.names(admin), ['ayse']);
  assert.strictEqual(await app.signIn('ayse'), true);
  assert.strictEqual(await app.signIn('kartalli', '/k/KARTAL'), true);
  await until('bireysel alan Drive olmadan açılır', () => app.signIn('kulupsuz', SOLO));
  assert.strictEqual(await coachEnters(app), true, 'antrenörün kendi hesabı durur');
  assert.strictEqual((await app.call('GET', '/api/config')).sessionTitle, 'Kış Kupası');
  let athlete = (await app.call('GET', `/api/athletes/${joined.athlete.id}`)).athlete;
  assert.deepStrictEqual([athlete.endsCompleted, athlete.totalScore], [2, 59]);
  const history = await app.call('GET', '/api/admin/history?days=all', { admin });
  assert.ok(history.records.some((r) => r.id === 'eski-1'), 'arşiv veritabanındaki kopyadan okunur');
  console.log('✅ 3. Ani kapanış, silinen disk ve kapalı Drive: profil, puan, şifre, kulüp ve arşiv yerinde.');

  // ---- 4. Silinen kayıt geri gelmez ---------------------------------------
  await app.kill();
  app = await start({ files, schema: main1 }); // `files` eski yedek: silineni hâlâ içeriyor
  admin = await app.login(PIN);
  await app.register('silinecek');
  const gone = (await app.call('GET', '/api/admin/profiles', { admin })).profiles.find((p) => p.username === 'silinecek');
  assert.strictEqual((await app.call('DELETE', `/api/admin/profiles/${gone.id}`, { admin })).ok, true);
  assert.strictEqual((await app.call('DELETE', '/api/admin/history/eski-1', { admin })).ok, true);
  await new Promise((r) => setTimeout(r, 2500));
  await saved(app);
  assert.strictEqual((await ids(main1, 'profiles')).includes(gone.id), false);
  assert.deepStrictEqual(await ids(main1, 'shot_archive'), []);
  ({ files } = await app.drive());
  await app.kill();
  app = await start({ files, schema: main1 });
  admin = await app.login(PIN);
  assert.deepStrictEqual(await app.names(admin), ['ayse']);
  console.log('✅ 4. Silinen profil ve atış kaydı veritabanından da silinir.');

  // ---- 5. Yayın geçişi: iki sunucu aynı veritabanında ----------------------
  const next = await start({ files, schema: main1, port: 3934 });
  await app.register('gecis'); // eski sunucuya kaydoldu
  ask = await app.socket();
  await ask('athlete:join', { ...card, profileToken: ayse });
  assert.strictEqual((await ask('score:submitEnd', { arrows: ['8', '8', '8'] })).ok, true);
  await saved(app);
  await app.kill();
  await next.register('yeni'); // yeni sunucunun ilk yazması eskisinin satırlarını alır
  await until('geçişteki kayıt', () => next.signIn('gecis'));
  await until('eski sunucuya girilen seri kaybolmaz', async () =>
    (await next.call('GET', `/api/athletes/${joined.athlete.id}`)).athlete?.endsCompleted === 3);
  await driveHas(next, 'yeni');
  await saved(next);
  assert.strictEqual((await ids(main1, 'profiles')).length, 3);
  console.log('✅ 5. Yayın geçişinde eski sunucuya girilen kayıt ve seri yenisine geçer.');

  // ---- 6. Veritabanı kesilir, uygulama Drive ile sürer ---------------------
  setGate(false);
  assert.ok(await next.register('kesintide'), 'kayıt almaya devam eder');
  assert.ok(await next.register('solo-kesintide', SOLO));
  await until('hata görünür', async () => (await next.health()).database === 'error');
  await driveHas(next, 'kesintide');
  await new Promise((r) => setTimeout(r, 3000));
  ({ files } = await next.drive());
  await next.kill();
  setGate(true);
  app = await start({ files, schema: main1 }); // veritabanı geri geldi ama Drive daha yeni
  admin = await app.login(PIN);
  assert.deepStrictEqual(await app.names(admin), ['ayse', 'gecis', 'kesintide', 'yeni']);
  assert.strictEqual(await app.signIn('solo-kesintide', SOLO), true);
  await saved(app);
  assert.strictEqual((await ids(main1, 'profiles')).length, 4);
  console.log('✅ 6. Veritabanı kesintisinde alınan kayıt Drive yedeğinden veritabanına geçer.');

  // ---- 7. Açılışta veritabanı yok, sonra geliyor ---------------------------
  await app.register('drive-disi');
  await saved(app);
  await app.kill(); // Drive yedeği bu kaydı içermiyor
  setGate(false);
  app = await start({ files, schema: main1 });
  await app.register('acilista');
  assert.strictEqual(await app.signIn('drive-disi'), false);
  setGate(true);
  await until('veritabanı bağlandı', async () => (await app.health()).database === 'ok', 30000);
  assert.strictEqual(await app.signIn('drive-disi'), true);
  assert.strictEqual(await app.signIn('acilista'), true);
  await saved(app);
  assert.strictEqual((await ids(main1, 'profiles')).length, 6);
  files = await driveHas(app, 'acilista');
  await new Promise((r) => setTimeout(r, 2500));
  ({ files } = await app.drive());
  console.log('✅ 7. Açılışta veritabanı yoksa Drive ile açılır, bağlanınca ikisi birleşir.');

  // ---- 8. Veritabanı boş bir yenisiyle değiştirilir ------------------------
  await app.kill();
  const main2 = await newSchema('okzar_test_other');
  app = await start({ files, schema: main2 });
  admin = await app.login(PIN);
  assert.strictEqual((await app.names(admin)).length, 6, 'boş veritabanı Drive yedeğini geçersiz saymaz');
  await saved(app);
  assert.strictEqual((await ids(main2, 'profiles')).length, 6);
  assert.strictEqual((await ids(main2, 'profiles', 'BIREYSEL')).length, 2);
  assert.strictEqual(await coachEnters(app), true);
  console.log('✅ 8. Yeni ve boş veritabanı bağlanınca kayıtlar Drive yedeğinden dolar.');

  // ---- 9. Eski Apps Script kulüp açmayı engellemez --------------------------
  await app.drive('?fault=no_clubs');
  const applied = await app.call('POST', '/api/coach/apply', { body: { code: 'SAHIN', name: 'Şahin', coachName: 'Şahin Hoca', contact: '0500 000 00 00', password: 'sahin1234' } });
  assert.deepStrictEqual([applied.ok, applied.opened], [true, true], applied.error);
  await app.register('sahinli', '/k/SAHIN');
  await saved(app);
  await app.kill();
  app = await start({ files, schema: main2, fault: 'no_clubs' });
  await until('yeni kulüp veritabanından döner', () => app.signIn('sahinli', '/k/SAHIN'));
  await until('kulüp hazır', async () => (await app.call('GET', '/k/SAHIN/api/health')).driveBootRestoreDone);
  console.log('✅ 9. Apps Script eskiyse de kulüp açılır ve veritabanından geri gelir.');

  // ---- 10. Normal kapanış ----------------------------------------------------
  await app.register('kapanista');
  await app.kill('SIGTERM');
  assert.strictEqual((await ids(main2, 'profiles')).length, 7);
  console.log('✅ 10. Normal kapanışta bekleyen kayıt veritabanına yazılır.');

  // ---- 11. Hesap silme: emir önce veritabanına yazılır, hiçbir kopya geri getiremez ----
  app = await start({ schema: main2, drive: false });
  const vazgecen = await app.register('hesapsil');
  const yarida = await app.register('yarida');
  const idOf = async (token) => (await app.call('GET', '/api/profile/me', { token })).profile.id;
  const erasedId = await idOf(vazgecen);
  const halfId = await idOf(yarida);
  const erase = () => app.call('POST', '/api/profile/delete', { token: vazgecen, body: { password: 'okcu1234' } });
  ask = await app.socket();
  const shot = await ask('athlete:join', { ...card, profileToken: vazgecen });
  assert.strictEqual((await ask('score:submitEnd', { arrows: ['9', '9', '9'] })).ok, true);
  await saved(app);
  for (const [id, profileId] of [['eski-silinen', erasedId], ['eski-kalan', halfId]]) {
    await db.query(`INSERT INTO ${main2.name}.okzar_records (club, kind, id, data, writer) VALUES ('DAMYO', 'shot_archive', $1, $2, 'test')`, [id, { id, profileId }]);
  }
  setGate(false);
  assert.strictEqual((await erase()).status, 503, 'emir yazılamıyorsa hesap silinmez');
  assert.strictEqual(await app.signIn('hesapsil'), true);
  setGate(true);
  const done = await erase();
  assert.strictEqual(done.ok, true, done.error);
  await until('arşiv temizliği', async () => !(await ids(main2, 'shot_archive')).includes('eski-silinen'));
  await saved(app);
  assert.deepStrictEqual(await ids(main2, 'erasures'), [erasedId]);
  assert.strictEqual((await ids(main2, 'profiles')).includes(erasedId), false);
  assert.ok((await ids(main2, 'shot_archive')).includes('eski-kalan'), 'başkasının arşivi kalır');
  assert.strictEqual((await ids(main2, 'history')).includes(shot.athlete.id), false);
  await app.kill();
  // Emir yazıldıktan hemen sonra kapanan sunucu: silme açılışta tamamlanır
  await db.query(`INSERT INTO ${main2.name}.okzar_records (club, kind, id, data, writer) VALUES ('DAMYO', 'erasures', $1, $2, 'test')`, [halfId, { at: new Date().toISOString(), cards: [], doneAt: null }]);
  app = await start({ schema: main2, drive: false });
  assert.strictEqual(await app.signIn('hesapsil'), false);
  assert.strictEqual(await app.signIn('yarida'), false);
  assert.strictEqual(await app.signIn('ayse'), true);
  await until('yarım kalan silme', async () => !(await ids(main2, 'shot_archive')).includes('eski-kalan'));
  await saved(app);
  assert.strictEqual((await ids(main2, 'profiles')).includes(halfId), false);
  console.log('✅ 11. Silinen hesap veritabanından ve arşiv kopyasından çıkar; yarım kalan silme açılışta tamamlanır.');
}

main()
  .then(() => console.log('\n🎉 Veritabanı testleri geçti.'))
  .catch((err) => {
    console.error('❌', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const s of sockets) s.disconnect();
    for (const child of servers) child.kill('SIGKILL');
    for (const name of ['okzar_test_main', 'okzar_test_other']) await db.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`).catch(() => {});
    await db.end().catch(() => {});
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
