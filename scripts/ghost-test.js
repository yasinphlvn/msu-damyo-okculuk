/* ==========================================================================
   Hayalet Rakip testi: en iyi 15 ok, kemer sahibinin izni, gizli oklar,
   yarıda bırakma, yeniden başlatma ve Drive arşivinden eski rekor.
   Kendi sunucusunu ve sahte Drive'ı geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { bestRunOf } = require('../lib/ghosts');

const PORT = 3976;
const DRIVE_PORT = 3975;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-ghost-'));
const DB_FILE = path.join(TMP, 'archery-db.json');
const HIGH = ['X', '10', '10'];
const MID = ['9', '9', '9'];
const LOW = ['7', '7', '7'];

function runs() {
  const end = (arrows) => ({ arrows, recordedAt: '2027-01-01T10:00:00Z' });
  assert.strictEqual(bestRunOf([]), null);
  assert.strictEqual(bestRunOf(Array(4).fill(end(HIGH))), null, '15 oktan az');
  const best = bestRunOf([LOW, HIGH, HIGH, MID, HIGH, HIGH, LOW, LOW].map(end));
  assert.deepStrictEqual([best.total, best.xs, best.arrows.length], [147, 4, 15], 'art arda en iyi 5 set');
  // 6 okluk seri dengeli iki sete ayrılır
  const outdoor = bestRunOf(Array(3).fill(end(['X', '10', '9', '8', '7', '6'])));
  assert.deepStrictEqual(outdoor.arrows.slice(0, 6), ['X', '9', '7', '10', '8', '6']);
  console.log('✅ 1. Rekor seri: art arda en iyi 15 ok');
}

let server = null;
const sockets = [];

async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`Beklenen durum gelmedi: ${label}`);
}

async function startServer(extra = {}, preload = []) {
  server = spawn(process.execPath, [...preload, 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '', ...extra },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  await until(() => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false), 'sunucu');
}

async function stopServer() {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await gone;
}

/** username yoksa misafir */
async function archer(name, username, disciplineId = 'recurve_indoor') {
  let token = null;
  if (username) {
    const res = await fetch(`${BASE}/api/profile/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'gizli123', name }) });
    token = (await res.json()).token;
    assert.ok(token, 'kayıt');
  }
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(socket);
  const p = { socket, name, ghost: null, state: null, notices: [], proof: { deviceKey: name.repeat(40).slice(0, 48), ...(token ? { profileToken: token } : {}) } };
  socket.on('ghost:state', (s) => (p.ghost = s));
  socket.on('duel:state', (s) => (p.state = s));
  socket.on('duel:notice', (n) => p.notices.push(n.message));
  p.join = async (discipline = disciplineId) => {
    const res = await socket.timeout(5000).emitWithAck('athlete:join', { name, mode: 'training', disciplineId: discipline, ...p.proof });
    assert.ok(res.ok, res.error);
    p.id = res.athlete.id;
    await until(() => p.ghost?.athleteId === p.id, 'hayalet durumu');
  };
  p.emit = (event, payload) => socket.timeout(5000).emitWithAck(event, { athleteId: p.id, ...p.proof, ...payload });
  p.ok = async (event, payload) => {
    const res = await p.emit(event, payload);
    assert.ok(res.ok, `${event}: ${res.error}`);
  };
  p.fails = async (event, payload, pattern) => {
    const res = await p.emit(event, payload);
    assert.strictEqual(res.ok, false, `${event} reddedilmeliydi`);
    assert.match(res.error, pattern);
  };
  p.shoot = async (...ends) => {
    for (const arrows of ends) await p.ok('score:submitEnd', { arrows });
  };
  p.duel = () => p.ghost.duels[0];
  p.set = (setIndex, arrows, shootOff = false) => p.ok('ghost:submit', { duelId: p.duel().id, setIndex, arrows, shootOff });
  await p.join();
  return p;
}

async function beat(winner, loser, sets) {
  await winner.ok('duel:invite', { opponentId: loser.id });
  await loser.ok('duel:invite', { opponentId: winner.id });
  await until(() => winner.state.duels.some((d) => !d.result), 'düello');
  const duelId = winner.state.duels.find((d) => !d.result).id;
  await winner.fails('ghost:start', { kind: 'own' }, /süren düellonu/);
  for (let setIndex = 0; setIndex < sets; setIndex += 1) {
    await winner.ok('duel:submit', { duelId, setIndex, arrows: HIGH });
    await loser.ok('duel:submit', { duelId, setIndex, arrows: LOW });
  }
}

async function play() {
  await startServer();
  const ali = await archer('Ali Kaya', 'ali.kaya');
  const ece = await archer('Ece Demir', 'ece.demir');
  const guest = await archer('Misafir Can');
  const mak = await archer('Naz Er', 'naz.er', 'compound_indoor');

  // Kendi rekoru
  await ali.fails('ghost:start', { kind: 'own' }, /art arda 15 ok/);
  await ali.shoot(HIGH, MID, MID, MID, MID);
  await until(() => ali.ghost.own?.total === 138, 'rekor');
  assert.strictEqual(ali.ghost.consent, false, 'izin kendiliğinden verilmez');
  await ali.ok('ghost:start', { kind: 'own' });
  await until(() => ali.duel(), 'hayalet düello');
  assert.strictEqual(JSON.stringify(ali.duel()).includes('"10"'), false, 'hayaletin okları önceden gönderilmez');
  await ali.fails('ghost:start', { kind: 'own' }, /süren hayalet/);
  await ece.fails('ghost:submit', { duelId: ali.duel().id, setIndex: 0, arrows: HIGH }, /bulunamadı/);
  await ece.fails('ghost:submit', { athleteId: ali.id, duelId: ali.duel().id, setIndex: 0, arrows: HIGH }, /yalnızca sahibi/);
  await ali.fails('ghost:submit', { duelId: ali.duel().id, setIndex: 1, arrows: HIGH }, /Sıradaki set/);
  await ali.set(0, HIGH);
  await ali.set(0, HIGH); // yanıtı kaybolan istek
  await until(() => ali.duel().sets.length === 1, 'set açıldı');
  assert.deepStrictEqual(ali.duel().sets[0].opponent, HIGH);
  assert.deepStrictEqual(ali.duel().score, { me: 1, opponent: 1 });
  // 5-5: hayalet kendi serisinden bir ok atar
  await ali.set(1, HIGH);
  await ali.set(2, LOW);
  await ali.set(3, HIGH);
  await ali.set(4, LOW);
  await until(() => ali.duel().phase === 'shootoff', 'tek ok');
  await ali.set(0, ['M'], true);
  await until(() => ali.duel().result === 'loss', 'sonuç');
  assert.ok(['X', '10', '9'].includes([ali.duel().shootOffs[0].opponent].flat()[0]));
  const board = (await (await fetch(`${BASE}/api/leaderboards`)).json()).boards.training.recurve_indoor.find((r) => r.id === ali.id);
  assert.deepStrictEqual([board.arrowsShot, board.totalScore, board.inDuel], [15, 138, false], 'skor kartı değişmez');
  assert.strictEqual(ali.ghost.own.total, 138, 'rekor değişmez');

  // Misafir yalnızca açık kartıyla yarışır ve izin veremez
  await guest.shoot(MID, MID, MID, MID, MID);
  await until(() => guest.ghost.own?.total === 135, 'misafir rekoru');
  await guest.fails('ghost:consent', { allowed: true }, /kayıtlı sporcular/);
  assert.strictEqual(guest.ghost.consent, null);
  // Bırakılan düello yenilgi sayılmaz
  await guest.ok('ghost:start', { kind: 'own' });
  await until(() => guest.duel(), 'misafir düellosu');
  await guest.ok('ghost:leave', { duelId: guest.duel().id });
  await until(() => guest.ghost.duels.length === 0, 'bırakıldı');
  console.log('✅ 2. Kendi rekoruna karşı düello, tek ok, misafir ve yarıda bırakma');

  // Kemer sahibi: izin verene kadar serisi kullanılamaz
  assert.strictEqual(ece.ghost.belt.status, 'vacant');
  await beat(ali, ece, 3);
  await until(() => ece.ghost.belt.status === 'private' && ali.ghost.belt.status === 'mine', 'kemer sahibi');
  assert.strictEqual(ece.ghost.belt.run, null, 'izinsiz puan gösterilmez');
  await ece.fails('ghost:start', { kind: 'belt' }, /kullanılamıyor/);
  await ece.fails('ghost:consent', { athleteId: ali.id, allowed: true }, /yalnızca sahibi/);
  await ali.ok('ghost:consent', { allowed: true });
  await until(() => ece.ghost.belt.status === 'ready', 'izin');
  assert.deepStrictEqual([ece.ghost.belt.name, ece.ghost.belt.run.total], ['Ali Kaya', 138]);
  assert.strictEqual(mak.ghost.belt.status, 'vacant', 'makaralı klasik kemerini görmez');
  await ali.fails('ghost:start', { kind: 'belt' }, /kullanılamıyor/);
  await ece.join('recurve_outdoor');
  assert.strictEqual(ece.ghost.belt.status, 'vacant', 'salon kemerinin sahibi açık havada görünmez');
  await ece.join();

  await ece.ok('ghost:start', { kind: 'belt' });
  await until(() => ece.duel(), 'kemer sahibine karşı');
  await ece.set(0, HIGH);
  await ece.set(1, HIGH);
  await ece.set(2, HIGH);
  await ece.set(3, HIGH);
  await until(() => ece.duel().result === 'win', 'galibiyet');
  assert.strictEqual((await (await fetch(`${BASE}/api/honors`)).json()).belts.recurve_indoor.holder.name, 'Ali Kaya', 'kemer el değiştirmez');

  // Süren düello yeniden başlatmada kalır, izin kalkınca biter
  await ece.ok('ghost:start', { kind: 'belt' });
  await until(() => !ece.duel().result, 'ikinci düello');
  await ece.set(0, HIGH);
  await stopServer();
  await startServer();
  for (const p of [ali, ece]) {
    await until(() => p.socket.connected, 'yeniden bağlandı');
    p.ghost = null;
    await p.join();
  }
  assert.strictEqual(ece.duel().sets.length, 1);
  assert.strictEqual(ali.ghost.consent, true);
  await ali.ok('ghost:consent', { allowed: false });
  await until(() => ece.ghost.duels.length === 0 && ece.ghost.belt.status === 'private', 'izin kalktı');
  assert.match(ece.notices.at(-1), /paylaşmayı kapattı/);
  console.log('✅ 3. Kemer sahibinin izni, yay ayrımı, yeniden başlatma');
  sockets.forEach((s) => s.disconnect());
  await stopServer();
}

/** Bu özellikten önce arşivlenen atışların rekoru Drive'dan bir kez okunur. */
async function oldRecords() {
  const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  const ali = Object.values(db.profiles).find((p) => p.name === 'Ali Kaya');
  const [session] = Object.values(ali.sessions).filter((s) => s.arrowsShot === 15);
  const record = db.history[session.id];
  delete session.run;
  db.athletes = {};
  db.history = {};
  fs.writeFileSync(DB_FILE, JSON.stringify(db));
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date(record.createdAt));
  const seed = path.join(TMP, 'drive.json');
  fs.writeFileSync(seed, JSON.stringify({ [`Atis_Arsivi_${parts}.json`]: { records: { [record.id]: record } } }));
  return { seed, sessionId: session.id, profileId: ali.id };
}

(async () => {
  runs();
  await play();
  const { seed, sessionId, profileId } = await oldRecords();
  await startServer({ GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec', FAKE_DRIVE_PORT: String(DRIVE_PORT), FAKE_DRIVE_SEED: seed }, ['-r', path.join(__dirname, 'fake-drive.js')]);
  await until(() => JSON.parse(fs.readFileSync(DB_FILE, 'utf8')).profiles[profileId].sessions[sessionId].run?.total === 138, 'arşivden rekor');
  console.log('✅ 4. Eski rekor Drive arşivinden okunuyor');
})()
  .then(() => console.log('\n🎉 Hayalet Rakip testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Test başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
