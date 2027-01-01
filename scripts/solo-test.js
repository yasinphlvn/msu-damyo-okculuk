/* ==========================================================================
   Bireysel Okçu testi: kulüpsüz ve onaysız başlama, başkasının görünmemesi,
   bağlantıyla düello, kulübe katılınca geçmişin korunması, kurtarma kodu,
   kendiliğinden açılan kulüp ve disk silinince Drive'dan dönüş.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3946;
const DRIVE_PORT = 3947;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-solo-'));
const SOLO = '/k/BIREYSEL';
const LATEST = 'okzar_latest_backup.json';
const KEY = (c) => c.repeat(40);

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

const drive = async (query = '') => (await fetch(`http://127.0.0.1:${DRIVE_PORT}/${query}`)).json();

async function start(files) {
  diskNo += 1;
  const seed = path.join(TMP, `seed${diskNo}.json`);
  fs.writeFileSync(seed, JSON.stringify(files || {}));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT, DATA_DIR: path.join(TMP, `disk${diskNo}`), ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'on', JOIN_CODE: '',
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

async function connect(club) {
  const socket = io(BASE + club, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  socket.boards = null;
  socket.on('leaderboards:update', (data) => (socket.boards = data));
  socket.on('duel:state', (data) => (socket.duel = data));
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}
const ask = (socket, event, payload) => new Promise((r) => socket.emit(event, payload, r));
const names = (boards) => Object.values(boards.boards).flatMap((mode) => Object.values(mode).flat()).map((r) => r.name).sort();
const card = { mode: 'training', disciplineId: 'recurve_indoor' };
const ath = (username, name) => ({ username, password: 'okcu1234', name });
const shoot = (socket, athlete, proof, arrows = ['X', '10', '9']) => ask(socket, 'score:submitEnd', { athleteId: athlete.id, arrows, ...proof });

async function main() {
  await start();

  // ---- 1. Kod, kayıt ve onay olmadan atış ------------------------------------
  assert.match(await (await fetch(`${BASE}/js/site.js`)).text(), /"soloCode":"BIREYSEL"/);
  const a = await connect(SOLO);
  const b = await connect(SOLO);
  const ali = await ask(a, 'athlete:join', { ...card, name: 'Ali', deviceKey: KEY('a') });
  const other = await ask(b, 'athlete:join', { ...card, name: 'Ali', deviceKey: KEY('b') });
  assert.ok(ali.ok && other.ok, 'aynı adlı iki yabancı birbirini engellemez');
  assert.notStrictEqual(ali.athlete.id, other.athlete.id);
  const shot = await shoot(a, ali.athlete, { deviceKey: KEY('a') });
  assert.deepStrictEqual([shot.ok, shot.rankInfo.rank], [true, null]);
  assert.strictEqual((await shoot(b, ali.athlete, { deviceKey: KEY('b') })).ok, false);
  console.log('✅ 1. Misafir, kod ve onay olmadan atar; aynı adlı iki kişi karışmaz.');

  // ---- 2. Kimse yabancıyı görmez ----------------------------------------------
  const visitor = await connect(SOLO);
  await until('boş tablo', async () => visitor.boards);
  assert.deepStrictEqual(names(visitor.boards), []);
  assert.deepStrictEqual(names(await call('GET', `${SOLO}/api/leaderboards`)), []);
  assert.strictEqual((await call('GET', `${SOLO}/api/athletes/${ali.athlete.id}`)).status, 404);
  await until('kendi kartı', async () => a.boards && names(a.boards).length === 1);
  assert.strictEqual(a.boards.boards.training.recurve_indoor[0].id, ali.athlete.id);
  assert.deepStrictEqual(names(b.boards), ['Ali']);
  const screen = [];
  visitor.on('clock:board', (x) => screen.push(x));
  visitor.emit('clock:watch');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepStrictEqual(screen, [], 'süre ekranı bireysel okçuları listelemez');
  assert.deepStrictEqual(names(await call('GET', '/api/leaderboards')), [], 'DAMYO sıralamasına karışmaz');
  console.log('✅ 2. Bireysel okçular birbirini görmez, kulüp sıralamasına girmez.');

  // ---- 3. Bağlantıyla düello ---------------------------------------------------
  assert.strictEqual((await ask(b, 'duel:invite', { athleteId: other.athlete.id, deviceKey: KEY('b'), opponentId: ali.athlete.id, viaLink: true })).ok, true);
  const inviteId = (await until('davet', async () => a.duel?.incoming[0])).id;
  assert.strictEqual((await ask(a, 'duel:respond', { athleteId: ali.athlete.id, deviceKey: KEY('a'), inviteId, accept: true })).ok, true);
  await until('rakip görünür', async () => names(a.boards).length === 2);
  assert.deepStrictEqual(names(visitor.boards), []);
  assert.strictEqual((await ask(a, 'duel:leave', { athleteId: ali.athlete.id, deviceKey: KEY('a'), duelId: a.duel.duels[0].id })).ok, true);
  const honors = await call('GET', `${SOLO}/api/honors`);
  assert.ok(Object.values(honors.belts).every((x) => !x.holder), 'bireysel düelloda kemer yoktur');
  console.log('✅ 3. Arkadaşla bağlantıdan düello yapılır, kemer verilmez.');

  // ---- 4. Onaysız kayıt, misafir kartın taşınması -----------------------------
  const reg = await call('POST', `${SOLO}/api/profile/register`, { body: ath('ali', 'Ali Yay') });
  assert.deepStrictEqual([reg.status, reg.profile.pending], [201, false]);
  assert.match(reg.recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(!JSON.stringify(await call('GET', `${SOLO}/api/profile/me`, { token: reg.token })).includes('salt'));
  const moved = await ask(a, 'athlete:join', { ...card, athleteId: ali.athlete.id, profileToken: reg.token, deviceKey: KEY('a') });
  assert.deepStrictEqual([moved.athlete.id, moved.athlete.ends.length], [ali.athlete.id, 1]);
  assert.strictEqual((await shoot(a, moved.athlete, { profileToken: reg.token })).ok, true);
  const bow = await call('PUT', `${SOLO}/api/profile/bows/recurve`, { token: reg.token, body: {} });
  assert.strictEqual(bow.ok, true);
  const plan = await call('POST', `${SOLO}/api/profile/plan`, { token: reg.token, body: {} });
  assert.strictEqual(plan.training.plan.status, 'approved', 'plan olmayan antrenörü beklemez');
  assert.strictEqual((await call('POST', `${SOLO}/api/profile/plan`, { token: reg.token, body: {} })).ok, true);
  console.log('✅ 4. Kayıt onaysız açılır, misafirken atılan oklar profile geçer; plan onay beklemez.');

  // ---- 5. Kurtarma kodu -------------------------------------------------------
  const recover = (code, newPassword = 'yeni-sifre') => call('POST', `${SOLO}/api/profile/recover`, { body: { username: 'ali', code, newPassword } });
  assert.strictEqual((await recover('YANLIS-KOD')).status, 401);
  assert.strictEqual((await call('POST', '/api/profile/recover', { body: {} })).status, 404, 'kulüpte kurtarma kodu yoktur');
  const back = await recover(reg.recoveryCode.toLowerCase().replace(/-/g, ' '));
  assert.ok(back.token && back.recoveryCode !== reg.recoveryCode);
  assert.strictEqual((await recover(reg.recoveryCode)).status, 401, 'kod bir kez kullanılır');
  assert.strictEqual((await call('GET', `${SOLO}/api/profile/me`, { token: reg.token })).status, 401, 'eski girişler düşer');
  assert.match((await call('POST', '/api/athlete/forgot', { body: { username: 'ali' } })).error, /kurtarma koduyla/);
  let token = back.token;
  console.log('✅ 5. Şifre, antrenör olmadan tek kullanımlık kurtarma koduyla yenilenir.');

  // ---- 6. Kulüp beklemeden açılır, yönetici kapatabilir -------------------------
  let pin = (await call('POST', '/api/admin/login', { body: { pin: '2026' } })).token;
  pin = (await call('PUT', '/api/admin/settings', { admin: pin, body: { newPin: 'damyo-26' } })).token;
  const owner = (await call('POST', '/api/owner/setup', { body: { adminPin: 'damyo-26', password: 'site sahibi 1' } })).token;
  const applyFor = (code) => call('POST', '/api/coach/apply', { body: { name: `${code} Okçuluk`, code, coachName: 'Can Demir', contact: 'can@example.com', password: 'kulup-26' } });
  assert.strictEqual((await applyFor('bireysel')).status, 409, 'bireysel alanın kodu alınamaz');
  assert.deepStrictEqual(await applyFor('sahin'), { status: 200, ok: true, code: 'SAHIN', opened: true });
  await until('Şahin hazır', async () => (await call('GET', '/k/SAHIN/api/health')).driveBootRestoreDone);
  const coachLogin = (code, password = 'kulup-26') => call('POST', '/api/coach/login', { body: { code, password } });
  const coach = (await coachLogin('sahin')).token;
  assert.ok(coach);
  assert.strictEqual((await coachLogin('BIREYSEL')).status, 404, 'bireysel alana antrenör girişi yoktur');
  const list = await call('GET', '/api/owner/clubs', { token: owner });
  assert.deepStrictEqual(list.clubs.map((c) => [c.code, c.isSolo, c.coach?.contact]), [['DAMYO', false, undefined], ['BIREYSEL', true, undefined], ['SAHIN', false, 'can@example.com']]);
  assert.strictEqual((await call('PUT', '/api/owner/clubs/BIREYSEL', { token: owner, body: { closed: true } })).status, 400);
  assert.strictEqual((await call('GET', `${SOLO}/api/admin/overview`, { admin: owner })).ok, true, 'yönetici bireysel alanı görür');
  assert.strictEqual((await call('GET', `${SOLO}/api/admin/overview`, { admin: coach })).status, 401);
  assert.strictEqual((await call('PUT', '/api/owner/clubs/SAHIN', { token: owner, body: { closed: true } })).club.closed, true);
  assert.strictEqual((await coachLogin('sahin')).status, 403);
  await call('PUT', '/api/owner/clubs/SAHIN', { token: owner, body: { closed: false } });
  console.log('✅ 6. Antrenör kulübünü beklemeden açar, yönetici sonradan kapatabilir.');

  // ---- 7. Kulübe katılma: istek, red, onay --------------------------------------
  const S = '/k/SAHIN';
  await call('POST', `${S}/api/profile/register`, { body: ath('ali', 'Öteki Ali') });
  const join = (code) => call('POST', '/api/athlete/join-club', { token, body: { code } });
  assert.strictEqual((await join('YOK')).status, 404);
  assert.strictEqual((await join('BIREYSEL')).status, 404);
  const asked = await join('sahin');
  assert.deepStrictEqual(asked.joinedClub, { code: 'SAHIN', name: 'sahin Okçuluk', status: 'pending', username: 'ali2' });
  const id = back.profile.id;
  const inClub = async () => (await call('GET', `${S}/api/admin/profiles`, { admin: coach })).profiles.find((p) => p.id === id);
  assert.deepStrictEqual([(await inClub()).pending, (await inClub()).totals.arrows], [true, 0], 'onaydan önce antrenör geçmişi görmez');
  assert.strictEqual((await call('POST', '/api/athlete/enter-club', { token })).status, 409);
  assert.strictEqual((await ask(a, 'athlete:join', { ...card, profileToken: token })).ok, true, 'beklerken bireysel atış sürer');
  const me = async () => call('GET', `${SOLO}/api/profile/me`, { token });
  assert.strictEqual((await call('DELETE', `${S}/api/admin/profiles/${id}`, { admin: coach })).ok, true);
  const refused = await me();
  assert.deepStrictEqual([refused.joinedClub.status, refused.stats.totals.arrows], ['refused', 6], 'reddedilen geçmişini kaybetmez');
  assert.strictEqual((await join('DAMYO')).joinedClub.status, 'pending');
  await join('SAHIN');
  assert.ok(!(await call('GET', '/api/admin/profiles', { admin: pin })).profiles.some((p) => p.id === id), 'başka kulübe başvurunca eski istek kalkar');
  const approve = () => call('POST', `${S}/api/admin/profiles/${id}/approve`, { admin: coach });
  assert.strictEqual((await approve()).ok, true);
  assert.deepStrictEqual([(await inClub()).pending, (await inClub()).totals.arrows], [false, 6]);
  assert.strictEqual((await me()).joinedClub.status, 'member');
  const entered = await call('POST', '/api/athlete/enter-club', { token });
  const clubMe = await call('GET', `${S}/api/profile/me`, { token: entered.token });
  assert.deepStrictEqual([clubMe.profile.name, clubMe.stats.totals.arrows, Boolean(clubMe.bows.recurve)], ['Ali Yay', 6, true]);
  const week = (await call('GET', `${S}/api/honors`)).week;
  assert.ok(!JSON.stringify(week).includes('Ali Yay'), 'bireysel atış kulübün haftalık yarışına girmez');
  const s = await connect(S);
  const clubCard = await ask(s, 'athlete:join', { ...card, profileToken: entered.token });
  assert.strictEqual((await shoot(s, clubCard.athlete, { profileToken: entered.token })).ok, true);
  assert.ok(JSON.stringify((await call('GET', `${S}/api/honors`)).week).includes('Ali Yay'), 'kulüpte attığı yarışa girer');
  const found = await call('POST', '/api/athlete/find-club', { body: { username: 'ali', password: 'yeni-sifre' } });
  assert.strictEqual(found.clubs?.length, 1, JSON.stringify(found));
  console.log('✅ 7. Kulübe antrenör onayıyla girilir; geçmiş kopyalanır, kulüp yarışına karışmaz.');

  // ---- 8. Kulüp onayını beklerken bireysel atış ---------------------------------
  const ece = await call('POST', `${S}/api/profile/register`, { body: ath('ece', 'Ece Ok') });
  assert.strictEqual(ece.profile.pending, true);
  const meanwhile = await call('POST', '/api/athlete/solo', { token: ece.token, body: { code: 'SAHIN' } });
  const e = await connect(SOLO);
  const eceCard = await ask(e, 'athlete:join', { ...card, profileToken: meanwhile.token });
  assert.strictEqual((await shoot(e, eceCard.athlete, { profileToken: meanwhile.token })).ok, true);
  const login = () => call('POST', '/api/athlete/find-club', { body: { username: 'ece', password: 'okcu1234' } });
  assert.deepStrictEqual((await login()).clubs.map((c) => c.code), ['BIREYSEL']);
  await call('POST', `${S}/api/admin/profiles/${ece.profile.id}/approve`, { admin: coach });
  assert.strictEqual((await call('GET', `${S}/api/profile/me`, { token: ece.token })).stats.totals.arrows, 3);
  assert.deepStrictEqual((await login()).clubs.map((c) => c.code), ['SAHIN']);
  console.log('✅ 8. Kulüp onayını bekleyen sporcu atışa hemen başlar, atışları onayla kulübe geçer.');

  // ---- 9. Disk silinince Drive'dan döner -----------------------------------------
  await until('yedek', async () => {
    const { files } = await drive();
    const backup = files[LATEST].backupState;
    const club = files[`Kulupler/SAHIN/${LATEST}`].backupState.profiles;
    return club[id].approval !== 'pending' && !club[ece.profile.id].approval && Object.keys(backup.site.solo.profiles).length === 2 && Object.values(backup.site.solo.profiles).every((p) => Object.keys(p.sessions).length) && backup.site.clubs.SAHIN;
  });
  const backup = (await drive()).files[LATEST].backupState;
  assert.ok(!JSON.stringify([backup.profiles, backup.athletes, backup.history]).includes('Ali Yay'), 'DAMYO kayıtlarına karışmaz');
  assert.ok(!JSON.stringify(await call('GET', '/api/admin/export/json', { admin: owner })).includes('Ali Yay'));
  await restart();
  const again = await me();
  assert.deepStrictEqual([again.stats.totals.arrows, again.profile.username], [6, 'ali']);
  await until('kulüp döndü', async () => (await me()).joinedClub.status === 'member');
  const a2 = await connect(SOLO);
  const resumed = await ask(a2, 'athlete:join', { ...card, athleteId: ali.athlete.id, profileToken: token });
  assert.deepStrictEqual([resumed.athlete.id, resumed.athlete.ends.length], [ali.athlete.id, 2], 'açık kart sürer');
  console.log("✅ 9. Disk silinince bireysel kayıtlar Drive'dan döner, DAMYO yedeğindeki kayıtlara karışmaz.");

  // ---- 10. Drive kodu eskiyse ------------------------------------------------------
  const { files } = await drive();
  for (const x of sockets.splice(0)) x.disconnect();
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL');
  await gone;
  process.env.FAKE_DRIVE_FAULT = 'no_clubs';
  await start(files);
  assert.strictEqual((await me()).stats.totals.arrows, 6, 'bireysel yedek eski Apps Script ile de çalışır');
  assert.deepStrictEqual(await applyFor('kartal'), { status: 200, ok: true, code: 'KARTAL', opened: false });
  assert.match((await coachLogin('kartal')).error, /onayını bekliyor/);
  console.log('✅ 10. Eski Apps Script ile bireysel kayıt yedeklenir; yedeklenemeyen kulüp yöneticinin onayına düşer.');

  console.log('\n🎉 Bireysel Okçu testleri geçti.');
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
