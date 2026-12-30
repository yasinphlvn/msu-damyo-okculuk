/* ==========================================================================
   Final Gecesi testi: son ok hesabı, yayının yetkisi, gizli oklar,
   ayrı izinli canlı nabız. Kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const Rules = require('../public/js/final-rules');

const PORT = 3978;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-final-'));
const sockets = [];
let server;

function testRules() {
  const T = ['10', '10', '10'];
  const set = (a, b) => ({ a, b });
  const recurve = (sets, shootOffs = [], selfJudged = true) => ({ setSystem: true, selfJudged, sets, shootOffs });
  const needs = (m, side) => Rules.lastArrowNeeds(m, m.sets.length + m.shootOffs.length - 1, side);

  assert.deepStrictEqual(Rules.scoreAfter(recurve([set(T, ['9', '9', '9']), set(T, T)]), 2), { a: 3, b: 1 });
  assert.deepStrictEqual(Rules.matchPoint(recurve([set(T, ['1', '1', '1'])]), 1), []);
  assert.deepStrictEqual(Rules.matchPoint(recurve([set(T, ['1', 'M', 'M']), set(T, ['1', 'M', 'M'])]), 2), ['a']);
  // 4-0: gerideki sporcu berabere kalırsa 5-1 olur ve maç sürer
  const two = [set(T, ['1', '1', '1']), set(T, ['1', '1', '1'])];
  assert.deepStrictEqual(needs(recurve([...two, set(['9', '9', '9'], ['10', '9', '5'])]), 'b'), { goal: 'stay', value: '8' });
  // 5-1: berabere kalmak yetmez
  assert.deepStrictEqual(needs(recurve([...two, set(T, T), set(['9', '9', '9'], ['10', '9', '5'])]), 'b'), { goal: 'stay', value: '9' });
  // 4-4: seti alan kazanır
  const level = [...two, set(['1', '1', '1'], T), set(['1', '1', '1'], T)];
  assert.deepStrictEqual(needs(recurve([...level, set(['9', '9', '9'], ['10', '9', '5'])]), 'b'), { goal: 'win', value: '9' });
  assert.strictEqual(needs(recurve([...level, set(T, ['5', '5', '5'])]), 'b'), null, 'Olanaksız beklenti söylenmez');
  // Tek ok: düelloda X 10'u geçer, hakemli maçta geçmez
  const five = Array(5).fill(set(T, T));
  assert.deepStrictEqual(needs(recurve(five, [set('8', 'X')]), 'b'), { goal: 'win', value: '9' });
  assert.deepStrictEqual(needs(recurve(five, [set('10', 'X')]), 'b'), { goal: 'win', value: 'X' });
  assert.deepStrictEqual(needs(recurve(five, [set('X', 'X')]), 'b'), { goal: 'level', value: 'X' });
  assert.deepStrictEqual(needs(recurve(five, [set('10', '10')], false), 'b'), { goal: 'level', value: '10' });
  // Makaralı yay: yalnızca son sette toplam puana bakılır
  const total = (last) => ({ setSystem: false, selfJudged: true, sets: [...Array(4).fill(set(T, ['10', '10', '9'])), last], shootOffs: [] });
  assert.deepStrictEqual(needs(total(set(['9', '8', '8'], ['10', '10', '9'])), 'b'), { goal: 'win', value: '10' });
  assert.strictEqual(Rules.lastArrowNeeds(total(set(T, T)), 2, 'b'), null);
  console.log('✅ 1. Maç seti ve son ok hesabı');
}

async function call(method, url, { body, token } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Okzar-Watch': '6', ...(token ? { Authorization: `Bearer ${token}`, 'x-admin-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`Beklenen durum gelmedi: ${label}`);
}

function connect() {
  const s = io(BASE, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
}

function screen() {
  const s = { socket: connect(), matches: null, pulses: [] };
  s.socket.on('final:update', (m) => (s.matches = m));
  s.socket.on('final:pulse', (p) => (s.pulses = p));
  return s;
}

async function archer(username, name) {
  const { token } = await call('POST', '/api/profile/register', { body: { username, password: 'okcu-123', name } });
  const socket = connect();
  const res = await socket.timeout(5000).emitWithAck('athlete:join', { mode: 'competition', disciplineId: 'recurve_indoor', profileToken: token });
  assert.ok(res.ok, res.error);
  const { pairId, code } = await call('POST', '/api/watch/pair/start');
  await call('POST', '/api/profile/watch', { token, body: { code, pulseConsent: true } });
  const watch = (await call('POST', '/api/watch/pair/poll', { body: { pairId } })).token;
  return {
    id: res.athlete.id,
    token,
    watch,
    emit: (event, payload) => socket.timeout(5000).emitWithAck(event, { athleteId: res.athlete.id, profileToken: token, ...payload }),
    pulse: async (cardId, bpm) => (await call('POST', '/api/watch/pulse', { token: watch, body: { cardId, bpm } })).shown,
    live: async () => (await call('GET', '/api/watch/state', { token: watch })).livePulse,
    consent: (livePulseConsent) => call('PUT', '/api/profile/watch', { token, body: { livePulseConsent } }),
  };
}

async function main() {
  testRules();
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) {
    assert.ok(i < 100, 'Sunucu açılmadı');
    await new Promise((r) => setTimeout(r, 100));
  }
  const { token: coach } = await call('POST', '/api/admin/login', { body: { pin: '2026' } });
  const deniz = await archer('deniz', 'Deniz Demir');
  const mert = await archer('mert', 'Mert Kaya');
  await deniz.emit('duel:invite', { opponentId: mert.id });
  await mert.emit('duel:invite', { opponentId: deniz.id });

  const stranger = screen();
  stranger.socket.emit('final:watch', { token: 'yok' });
  stranger.socket.emit('final:watch', null);
  const tv = screen();
  tv.socket.emit('final:watch', { token: coach });
  await until(() => tv.matches?.length === 1, 'yayın açıldı');
  const { id, sides, stake } = tv.matches[0];
  assert.deepStrictEqual([sides.a.name, sides.b.name, sides.a.stats, stake], ['Deniz Demir', 'Mert Kaya', null, 'vacant']);
  const duelId = id.slice(5);

  // Sporcular perdeyi görür: tamamlanmamış setin okları yayına gitmez
  await deniz.emit('duel:submit', { duelId, setIndex: 0, arrows: ['X', '10', '9'] });
  await until(() => tv.matches[0].locked.a, 'kilit');
  assert.deepStrictEqual([tv.matches[0].sets, tv.matches[0].locked.b], [[], false]);
  assert.ok(!JSON.stringify(tv.matches).includes('"X"'));
  await mert.emit('duel:submit', { duelId, setIndex: 0, arrows: ['8', '8', '8'] });
  await until(() => tv.matches[0].sets.length === 1, 'set açıldı');
  assert.ok(!/profileId|athleteId|username/.test(JSON.stringify(tv.matches)));
  assert.strictEqual(stranger.matches, null, 'Girişi olmayan ekran yayını alamaz');
  console.log('✅ 2. Yayın yetkisi ve gizli oklar');

  // Nabız kaydı izni canlı gösterime yetmez
  assert.deepStrictEqual([await deniz.live(), await deniz.pulse(id, 120)], [false, false]);
  assert.strictEqual((await deniz.consent(true)).watch.livePulseConsent, true);
  assert.strictEqual((await call('GET', '/api/profile/me', { token: deniz.token })).watch.pulseConsent, true, 'Kayıt izni değişmemeli');
  assert.strictEqual(await deniz.live(), true);
  assert.strictEqual(await deniz.pulse(id, 128), true);
  await until(() => tv.pulses.length === 1, 'nabız perdede');
  assert.deepStrictEqual([tv.pulses[0].id, tv.pulses[0].side, tv.pulses[0].bpm], [id, 'a', 128]);
  assert.deepStrictEqual([await deniz.pulse(id, 400), await deniz.pulse('duel:yok', 120), await deniz.pulse('duel:__proto__', 120)], [false, false, false]);
  assert.strictEqual(await mert.pulse(id, 120), false, 'İzin vermeyenin nabzı gösterilmez');
  assert.deepStrictEqual(stranger.pulses, []);
  await deniz.consent(false);
  await until(() => tv.pulses.length === 0, 'izin geri alınınca nabız silinir');
  assert.strictEqual(await deniz.pulse(id, 128), false);
  await deniz.consent(true);
  assert.ok(!fs.readdirSync(TMP, { recursive: true }).some((f) => fs.statSync(path.join(TMP, f)).isFile() && /"bpm"/.test(fs.readFileSync(path.join(TMP, f), 'utf8'))), 'Canlı nabız saklanmaz');
  console.log('✅ 3. Canlı nabız yalnızca ayrı izinle');

  // Perde kapanınca saatten nabız istenmez
  tv.socket.disconnect();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepStrictEqual([await deniz.live(), await deniz.pulse(id, 128)], [false, false]);
  tv.socket.connect();
  await new Promise((r) => tv.socket.once('connect', r));
  tv.socket.emit('final:watch', { token: coach });
  await until(() => tv.matches[0]?.sets.length === 1, 'yeniden bağlandı');
  for (const setIndex of [1, 2]) {
    await deniz.emit('duel:submit', { duelId, setIndex, arrows: ['10', '10', '10'] });
    await mert.emit('duel:submit', { duelId, setIndex, arrows: ['8', '8', '8'] });
  }
  await until(() => tv.matches[0].winner === 'a', 'kazanan');
  assert.deepStrictEqual([tv.matches[0].belt, tv.matches[0].sets.length], ['won', 3]);
  assert.strictEqual(await deniz.pulse(id, 128), false, 'Biten maçta nabız alınmaz');
  console.log('✅ 4. Perde kapanınca nabız durur, sonuç ve kemer yayında');
}

main()
  .then(() => console.log('\n🎉 Final Gecesi testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Final Gecesi testi başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((s) => s.disconnect());
    server?.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
