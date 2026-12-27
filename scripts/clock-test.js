/* ==========================================================================
   Resmî atış süresi testi: süreler, sinyaller, sıra, durdurma ve yetki.
   Kural hesapları sahte saatle, bağlantılar gerçek sunucuyla denenir.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { mock } = require('node:test');
const { io } = require('socket.io-client');
const { createShotClock } = require('../lib/shot-clock');

const PORT = 3979;
const BASE = `http://localhost:${PORT}`;
const DISCIPLINES = { recurve_indoor: { arrowsPerEnd: 3, officialEnds: 20 }, recurve_outdoor: { arrowsPerEnd: 6, officialEnds: 12 } };
const player = (id, mode = 'competition', disciplineId = 'recurve_indoor') => ({ id, mode, disciplineId, ends: [] });

function rules() {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  let perArrowSec = 30;
  let ticks = 0;
  let scorers = [];
  const match = { a: { athleteId: 'a', name: 'Ali', seed: 2 }, b: { athleteId: 'b', name: 'Ece', seed: 1 }, sets: [], winner: null, status: { phase: 'set', setIndex: 0, score: { a: 0, b: 0 } } };
  const clock = createShotClock({
    disciplines: DISCIPLINES,
    getPerArrowSec: () => perArrowSec,
    getMatch: () => ({ bracket: { id: 't', setSystem: true }, match }),
    getLiveMatch: (id) => (['a', 'b'].includes(id) ? { match } : null),
    getDuel: (id) => (['d1', 'd2'].includes(id) ? { id: 'duel', side: id === 'd1' ? 'a' : 'b', setSystem: true, match: { ...match, a: { athleteId: 'd1', name: 'D1' }, b: { athleteId: 'd2', name: 'D2' } } } : null),
    getScorers: () => scorers,
    onRangeChanged() {},
    onAthletesChanged() {},
    onTick: () => (ticks += 1),
  });
  const go = (sec) => mock.timers.tick(sec * 1000);
  const plan = () => clock.publicView().range.segments.map((s) => [s.phase, s.group || s.turn || '', s.ms && s.ms / 1000, s.sounds].join(' '));
  const seen = (p) => {
    const c = clock.clockFor(p);
    return c && `${c.phase} ${Math.round(c.remainingMs / 1000)}`;
  };
  const inn = player('x');

  // Salon: 3 ok 90 saniye
  clock.admin('start', { kind: 'qualification', venue: 'indoor', end: 1 });
  assert.deepStrictEqual(plan(), ['prepare  10 2', 'shoot  90 1', 'score   3']);
  assert.strictEqual(seen(inn), 'prepare 10');
  assert.strictEqual(seen(player('o', 'competition', 'recurve_outdoor')), null, 'Açık hava sporcusunu ilgilendirmez');
  assert.strictEqual(seen(player('t', 'training')), null, 'Antrenmana karışmaz');
  assert.throws(() => clock.admin('start', { kind: 'qualification' }), /süren atışı/);
  go(10);
  assert.strictEqual(seen(inn), 'shoot 90');
  go(60);
  assert.strictEqual(seen(inn), 'warning 30');
  assert.strictEqual(clock.clockFor(inn).totalMs, 90000);
  go(30);
  assert.strictEqual(seen(inn), 'stop 0');
  go(15);
  assert.strictEqual(seen(inn), null, 'Süre bitince saat puan girişine döner');
  assert.strictEqual(ticks, 5, 'komut, atış, uyarı, bitiş ve gizleme');

  // Açık hava, 40 saniye, AB/CD dönüşümü ve erken boşalan hat
  perArrowSec = 40;
  clock.admin('start', { kind: 'qualification', venue: 'outdoor', twoGroups: true, end: 2 });
  assert.deepStrictEqual(plan(), ['prepare CD 10 2', 'shoot CD 240 1', 'prepare AB 10 2', 'shoot AB 240 1', 'score   3']);
  go(100);
  clock.admin('advance', {});
  const outdoor = player('o', 'competition', 'recurve_outdoor');
  assert.strictEqual(seen(outdoor), 'prepare 10');
  assert.ok(clock.clockFor(outdoor).label.length <= 16);

  // Acil durdurma: kalan 2 ok için 80 saniye, hazırlık yeniden
  go(50);
  clock.admin('halt', {});
  assert.strictEqual(clock.publicView().range.segments.at(-1).sounds, 5);
  assert.strictEqual(clock.clockFor(outdoor).halted, true);
  go(500);
  assert.strictEqual(seen(outdoor), 'stop 0');
  clock.admin('resume', { arrowsLeft: 2 });
  assert.deepStrictEqual(plan(), ['prepare AB 10 2', 'shoot AB 80 1', 'score   3']);
  clock.admin('finish', {});
  assert.deepStrictEqual(plan(), ['prepare AB 10 2', 'score   3']);
  perArrowSec = 30;

  // Otomatik ilerleme: 3 dakika sayar; puanı eksik olan varsa bekler
  const range = () => clock.publicView().range;
  const score = (id) => {
    scorers = scorers.map((s) => (s.id === id ? { ...s, mark: `${s.mark}+` } : s));
    clock.scoresChanged();
  };
  const auto = { kind: 'qualification', venue: 'indoor', auto: true };
  clock.admin('clear', {});
  scorers = [{ id: 'x', name: 'X', mark: '0' }, { id: 'y', name: 'Y', mark: '0' }];
  clock.admin('start', { ...auto, end: 1 });
  assert.strictEqual(plan()[2], 'score  180 3');
  go(100);
  assert.deepStrictEqual(range().collecting.missing, ['X', 'Y']);
  assert.strictEqual(seen(inn), 'stop 0', 'Saat puan girişini gösterir');
  score('x');
  go(180);
  assert.strictEqual(range().collecting.hold, 'scores');
  go(600);
  assert.strictEqual(range().end, 1, 'Puan eksikken başlamaz');
  score('y');
  go(59);
  assert.strictEqual(range().end, 1);
  go(1);
  assert.strictEqual(range().end, 2, 'Son puandan 1 dakika sonra başlar');
  assert.strictEqual(seen(inn), 'prepare 10');
  score('x');
  clock.admin('finish', {});
  clock.admin('next', {});
  assert.strictEqual(range().end, 3);
  clock.admin('finish', {});
  assert.deepStrictEqual(range().collecting.missing, ['X'], 'Hakemin beklemeden geçtiği sporcu bekletmez');
  score('x');
  assert.strictEqual(range().segments.at(-1).ms, 60000);
  clock.admin('more', {});
  assert.strictEqual(range().segments.at(-1).ms, 120000);
  clock.admin('wait', {});
  go(900);
  assert.strictEqual(range().end, 3, 'Bekletilen seri başlamaz');
  clock.admin('more', {});
  go(60);
  assert.strictEqual(range().end, 4);
  scorers = [];
  clock.admin('clear', {});
  clock.admin('start', { ...auto, end: 19 });
  go(100 + 180);
  assert.strictEqual(range().end, 20, 'Uygulamaya puan girilmiyorsa 3 dakikada ilerler');
  go(100);
  assert.strictEqual(range().collecting, null, 'Son seriden sonra durur');
  scorers = [{ id: 'm', name: 'M', mark: 'set/0' }];
  clock.admin('start', { kind: 'match', auto: true, end: 1 });
  clock.admin('finish', {});
  scorers = [{ id: 'm', name: 'M', mark: 'shootoff/0', shootOff: true }];
  clock.scoresChanged();
  go(900);
  assert.strictEqual(range().end, 1, 'Tek oku hakem başlatır');
  scorers = [];
  clock.admin('clear', {});

  // Tek ok 30 saniye; yalnızca maçı olan sporcular görür
  clock.admin('start', { kind: 'match', shootOff: true });
  assert.strictEqual(plan()[1], 'shoot  30 1');
  assert.strictEqual(seen(inn), null);
  go(10);
  assert.strictEqual(seen(player('a')), 'shoot 30');
  clock.admin('clear', {});

  // Final: üst sıradaki başlar, ok başına 20 sn; atılan okta sinyal yok, dolan sürede var
  clock.admin('start', { kind: 'alternate', bracketId: 't', matchId: 'm' });
  assert.deepStrictEqual(plan(), ['prepare b 10 2', ...['b', 'a', 'b', 'a', 'b', 'a'].map((s) => `shoot ${s} 20 1`), 'score   3']);
  go(15);
  assert.strictEqual(seen(player('a')), 'wait 15');
  assert.strictEqual(clock.clockShot(player('a')), false, 'Sırası olmayan geçiremez');
  assert.strictEqual(clock.clockShot(player('b')), true);
  assert.strictEqual(seen(player('a')), 'shoot 20');
  assert.strictEqual(clock.publicView().range.segments[2].sounds, 0);
  go(20);
  assert.strictEqual(seen(player('b')), 'shoot 20');
  assert.strictEqual(clock.publicView().range.segments[3].sounds, 1);
  clock.admin('finish', {});
  match.sets.push({});
  match.status = { phase: 'set', setIndex: 1, score: { a: 0, b: 2 } };
  clock.admin('start', { kind: 'alternate', bracketId: 't', matchId: 'm' });
  assert.strictEqual(clock.publicView().range.first, 'a', 'Puanı düşük olan başlar');
  clock.admin('clear', {});

  // Düello: iki taraf hazır olunca başlar
  const [d1, d2] = [player('d1'), player('d2')];
  clock.duel(d1, 'ready', {});
  assert.strictEqual(clock.viewFor(d2).duel.ready.opponent, true);
  clock.duel(d2, 'order', { alternate: true });
  assert.strictEqual(clock.viewFor(d2).duel.ready.opponent, false, 'Düzen değişince onay yenilenir');
  clock.duel(d2, 'order', { alternate: false });
  clock.duel(d1, 'ready', {});
  clock.duel(d2, 'ready', {});
  assert.strictEqual(seen(d1), 'prepare 10');
  go(20);
  clock.duel(d1, 'shot', {});
  assert.strictEqual(seen(d1), 'shoot 80', 'Rakip atarken süre sürer');
  clock.duel(d2, 'shot', {});
  assert.strictEqual(seen(d1), 'stop 0');

  // Antrenman: isteğe bağlı ve kişisel
  const t = player('t', 'training', 'recurve_outdoor');
  assert.throws(() => clock.train(player('c'), 'start', {}), /yalnızca antrenmanda/);
  clock.train(t, 'start', {});
  go(10);
  assert.strictEqual(seen(t), 'shoot 180');
  clock.train(t, 'shot', {});
  go(15);
  assert.strictEqual(clock.viewFor(t).main, null);
  mock.timers.reset();
  console.log('✅ 1. Süreler, sinyal sayıları, sıra ve durdurma kurala uygun');
}

async function network() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-clock-'));
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmp, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  const sockets = [];
  const connect = () => {
    const socket = io(BASE, { transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    return socket;
  };
  const until = async (check, label) => {
    for (let i = 0; !check(); i += 1) {
      assert.ok(i < 100, `Beklenen durum gelmedi: ${label}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) {
      assert.ok(i < 100, 'Sunucu açılmadı');
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.strictEqual((await fetch(`${BASE}/sure`)).status, 200);
    const { token } = await (await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pin":"2026"}' })).json();
    const phone = async (name, mode) => {
      const p = { socket: connect(), key: name.repeat(40).slice(0, 48) };
      p.socket.on('clock:mine', (c) => (p.clock = c));
      p.send = (event, data) => p.socket.timeout(5000).emitWithAck(event, { athleteId: p.id, deviceKey: p.key, ...data });
      p.id = (await p.socket.timeout(5000).emitWithAck('athlete:join', { name, mode, disciplineId: 'recurve_indoor', deviceKey: p.key })).athlete.id;
      return p;
    };
    const ali = await phone('Ali Kaya', 'competition');
    const ece = await phone('Ece Demir', 'training');
    const screen = connect();
    let shown = null;
    screen.on('clock:public', (c) => (shown = c));
    screen.emit('clock:watch');
    await until(() => shown && ali.clock && ece.clock, 'ilk durum');

    const command = (data) => screen.timeout(5000).emitWithAck('clock:admin', data);
    assert.match((await command({ action: 'start', kind: 'match' })).error, /Yetkisiz/);
    assert.ok((await command({ token, action: 'start', kind: 'qualification', venue: 'indoor' })).ok);
    await until(() => shown.range && ali.clock.main, 'perde ve telefon');
    assert.strictEqual(shown.range.id, ali.clock.main.id);
    assert.strictEqual(ece.clock.main, null);
    assert.match((await ali.send('clock:training', { athleteId: ece.id, action: 'start' })).error, /yalnızca sahibi/);
    assert.ok((await ece.send('clock:training', { action: 'start' })).ok);
    await until(() => ece.clock.main?.kind === 'training', 'kişisel süre');
    assert.strictEqual(shown.range.kind, 'qualification');

    // Son puan girilince sıradaki seri kendiliğinden kurulur
    await command({ token, action: 'finish' });
    await command({ token, action: 'start', kind: 'qualification', venue: 'indoor', end: 1, auto: true });
    await command({ token, action: 'finish' });
    await until(() => shown.range.collecting?.missing[0] === 'Ali Kaya', 'puan beklenir');
    assert.ok((await ali.send('score:submitEnd', { arrows: ['10', '9', '8'] })).ok);
    await until(() => shown.range.collecting.allIn && !shown.range.collecting.missing.length, 'puan girildi');
    assert.ok((await command({ token, action: 'next' })).ok);
    await until(() => shown.range.end === 2, 'sıradaki seri');

    // Gerçek düelloda set bitince süre kalkar
    await ali.send('duel:invite', { opponentId: ece.id });
    await ece.send('duel:invite', { opponentId: ali.id });
    await until(() => ali.clock.duel && ece.clock.duel, 'düello');
    await ali.send('clock:duel', { action: 'ready' });
    await ece.send('clock:duel', { action: 'ready' });
    await until(() => ali.clock.duel.clock && shown.duels.length === 1, 'düello süresi');
    const { duelId } = ali.clock.duel;
    for (const p of [ali, ece]) assert.ok((await p.send('duel:submit', { duelId, setIndex: 0, arrows: ['10', '9', '8'] })).ok);
    await until(() => ali.clock.duel.clock === null && shown.duels.length === 0, 'set bitti');
    await ali.send('duel:leave', { duelId });
    await until(() => ece.clock.duel === null, 'düello bitti');

    assert.ok((await command({ token, action: 'perArrow', seconds: 40 })).ok);
    await until(() => shown.perArrowSec === 40, 'ok başına süre');
    console.log('✅ 2. Perde, telefon, düello ve yetki');
  } finally {
    sockets.forEach((s) => s.disconnect());
    server.kill();
  }
}

rules();
network().then(
  () => process.exit(0),
  (err) => {
    console.error('❌', err);
    process.exit(1);
  }
);
