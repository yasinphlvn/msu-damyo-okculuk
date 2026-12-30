/* ==========================================================================
   Pazartesi özeti testi: hafta sınırı, gelişen/düşen ayrımı, ok yükü, omuz
   gizliliği ve sunucu uyurken geçen pazartesi. Kendi sunucusunu başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { buildWeeklySummary } = require('../lib/weekly-summary');
const { dayOf } = require('../public/js/training-rules');

const PORT = 3967;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-weekly-'));
const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const MONDAY = Date.parse('2026-12-27T21:00:00Z'); // 28 Aralık pazartesi 00.00, Türkiye
let n = 0;

const session = (at, average, { arrows = 72, disciplineId = 'recurve_outdoor' } = {}) => {
  const id = `s${(n += 1)}`;
  const iso = new Date(at).toISOString();
  return { id, mode: 'training', disciplineId, arrowsShot: arrows, totalScore: Math.round(average * arrows), createdAt: iso, updatedAt: iso, hits: {}, days: { [dayOf(at)]: arrows }, run: null };
};
const profile = (id, name, sessions, extra = {}) => ({ id, username: id, name, sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), ...extra });
/** Önceki dört haftada ikişer oturum, biten haftada verilen ortalamalar */
const history = (monday, base, week, options) => [
  ...[1, 2, 3, 4].flatMap((w) => [session(monday - WEEK - w * WEEK + DAY, base - 0.08, options), session(monday - WEEK - w * WEEK + 4 * DAY, base + 0.08, options)]),
  ...week.map((average, i) => session(monday - WEEK + (1 + i * 3) * DAY, average, options)),
];
const summaryOf = (sessions, now = MONDAY, extra) => buildWeeklySummary([profile('a', 'Ali', sessions, extra)], now).athletes[0];

function rules() {
  // Hafta pazartesi 00.00'da (Türkiye) değişir; hangi gün açılırsa açılsın aynı biten hafta gelir
  assert.strictEqual(buildWeeklySummary([], MONDAY).start, MONDAY - WEEK);
  assert.strictEqual(buildWeeklySummary([], MONDAY + WEEK - 1).start, MONDAY - WEEK);
  assert.strictEqual(buildWeeklySummary([], MONDAY - 1).start, MONDAY - 2 * WEEK);

  const up = summaryOf(history(MONDAY, 8, [8.7, 8.8])).score;
  assert.ok(up.clear && up.change > 0.6);
  assert.ok(summaryOf(history(MONDAY, 8, [7.2, 7.3])).score.clear);
  assert.strictEqual(summaryOf(history(MONDAY, 8, [8.1, 8.15])).score.clear, false, 'olağan dalgalanma gelişme sayılmaz');
  assert.strictEqual(summaryOf([...history(MONDAY, 8, [8.7, 8.8]), session(MONDAY + 1000, 3)]).score.change, up.change, 'yeni haftanın atışı biten haftaya karışmaz');
  // Kategoriler karışmaz, az kayıtla karar verilmez
  assert.strictEqual(summaryOf([...history(MONDAY, 8, []), session(MONDAY - DAY, 9.5, { disciplineId: 'recurve_indoor' })]).score, null);
  assert.strictEqual(summaryOf([session(MONDAY - 10 * DAY, 8), session(MONDAY - DAY, 9)]).score, null);
  assert.strictEqual(summaryOf(history(MONDAY, 8, [9.5], { arrows: 24 })).score, null, 'haftada 30 oktan az');

  // Etkisiz geçmişte yanlış alarm: oturum günleri ve ok sayıları değişse de yaklaşık %1
  let seed = 7;
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const gauss = () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
  let alarms = 0;
  for (let i = 0; i < 3000; i += 1) {
    const some = (from, count) =>
      Array.from({ length: count }, () => {
        const arrows = [36, 72, 108][Math.floor(next() * 3)];
        return session(from + next() * 6 * DAY, 8 + gauss() * 0.15 + (gauss() * 1.2) / Math.sqrt(arrows), { arrows });
      });
    if (summaryOf([1, 2, 3, 4].flatMap((w) => some(MONDAY - WEEK - w * WEEK, 2)).concat(some(MONDAY - WEEK, 2))).score.clear) alarms += 1;
  }
  assert.ok(alarms <= 60, `yanlış alarm ${alarms}/3000`);
  console.log(`✅ 1. Hafta sınırı, gelişen ve düşen (yanlış alarm ${alarms}/3000)`);

  // Yük: kayıtsız oklar da sayılır; haftadan sonraki oklar sayılmaz
  const usual = history(MONDAY, 8, [8]); // önceki haftalar 144 ok, biten hafta 72
  assert.strictEqual(summaryOf(usual).overload, false);
  const diary = { [dayOf(MONDAY - DAY)]: { extra: 150, shoulder: 3 } };
  const heavy = summaryOf(usual, MONDAY, { load: { diary, shoulderConsentAt: 'x', shareShoulder: true } });
  assert.deepStrictEqual([heavy.arrows, heavy.usual, heavy.overload], [222, 144, true]);
  assert.ok(!/shoulder|omuz/i.test(JSON.stringify(heavy)), 'omuz durumu özete girmez');
  assert.strictEqual(summaryOf([...usual, session(MONDAY + 1000, 8, { arrows: 300 })]).overload, false);
  const daily = Array.from({ length: 35 }, (_, i) => session(MONDAY - (i + 1) * DAY + 1000, 8, { arrows: 30 }));
  assert.deepStrictEqual([summaryOf(daily).streak, summaryOf(daily).overload], [35, false]);
  assert.strictEqual(buildWeeklySummary([profile('a', 'Ali', [session(MONDAY - 60 * DAY, 8)])], MONDAY).athletes.length, 0, 'uzun süredir atmayan listelenmez');
  console.log('✅ 2. Ok yükü ve omuz gizliliği');
}

let server;
async function sleepingServer() {
  const clock = path.join(TMP, 'clock');
  const setClock = (ms) => fs.writeFileSync(clock, String(ms - Date.now()));
  const sessions = history(MONDAY, 8, [8.8, 8.8]);
  fs.writeFileSync(path.join(TMP, 'archery-db.json'), JSON.stringify({ profiles: { a: profile('a', 'Ali Kaya', sessions) } }));
  // Pazartesi sabahı sunucu kapalıydı; ilk kez çarşamba açılıyor
  setClock(MONDAY + 2 * DAY);
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'test-support', 'shift-clock.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, CLOCK_FILE: clock, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 150; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const { token } = await (await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pin":"2026"}' })).json();
  const get = async (headers = { 'x-admin-token': token }) => {
    const resp = await fetch(`${BASE}/api/admin/weekly-summary`, { headers });
    return { status: resp.status, ...(await resp.json()) };
  };
  assert.strictEqual((await get({})).status, 401, 'yalnızca antrenör görür');
  let { summary } = await get();
  assert.strictEqual(summary.start, MONDAY - WEEK);
  assert.deepStrictEqual([summary.athletes[0].name, summary.athletes[0].score.clear], ['Ali Kaya', true]);
  setClock(MONDAY + WEEK + 1000);
  ({ summary } = await get());
  assert.deepStrictEqual([summary.start, summary.athletes[0].arrows], [MONDAY, 0], 'açık sunucuda da hafta kendiliğinden değişir');
  console.log('✅ 3. Uyuyan sunucu pazartesiyi kaçırmıyor');
}

(async () => {
  rules();
  await sleepingServer();
})()
  .then(() => console.log('\n🎉 Pazartesi özeti testleri geçti.'))
  .catch((err) => {
    console.error('\n❌ Test başarısız:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (server) server.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
