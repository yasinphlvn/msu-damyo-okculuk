/* ==========================================================================
   Kulüp ayrımı testi: kendi sunucusunu geçici klasörde, gerçek Apps Script'i
   çalıştıran sahte bir Drive ile başlatır. Kulüplerin birbirini görmediğini,
   her açılışta silinen diskten sonra ikisinin de Drive'dan döndüğünü dener.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3984;
const DRIVE_PORT = 3985;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-clubs-'));
const B = '/k/KARTAL';
const FIRST_PIN = 'ilk-kulup-7';
const OWNER_PASSWORD = 'site sahibi 1';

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
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(admin ? { 'x-admin-token': admin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json().catch(() => ({}))) };
}

const drive = async (query = '') => (await fetch(`http://127.0.0.1:${DRIVE_PORT}/${query}`)).json();

/** Render gibi: disk boş açılır, Drive dosyaları önceki sahte Drive'dan kalır. */
async function start(files) {
  diskNo += 1;
  const seed = path.join(TMP, `seed${diskNo}.json`);
  fs.writeFileSync(seed, JSON.stringify(files || {}));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT, DATA_DIR: path.join(TMP, `disk${diskNo}`), ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '',
      FAKE_DRIVE_PORT: DRIVE_PORT, FAKE_DRIVE_SEED: seed, GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/gizli/exec',
    },
    stdio: process.env.DEBUG ? 'inherit' : ['ignore', 'ignore', 'inherit'],
  });
  await until('sunucu açılışı', async () => (await call('GET', '/api/health')).driveBootRestoreDone);
}

async function restart() {
  for (const s of sockets.splice(0)) s.disconnect();
  const { files } = await drive();
  const closed = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await closed;
  await start(files);
}

async function connect(club = '') {
  const socket = io(BASE + club, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}
const ask = (socket, event, payload) => new Promise((r) => socket.emit(event, payload, r));
const login = async (club, pin) => (await call('POST', `${club}/api/admin/login`, { body: { pin } })).token;
const names = (boards) => Object.values(boards.boards).flatMap((mode) => Object.values(mode).flat()).map((r) => r.name).sort();

const ath = (username, name) => ({ username, password: 'okcu1234', name, rankTitle: '' });
const card = { mode: 'training', disciplineId: 'recurve_indoor' };

async function main() {
  await start();

  // ---- 1. Site sahibi kurulumu --------------------------------------------
  assert.strictEqual((await call('GET', '/api/owner/status')).hasOwner, false);
  assert.strictEqual((await call('GET', '/api/owner/clubs')).status, 401);
  const setup = (adminPin, password = OWNER_PASSWORD) => call('POST', '/api/owner/setup', { body: { adminPin, password } });
  assert.strictEqual((await setup('2026')).status, 409, 'herkesin bildiği PIN ile site sahibi olunamaz');
  let adminA = await login('', '2026');
  adminA = (await call('PUT', '/api/admin/settings', { admin: adminA, body: { newPin: FIRST_PIN } })).token;
  assert.strictEqual((await setup('yanlis')).status, 401);
  assert.strictEqual((await setup(FIRST_PIN, 'kisa')).status, 400);
  assert.strictEqual((await setup(FIRST_PIN)).ok, true);
  assert.strictEqual((await setup(FIRST_PIN, 'baska bir sifre')).status, 409, 'şifre ikinci kez kurulamaz');
  assert.strictEqual((await call('POST', '/api/owner/login', { body: { password: 'yanlis' } })).status, 401);
  let owner = (await call('POST', '/api/owner/login', { body: { password: OWNER_PASSWORD } })).token;
  assert.ok(owner);
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: adminA })).status, 401, 'yönetici oturumu site sahibi sayılmaz');
  console.log('✅ 1. Site sahibi şifresi yalnızca bir kez, değiştirilmiş PIN ile kurulur.');

  // ---- 2. Drive kodu eskiyse kulüp açılmaz --------------------------------
  const create = (body) => call('POST', '/api/owner/clubs', { token: owner, body: { code: 'kartal', name: 'Kartal Okçuluk', pin: '654321', ...body } });
  await drive('?fault=no_clubs');
  assert.match((await create()).error, /Apps Script kodu eski/);
  await drive('?fault=');
  assert.strictEqual((await create({ code: 'ŞİŞLİ' })).status, 400);
  assert.strictEqual((await create({ pin: '1234' })).status, 400);
  assert.strictEqual((await create({ code: 'damyo' })).status, 409);
  const made = await create();
  assert.deepStrictEqual([made.club.code, made.backedUp], ['KARTAL', true]);
  assert.strictEqual((await create()).status, 409);
  await until('yeni kulüp hazır', async () => (await call('GET', `${B}/api/health`)).driveBootRestoreDone);
  assert.strictEqual((await call('GET', '/api/clubs/kartal')).club.name, 'Kartal Okçuluk');
  assert.strictEqual((await call('GET', '/api/clubs/YOK')).status, 404);
  assert.strictEqual((await call('GET', '/k/YOK/api/config')).status, 404);
  console.log('✅ 2. Drive kodu eskiyken kulüp açılmaz, güncelken açılır.');

  // ---- 3. Aynı kullanıcı adı, ayrı kişiler --------------------------------
  const tokenA = (await call('POST', '/api/profile/register', { body: ath('ayse', 'Ayşe Damyo') })).token;
  const tokenB = (await call('POST', `${B}/api/profile/register`, { body: ath('ayse', 'Ayşe Kartal') })).token;
  assert.ok(tokenA && tokenB);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: tokenB })).status, 401);
  assert.strictEqual((await call('GET', `${B}/api/profile/me`, { token: tokenA })).status, 401);

  const a = await connect();
  const b = await connect(B);
  const leaks = [];
  a.onAny((event, data) => JSON.stringify(data ?? '').includes('Kartal') && leaks.push(`A <- ${event}`));
  b.onAny((event, data) => JSON.stringify(data ?? '').includes('Damyo') && leaks.push(`B <- ${event}`));
  const joinedA = await ask(a, 'athlete:join', { ...card, profileToken: tokenA });
  const joinedB = await ask(b, 'athlete:join', { ...card, profileToken: tokenB });
  assert.ok(joinedA.ok && joinedB.ok);
  assert.strictEqual((await ask(a, 'athlete:join', { ...card, profileToken: tokenB })).profileInvalid, true);
  for (const [s, arrows] of [[a, ['X', '10', '9']], [b, ['8', '7', '6']]]) {
    assert.strictEqual((await ask(s, 'score:submitEnd', { arrows })).ok, true);
  }
  assert.deepStrictEqual(names(await call('GET', '/api/leaderboards')), ['Ayşe Damyo']);
  assert.deepStrictEqual(names(await call('GET', `${B}/api/leaderboards`)), ['Ayşe Kartal']);
  assert.strictEqual((await call('GET', `/api/athletes/${joinedB.athlete.id}`)).status, 404);
  assert.strictEqual((await ask(a, 'duel:invite', { athleteId: joinedA.athlete.id, opponentId: joinedB.athlete.id })).ok, false);
  assert.strictEqual((await ask(b, 'score:submitEnd', { athleteId: joinedA.athlete.id, arrows: ['M', 'M', 'M'] })).ok, false);
  console.log('✅ 3. Aynı kullanıcı adı iki kulüpte ayrı kişidir; kart, sıralama ve düello karışmaz.');

  // ---- 4. Yönetici yetkisi, duyuru, ceza, süre, adres sızıntısı -----------
  const adminB = await login(B, '654321');
  assert.ok(adminB);
  assert.strictEqual(await login('', '654321'), undefined);
  assert.strictEqual(await login(B, FIRST_PIN), undefined);
  assert.strictEqual(await login(B, '2026'), undefined, 'yeni kulüpte varsayılan PIN yoktur');
  assert.strictEqual((await call('GET', '/api/admin/overview', { admin: adminB })).status, 401);
  assert.strictEqual((await call('GET', `${B}/api/admin/overview`, { admin: adminA })).status, 401);

  assert.strictEqual((await call('POST', `${B}/api/admin/announcements`, { admin: adminB, body: { text: 'Kartal duyurusu', title: 'Kartal duyurusu', to: 'all', days: 7 } })).ok, true);
  assert.strictEqual((await call('GET', '/api/admin/announcements', { admin: adminA })).announcements.length, 0);
  const penalty = { athleteId: joinedB.athlete.id, points: 5, reason: 'Kartal cezası' };
  assert.strictEqual((await call('POST', '/api/admin/penalties', { admin: adminA, body: penalty })).ok, false);
  assert.strictEqual((await call('POST', `${B}/api/admin/penalties`, { admin: adminB, body: penalty })).ok, true);
  assert.strictEqual((await call('GET', '/api/admin/penalties', { admin: adminA })).penalties.length, 0);

  const screenA = await connect();
  const clocks = [];
  screenA.emit('clock:watch');
  screenA.on('clock:public', (view) => clocks.push(view));
  await until('A süre ekranı', async () => clocks.length === 1);
  assert.strictEqual((await ask(b, 'clock:admin', { token: adminB, action: 'perArrow', seconds: 40 })).ok, true);
  assert.strictEqual((await ask(a, 'clock:admin', { token: adminB, action: 'perArrow', seconds: 40 })).ok, false);

  const settings = await call('PUT', `${B}/api/admin/settings`, {
    admin: adminB,
    body: { clubName: 'Kartal SK', driveWebhookUrl: 'https://script.google.com/macros/s/baska/exec', driveAutoSync: false, sessionTitle: 'Kartal Kupası' },
  });
  assert.deepStrictEqual([settings.meta.club.name, settings.meta.settings.driveWebhookUrl, settings.meta.settings.driveAutoSync, settings.meta.settings.driveConnected], ['Kartal SK', '', true, true]);
  const visibleToB = JSON.stringify([settings, await call('GET', `${B}/api/admin/overview`, { admin: adminB }), await call('GET', `${B}/api/admin/profiles`, { admin: adminB })]);
  assert.ok(!visibleToB.includes('gizli'), "Drive adresi bütün kulüplerin yedeğini açar, diğer kulübe gösterilmemeli");
  assert.strictEqual((await call('POST', `${B}/api/system/public-url`, { admin: adminB, body: { url: 'https://sahte.example' } })).status, 403);
  assert.match((await call('GET', `${B}/api/qr`)).url, /\?k=KARTAL$/);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepStrictEqual(leaks, []);
  assert.strictEqual(clocks.length, 1, 'B kulübünün süresi A ekranına gelmemeli');
  console.log('✅ 4. PIN, duyuru, ceza ve süre kulübe özel; Drive adresi diğer kulübe gösterilmez.');

  // ---- 5. Saat tek adresten doğru kulübe bağlanır --------------------------
  const watchTokens = {};
  for (const [name, club, token] of [['A', '', tokenA], ['B', B, tokenB]]) {
    const pair = await call('POST', '/api/watch/pair/start', { body: {} });
    assert.strictEqual((await call('POST', `${club}/api/profile/watch`, { token, body: { code: pair.code } })).ok, true);
    watchTokens[name] = (await call('POST', '/api/watch/pair/poll', { body: { pairId: pair.pairId } })).token;
  }
  assert.strictEqual((await call('GET', '/api/watch/state', { token: watchTokens.A })).name, 'Ayşe Damyo');
  assert.strictEqual((await call('GET', '/api/watch/state', { token: watchTokens.B })).name, 'Ayşe Kartal');
  const end = { cardId: joinedB.athlete.id, clientEndId: 'a'.repeat(24), arrows: ['X', 'X', 'X'] };
  assert.strictEqual((await call('POST', '/api/watch/end', { token: watchTokens.B, body: end })).ok, true);
  assert.strictEqual((await call('POST', '/api/watch/end', { token: watchTokens.A, body: end })).ok, false);
  console.log('✅ 5. Saat tek adresle çalışır, puanı kendi kulübüne yazar.');

  // ---- 6. Drive klasörleri ayrı, disk silinince ikisi de döner -------------
  const LATEST = 'okzar_latest_backup.json';
  const stored = await until('iki kulübün yedeği', async () => {
    const { files } = await drive();
    const own = files[`Kulupler/KARTAL/${LATEST}`]?.backupState;
    return own?.settings.clubName === 'Kartal SK' && Object.values(own.athletes)[0]?.ends.length === 2 && files[LATEST].backupState.site.clubs.KARTAL && files;
  });
  assert.ok(!JSON.stringify(stored[LATEST].backupState.profiles).includes('Kartal'));
  assert.ok(!JSON.stringify(stored[`Kulupler/KARTAL/${LATEST}`]).includes('Damyo'));
  assert.ok(!('site' in stored[`Kulupler/KARTAL/${LATEST}`].backupState));
  assert.ok(!('site' in (await call('GET', '/api/admin/export/json', { admin: owner })).backupState));

  await restart();
  await until('B kulübü geri geldi', async () => (await call('GET', `${B}/api/health`)).driveBootRestoreDone);
  assert.deepStrictEqual(names(await call('GET', '/api/leaderboards')), ['Ayşe Damyo']);
  const boardB = await call('GET', `${B}/api/leaderboards`);
  assert.deepStrictEqual([names(boardB), boardB.sessionTitle], [['Ayşe Kartal'], 'Kartal Kupası']);
  assert.strictEqual((await call('GET', `${B}/api/profile/me`, { token: tokenB })).profile.name, 'Ayşe Kartal');
  assert.strictEqual((await call('GET', '/api/watch/state', { token: watchTokens.B })).name, 'Ayşe Kartal');
  assert.strictEqual((await call('GET', `${B}/api/admin/overview`, { admin: adminB })).status, 200, 'açık yönetici oturumu sürer');
  assert.ok(await login('', FIRST_PIN));
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).clubs.filter((c) => !c.isSolo).length, 2);
  console.log("✅ 6. Yedekler ayrı klasörlerde; disk silinince iki kulüp de Drive'dan döner.");

  // ---- 7. Kapatma, yeniden açma, PIN yenileme ------------------------------
  const live = await connect(B);
  const change = (body) => call('PUT', '/api/owner/clubs/KARTAL', { token: owner, body });
  const dropped = new Promise((r) => live.once('disconnect', r));
  assert.strictEqual((await change({ closed: true })).club.closed, true);
  await dropped;
  await assert.rejects(connect(B), /club_closed/);
  assert.strictEqual((await call('GET', `${B}/api/leaderboards`)).status, 403);
  assert.strictEqual((await call('GET', '/api/clubs/KARTAL')).clubClosed, true);
  assert.strictEqual((await call('GET', '/api/watch/state', { token: watchTokens.B })).status, 403);
  assert.strictEqual((await call('GET', '/api/leaderboards')).status, 200);
  await restart();
  assert.strictEqual((await call('GET', `${B}/api/leaderboards`)).status, 403, 'kapalı kulüp yeniden başlatınca da kapalı');
  await until('kulüp yeniden açıldı', async () => (await change({ closed: false })).ok);
  assert.deepStrictEqual(names(await call('GET', `${B}/api/leaderboards`)), ['Ayşe Kartal']);
  assert.strictEqual((await change({ pin: '998877' })).ok, true);
  assert.strictEqual(await login(B, '654321'), undefined);
  assert.strictEqual((await call('GET', `${B}/api/admin/overview`, { admin: adminB })).status, 401);
  assert.ok(await login(B, '998877'));
  assert.strictEqual((await call('PUT', '/api/owner/clubs/DAMYO', { token: owner, body: { closed: true } })).status, 400, 'ilk kulüp kapatılamaz');
  console.log('✅ 7. Kapanan kulübe girilemez, kayıtları durur; PIN yenilenince eski oturum düşer.');

  // ---- 8a. Antrenör başvurusu, yönetici onayı ve yetkiler -------------------
  const applyFor = (body) => call('POST', '/api/coach/apply', { body: { name: 'Şahin Okçuluk', code: 'sahin', coachName: 'Can Demir', contact: 'can@example.com', password: 'sahin-26', ...body } });
  const coachLogin = (code, password) => call('POST', '/api/coach/login', { body: { code, password } });
  assert.strictEqual((await applyFor({ code: 'KARTAL' })).status, 409, 'açık kulübün kodu alınamaz');
  assert.strictEqual((await applyFor({ password: 'kisa' })).status, 400);
  // Yedeklenemeyen kulüp kendiliğinden açılmaz, yöneticinin onayına düşer (açılan kulüp: solo-test.js)
  for (const x of sockets.splice(0)) x.disconnect();
  process.env.FAKE_DRIVE_FAULT = 'no_clubs';
  await restart();
  assert.strictEqual((await applyFor()).opened, false);
  assert.strictEqual((await applyFor({ name: 'Başka' })).status, 409, 'bekleyen başvurunun üzerine yazılamaz');
  assert.strictEqual((await call('GET', '/k/SAHIN/api/config')).status, 404, 'onaysız kulüp açılmaz');
  assert.match((await coachLogin('sahin', 'sahin-26')).error, /onayını bekliyor/);
  assert.strictEqual((await coachLogin('sahin', 'yanlis-1')).status, 401);
  const listed = await call('GET', '/api/owner/clubs', { token: owner });
  assert.deepStrictEqual(listed.applications.map((x) => [x.code, x.coach.name]), [['SAHIN', 'Can Demir']]);
  assert.ok(!JSON.stringify(listed).includes('salt'), 'şifre özeti yöneticiye de gitmez');
  const decideAs = (token, verb) => call('POST', `/api/owner/applications/SAHIN/${verb}`, { token });
  await until('başvurunun yedeği', async () => (await drive()).files['okzar_latest_backup.json'].backupState.site.applications.SAHIN);
  delete process.env.FAKE_DRIVE_FAULT;
  await restart();
  await until('B kulübü geri geldi', async () => (await call('GET', `${B}/api/health`)).driveBootRestoreDone);
  assert.strictEqual((await decideAs(await login(B, '998877'), 'approve')).status, 401, 'antrenör başvuru onaylayamaz');
  assert.strictEqual((await decideAs(owner, 'reject')).ok, true, 'başvuru yeniden başlatmada kaybolmaz');
  assert.match((await coachLogin('SAHIN', 'sahin-26')).error, /onaylanmadı/);
  assert.strictEqual((await applyFor()).opened, true, 'reddedilen yeniden başvurabilir');
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).clubs.find((c) => c.code === 'SAHIN').coach.name, 'Can Demir');
  assert.strictEqual((await decideAs(owner, 'approve')).status, 404);
  const S = '/k/SAHIN';
  await until('Şahin hazır', async () => (await call('GET', `${S}/api/health`)).driveBootRestoreDone);
  const coach = (await coachLogin('sahin', 'sahin-26')).token;
  assert.ok(coach);
  assert.strictEqual((await call('GET', `${B}/api/admin/overview`, { admin: coach })).status, 401, 'antrenör başka kulübe giremez');

  const firstCoach = (await coachLogin('DAMYO', FIRST_PIN)).token;
  for (const [club, token] of [['', firstCoach], [S, coach]]) {
    assert.strictEqual((await call('POST', `${club}/api/admin/drive/restore`, { admin: token, body: {} })).status, 403);
    assert.strictEqual((await call('GET', `${club}/api/admin/export/json`, { admin: token })).status, 403);
    assert.strictEqual((await call('POST', `${club}/api/admin/import/json`, { admin: token, body: { athletes: {} } })).status, 403);
    const { meta } = await call('PUT', `${club}/api/admin/settings`, { admin: token, body: { driveWebhookUrl: '', publicUrl: 'https://sahte.example' } });
    assert.ok(!meta.isSystem && meta.settings.driveConnected && !JSON.stringify(meta).includes('gizli') && meta.settings.publicUrl === '');
  }
  const asOwner = await call('GET', `${S}/api/admin/overview`, { admin: owner });
  assert.strictEqual(asOwner.meta.isSystem, true, 'yönetici her kulübe kendi girişiyle girer');
  assert.ok((await call('GET', '/api/admin/overview', { admin: owner })).meta.settings.driveWebhookUrl.includes('gizli'));
  const renamed = await call('PUT', `${S}/api/admin/settings`, { admin: coach, body: { clubName: 'Şahinler', newPin: 'yeni-sifre', approveAthletes: true } });
  assert.deepStrictEqual([renamed.meta.club.name, Boolean(renamed.token)], ['Şahinler', true]);
  assert.strictEqual((await coachLogin('SAHIN', 'sahin-26')).status, 401);
  assert.strictEqual((await call('PUT', `${S}/api/admin/settings`, { admin: owner, body: { newPin: 'yeni-sifre-2' } })).token, undefined, 'yönetici oturumu antrenör oturumuna dönmez');

  const wait = await call('POST', `${S}/api/profile/register`, { body: ath('efe', 'Efe Şahin') });
  assert.strictEqual(wait.profile.pending, true);
  const findClub = (username, password) => call('POST', '/api/athlete/find-club', { body: { username, password } });
  const { username: efe, password: efePassword } = ath('efe', 'Efe Şahin');
  const home = await findClub(efe, efePassword);
  assert.deepStrictEqual(home.clubs.map((c) => [c.code, c.name]), [['SAHIN', 'Şahinler']], 'sporcunun kulübü girişinden bulunur');
  assert.strictEqual((await call('GET', `${S}/api/profile/me`, { token: home.clubs[0].token })).profile.username, efe);
  assert.match((await findClub(efe, 'yanlis-sifre')).error, /Şifre hatalı/);
  assert.match((await findClub('hic-yok', 'yanlis-sifre')).error, /kayıtlı sporcu yok/);
  const s = await connect(S);
  assert.strictEqual((await ask(s, 'athlete:join', { ...card, profileToken: wait.token })).approvalPending, true);
  const approveAs = (admin) => call('POST', `${S}/api/admin/profiles/${wait.profile.id}/approve`, { admin });
  assert.strictEqual((await approveAs(firstCoach)).status, 401);
  assert.strictEqual((await approveAs((await coachLogin('SAHIN', 'yeni-sifre-2')).token)).ok, true);
  assert.strictEqual((await ask(s, 'athlete:join', { ...card, profileToken: wait.token })).ok, true);
  const everyone = (await call('GET', '/api/owner/athletes', { token: owner })).athletes;
  assert.deepStrictEqual(everyone.map((x) => `${x.code} ${x.name}`).sort(), ['DAMYO Ayşe Damyo', 'KARTAL Ayşe Kartal', 'SAHIN Efe Şahin']);
  assert.strictEqual((await call('GET', '/api/owner/athletes', { token: firstCoach })).status, 401);
  // Yöneticinin ek yetkileri
  const act = await call('GET', '/api/owner/clubs/SAHIN/activity', { token: owner });
  const done = act.activity.map((e) => `${e.by} ${e.action} ${e.subject}`);
  for (const line of ['coach Panele giriş yaptı ', 'coach Kulüp şifresini değiştirdi ', 'owner Kulüp şifresini değiştirdi ', 'coach Sporcuyu onayladı Efe Şahin']) assert.ok(done.includes(line), line);
  assert.ok(!JSON.stringify(act).includes('yeni-sifre'), 'şifre geçmişe yazılmaz');
  assert.strictEqual((await call('GET', '/api/owner/clubs/SAHIN/activity', { token: coach })).status, 401);
  const reset = await call('POST', `${S}/api/admin/profiles/${wait.profile.id}/reset-password`, { token: owner });
  assert.ok(reset.temporaryPassword, 'yönetici her kulüpte sporcu şifresi sıfırlar');
  const opened = (await coachLogin('SAHIN', 'yeni-sifre-2')).token;
  assert.strictEqual((await call('POST', '/api/owner/clubs/SAHIN/signout', { token: owner })).ok, true);
  assert.strictEqual((await call('GET', `${S}/api/admin/overview`, { admin: opened })).status, 401, 'antrenör oturumları kapanır');
  assert.strictEqual((await call('POST', '/api/owner/announcements', { token: owner, body: { title: 'Bakım', text: 'Herkese', days: 1 } })).count, 3);
  assert.strictEqual((await call('GET', `${B}/api/admin/announcements`, { admin: owner })).announcements[0].title, 'Bakım');
  assert.strictEqual((await call('PUT', '/api/owner/clubs/DAMYO', { token: owner, body: { pin: 'damyo-yeni' } })).ok, true, 'ilk kulübün şifresi de yenilenir');
  assert.strictEqual((await coachLogin('DAMYO', FIRST_PIN)).status, 401);
  const newPassword = 'yeni site sahibi';
  assert.strictEqual((await call('PUT', '/api/owner/password', { token: owner, body: { password: 'yanlis', newPassword } })).status, 401);
  const swapped = await call('PUT', '/api/owner/password', { token: owner, body: { password: OWNER_PASSWORD, newPassword } });
  assert.ok(swapped.token);
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).status, 401, 'eski yönetici oturumu düşer');
  owner = swapped.token;
  console.log('✅ 8a. Kulüp ve antrenörü yönetici onaylar, sporcuyu antrenör; sistem ayarları ve bütün veriler yalnızca yöneticide.');

  // ---- 8b. Şifremi unuttum --------------------------------------------------
  const forgotCoach = (code) => call('POST', '/api/coach/forgot', { body: { code } });
  const clubOf = async (code) => (await call('GET', '/api/owner/clubs', { token: owner })).clubs.find((c) => c.code === code);
  assert.strictEqual((await forgotCoach('YOK')).status, 404);
  assert.strictEqual((await forgotCoach('sahin')).ok, true);
  assert.ok((await clubOf('SAHIN')).resetAskedAt);
  assert.strictEqual((await coachLogin('SAHIN', 'yeni-sifre-2')).ok, true, 'istek şifreyi değiştirmez');
  assert.strictEqual((await clubOf('SAHIN')).resetAskedAt, null, 'şifresiyle giren antrenörün isteği kapanır');
  await forgotCoach('sahin');
  await call('PUT', '/api/owner/clubs/SAHIN', { token: owner, body: { pin: 'yeni-sifre-3' } });
  assert.strictEqual((await clubOf('SAHIN')).resetAskedAt, null, 'şifre yenilenince istek kapanır');
  await forgotCoach('sahin');
  assert.strictEqual((await call('POST', '/api/owner/clubs/SAHIN/dismiss-reset')).status, 401);
  await call('POST', '/api/owner/clubs/SAHIN/dismiss-reset', { token: owner });
  assert.strictEqual((await clubOf('SAHIN')).resetAskedAt, null);
  await forgotCoach('kartal');

  const forgotAthlete = (username) => call('POST', '/api/athlete/forgot', { body: { username } });
  assert.strictEqual((await forgotAthlete('hic-yok')).status, 404);
  assert.deepStrictEqual(await forgotAthlete(efe), { status: 200, ok: true }, 'sporcunun kulübü söylenmez');
  const asked = async () => (await call('GET', '/api/owner/athletes', { token: owner })).athletes.filter((x) => x.resetAsked).map((x) => x.name);
  assert.deepStrictEqual(await asked(), ['Efe Şahin']);

  const recover = (code, next = 'kurtarilan sifre') => call('POST', '/api/owner/recover', { body: { code, newPassword: next } });
  const latestBefore = JSON.stringify((await drive()).files[LATEST].backupState.site.owner);
  await drive('?fault=no_clubs');
  assert.match((await call('POST', '/api/owner/forgot')).error, /Apps Script kodu eski/);
  await drive('?fault=');
  assert.strictEqual(JSON.stringify((await drive()).files[LATEST].backupState.site.owner), latestBefore, 'eski kod yedeği bozmaz');
  await drive('?fault=mail');
  assert.strictEqual((await call('POST', '/api/owner/forgot')).status, 502, 'gitmeyen e-posta gönderildi sayılmaz');
  await drive('?fault=');
  assert.deepStrictEqual(await call('POST', '/api/owner/forgot'), { status: 200, ok: true }, 'kod yanıtta yer almaz');
  const [mail] = (await drive()).mails;
  assert.strictEqual(mail.to, 'sahip@example.com', 'kod yalnızca betiğin sahibine gider');
  const ownerCode = /\d{8}/.exec(mail.body)[0];
  await call('POST', '/api/owner/forgot');
  assert.strictEqual((await drive()).mails.length, 1, 'geçerli kod varken yenisi gönderilmez');
  assert.strictEqual((await recover('00000000')).status, 401);
  assert.strictEqual((await recover(ownerCode, 'kisa')).status, 400);
  const recovered = await recover(mail.body.replace(/\n/g, ' ')); // satırın tamamı yapıştırılırsa da kod bulunur
  assert.ok(recovered.token);
  assert.strictEqual((await recover(ownerCode)).status, 401, 'kod bir kez kullanılır');
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).status, 401, 'eski oturumlar düşer');
  assert.strictEqual((await call('POST', '/api/owner/login', { body: { password: 'kurtarilan sifre' } })).ok, true);
  owner = recovered.token;
  console.log('✅ 8b. Şifremi unuttum: sporcu antrenöre, antrenör yöneticiye bildirilir; yönetici kodu e-postasından alır.');

  // ---- 8. Drive kodu eskiye dönerse kulüp verisi ilk kulübe karışmaz -------
  const { files } = await drive();
  for (const s of sockets.splice(0)) s.disconnect();
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await gone;
  process.env.FAKE_DRIVE_FAULT = 'no_clubs';
  await start(files);
  assert.deepStrictEqual(names(await call('GET', '/api/leaderboards')), ['Ayşe Damyo']);
  assert.deepStrictEqual(names(await call('GET', `${B}/api/leaderboards`)), [], 'ilk kulübün yedeği başka kulübe yüklenmemeli');
  assert.ok((await clubOf('KARTAL')).resetAskedAt, 'istek yeniden başlatmada kaybolmaz');
  const refused = await call('POST', `${B}/api/admin/drive/sync`, { admin: owner });
  assert.strictEqual(refused.ok, false);
  assert.ok(!JSON.stringify((await drive()).files[LATEST].backupState.profiles).includes('Kartal'));
  console.log('✅ 8. Drive kodu kulüpleri tanımıyorsa hiçbir kulüp ilk kulübün yedeğine yazmaz.');

  console.log('\n🎉 Kulüp ayrımı testleri geçti.');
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
