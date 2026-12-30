/* ==========================================================================
   Günlük kart testi: antrenman kartı ertesi gün 0'dan başlar, müsabaka kartı
   sahibi yeniden başlatınca; geçmiş ve profil özeti yerinde kalır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { isFromEarlierDay } = require('../lib/card-day');
const { withLateEnds } = require('../lib/late-ends');

const PORT = 3974;
const BASE = `http://localhost:${PORT}`;
const HOUR = 60 * 60 * 1000;

function rules() {
  const card = (...times) => ({ ends: times.map((recordedAt) => ({ recordedAt })) });
  const at = (iso) => Date.parse(iso);
  assert.strictEqual(isFromEarlierDay(card(), at('2026-12-31T10:00:00Z')), false, 'boş kart');
  assert.strictEqual(isFromEarlierDay(card('2026-12-30T08:00:00Z'), at('2026-12-30T20:59:00Z')), false, 'aynı gün');
  assert.strictEqual(isFromEarlierDay(card('2026-12-30T08:00:00Z'), at('2026-12-30T21:01:00Z')), true, 'gün İstanbul saatiyle değişir');
  const late = card('2026-12-30T20:30:00Z', '2026-12-30T21:30:00Z');
  assert.strictEqual(isFromEarlierDay(late, at('2026-12-30T22:00:00Z')), false, 'gece yarısını geçen atış bölünmez');
  assert.strictEqual(isFromEarlierDay(late, at('2026-12-30T22:30:00Z')), true, 'atış bitince kapanır');
  const ends = (list) => list?.map((e) => e.recordedAt);
  const [first, second, third] = ['2026-12-30T10:00:00Z', '2026-12-30T10:03:00Z', '2026-12-30T10:06:00Z'];
  assert.deepStrictEqual(ends(withLateEnds(card(first, third), card(first, second))), [first, second, third], 'eski sunucudaki seri eklenir');
  assert.strictEqual(withLateEnds(card(first, second), card(first)), null, 'yeni bir şey yok');
  assert.strictEqual(withLateEnds({ ...card(first), corrections: [{ action: 'delete' }] }, card(first, second)), null, 'silinen seri geri gelmez');
  assert.strictEqual(withLateEnds({ ends: [{ recordedAt: third, clientEndId: 'k' }] }, { ends: [{ recordedAt: second, clientEndId: 'k' }] }), null, 'aynı seri iki kez sayılmaz');
  console.log('✅ 1. Gün sınırı ve yayın geçişi');
}

async function network() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-daily-'));
  const clock = path.join(tmp, 'clock');
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'test-support', 'shift-clock.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmp, CLOCK_FILE: clock, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  const sockets = [];
  try {
    for (let i = 0; !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) {
      assert.ok(i < 100, 'Sunucu açılmadı');
      await new Promise((r) => setTimeout(r, 100));
    }
    const phone = (name, mode) => {
      const socket = io(BASE, { transports: ['websocket'], forceNew: true });
      sockets.push(socket);
      const p = { removed: [] };
      socket.on('athlete:removed', (e) => p.removed.push(e));
      const deviceKey = name.repeat(40).slice(0, 48);
      p.send = (event, data) => socket.timeout(5000).emitWithAck(event, { athleteId: p.id, deviceKey, ...data });
      p.join = async (extra = {}) => {
        const res = await p.send('athlete:join', { name, mode, disciplineId: 'recurve_indoor', ...extra });
        assert.ok(res.ok, res.error);
        p.id = res.athlete.id;
        return res.athlete;
      };
      p.shoot = async () => assert.ok((await p.send('score:submitEnd', { arrows: ['10', '9', '8'] })).ok);
      return p;
    };
    const ali = phone('Ali Kaya', 'training');
    const ece = phone('Ece Demir', 'competition');
    for (const p of [ali, ece]) {
      await p.join({ starting: true });
      await p.shoot();
    }
    const [aliOld, eceOld] = [ali.id, ece.id];
    assert.strictEqual((await ali.join({ starting: true })).totalScore, 27, 'aynı gün kart sürer');

    fs.writeFileSync(clock, String(24 * HOUR));
    assert.strictEqual((await ece.join()).totalScore, 27, 'müsabaka kartı kendiliğinden kapanmaz');
    assert.deepStrictEqual(ali.removed, [{ athleteId: aliOld, reason: 'new_day' }], 'açık telefon yeni karta geçer');
    const fresh = await ali.join();
    assert.notStrictEqual(fresh.id, aliOld);
    assert.strictEqual(fresh.totalScore, 0);
    const next = await ece.join({ starting: true });
    assert.notStrictEqual(next.id, eceOld);
    assert.strictEqual(next.totalScore, 0, 'menüden başlatınca müsabaka da 0');

    const db = JSON.parse(fs.readFileSync(findDb(tmp), 'utf8'));
    for (const id of [aliOld, eceOld]) {
      assert.strictEqual(db.history[id].totalScore, 27, 'eski atışlar geçmişte');
      assert.strictEqual(db.athletes[id], undefined);
    }
    console.log('✅ 2. Ertesi gün 0, geçmiş yerinde');
  } finally {
    sockets.forEach((s) => s.disconnect());
    server.kill();
  }
}

const findDb = (dir) =>
  fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).find((f) => f.endsWith('.json') && fs.readFileSync(f, 'utf8').includes('"history"'));

rules();
network().then(
  () => process.exit(0),
  (err) => {
    console.error('❌', err);
    process.exit(1);
  }
);
