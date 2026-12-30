/* ==========================================================================
   Antrenman yükü, haftalık plan, müsabaka, rüzgâr, numaralı ok ve antrenör
   ekranı testi. Sunucu bölümü kendi sunucusunu geçici klasörde başlatır.
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const R = require('../public/js/training-rules');
const T = require('../public/js/tuning');
const Insights = require('../public/js/insights');
const ScoreForecast = require('../public/js/score-forecast');

const PORT = 3993;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-training-'));
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-28T09:00:00Z');
const ago = (days) => R.dayOf(NOW - days * DAY);
const OUTDOOR = { id: 'recurve_outdoor', distanceM: 70, faceRadiusCm: 61, faceMinRing: 1, maxArrows: 72, maxScore: 720 };

function rng(seed) {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
}

function testLoad() {
  assert.strictEqual(R.dayOf(Date.parse('2026-12-27T21:30:00Z')), '2026-12-28', 'gün Türkiye saatine göre değişir');
  const weekly = (counts) => Object.fromEntries(counts.map((n, week) => [ago(week * 7 + 1), n]));
  assert.strictEqual(R.loadStatus(weekly([200, 100, 100, 100, 100]), NOW).kind, 'spike');
  assert.strictEqual(R.loadStatus(weekly([130, 100, 100, 100, 100]), NOW).kind, 'steady', 'sınırın kendisi artış sayılmaz');
  assert.strictEqual(R.loadStatus(weekly([300, 100, 100]), NOW).kind, 'learning', 'iki haftalık geçmiş yetmez');
  assert.strictEqual(R.loadStatus(weekly([60, 20, 20, 20, 20]), NOW).kind, 'learning', 'çok az okta oran kullanılmaz');
  const daily = Object.fromEntries(Array.from({ length: 35 }, (_, i) => [ago(i), 30]));
  assert.strictEqual(R.loadStatus(daily, NOW).kind, 'rest');
  // Eski oturumlarda gün dökümü yoktur; son atış günü kullanılır. Elle eklenen ok da sayılır
  const sessions = [{ days: { [ago(0)]: 30, [ago(1)]: 6 } }, { arrowsShot: 60, updatedAt: new Date(NOW - 2 * DAY).toISOString() }];
  assert.deepStrictEqual(R.dailyArrows(sessions, { [ago(0)]: { extra: 12 }, [ago(3)]: { shoulder: 1 } }), { [ago(0)]: 42, [ago(1)]: 6, [ago(2)]: 60 });
}

function testPlan() {
  const review = { action: { kind: 'keep' }, findings: [{ kind: 'vertical' }, { kind: 'drop' }] };
  const base = { type: 'recurve', review, load: { kind: 'steady' }, event: null, light: false };
  const ids = (extra) => R.draftPlan({ ...base, ...extra }).map((t) => t.drill);
  assert.ok(ids().includes('clicker') && ids().includes('bowRaise'));
  assert.ok(!ids({ type: 'compound' }).includes('clicker'), 'klikır çalışması makaralıya verilmez');
  assert.ok(ids({ type: 'compound' }).includes('backWall'));
  assert.ok(ids({ light: true }).every((id) => !R.DRILLS[id].strength), 'yorgun omuzda güç çalışması yok');
  assert.strictEqual(ids({ load: { kind: 'spike' } })[0], 'lightWeek');
  assert.ok(ids({ event: { daysLeft: 12 } }).includes('simulation'));
  assert.ok(!ids({ event: { daysLeft: 3 } }).includes('simulation'), 'son hafta tam tur verilmez');
  assert.ok(ids({ review: null }).length >= 3);
}

const predict = (sessions, now = NOW) => ScoreForecast.predict({ sessions, discipline: FACE, now });

/** Ok ok atılmış oturum: oturumun kendi günü ve her okun kendi dağılımı vardır */
function shotSession(g, { base = 8.2, day = 0.15, arrows = 72, daysAgo = 1, mode = 'training', shape = () => 0 } = {}) {
  const form = base + g() * day;
  const hits = {};
  const endTotals = [];
  for (let i = 0; i < arrows; i += 1) {
    const end = Math.floor(i / 6);
    const p = Math.max(0, Math.min(10, Math.round(form + shape(end) + g() * 1.1)));
    hits[p || 'M'] = (hits[p || 'M'] || 0) + 1;
    endTotals[end] = (endTotals[end] || 0) + p;
  }
  return { disciplineId: FACE.id, mode, arrowsShot: arrows, totalScore: endTotals.reduce((a, b) => a + b, 0), endTotals, hits, updatedAt: new Date(NOW - daysAgo * DAY).toISOString() };
}

function testForecast() {
  const session = (average, days = 1, arrows = 72) => ({ disciplineId: OUTDOOR.id, arrowsShot: arrows, totalScore: average * arrows, updatedAt: new Date(NOW - days * DAY).toISOString() });
  assert.strictEqual(predict([session(8), session(8)]).low, undefined);
  assert.strictEqual(predict([session(8), session(8), session(8, 90), session(8, 1, 12)]).sessions, 2, 'eski ve kısa oturum sayılmaz');
  const flat = predict([session(8), session(8), session(8)]);
  assert.deepStrictEqual([flat.sessions, flat.low, flat.high, flat.middle], [3, 576, 576, 576]);

  // Gerçek kapsama: aralık, sonraki tam turu yaklaşık %80 içermeli; oturum uzunluğu değişse de
  const coverage = (count, options, next = {}) => {
    const g = rng(5);
    let inside = 0;
    for (let i = 0; i < 1500; i += 1) {
      const f = predict(Array.from({ length: count }, (_, k) => shotSession(g, { daysAgo: k + 1, ...options(k) })));
      const { totalScore } = shotSession(g, next);
      if (totalScore >= f.low && totalScore <= f.high) inside += 1;
    }
    return inside / 1500;
  };
  const cases = {
    'üç oturum': coverage(3, () => ({})),
    'on oturum': coverage(10, () => ({})),
    'kısa oturumlar': coverage(8, () => ({ arrows: 36 })),
    'uzun oturumlar': coverage(8, () => ({ arrows: 144 })),
    'müsabakada düşen': coverage(12, (k) => (k % 2 ? { mode: 'competition', base: 7.6 } : {}), { base: 7.6 }),
  };
  for (const [name, value] of Object.entries(cases)) assert.ok(value > 0.75 && value < 0.88, `${name}: ${value}`);
  assert.strictEqual(R.daysUntil('2026-12-31', NOW), 3);
}

function windEnds(count, x, y, wind, seed = 3) {
  const g = rng(seed);
  return Array.from({ length: count }, (_, i) => ({
    recordedAt: new Date(NOW + i * 60000).toISOString(),
    arrows: Array(6).fill('8'),
    hits: Array.from({ length: 6 }, () => [x + g() * 0.06, y + g() * 0.06]),
    ...(wind ? { wind } : {}),
  }));
}

function testWind() {
  const act = (ends) => T.evaluate({ ends, discipline: OUTDOOR }).action;
  assert.strictEqual(act(windEnds(6, 0.25, 0)).kind, 'sight');
  assert.strictEqual(act(windEnds(6, 0.25, 0, { from: 'left', level: 2 })).kind, 'wind', 'soldan rüzgâr sağa iter');
  assert.strictEqual(act(windEnds(6, 0.25, 0, { from: 'right', level: 2 })).kind, 'sight', 'rüzgâra karşı kayma rüzgârdan değildir');
  assert.strictEqual(act(windEnds(6, 0, -0.25, { from: 'front', level: 2 })).kind, 'wind', 'karşı rüzgâr düşürür');
  assert.strictEqual(act(windEnds(6, 0, -0.25, { from: 'front', level: 1 })).kind, 'sight', 'hafif karşı rüzgâr yetmez');
  const both = T.evaluate({ ends: windEnds(6, 0.25, 0.25, { from: 'left', level: 3 }), discipline: OUTDOOR });
  assert.strictEqual(both.action.title, 'Nişangâhı yukarı al', 'rüzgârsız eksenin önerisi kalır');
  assert.ok(both.findings.some((f) => f.kind === 'wind'));
}

function testArrows() {
  // Her oturum başka yerde gruplanır; 4 numara hep sağda, 6 numara çok dağınık
  const make = (seed, { off = 0, wide = 1 } = {}) => {
    const g = rng(seed);
    return Array.from({ length: 3 }, (_, s) =>
      Array.from({ length: 6 }, () => ({
        nums: [1, 2, 3, 4, 5, 6],
        hits: [1, 2, 3, 4, 5, 6].map((n) => {
          const k = n === 6 ? wide : 1;
          return [s * 0.2 - 0.2 + (n === 4 ? off : 0) + g() * 0.07 * k, g() * 0.07 * k];
        }),
      }))
    );
  };
  const verdicts = (sessions) => T.arrowReport(sessions).map((r) => r.verdict);
  let report = T.arrowReport(make(1, { off: 0.18 }));
  assert.deepStrictEqual(report.map((r) => r.verdict), ['fine', 'fine', 'fine', 'off', 'fine', 'fine']);
  assert.deepStrictEqual(report[3].side, ['sağa']);
  assert.strictEqual(verdicts(make(1, { wide: 2.4 }))[5], 'wide');
  assert.deepStrictEqual([...new Set(verdicts([make(1)[0]]))], ['waiting'], 'altı atış karar için az');
  // Sağlam takımda yanlış alarm: takım başına en çok %5
  let alarms = 0;
  for (let seed = 1; seed <= 400; seed += 1) if (verdicts(make(seed * 77)).some((v) => v !== 'fine')) alarms += 1;
  assert.ok(alarms <= 20, `yanlış alarm ${alarms}/400`);
}

function testLosses() {
  const g = rng(11);
  const rounds = (count, options = () => ({})) => Array.from({ length: count }, (_, k) => shotSession(g, { daysAgo: k * 4 + 1, ...options(k) }));
  // Halka kayıpları toplam kaybı eksiksiz böler
  const hits = { X: 10, 9: 30, 8: 20, 7: 6, 4: 4, M: 2 };
  const { rings } = predict(rounds(3).map((s) => ({ ...s, hits, totalScore: 562 }))).losses;
  assert.deepStrictEqual(rings.rows.map((r) => [r.key, Math.round(r.lost), Math.round(r.arrows)]), [['9', 30, 30], ['8', 40, 20], ['7', 18, 6], ['low', 24, 4], ['miss', 20, 2]]);
  assert.deepStrictEqual([rings.top.key, Math.round(rings.lost)], ['8', 132]);
  assert.strictEqual(predict(rounds(3).map((s) => ({ ...s, hits: { X: 72 }, totalScore: 720 }))).losses.rings, null);

  assert.strictEqual(predict(rounds(3)).losses.phase.kind, 'waiting');
  assert.strictEqual(predict(rounds(10, () => ({ shape: (e) => (e > 7 ? -1 : 0) }))).losses.phase.kind, 'end');
  assert.strictEqual(predict(rounds(10, () => ({ shape: (e) => (e < 4 ? -1 : 0) }))).losses.phase.kind, 'start');

  const plot = (x, y) => Array.from({ length: 6 }, () => ({ hits: Array.from({ length: 6 }, () => [x + g() * 0.15, y + g() * 0.15]) }));
  const side = (x, y) => predict(rounds(6).map((s) => ({ ...s, plot: plot(x, y) }))).losses.side.kind;
  assert.deepStrictEqual([side(-0.15, 0), side(0.15, 0), side(0, 0.15), side(0, -0.15)], ['left', 'right', 'top', 'bottom']);

  // Etkisiz geçmişte bölüm veya yön bulunma oranı
  let alarms = 0;
  for (let i = 0; i < 400; i += 1) {
    const { phase, side: s } = predict(rounds(8).map((r) => ({ ...r, plot: plot(0, 0) }))).losses;
    if (phase.kind !== 'even' || s.kind !== 'even') alarms += 1;
  }
  assert.ok(alarms <= 24, `yanlış bulgu ${alarms}/400`);

  // Geçmiş denemesi yalnızca önceki oturumları görür: 3'ten az öncülü olan tur sayılmaz
  assert.strictEqual(predict(rounds(5)).track, null);
  const { track } = predict(rounds(9));
  assert.ok(track.checked === 6 && track.inside <= 6);
  const jump = predict([...rounds(6, () => ({ base: 5, daysAgo: undefined })), ...rounds(3, (k) => ({ base: 9, daysAgo: 0.1 * (k + 1) }))].map((s, k) => (k < 6 ? { ...s, updatedAt: new Date(NOW - (k + 2) * DAY).toISOString() } : s)));
  assert.ok(jump.track.inside < jump.track.checked, 'tutmayan tahmin gizlenmez');
}

// ---- Gelişim analizi: şans bulgu sayılmamalı, gerçek etki bulunmalı
const FACE = { ...OUTDOOR, arrowsPerEnd: 6, officialEnds: 12 };
function history(seed, count, shape = () => 0, mode = () => 'training') {
  const g = rng(seed);
  return Array.from({ length: count }, (_, s) => {
    const day = g() * 0.15;
    const endTotals = Array.from({ length: 12 }, (_, e) => Math.round(Array.from({ length: 6 }, () => Math.max(0, Math.min(10, Math.round(8.2 + day + shape(s, e) + g() * 1.1)))).reduce((a, b) => a + b, 0)));
    return { id: `s${s}`, disciplineId: FACE.id, mode: mode(s), arrowsShot: 72, totalScore: endTotals.reduce((a, b) => a + b, 0), endTotals, hits: { 8: 72 }, updatedAt: new Date(NOW - (count - s) * 4 * DAY).toISOString() };
  });
}
const analyze = (sessions, extra) => Insights.analyze({ sessions, discipline: FACE, now: NOW, ...extra });
const stepKinds = (sessions) => analyze(sessions).steps.map((s) => s.kind);

function testInsights() {
  assert.deepStrictEqual(stepKinds([]), []);
  assert.strictEqual(analyze(history(1, 3)).trend.kind, 'waiting');
  assert.ok(stepKinds(history(3, 10, (s, e) => (e < 2 ? -1.2 : 0))).includes('warm'));
  assert.ok(stepKinds(history(4, 10, (s, e) => (e > 8 ? -1.2 : 0))).includes('fade'));
  assert.ok(stepKinds(history(5, 12, (s) => (s % 2 ? -0.8 : 0), (s) => (s % 2 ? 'competition' : 'training'))).includes('pressure'));
  assert.strictEqual(analyze(history(6, 12, (s) => s * 0.09)).trend.kind, 'up');
  assert.strictEqual(analyze(history(6, 12, (s) => -s * 0.09)).trend.kind, 'down');

  // Etkisiz geçmişte bulgu çıkma oranı
  let alarms = 0;
  let trends = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const r = analyze(history(seed * 31, 10, () => 0, (s) => (s % 2 ? 'competition' : 'training')));
    if (r.steps.length) alarms += 1;
    if (r.trend.kind !== 'flat') trends += 1;
  }
  assert.ok(alarms <= 30, `yanlış bulgu ${alarms}/500`);
  assert.ok(trends <= 15, `yanlış eğilim ${trends}/500`);

  // Kayık sıkı grup: kazanç yeniden puanlamayla bulunur; rüzgârda nişangâh kazancı yazılmaz
  const plotted = (wind) => [{ ...history(9, 1)[0], plot: windEnds(6, 0.25, 0, wind) }];
  const [sight] = analyze(plotted()).steps;
  assert.strictEqual(sight.kind, 'sight');
  assert.ok(sight.gain > 90 && sight.gain < 190, String(sight.gain));
  assert.deepStrictEqual(stepKinds(plotted({ from: 'left', level: 2 })), []);
  // Az sayıda uzak ok
  const far = history(9, 3).map((s) => ({ ...s, hits: { 10: 40, 9: 26, 3: 6 } }));
  const step = analyze(far).steps[0];
  assert.deepStrictEqual([step.kind, step.gain], ['far', 20]);

  const plan = R.draftPlan({ type: 'recurve', review: null, steps: [{ title: 'x', drill: 'simulation' }, { title: 'y', drill: 'pyramid' }], load: { kind: 'steady' }, event: { daysLeft: 3 }, light: false }).map((t) => t.drill);
  assert.ok(plan.includes('pyramid') && !plan.includes('simulation'), 'son hafta prova verilmez');
}

async function testServer() {
  const server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const socket = io(BASE, { transports: ['websocket'] });
  try {
    for (let i = 0; i < 150; i += 1) {
      if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const call = async (method, url, body, token) => {
      const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: resp.status, ...(await resp.json()) };
    };
    const emit = (event, payload) => socket.timeout(5000).emitWithAck(event, payload);
    const { token, profile } = await call('POST', '/api/profile/register', { username: 'planci', password: 'parola1', name: 'Plan Test' });
    const joined = await emit('athlete:join', { profileToken: token, mode: 'training', disciplineId: 'recurve_outdoor' });
    const own = { athleteId: joined.athlete.id, profileToken: token };
    const me = (method, url, body) => call(method, `/api/profile/${url}`, body, token);

    // Numara ve rüzgâr puanla birlikte WA sırasına girer; bozuk değerler atılır
    const hits = [[-0.25, 0], [0.01, 0.02], [0.1, 0.1], [0.1, 0], [0.1, 0], null];
    let res = await emit('score:submitEnd', { ...own, clientEndId: 'b1', arrows: ['8', 'X', '9', '9', '9', 'M'], hits, nums: [4, 2, 2, 99, 'x', 5], wind: { from: 'left', level: 2, extra: 1 } });
    assert.deepStrictEqual(res.lastEnd.nums, [2, null, null, null, 4, 5]);
    assert.deepStrictEqual(res.lastEnd.wind, { from: 'left', level: 2 });
    res = await emit('score:submitEnd', { ...own, clientEndId: 'b2', arrows: Array(6).fill('9'), nums: 'bozuk', wind: { from: 'up', level: 9 } });
    assert.ok(!('nums' in res.lastEnd) && !('wind' in res.lastEnd));
    res = await emit('score:updateEnd', { ...own, endNumber: 1, arrows: ['X', '7', '9', '9', '9', 'M'] });
    assert.ok(!res.athlete.ends[0].nums && res.athlete.ends[0].wind, 'puan değişince numara silinir, rüzgâr kalır');
    for (let i = 0; i < 4; i += 1) await emit('score:submitEnd', { ...own, clientEndId: `c${i}`, arrows: Array(6).fill('8'), hits: Array(6).fill([0.25, 0]), nums: [1, 2, 3, 4, 5, 6], wind: { from: 'left', level: 2 } });
    const today = R.dayOf(Date.now());
    let view = await me('GET', 'me');
    const saved = view.stats.sessions[0];
    assert.strictEqual(saved.days[today], 36);
    assert.strictEqual(saved.endTotals.length, 6);
    assert.deepStrictEqual([saved.plot.at(-1).nums, saved.plot.at(-1).wind], [[1, 2, 3, 4, 5, 6], { from: 'left', level: 2 }]);
    assert.strictEqual(view.training.shoulderConsent, false);

    // Yük günlüğü ve omuz izni
    assert.strictEqual((await me('PUT', 'diary', { day: today, extra: 40 })).training.diary[today].extra, 40);
    assert.strictEqual((await me('PUT', 'diary', { day: today, extra: -1 })).status, 400);
    assert.strictEqual((await me('PUT', 'diary', { day: '2099-01-01', extra: 5 })).status, 400);
    assert.strictEqual((await me('PUT', 'diary', { day: '__proto__', extra: 5 })).status, 400);
    assert.strictEqual((await me('PUT', 'diary', { day: today, shoulder: 2 })).status, 403, 'izinsiz omuz kaydı olmaz');
    await me('PUT', 'shoulder-consent', { allowed: true });
    assert.strictEqual((await me('PUT', 'diary', { day: today, shoulder: 2 })).training.diary[today].shoulder, 2);

    // Antrenör
    const admin = (await call('POST', '/api/admin/login', { pin: '2026' })).token;
    const coach = async (method, part, body) => {
      const resp = await fetch(`${BASE}/api/admin/profiles/${profile.id}/${part}`, { method, headers: { 'Content-Type': 'application/json', 'x-admin-token': admin }, body: body ? JSON.stringify(body) : undefined });
      return { status: resp.status, ...(await resp.json()) };
    };
    assert.strictEqual((await call('GET', `/api/admin/profiles/${profile.id}/training`)).status, 401);
    let cv = await coach('GET', 'training');
    assert.strictEqual(cv.status, 200);
    assert.ok(!JSON.stringify(cv).includes('"shoulder"') && !('pulse' in cv.athlete.sessions[0]), 'paylaşılmayan omuz antrenöre gitmez');
    assert.ok(!cv.planDraft.some((t) => t.drill === 'lightWeek'), 'taslak omuz bilgisini ele vermez');
    await me('PUT', 'shoulder-consent', { allowed: true, share: true });
    cv = await coach('GET', 'training');
    assert.strictEqual(cv.athlete.diary[today].shoulder, 2);
    assert.ok(cv.planDraft.some((t) => t.drill === 'lightWeek'));

    // Müsabaka
    assert.strictEqual((await me('PUT', 'event', { name: 'Bölge', date: '2020-01-01', disciplineId: 'recurve_outdoor' })).status, 400);
    assert.strictEqual((await me('PUT', 'event', { name: 'Bölge', date: R.dayOf(Date.now() + 12 * DAY), disciplineId: '__proto__' })).status, 400);
    view = await me('PUT', 'event', { name: ' Bölge  Kupası ', date: R.dayOf(Date.now() + 12 * DAY), disciplineId: 'recurve_outdoor', target: '600' });
    assert.deepStrictEqual([view.training.event.name, view.training.event.target], ['Bölge Kupası', 600]);

    // Plan: taslak, sporcunun işareti, antrenör onayı
    let { plan } = (await me('POST', 'plan', {})).training;
    assert.strictEqual(plan.status, 'draft');
    const task = plan.tasks.find((t) => !t.strength);
    assert.strictEqual((await me('PUT', `plan/tasks/${task.id}`, { done: 1 })).training.plan.tasks.find((t) => t.id === task.id).done, 1);
    assert.strictEqual((await me('PUT', `plan/tasks/${task.id}`, { done: 99 })).status, 400);
    assert.strictEqual((await me('PUT', 'plan/tasks/yok', { done: 1 })).status, 404);
    const list = async () => (await (await fetch(`${BASE}/api/admin/profiles`, { headers: { 'x-admin-token': admin } })).json()).profiles[0].flags;
    assert.deepStrictEqual(await list(), ['Plan onay bekliyor', 'Müsabakaya 12 gün']);
    assert.strictEqual((await coach('PUT', 'plan', { tasks: [] })).status, 400);
    const strength = { drill: 'bowRaise', title: 'Yay kaldırma', detail: '', target: 2 };
    cv = await coach('PUT', 'plan', { tasks: [{ ...task, target: 3 }, strength], note: 'Acele etme' });
    ({ plan } = cv.athlete);
    assert.deepStrictEqual([plan.status, plan.note, plan.tasks[0].done, plan.tasks[0].target, plan.tasks[1].strength], ['approved', 'Acele etme', 1, 3, true]);
    assert.strictEqual((await me('POST', 'plan', {})).status, 409, 'onaylı planı sporcu ezemez');
    assert.strictEqual((await me('PUT', `plan/tasks/${plan.tasks[1].id}`, { done: 1 })).status, 200, 'onaydan sonra güç çalışması açılır');

    // Öneri onayı ve not
    assert.strictEqual((await coach('PUT', 'advice', { sessionId: saved.id, status: 'note', note: ' ' })).status, 400);
    assert.strictEqual((await coach('PUT', 'advice', { sessionId: '__proto__', status: 'approved' })).status, 404);
    await coach('PUT', 'advice', { sessionId: saved.id, status: 'approved', title: 'Nişangâhı sağa al', note: 'Yavaş yap' });
    view = await me('GET', 'me');
    assert.deepStrictEqual([view.training.advice.status, view.training.advice.note], ['approved', 'Yavaş yap']);

    // İzin kalkınca omuz kayıtları silinir, ok sayısı kalır; yay kartında yeni ok takımı
    view = await me('PUT', 'shoulder-consent', { allowed: false });
    assert.deepStrictEqual(view.training.diary[today], { extra: 40 });
    const bow = (await me('PUT', 'bows/recurve', { values: { nockHeight: 5 }, newArrowSet: true })).bows.recurve;
    assert.ok(bow.arrowSetAt);
    assert.strictEqual((await me('PUT', 'bows/recurve', { values: { nockHeight: 6 } })).bows.recurve.arrowSetAt, bow.arrowSetAt);
    assert.strictEqual((await call('DELETE', '/api/profile/event', null, 'yok')).status, 401);
    assert.strictEqual((await me('DELETE', 'event')).training.event, null);
  } finally {
    socket.close();
    server.kill();
  }
}

(async () => {
  testLoad();
  testPlan();
  testForecast();
  testWind();
  testArrows();
  testInsights();
  testLosses();
  await testServer();
  console.log('Antrenman, plan, müsabaka ve antrenör ekranı testleri geçti.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
