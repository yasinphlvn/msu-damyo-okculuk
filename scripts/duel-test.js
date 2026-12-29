/* ==========================================================================
   Düello testi: davet, ret, gizli oklar, tek ok, çekilme ve yetki.
   Kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 3986;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-duel-'));
const HIGH = ['10', '10', '10'];
const LOW = ['8', '8', '8'];

let server = null;
const phones = [];

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) {
    assert.ok(i < 100, 'Sunucu açılmadı');
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function phone(name, disciplineId = 'recurve_indoor', mode = 'competition') {
  const socket = io(BASE, { transports: ['websocket'], forceNew: true });
  const p = { socket, name, state: null, notices: [], deviceKey: name.repeat(40).slice(0, 48) };
  socket.on('duel:state', (s) => (p.state = s));
  socket.on('duel:notice', (n) => p.notices.push(n.message));
  p.join = async () => {
    const res = await socket.timeout(5000).emitWithAck('athlete:join', { name, mode, disciplineId, deviceKey: p.deviceKey });
    assert.ok(res.ok, res.error);
    p.id = res.athlete.id;
  };
  p.emit = (event, payload) => socket.timeout(5000).emitWithAck(event, { athleteId: p.id, deviceKey: p.deviceKey, ...payload });
  p.ok = async (event, payload) => {
    const res = await p.emit(event, payload);
    assert.ok(res.ok, `${event}: ${res.error}`);
  };
  p.fails = async (event, payload, pattern) => {
    const res = await p.emit(event, payload);
    assert.strictEqual(res.ok, false, `${event} reddedilmeliydi`);
    assert.match(res.error, pattern);
  };
  phones.push(p);
  await p.join();
  return p;
}

async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`Beklenen durum gelmedi: ${label}`);
}

async function main() {
  await startServer();
  // Telefonlar her açılışta güncel dosyayı sorar ve arayüz sürümünü öğrenir
  assert.strictEqual((await fetch(`${BASE}/`)).headers.get('cache-control'), 'no-cache');
  const visitor = io(BASE, { transports: ['websocket'], forceNew: true });
  phones.push({ socket: visitor });
  assert.match(await new Promise((resolve) => visitor.once('app:version', resolve)), /^[0-9a-f]{12}$/);
  const ali = await phone('Ali Kaya');
  const ece = await phone('Ece Demir', 'recurve_indoor', 'training');
  const can = await phone('Can Er');
  const other = await phone('Mert Ak', 'compound_indoor');
  const duelOf = (p) => p.state.duels[0];

  // Davet kuralları
  await ali.fails('duel:invite', { opponentId: ali.id }, /Kendini/);
  await ali.fails('duel:invite', { opponentId: other.id }, /aynı kategoride/);
  await ali.fails('duel:invite', { opponentId: 'yok' }, /bulunamadı/);
  await can.fails('duel:invite', { athleteId: ali.id, opponentId: ece.id }, /yalnızca sahibi/);
  await ali.ok('duel:invite', { opponentId: ece.id });
  await until(() => ece.state.incoming[0]?.name === 'Ali Kaya' && ali.state.outgoing, 'davet ulaştı');
  await can.fails('duel:respond', { inviteId: ece.state.incoming[0].id, accept: true }, /süresi doldu/);
  await ece.ok('duel:respond', { inviteId: ece.state.incoming[0].id, accept: false });
  await until(() => ali.notices.length === 1 && !ali.state.outgoing, 'ret bildirimi');
  await ali.fails('duel:invite', { opponentId: ece.id }, /az önce reddetti/);
  await ali.ok('duel:invite', { opponentId: can.id });
  await ali.ok('duel:cancelInvite');
  await until(() => can.state.incoming.length === 0 && !ali.state.outgoing, 'davet geri çekildi');
  console.log('✅ 1. Davet, ret, geri çekme ve yetki');

  // Karşılıklı davet düelloyu başlatır; rakibin okları set bitene kadar gizlidir
  await ali.ok('duel:invite', { opponentId: can.id });
  await can.ok('duel:invite', { opponentId: ali.id });
  await until(() => ali.state.duels.length === 1 && can.state.duels.length === 1, 'düello başladı');
  await ece.fails('duel:invite', { opponentId: ali.id }, /başka bir düelloda/);
  const id = duelOf(ali).id;
  await ali.ok('duel:submit', { duelId: id, setIndex: 0, arrows: HIGH });
  await until(() => duelOf(can).sets[0]?.opponentReady, 'rakip hazır');
  assert.strictEqual(JSON.stringify(can.state).includes('"10"'), false, 'Rakibin okları erken görünmemeli');
  await ece.fails('duel:submit', { duelId: id, setIndex: 0, arrows: HIGH }, /bulunamadı/);
  await can.ok('duel:submit', { duelId: id, setIndex: 0, arrows: LOW });
  await until(() => duelOf(can).sets[0].opponent && duelOf(ali).score.me === 2, 'set açıldı');
  assert.deepStrictEqual(duelOf(can).score, { me: 0, opponent: 2 });
  console.log('✅ 2. Düello başlıyor, oklar set tamamlanınca iki tarafa açılıyor');

  // 5-5 eşitlik: aynı ok yeniden atılır, X 10'u geçer
  const play = async (setIndex, mine, foe, shootOff = false) => {
    await ali.ok('duel:submit', { duelId: id, shootOff, setIndex, arrows: mine });
    await can.ok('duel:submit', { duelId: id, shootOff, setIndex, arrows: foe });
  };
  await play(1, LOW, HIGH);
  for (const i of [2, 3, 4]) await play(i, HIGH, HIGH);
  await until(() => duelOf(ali).phase === 'shootoff', 'tek ok');
  await play(0, ['10'], ['10'], true);
  await play(1, ['10'], ['X'], true);
  await until(() => duelOf(can).result === 'win' && duelOf(ali).result === 'loss', 'sonuç');
  const boards = await (await fetch(`${BASE}/api/leaderboards`)).json();
  assert.strictEqual(JSON.stringify(boards).includes('"totalScore":10'), false, 'Düello sıralamayı etkilememeli');
  console.log('✅ 3. Eşitlikte tek ok, X üstünlüğü ve sonuç');

  // Çekilen kaybeder; kopan sporcu geri gelince düello sürer
  await ece.ok('duel:invite', { opponentId: ali.id });
  await until(() => ali.state.incoming.length === 1, 'yeni davet');
  await ali.ok('duel:respond', { inviteId: ali.state.incoming[0].id, accept: true });
  await until(() => duelOf(ece)?.opponent.online, 'ikinci düello');
  ali.socket.disconnect();
  await until(() => !duelOf(ece).opponent.online, 'rakip koptu');
  assert.strictEqual(duelOf(ece).canLeaveFreely, false, 'Kısa kopma düelloyu düşürmemeli');
  ali.socket.connect();
  await ali.join();
  await until(() => duelOf(ece).opponent.online && !duelOf(ali).result, 'rakip döndü');
  await ali.ok('duel:leave', { duelId: duelOf(ali).id });
  await until(() => duelOf(ece).result === 'win' && duelOf(ece).forfeit, 'çekilme');

  // Bağlantıyla gelen davet çevrimdışı sporcuyu bekler
  can.socket.disconnect();
  await new Promise((r) => setTimeout(r, 100));
  await ece.fails('duel:invite', { opponentId: can.id }, /çevrimdışı/);
  await ece.ok('duel:invite', { opponentId: can.id, viaLink: true });
  can.state = null;
  can.socket.connect();
  await can.join();
  await until(() => can.state?.incoming.length === 1, 'bağlantı daveti');
  console.log('✅ 4. Çekilme, kopup geri gelme ve bağlantıyla davet');
}

main()
  .then(() => console.log('\n🎉 Düello testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Düello testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    phones.forEach((p) => p.socket.disconnect());
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
