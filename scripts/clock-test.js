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
const { createShotClock, collectSeconds } = require('../lib/shot-clock');

const PORT = 3979;
const BASE = `http://localhost:${PORT}`;
const DISCIPLINES = { recurve_indoor: { arrowsPerEnd: 3, officialEnds: 20, halfEnds: 10 }, recurve_outdoor: { arrowsPerEnd: 6, officialEnds: 12, halfEnds: 6 } };
const player = (id, mode = 'competition', disciplineId = 'recurve_indoor') => ({ id, mode, disciplineId, ends: [] });

function rules() {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  let perArrowSec = 30;
  let ticks = 0;
  let scorers = [];
  let collectSec = 90;
  let breakOn = false;
  let duelOn = true;
  const duelMatch = { a: { athleteId: 'd1', name: 'D1' }, b: { athleteId: 'd2', name: 'D2' }, sets: [], winner: null, status: { phase: 'set', setIndex: 0, score: { a: 0, b: 0 } } };
  const match = { a: { athleteId: 'a', name: 'Ali', seed: 2 }, b: { athleteId: 'b', name: 'Ece', seed: 1 }, sets: [], winner: null, status: { phase: 'set', setIndex: 0, score: { a: 0, b: 0 } } };
  const clock = createShotClock({
    disciplines: DISCIPLINES,
    getPerArrowSec: () => perArrowSec,
    getCollectSec: () => collectSec,
    getBreak: () => breakOn,
    getMatch: () => ({ bracket: { id: 't', setSystem: true }, match }),
    getLiveMatch: (id) => (['a', 'b'].includes(id) ? { match } : null),
    getDuel: (id) => (duelOn && ['d1', 'd2'].includes(id) ? { id: 'duel', side: id === 'd1' ? 'a' : 'b', setSystem: true, match: duelMatch } : null),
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

  // Otomatik ilerleme: 1,5 dakika sayar; puanı eksik olan varsa bekler
  const range = () => clock.publicView().range;
  const collectMs = () => range().segments.at(-1).ms;
  const score = (id) => {
    scorers = scorers.map((s) => (s.id === id ? { ...s, mark: `${s.mark}+` } : s));
    clock.scoresChanged();
  };
  const auto = { kind: 'qualification', venue: 'indoor', auto: true };
  clock.admin('clear', {});
  scorers = [{ id: 'x', name: 'X', mark: '0' }, { id: 'y', name: 'Y', mark: '0' }];
  clock.admin('start', { ...auto, end: 1 });
  assert.strictEqual(plan()[2], 'score  90 3');
  go(100);
  assert.deepStrictEqual(range().collecting.missing, ['X', 'Y']);
  assert.strictEqual(seen(inn), 'stop 0', 'Saat puan girişini gösterir');
  score('x');
  go(90);
  assert.strictEqual(range().collecting.hold, 'scores');
  go(600);
  assert.strictEqual(range().end, 1, 'Puan eksikken başlamaz');
  score('y');
  go(29);
  assert.strictEqual(range().end, 1);
  go(1);
  assert.strictEqual(range().end, 2, 'Son puandan 30 saniye sonra başlar');
  assert.strictEqual(seen(inn), 'prepare 10');
  score('x');
  clock.admin('finish', {});
  clock.admin('next', {});
  assert.strictEqual(range().end, 3);
  clock.admin('finish', {});
  assert.deepStrictEqual(range().collecting.missing, ['X'], 'Hakemin beklemeden geçtiği sporcu bekletmez');
  score('x');
  assert.strictEqual(collectMs(), 90000, 'Erken puan süreyi kısaltmaz');
  clock.admin('more', {});
  assert.strictEqual(collectMs(), 150000);
  clock.admin('wait', {});
  go(900);
  assert.strictEqual(range().end, 3, 'Bekletilen seri başlamaz');
  clock.admin('more', {});
  go(60);
  assert.strictEqual(range().end, 4);

  // Yönetici ok toplama süresini sayım sürerken değiştirir
  clock.admin('finish', {});
  go(20);
  collectSec = 240;
  clock.collectChanged();
  assert.strictEqual(collectMs(), 240000);
  collectSec = 30;
  clock.collectChanged();
  assert.strictEqual(collectMs(), 30000);
  go(5);
  collectSec = 90;
  clock.admin('clear', {});
  assert.deepStrictEqual([0, 45, 90, 1e9, 'x'].map((v) => collectSeconds(v)), [90, 60, 90, 1800, 90]);

  // 10. seriden sonra ara: açıksa kendiliğinden, kapalıysa düğmeyle; atlanabilir
  scorers = [];
  breakOn = true;
  clock.admin('start', { ...auto, end: 9 });
  clock.admin('finish', {});
  assert.throws(() => clock.admin('break', {}), /ilk yarı/);
  go(90);
  assert.strictEqual(range().end, 10);
  go(100 + 90);
  assert.strictEqual(range().collecting.onBreak, true);
  assert.strictEqual(collectMs(), 600000);
  go(599);
  assert.strictEqual(range().end, 10);
  go(1);
  assert.strictEqual(range().end, 11, 'Ara bitince atış sürer');
  breakOn = false;
  clock.admin('finish', {});
  clock.admin('start', { ...auto, end: 10 });
  clock.admin('finish', {});
  clock.admin('break', {});
  go(100);
  assert.strictEqual(range().collecting.onBreak, true);
  clock.admin('next', {});
  assert.strictEqual(range().end, 11, 'Ara atlanır');

  clock.admin('finish', {});
  clock.admin('clear', {});
  clock.admin('start', { ...auto, end: 19 });
  go(100 + 90);
  assert.strictEqual(range().end, 20, 'Uygulamaya puan girilmiyorsa süre dolunca ilerler');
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

  // Düelloda sonraki set, iki taraf da puanını girince kendiliğinden gelir; süreyi sporcular seçer
  const duelClock = () => clock.viewFor(d1).duel.clock;
  clock.duel(d2, 'collect', { seconds: 60 });
  assert.strictEqual(duelClock().segments.at(-1).ms, 60000);
  go(60);
  assert.strictEqual(duelClock().collecting.hold, 'scores');
  duelMatch.status = { phase: 'set', setIndex: 1, score: { a: 2, b: 0 } };
  clock.duelChanged(['d1', 'd2']);
  go(30);
  assert.strictEqual(duelClock().end, 2);
  assert.strictEqual(seen(d1), 'prepare 10');
  clock.duel(d1, 'cancel', {});
  assert.strictEqual(duelClock(), null, 'Vazgeçince otomatik ilerleme de durur');
  duelOn = false;
  clock.duelChanged(['d1', 'd2']);

  // Antrenman: isteğe bağlı ve kişisel
  const t = player('t', 'training', 'recurve_outdoor');
  assert.throws(() => clock.train(player('c'), 'start', {}), /yalnızca antrenmanda/);
  clock.train(t, 'start', {});
  go(10);
  assert.strictEqual(seen(t), 'shoot 180');
  clock.train(t, 'shot', {});
  clock.train(t, 'collect', { seconds: 120 });
  assert.strictEqual(clock.viewFor(t).main.segments.at(-1).ms, 120000);
  assert.strictEqual(clock.viewFor(player('u', 'training')).collectSec, 90, 'Başkasının süresi değişmez');
  t.trainingTargetEnds = 2;
  t.ends.push({});
  clock.scoresChanged();
  go(120);
  assert.strictEqual(clock.viewFor(t).main.round, 'Seri 2', 'Puan girilince sıradaki seri kendiliğinden gelir');
  go(10);
  clock.train(t, 'shot', {});
  t.ends.push({});
  clock.scoresChanged();
  go(15);
  assert.strictEqual(clock.viewFor(t).main, null, 'Hedeflenen seri sayısında biter');
  mock.timers.reset();
  console.log('✅ 1. Süreler, sinyal sayıları, sıra ve durdurma kurala uygun');
}

async function network() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-clock-'));
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmp, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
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
    const phone = async (name, mode, disciplineId = 'recurve_indoor') => {
      const p = { socket: connect(), key: name.repeat(40).slice(0, 48) };
      p.socket.on('clock:mine', (c) => (p.clock = c));
      p.send = (event, data) => p.socket.timeout(5000).emitWithAck(event, { athleteId: p.id, deviceKey: p.key, ...data });
      p.id = (await p.socket.timeout(5000).emitWithAck('athlete:join', { name, mode, disciplineId, deviceKey: p.key })).athlete.id;
      return p;
    };
    const ali = await phone('Ali Kaya', 'competition');
    const ece = await phone('Ece Demir', 'training');
    const screen = connect();
    let shown = null;
    let board = null;
    screen.on('clock:board', (tables) => (board = tables));
    screen.on('clock:public', (c) => (shown = c));
    screen.emit('clock:watch');
    await until(() => shown && ali.clock && ece.clock, 'ilk durum');

    const command = (data) => screen.timeout(5000).emitWithAck('clock:admin', data);
    const refused = await command({ action: 'start', kind: 'match' });
    assert.match(refused.error, /Yetkisiz/);
    assert.strictEqual(refused.unauthorized, true, 'Perde sayfası yeniden giriş ister');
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

    // Tablo: müsabakada resmî toplam; antrenmanda yalnızca bu antrenman, eski seriler kartta durur
    const table = (id) => board?.find((t) => t.id === id)?.rows.map((r) => `${r.rank} ${r.name} ${r.arrowsShot} ${r.totalScore}`);
    assert.deepStrictEqual(board.map((t) => t.id), ['competition/recurve_indoor'], 'Müsabaka süresinde yalnızca müsabaka');
    assert.deepStrictEqual(table('competition/recurve_indoor'), ['1 Ali Kaya 3 27']);
    await command({ token, action: 'clear' });
    const can = await phone('Can Öz', 'training', 'compound_indoor');
    await until(() => board.length === 3, 'süre yokken atıştaki herkes');
    await ece.send('score:submitEnd', { arrows: ['10', '9', '8'] });
    await until(() => table('training/recurve_indoor')[0] === '1 Ece Demir 3 27', 'antrenman puanı');
    await ece.send('clock:training', { action: 'start' });
    await until(() => shown.training.some((c) => c.athleteId === ece.id), 'kişisel süre perdede');
    await ece.send('athlete:join', { name: 'Ece Demir', mode: 'training', disciplineId: 'recurve_indoor' });
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(table('training/recurve_indoor')[0], '1 Ece Demir 3 27', 'Yeniden bağlanmak sıfırlamaz');
    const again = await ece.send('athlete:join', { name: 'Ece Demir', mode: 'training', disciplineId: 'recurve_indoor', starting: true });
    assert.strictEqual(again.athlete.totalScore, 27, 'Karttaki seriler silinmez');
    await until(() => table('training/recurve_indoor')[0] === '1 Ece Demir 0 0', 'yeni antrenman sıfırdan');
    await ece.send('score:submitEnd', { arrows: ['9', '9', '9'] });
    await until(() => table('training/recurve_indoor')[0] === '1 Ece Demir 3 27', 'yalnızca yeni seri');
    await command({ token, action: 'start', kind: 'practice', venue: 'indoor', end: 1, auto: true });
    await until(() => board.length === 2 && ece.clock.main?.kind === 'practice' && can.clock.main?.kind === 'practice', 'ortak antrenman');
    assert.deepStrictEqual([table('training/recurve_indoor'), table('training/compound_indoor')], [['1 Ece Demir 0 0'], ['1 Can Öz 0 0']]);
    assert.match((await ece.send('clock:training', { action: 'start' })).error, /ortak süre|zaten çalışıyor/);
    await command({ token, action: 'finish' });
    await until(() => shown.range.collecting?.missing.length === 2, 'iki puan beklenir');
    await ece.send('score:submitEnd', { arrows: ['8', '8', '8'] });
    await can.send('score:submitEnd', { arrows: ['X', '10', '9'] });
    await until(() => shown.range.collecting.allIn && table('training/compound_indoor')[0] === '1 Can Öz 3 29', 'puanlar girildi');
    await command({ token, action: 'next' });
    await until(() => shown.range.end === 2, 'ikinci seri');
    assert.strictEqual(table('training/recurve_indoor')[0], '1 Ece Demir 3 24', 'Sonraki seri sıfırlamaz');
    await ece.send('athlete:join', { name: 'Ece Demir', mode: 'training', disciplineId: 'recurve_indoor', starting: true });
    assert.strictEqual(table('training/recurve_indoor')[0], '1 Ece Demir 3 24', 'Ortak antrenmana yeniden girmek sıfırlamaz');
    await command({ token, action: 'clear' });
    await ece.send('clock:training', { action: 'cancel' });
    console.log('✅ 3. Canlı sıralama: kategoriler ayrı, antrenman sıfırdan, kayıtlar yerinde');

    // Gerçek düelloda set bitince süre kalkar
    await ali.send('duel:invite', { opponentId: ece.id });
    await ece.send('duel:invite', { opponentId: ali.id });
    await until(() => ali.clock.duel && ece.clock.duel, 'düello');
    await ali.send('clock:duel', { action: 'ready' });
    await ece.send('clock:duel', { action: 'ready' });
    await until(() => ali.clock.duel.clock && shown.duels.length === 1, 'düello süresi');
    const { duelId } = ali.clock.duel;
    for (const p of [ali, ece]) assert.ok((await p.send('duel:submit', { duelId, setIndex: 0, arrows: ['10', '9', '8'] })).ok);
    await until(() => ali.clock.duel.clock?.collecting?.allIn && shown.duels.length === 0, 'set bitti');
    await ali.send('duel:leave', { duelId });
    await until(() => ece.clock.duel === null, 'düello bitti');

    assert.ok((await command({ token, action: 'perArrow', seconds: 40 })).ok);
    assert.ok((await command({ token, action: 'collect', seconds: 150 })).ok);
    assert.ok((await command({ token, action: 'breakOn', on: true })).ok);
    await until(() => shown.perArrowSec === 40 && shown.collectSec === 150 && shown.breakOn, 'yönetici ayarları');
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
