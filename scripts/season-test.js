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
const { titlesOf } = require('../lib/story-cards');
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
  const summary = { id, disciplineId, mode: 'training', createdAt: recordedAt, updatedAt: recordedAt, totalScore: ends * endTotal, arrowsShot: ends * arrows, bestEndScore: endTotal, tensAndXs: ends, xs: ends, hits: { 9: ends * arrows } };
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
  const { view, moment } = createSeasonStory({ disciplines: DISCIPLINES, getHonors: () => honors, getProfile: (id) => profiles[id] || null, deductionOf: (id) => deductions[id] || 0, isHeld: (id) => held.has(id) });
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
  const kinds = (s) => s.cards.map((c) => `${c.kind}:${c.tier}`);
  assert.deepStrictEqual(kinds(story), ['record:diamond', 'title:gold', 'trend:gold', 'arrows:silver']);
  assert.deepStrictEqual([story.cards[0].previous, story.cards[0].gain], [520, 40]);
  assert.deepStrictEqual(story.titles[0], { id: 'riser', values: [8, 9.33] });
  assert.strictEqual(story.totals.hits[9], story.totals.arrows, 'desendeki her nokta gerçek bir ok');
  console.log('✅ 1. Sezon sınırı, toplamlar, rekor ve gelişim');

  deductions[Object.keys(best)[0]] = 50;
  assert.strictEqual(view(ali, '', now).story.rounds[0].score, 510, 'cezası düşülmüş puan');
  assert.strictEqual(view(ali, '', now).story.cards[0].kind, 'title', 'ceza düşünce rekor kartı çıkmaz');
  // O an gelen kart: önceki bütün resmî turlarla karşılaştırılır
  const bestId = Object.keys(best)[0];
  assert.strictEqual(moment(ali, { session: bestId }), null, 'cezalı puan rekor değil');
  delete deductions[bestId];
  const { card } = moment(ali, { session: bestId });
  assert.deepStrictEqual([card.kind, card.tier, card.score, card.previous, card.gain], ['record', 'diamond', 560, 520, 40]);
  assert.strictEqual(moment(ali, { session: Object.keys(old)[0] }), null, 'ilk tur rekor sayılmaz');
  assert.strictEqual(moment(ali, { session: 'yok' }), null);
  assert.strictEqual(moment(ali, { belt: 'recurve_indoor' }), null, 'kemer onda değil');
  held.add('ali');
  assert.strictEqual(moment(ali, { session: bestId }), null, 'cezası süren sporcuya kart gelmez');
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
  honors.belts.recurve_indoor = { profileId: 'ali', defences: 1, wonAt: '2026-11-03T10:00:00Z', past: [{ profileId: 'ece', wonAt: '2026-11-02T10:00:00Z' }, { profileId: 'ali', wonAt: '2026-11-01T10:00:00Z' }] };
  const start = honorWeek(Date.parse('2026-11-04T10:00:00Z'));
  const empty = { bestEnd: [], improved: [], duels: [] };
  honors.awards[start] = { start, recurve_indoor: { ...empty, bestEnd: [{ profileId: 'ali' }], duels: [{ profileId: 'ece' }, { profileId: 'ali' }] }, compound_indoor: empty };
  ({ story } = view(ali, '', now));
  assert.deepStrictEqual(story.duels, { wins: 2, losses: 1, rival: { name: 'Ece', wins: 1, losses: 1 } });
  assert.deepStrictEqual(story.belts, [{ disciplineId: 'recurve_indoor', won: 2, holds: true, defences: 1 }]);
  assert.deepStrictEqual(story.awards, [{ kind: 'bestEnd', count: 1 }], 'yalnızca birincilik');
  assert.deepStrictEqual(kinds(story), ['record:diamond', 'belt:diamond', 'title:gold', 'award:gold', 'trend:gold', 'duels:silver', 'arrows:silver']);
  assert.ok(!JSON.stringify(story.cards).includes('Ece'), 'rakibin adı karta girmez');
  held.delete('ali');
  assert.deepStrictEqual([moment(ali, { belt: 'recurve_indoor' }).card.defences, moment(profiles.ece, { belt: 'recurve_indoor' }), moment(ali, { belt: '__proto__' })], [1, null, null]);
  honors.belts.recurve_indoor = { ...honors.belts.recurve_indoor, profileId: 'can', past: [{ profileId: 'ali', wonAt: '2026-11-03T10:00:00Z' }] };
  assert.strictEqual(view(ali, '', now).story.cards[1].tier, 'gold', 'kemeri kaybedene elmas çıkmaz');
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

/** Her unvanın sınırı: verisi yetmeyene unvan çıkmaz */
function titles() {
  const story = (extra) => ({ totals: { arrows: 60, days: 1, yellowPercent: 50 }, duels: null, trend: null, ...extra });
  const totals = (extra) => ({ totals: { arrows: 60, days: 1, yellowPercent: 50, ...extra } });
  const ids = (input) => titlesOf({ story: story(), sessions: [], moments: [], disciplineId: 'recurve_indoor', discipline: DISCIPLINES.recurve_indoor, ...input }).map((t) => t.id);
  const last = (wins, total) => Array.from({ length: total }, (_, i) => ({ round: `r${i}`, d: 'recurve_indoor', kind: 'last', won: i < wins, p: null, base: 0 }));
  const round = (endTotals) => ({ disciplineId: 'recurve_indoor', arrowsShot: 60, endTotals });
  const strongFinish = round([...Array(15).fill(20), ...Array(5).fill(28)]);
  assert.deepStrictEqual(ids({}), []);
  assert.deepStrictEqual([ids({ moments: last(7, 10) }), ids({ moments: last(6, 10) }), ids({ moments: last(9, 9) })], [['last'], [], []]);
  assert.deepStrictEqual([ids({ story: story({ duels: { wins: 5, losses: 3 } }) }), ids({ story: story({ duels: { wins: 5, losses: 4 } }) }), ids({ story: story({ duels: { wins: 4, losses: 0 } }) })], [['hunter'], [], []]);
  assert.deepStrictEqual([ids({ story: story(totals({ yellowPercent: 80 })) }), ids({ story: story(totals({ yellowPercent: 95, arrows: 59 })) })], [['golden'], []]);
  assert.deepStrictEqual([ids({ story: story(totals({ days: 20 })) }), ids({ story: story(totals({ arrows: 999 })) })], [['tireless'], []]);
  assert.deepStrictEqual([ids({ sessions: [round(Array(20).fill(27))] }), ids({ sessions: [round(Array(20).fill(15))] })], [['steady'], []], 'düşük puanda istikrar unvan değildir');
  assert.deepStrictEqual([ids({ sessions: [strongFinish, strongFinish] }), ids({ sessions: [strongFinish] })], [['finisher'], []]);
  console.log('✅ 4. Unvanlar yalnızca yeterli veriyle çıkıyor');
}

let server = null;

async function access() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: process.env.DEBUG ? 'inherit' : 'ignore',
  });
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i += 1) await new Promise((r) => setTimeout(r, 50));
  for (const page of ['season', 'moment']) assert.strictEqual((await fetch(`${BASE}/api/profile/${page}`)).status, 401);
  const body = JSON.stringify({ username: 'ali.kaya', password: 'gizli123', name: 'Ali Kaya' });
  const { token } = await (await fetch(`${BASE}/api/profile/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
  const mine = await (await fetch(`${BASE}/api/profile/season`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.deepStrictEqual(mine, { ok: true, seasons: [], story: null });
  console.log('✅ 5. Hikâyeyi yalnızca profil sahibi açar');
}

(async () => {
  rules();
  titles();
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
