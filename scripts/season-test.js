/* ==========================================================================
   Sezon Hikâyesi testi: sezon sınırları, rekor, gelişim, düello ve ödül
   sayımı ile sunucudaki erişim kuralı. Kendi sunucusunu başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createSeasonStory, seasonOf } = require('../lib/season-story');
const { createHonors, emptyHonors, weeksOf, honorWeek, WEEK_MS } = require('../lib/honors');

const PORT = 3977;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-season-'));
const DISCIPLINES = {
  recurve_indoor: { bowCode: 'R', arrowsPerEnd: 3, maxArrows: 60, maxScore: 600 },
  recurve_outdoor: { bowCode: 'R', arrowsPerEnd: 6, maxArrows: 72, maxScore: 720 },
};

let n = 0;
/** Bir günde atılan eşit serilerden oluşan oturum özeti */
function session(day, ends, endTotal, disciplineId = 'recurve_indoor', extra = {}) {
  const arrows = DISCIPLINES[disciplineId].arrowsPerEnd;
  const recordedAt = `${day}T10:00:00.000Z`;
  const list = Array.from({ length: ends }, () => ({ recordedAt, endTotal, xs: 1, arrows: Array(arrows).fill('9') }));
  const id = `s${(n += 1)}`;
  const summary = { id, disciplineId, mode: 'training', updatedAt: recordedAt, totalScore: ends * endTotal, arrowsShot: ends * arrows, bestEndScore: endTotal, tensAndXs: ends, xs: ends, hits: { 9: ends * arrows } };
  return { [id]: { ...summary, days: { [day]: ends * arrows }, weeks: weeksOf(list), endTotals: list.map((e) => e.endTotal), ...extra } };
}

function rules() {
  assert.deepStrictEqual(['2026-10-01', '2027-03-31', '2027-04-01', '2027-09-30', '2027-10-01'].map((d) => seasonOf(d).id), ['salon-2026', 'salon-2026', 'acik-2027', 'acik-2027', 'salon-2027']);
  assert.strictEqual(seasonOf('2027-01-05').name, '2026-2027 Salon Sezonu');
  assert.strictEqual(seasonOf('2027-01-05').to, '2027-03-31');

  const honors = emptyHonors();
  const old = session('2026-09-30', 20, 26);
  const best = session('2026-11-10', 20, 28);
  const ali = {
    id: 'ali',
    name: 'Ali',
    sessions: {
      ...old,
      ...session('2026-10-05', 12, 24),
      ...session('2026-10-20', 40, 30), // resmî turdan uzun: rekor sayılmaz
      ...best,
      ...session('2026-12-20', 12, 30, 'recurve_outdoor'),
    },
  };
  const profiles = { ali, ece: { id: 'ece', name: 'Ece' }, can: { id: 'can', name: 'Can' } };
  const held = new Set();
  const deductions = {};
  const view = createSeasonStory({ disciplines: DISCIPLINES, getHonors: () => honors, getProfile: (id) => profiles[id] || null, deductionOf: (id) => deductions[id] || 0, isHeld: (id) => held.has(id) });
  const now = Date.parse('2026-12-30T12:00:00Z');

  let { seasons, story } = view(ali, '', now);
  assert.deepStrictEqual(seasons.map((s) => s.id), ['salon-2026', 'acik-2026'], 'en yeni sezon önce');
  assert.strictEqual(story.season.isOver, false);
  assert.deepStrictEqual([story.totals.arrows, story.totals.days, story.totals.sessions], [36 + 120 + 60 + 72, 4, 4]);
  assert.strictEqual(story.totals.yellowPercent, 100);
  assert.deepStrictEqual([story.rounds[0].disciplineId, story.rounds[0].score, story.rounds[0].previousBest], ['recurve_indoor', 560, 520]);
  assert.strictEqual(story.rounds[1].previousBest, null, 'ilk açık hava turu rekor kırma sayılmaz');
  assert.strictEqual(story.perfectEnds, 40, 'açık havada 6 okta 30 kusursuz değildir');
  assert.deepStrictEqual([story.trend.before, story.trend.after, story.trend.gain], [8, 9.33, 1.33]);
  assert.deepStrictEqual([story.duels, story.belts, story.awards, story.canShare], [null, [], [], true]);
  console.log('✅ 1. Sezon sınırı, toplamlar, rekor ve gelişim');

  deductions[Object.keys(best)[0]] = 50;
  assert.strictEqual(view(ali, '', now).story.rounds[0].score, 510, 'cezası düşülmüş puan');
  held.add('ali');
  assert.strictEqual(view(ali, '', now).story.canShare, false);

  const past = view(ali, 'acik-2026', now).story;
  assert.deepStrictEqual([past.season.isOver, past.totals.arrows, past.trend], [true, 60, null], 'tek haftadan gelişim çıkmaz');
  assert.strictEqual(view(ali, 'yok', now).story.season.id, 'salon-2026');
  assert.strictEqual(view(profiles.ece, '', now).story, null);

  const duel = (id, winner, loser, at) => (honors.duels[id] = { at, disciplineId: 'recurve_indoor', winner, loser });
  duel('1', 'ali', 'ece', '2026-11-01T10:00:00Z');
  duel('2', 'ece', 'ali', '2026-11-02T10:00:00Z');
  duel('3', 'ali', 'can', '2026-11-03T10:00:00Z');
  duel('4', 'ali', 'can', '2026-09-03T10:00:00Z');
  duel('5', 'ece', 'can', '2026-11-03T10:00:00Z');
  honors.belts.recurve_indoor = { profileId: 'ali', wonAt: '2026-11-03T10:00:00Z', past: [{ profileId: 'ece', wonAt: '2026-11-02T10:00:00Z' }, { profileId: 'ali', wonAt: '2026-11-01T10:00:00Z' }] };
  const start = honorWeek(Date.parse('2026-11-04T10:00:00Z'));
  const empty = { bestEnd: [], improved: [], duels: [] };
  honors.awards[start] = { start, recurve_indoor: { ...empty, bestEnd: [{ profileId: 'ali' }], duels: [{ profileId: 'ece' }, { profileId: 'ali' }] }, compound_indoor: empty };
  ({ story } = view(ali, '', now));
  assert.deepStrictEqual(story.duels, { wins: 2, losses: 1, rival: { name: 'Ece', wins: 1, losses: 1 } });
  assert.deepStrictEqual(story.belts, [{ disciplineId: 'recurve_indoor', won: 2, holds: true }]);
  assert.deepStrictEqual(story.awards, [{ kind: 'bestEnd', count: 1 }], 'yalnızca birincilik');
  delete profiles.ece;
  assert.deepStrictEqual(view(ali, '', now).story.duels, { wins: 2, losses: 1, rival: null }, 'silinen rakibin adı çıkmaz');
  console.log('✅ 2. Ceza, eski sezon, düello, kemer ve haftalık birincilikler');

  // Sezonun ilk düelloları yeni bir düellodan sonra da durur; haftalık sonuçlar da
  const kept = createHonors({ getHonors: () => honors, getProfiles: () => profiles, disciplines: DISCIPLINES, isHeld: () => false });
  const days = (d) => new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
  honors.duels = { eski: { at: days(300), disciplineId: 'recurve_indoor', winner: 'ali', loser: 'can' }, cokEski: { at: days(401), disciplineId: 'recurve_indoor', winner: 'ali', loser: 'can' } };
  kept.duelFinished({ id: 'yeni', disciplineId: 'recurve_indoor', winner: { profileId: 'ali' }, loser: { profileId: 'can' }, forfeit: false });
  assert.deepStrictEqual(Object.keys(honors.duels).sort(), ['eski', 'yeni']);
  honors.awards = {};
  for (let i = 0; i < 60; i += 1) kept.publishClosedWeek(now + i * WEEK_MS);
  assert.strictEqual(Object.keys(honors.awards).length, 56);
  console.log('✅ 3. Düello ve ödül kayıtları bir yıldan uzun saklanıyor');
}

let server = null;

async function access() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual((await fetch(`${BASE}/api/profile/season`)).status, 401);
  const body = JSON.stringify({ username: 'ali.kaya', password: 'gizli123', name: 'Ali Kaya' });
  const { token } = await (await fetch(`${BASE}/api/profile/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
  const mine = await (await fetch(`${BASE}/api/profile/season`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.deepStrictEqual(mine, { ok: true, seasons: [], story: null });
  console.log('✅ 4. Hikâyeyi yalnızca profil sahibi açar');
}

(async () => {
  rules();
  await access();
})()
  .then(() => console.log('\n🎉 Sezon Hikâyesi testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Test başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
