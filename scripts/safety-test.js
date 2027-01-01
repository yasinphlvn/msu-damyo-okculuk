/* ==========================================================================
   Şikâyet, engelleme, sözcük filtresi ve iletişim adresi testi: kendi
   sunucusunu geçici klasörde başlatır, kayıtların Drive'dan dönmesini dener.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { hasBadWords } = require('../lib/word-filter');

const PORT = 3973;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-safety-'));
const DRIVE = path.join(TMP, 'drive.json');

let server = null;
let diskNo = 0;
const sockets = [];

async function until(label, fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 50));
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
      ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', OWNER_PASSWORD: 'yonetici-sifresi',
      JOIN_CODE: '',
    },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until('sunucu açılışı', async () => (await (await fetch(`${BASE}/api/health`)).json()).driveBootRestoreDone);
}

async function call(method, url, { body, token, admin } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(admin ? { 'x-admin-token': admin } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

/** Bağlanıp kart açan sporcu. proof: { profileToken } veya { deviceKey } */
async function join(name, proof, club = '') {
  const socket = io(BASE + club, { transports: ['websocket'] });
  sockets.push(socket);
  const me = { proof, duel: null, mine: null, notices: [], edited: [] };
  socket.on('duel:state', (s) => (me.duel = s));
  socket.on('safety:mine', (s) => (me.mine = s));
  socket.on('duel:notice', (n) => me.notices.push(n.message));
  socket.on('profile:edited', (e) => me.edited.push(e));
  me.send = (event, payload) => new Promise((resolve) => socket.emit(event, { ...payload, ...proof }, resolve));
  me.join = (as) => me.send('athlete:join', { name: as, mode: 'competition', disciplineId: 'recurve_indoor', athleteId: me.id });
  const joined = await me.join(name);
  assert.ok(joined.ok, joined.error);
  me.id = joined.athlete.id;
  socket.emit('safety:subscribe', proof);
  await until('engel listesi', async () => me.mine);
  return me;
}

const jpeg = () => {
  const frame = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 1, 0, 1, 0, 1, 1, 0x11, 0, 1, 0xff, 0xd9]);
  return `data:image/jpeg;base64,${frame.toString('base64')}`;
};

async function run() {
  // 1. Sözcük filtresi: küfrü yakalar, gerçek adları reddetmez
  for (const bad of ['Orospu Çocuğu', 's1ktir git', 'SİKTİR', 'amk', 'f.u.c.k', 'o r o s p u', 'Geri Zekalı', 'PİÇ', 'yarrrak', 'n1gger']) assert.ok(hasBadWords(bad), bad);
  for (const ok of ['Amina Yılmaz', 'Sıkı Çalış', 'Nazik Götürk', 'Ahmet Piçer', 'Ishita Rao', 'Ali O. K. Şen', 'Sokullu Mehmet', '2. Sınıf', 'Bugün 10 ok']) assert.ok(!hasBadWords(ok), ok);

  await start();
  const register = (username, name, extra = {}) => call('POST', '/api/profile/register', { body: { username, password: 'okcu-123', name, ...extra } });
  assert.strictEqual((await register('temiz.ad', 'Orospu Ali')).badWords, true);
  assert.strictEqual((await register('temiz.ad', 'Ali Can', { department: 'amk' })).status, 400);
  assert.strictEqual((await register('orospu', 'Ali Can')).status, 400);
  const ali = await register('ali.can', 'Ali Can');
  const veli = await register('veli.tas', 'Veli Taş');
  assert.strictEqual((await call('PUT', '/api/profile/me', { token: ali.token, body: { name: 'Siktir Git' } })).status, 400);
  const coachLogin = async () => (await call('POST', '/api/admin/login', { body: { pin: '2026' } })).token;
  let admin = await coachLogin();
  assert.strictEqual((await call('POST', '/api/admin/announcements', { admin, body: { title: 'Duyuru', text: 'hepiniz salak', days: 1, to: 'all' } })).badWords, true);
  console.log('✅ 1. Uygunsuz sözcükler ad ve metinlerde kabul edilmiyor');

  const a = await join('', { profileToken: ali.token });
  const v = await join('', { profileToken: veli.token });
  const guestKey = 'g'.repeat(40);
  const guest = await join('Misafir Okçu', { deviceKey: guestKey });
  const bad = io(BASE, { transports: ['websocket'] });
  sockets.push(bad);
  const refused = await new Promise((r) => bad.emit('athlete:join', { name: 'Siktir', mode: 'competition', disciplineId: 'recurve_indoor', deviceKey: 'b'.repeat(40) }, r));
  assert.ok(!refused.ok && refused.error.includes('uygunsuz'));

  const boardText = async () => (await fetch(`${BASE}/api/leaderboards`)).text();
  const row = async (id) => JSON.parse(await boardText()).boards.competition.recurve_indoor.find((r) => r.id === id);
  const refs = { ali: (await row(a.id)).ref, veli: (await row(v.id)).ref, guest: (await row(guest.id)).ref };
  const text = await boardText();
  for (const secret of [ali.profile.id, veli.profile.id, require('crypto').createHash('sha256').update(guestKey).digest('hex')]) assert.ok(!text.includes(secret), 'Kimlik sızmamalı');

  // 2. Engelleme: davet düşer, iki yönde de davet edilemez, kimin engellediği söylenmez
  assert.ok((await v.send('duel:invite', { athleteId: v.id, opponentId: a.id })).ok);
  await until('davet', async () => a.duel.incoming.length === 1);
  assert.strictEqual(a.duel.incoming[0].ref, refs.veli);
  assert.ok((await a.send('safety:block', { ref: refs.veli })).ok);
  await until('davetin düşmesi', async () => a.duel.incoming.length === 0 && !v.duel.outgoing);
  assert.deepStrictEqual(a.mine.blocked, [{ ref: refs.veli, name: 'Veli Taş' }]);
  assert.deepStrictEqual(v.mine.blocked, []);
  const [x, y] = [await v.send('duel:invite', { athleteId: v.id, opponentId: a.id }), await a.send('duel:invite', { athleteId: a.id, opponentId: v.id })];
  assert.deepStrictEqual([x, y], [x, x]);
  assert.ok(!x.ok && !/engel/i.test(x.error));
  assert.ok(!(await a.send('safety:block', { ref: refs.ali })).ok, 'Kendini engelleyemez');
  assert.ok((await a.send('safety:unblock', { ref: refs.veli })).ok);
  assert.ok((await v.send('duel:invite', { athleteId: v.id, opponentId: a.id })).ok);
  await v.send('duel:cancelInvite', { athleteId: v.id });
  console.log('✅ 2. Engelleme iki yönde çalışıyor ve geri alınabiliyor');

  // 3. Şikâyet: yalnızca kimliği belli olan gönderir, yalnızca antrenör görür
  const queue = async () => (await call('GET', '/api/admin/reports', { admin })).reports;
  const anonymous = await new Promise((r) => bad.emit('safety:report', { ref: refs.veli, kind: 'name' }, r));
  assert.ok(!anonymous.ok);
  assert.ok(!(await a.send('safety:report', { ref: refs.veli, kind: 'photo' })).ok, 'Fotoğrafı olmayan fotoğraftan şikâyet edilemez');
  assert.ok(!(await a.send('safety:report', { ref: refs.veli, kind: 'x' })).ok);
  await call('PUT', '/api/profile/photo', { token: veli.token, body: { image: jpeg() } });
  assert.ok((await a.send('safety:report', { ref: refs.veli, kind: 'photo', note: 'Bu siktir yazılı', block: true })).ok);
  assert.ok((await guest.send('safety:report', { ref: refs.veli, kind: 'photo' })).ok);
  let [r, ...rest] = await queue();
  assert.deepStrictEqual([rest.length, r.name, r.kind, r.reporters.map((p) => [p.name, p.note])], [0, 'Veli Taş', 'photo', [['Ali Can', 'Bu siktir yazılı'], ['Misafir Okçu', '']]]);
  assert.strictEqual(a.mine.blocked.length, 1);
  assert.strictEqual((await call('GET', '/api/admin/reports', { token: ali.token })).status, 401);
  assert.strictEqual((await call('POST', `/api/admin/reports/${r.id}/close`, { token: ali.token })).status, 401);

  // 4. Kaldırma: bakılan fotoğraf değiştiyse kaldırılmaz; kaldırılınca sonraki onay bekler
  const remove = (photoId) => call('POST', `/api/admin/reports/${r.id}/remove-photo`, { admin, body: { photoId } });
  assert.strictEqual((await remove('baska')).status, 409);
  assert.strictEqual((await remove(r.photo.split('/').pop())).status, 200);
  assert.strictEqual((await row(v.id)).photo, undefined);
  assert.strictEqual((await queue()).length, 0);
  assert.ok((await call('PUT', '/api/profile/photo', { token: veli.token, body: { image: jpeg() } })).photoStatus.pending);
  console.log('✅ 3. Şikâyet edilen fotoğraf kaldırılıyor, sonraki onay bekliyor');

  // 5. Ad gizleme: misafirin telefonu eski adı yeniden gönderse de gizli kalır
  await a.send('safety:report', { ref: refs.guest, kind: 'name' });
  [r] = await queue();
  await call('POST', `/api/admin/reports/${r.id}/hide-name`, { admin });
  await until('haber', async () => guest.edited.length === 1);
  const hidden = (await row(guest.id)).name;
  assert.match(hidden, /^İsimsiz Sporcu \d{4}$/);
  assert.strictEqual((await guest.join('Misafir Okçu')).athlete.name, hidden);
  assert.strictEqual((await guest.join('Gerçek Ad')).athlete.name, 'Gerçek Ad');
  await a.send('safety:report', { ref: refs.veli, kind: 'name' });
  [r] = await queue();
  await call('POST', `/api/admin/reports/${r.id}/hide-name`, { admin });
  assert.match((await row(v.id)).name, /^İsimsiz Sporcu/);
  assert.match((await call('GET', '/api/profile/me', { token: veli.token })).profile.name, /^İsimsiz Sporcu/);
  console.log('✅ 4. Uygunsuz ad gizleniyor');

  // 6. Üst üste şikâyet sınırlı
  const results = [];
  for (let i = 0; i < 12; i += 1) results.push((await v.send('safety:report', { ref: refs.ali, kind: 'behavior' })).ok);
  assert.ok(results[0] && !results[11]);
  assert.strictEqual((await queue()).length, 1, 'Aynı kişinin tekrarı tek şikâyettir');

  // 7. İletişim adresi yalnızca yöneticinin yazdığıdır
  const owner = (await call('POST', '/api/owner/login', { body: { password: 'yonetici-sifresi' } })).token;
  const site = async () => (await fetch(`${BASE}/js/site.js`)).text();
  assert.ok((await site()).includes('"contact":""'));
  assert.strictEqual((await call('PUT', '/api/owner/contact', { token: admin, body: { email: 'a@b.co' } })).status, 401);
  assert.strictEqual((await call('PUT', '/api/owner/contact', { token: owner, body: { email: 'adres değil' } })).status, 400);
  await call('PUT', '/api/owner/contact', { token: owner, body: { email: '', controller: 'Örnek Kulüp' } });
  assert.strictEqual((await call('PUT', '/api/owner/contact', { token: owner, body: { email: 'iletisim@ornek.com' } })).contact, 'iletisim@ornek.com');
  assert.ok((await site()).includes('"controller":"Örnek Kulüp"'), 'yalnızca adres değişince ad durmalı');
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).clubs[0].reports, 1);
  console.log('✅ 5. Sınırlar ve iletişim adresi');

  // 8. Bireysel Okçu alanı: şikâyeti yönetici görür, engellenen kişi düelloya çağıramaz
  const SOLO = '/k/BIREYSEL';
  const soloReg = (username, name) => call('POST', `${SOLO}/api/profile/register`, { body: { username, password: 'okcu-123', name } });
  assert.strictEqual((await soloReg('kotu', 'Siktir Git')).badWords, true);
  const can = await soloReg('can', 'Can Yay');
  const ece = await soloReg('ece', 'Ece Ok');
  const c = await join('', { profileToken: can.token }, SOLO);
  const e = await join('', { profileToken: ece.token }, SOLO);
  const photo = () => call('PUT', `${SOLO}/api/profile/photo`, { token: ece.token, body: { image: jpeg() } });
  assert.ok((await photo()).profile?.photo !== null);
  const soloInvite = () => e.send('duel:invite', { athleteId: e.id, opponentId: c.id, viaLink: true });
  assert.ok((await soloInvite()).ok);
  await until('bireysel davet', async () => c.duel.incoming.length === 1);
  const soloRef = c.duel.incoming[0].ref;
  assert.ok((await c.send('safety:report', { ref: soloRef, kind: 'photo', block: true })).ok);
  await until('bireysel davetin düşmesi', async () => c.duel.incoming.length === 0);
  assert.ok(!(await soloInvite()).ok);
  const soloQueue = async () => call('GET', `${SOLO}/api/admin/reports`, { admin: owner });
  const [sr] = (await soloQueue()).reports;
  assert.strictEqual(sr.name, 'Ece Ok');
  assert.strictEqual((await call('GET', `${SOLO}/api/admin/reports`, { admin })).status, 401, 'kulüp antrenörü göremez');
  assert.strictEqual((await call('GET', '/api/owner/clubs', { token: owner })).clubs.find((x) => x.isSolo).reports, 1);
  assert.strictEqual((await call('POST', `${SOLO}/api/admin/reports/${sr.id}/remove-photo`, { admin: owner, body: { photoId: sr.photo.split('/').pop() } })).status, 200);
  assert.ok((await photo()).photoStatus.pending);
  await e.send('safety:report', { ref: c.mine.me, kind: 'behavior' });
  assert.strictEqual((await soloQueue()).reports.length, 1);
  console.log('✅ 6. Bireysel Okçu alanında şikâyeti yönetici görüyor, engelleme çalışıyor');

  // 9. Disk silinse de şikâyet, engel ve adres Drive yedeğinden döner
  await until('Drive yedeği', async () => {
    const { backupState: b } = JSON.parse(fs.readFileSync(DRIVE, 'utf8'));
    return Object.values(b.reports).some((x) => x.status === 'open') && Object.values(b.blocks).some((x) => !x.removed) && b.site.contact.email && Object.values(b.site.solo.reports).some((x) => x.status === 'open') && Object.keys(b.site.solo.blocks).length;
  });
  for (const s of sockets.splice(0)) s.disconnect();
  const exited = new Promise((done) => server.once('exit', done));
  server.kill('SIGKILL');
  await exited;
  await start();
  admin = await coachLogin();
  assert.strictEqual((await queue()).length, 1);
  assert.ok((await site()).includes('iletisim@ornek.com'));
  const again = await join('', { profileToken: ali.token });
  assert.strictEqual(again.mine.blocked.length, 1);

  const soloAgain = await join('', { profileToken: can.token }, SOLO);
  assert.strictEqual(soloAgain.mine.blocked.length, 1);
  const owner2 = (await call('POST', '/api/owner/login', { body: { password: 'yonetici-sifresi' } })).token;
  assert.strictEqual((await call('GET', `${SOLO}/api/admin/reports`, { admin: owner2 })).reports.length, 1);

  // 10. Hesap silinince şikâyet ve engel kayıtları da gider
  await call('DELETE', `/api/admin/profiles/${ali.profile.id}`, { admin });
  assert.strictEqual((await queue()).length, 0);
  await until('silinen hesabın izi', async () => {
    const { reports, blocks } = JSON.parse(fs.readFileSync(DRIVE, 'utf8')).backupState;
    return !JSON.stringify({ reports, blocks }).includes(ali.profile.id);
  });
  console.log('✅ 7. Yeniden başlatma ve hesap silme');
}

run()
  .then(() => console.log('\n🎉 Şikâyet ve engelleme testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Şikâyet ve engelleme testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const s of sockets) s.disconnect();
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
