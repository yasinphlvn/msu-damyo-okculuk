/* ==========================================================================
   Automated Verification & Concurrency Load Test
   Tests WA scoring rules, tie-breakers, discipline/mode isolation,
   admin endpoints, CSV export, competition locking, and 40 concurrent phones.
   ========================================================================== */

const assert = require('assert');
const { io } = require('socket.io-client');

const BASE_URL = process.env.TEST_URL || 'http://localhost:3000';
const ADMIN_PIN = process.env.ADMIN_PIN || '2026';

function connectClient() {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { transports: ['websocket'], forceNew: true });
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout on ${event}`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

async function runTests() {
  console.log(`\n🧪 Starting OKZAR automated verification against ${BASE_URL}...\n`);

  // 1. Health & Config
  const health = await (await fetch(`${BASE_URL}/api/health`)).json();
  assert.strictEqual(health.ok, true, 'Health check must be ok');
  const config = await (await fetch(`${BASE_URL}/api/config`)).json();
  assert.strictEqual(config.ok, true);
  assert.deepStrictEqual(config.disciplineOrder, [
    'recurve_indoor',
    'recurve_outdoor',
    'compound_indoor',
    'compound_outdoor',
  ]);
  console.log('✅ 1. Health & 4 World Archery disciplines verified.');

  // 2. Admin login & clean slate for test
  const loginRes = await (
    await fetch(`${BASE_URL}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: ADMIN_PIN }),
    })
  ).json();
  assert.strictEqual(loginRes.ok, true, 'Admin PIN login must succeed');
  let adminToken = loginRes.token;

  await fetch(`${BASE_URL}/api/admin/archive-and-reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ mode: 'all' }),
  });
  console.log('✅ 2. Admin login & clean test session initialized.');

  // 3. Test WA arrow auto-sorting & exact WA tie-breaker (10+X -> X) in Recurve Indoor
  const s1 = await connectClient();
  const s2 = await connectClient();
  const s3 = await connectClient(); // Compound Indoor (must NOT mix with Recurve Indoor!)
  const s4 = await connectClient(); // Training Recurve Indoor (must NOT mix with Competition!)

  const j1 = await emitAck(s1, 'athlete:join', {
    name: 'Deniz Demir',
    mode: 'competition',
    disciplineId: 'recurve_indoor',
  });
  const j2 = await emitAck(s2, 'athlete:join', {
    name: 'Mert Kaya',
    mode: 'competition',
    disciplineId: 'recurve_indoor',
  });
  const j3 = await emitAck(s3, 'athlete:join', {
    name: 'Burak Arslan',
    mode: 'competition',
    disciplineId: 'compound_indoor',
  });
  const j4 = await emitAck(s4, 'athlete:join', {
    name: 'Caner Yılmaz',
    mode: 'training',
    disciplineId: 'recurve_indoor',
    trainingTargetEnds: 10,
  });

  assert.strictEqual(j1.ok, true);
  assert.strictEqual(j2.ok, true);
  assert.strictEqual(j3.ok, true);
  assert.strictEqual(j4.ok, true);

  // s1 shoots ['9', 'X', '10'] -> sorted ['X', '10', '9'], total 29, tensAndXs=2, xs=1
  const e1 = await emitAck(s1, 'score:submitEnd', {
    athleteId: j1.athlete.id,
    arrows: ['9', 'X', '10'],
  });
  assert.strictEqual(e1.ok, true);
  assert.deepStrictEqual(e1.lastEnd.arrows, ['X', '10', '9'], 'WA descending sort failed');
  assert.strictEqual(e1.athlete.totalScore, 29);
  assert.strictEqual(e1.athlete.tensAndXs, 2);
  assert.strictEqual(e1.athlete.xs, 1);

  // s2 shoots ['10', '10', '9'] -> total 29, tensAndXs=2, xs=0 (MUST rank #2 behind s1!)
  const e2 = await emitAck(s2, 'score:submitEnd', {
    athleteId: j2.athlete.id,
    arrows: ['10', '10', '9'],
  });
  assert.strictEqual(e2.ok, true);
  assert.strictEqual(e2.athlete.totalScore, 29);
  assert.strictEqual(e2.rankInfo.rank, 2, 'WA X-count tie-breaker failed!');
  assert.strictEqual(e2.rankInfo.totalInDiscipline, 2, 'Recurve Indoor competition must have exactly 2 athletes');

  // s3 (Compound Indoor) shoots perfect 30 -> MUST rank #1 of 1 in Compound Indoor!
  const e3 = await emitAck(s3, 'score:submitEnd', {
    athleteId: j3.athlete.id,
    arrows: ['X', 'X', '10'],
  });
  assert.strictEqual(e3.ok, true);
  assert.strictEqual(e3.isPerfectEnd, true, '30/30 must trigger isPerfectEnd');
  assert.strictEqual(e3.rankInfo.rank, 1);
  assert.strictEqual(e3.rankInfo.totalInDiscipline, 1, 'Compound must be isolated from Recurve!');

  // s4 (Training Recurve Indoor) shoots 27 -> MUST rank #1 of 1 in Training Recurve Indoor!
  const e4 = await emitAck(s4, 'score:submitEnd', {
    athleteId: j4.athlete.id,
    arrows: ['9', '9', '9'],
  });
  assert.strictEqual(e4.ok, true);
  assert.strictEqual(e4.rankInfo.rank, 1);
  assert.strictEqual(e4.rankInfo.totalInDiscipline, 1, 'Training must be isolated from Competition!');

  // Validation: Outdoor requires 6 arrows, rejecting 3 arrows
  const s5 = await connectClient();
  const j5 = await emitAck(s5, 'athlete:join', {
    name: 'Emre Aydın',
    mode: 'competition',
    disciplineId: 'recurve_outdoor',
  });
  const badEnd = await emitAck(s5, 'score:submitEnd', {
    athleteId: j5.athlete.id,
    arrows: ['10', '9', '8'],
  });
  assert.strictEqual(badEnd.ok, false, 'Outdoor must reject 3-arrow end');
  const goodOutdoorEnd = await emitAck(s5, 'score:submitEnd', {
    athleteId: j5.athlete.id,
    arrows: ['8', 'X', '10', '9', 'M', '7'],
  });
  assert.strictEqual(goodOutdoorEnd.ok, true);
  assert.deepStrictEqual(goodOutdoorEnd.lastEnd.arrows, ['X', '10', '9', '8', '7', 'M']);
  assert.strictEqual(goodOutdoorEnd.lastEnd.endTotal, 44);
  console.log('✅ 3. WA arrow sorting, X/10 tie-breakers, outdoor 6-arrow validation & strict style/mode isolation verified.');

  // 4. Test edit end & delete last end
  const upd = await emitAck(s2, 'score:updateEnd', {
    athleteId: j2.athlete.id,
    endNumber: 1,
    arrows: ['X', 'X', 'X'],
  });
  assert.strictEqual(upd.ok, true);
  assert.strictEqual(upd.athlete.totalScore, 30);
  assert.strictEqual(upd.rankInfo.rank, 1, 'Editing to 30 must overtake 29 and become rank #1');
  console.log('✅ 4. End editing & live rank recalculation verified.');

  // 5. Test Competition Lock enforcement
  await fetch(`${BASE_URL}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ competitionLocked: true }),
  });
  const lockedTry = await emitAck(s1, 'score:submitEnd', {
    athleteId: j1.athlete.id,
    arrows: ['10', '10', '10'],
  });
  assert.strictEqual(lockedTry.ok, false, 'Locked competition must block score entry');
  // Training must STILL work when competition is locked!
  const trainWhileLocked = await emitAck(s4, 'score:submitEnd', {
    athleteId: j4.athlete.id,
    arrows: ['10', '9', '8'],
  });
  assert.strictEqual(trainWhileLocked.ok, true, 'Training mode must remain open while competition is locked');
  await fetch(`${BASE_URL}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ competitionLocked: false }),
  });
  console.log('✅ 5. Competition lock (without blocking training) verified.');

  // 6. Test CSV export, smart QR endpoint, public tunnel URL & Join-Code password sharing
  const csvResp = await fetch(`${BASE_URL}/api/admin/export/csv?mode=all`, {
    headers: { 'x-admin-token': adminToken },
  });
  assert.strictEqual(csvResp.status, 200);
  const csvText = await csvResp.text();
  assert.ok(csvText.includes('Deniz Demir'), 'CSV must include athlete names');
  assert.ok(csvText.includes('Klasik Yay — Kapalı Salon'), 'CSV must include Turkish discipline names');

  const qrResp = await (await fetch(`${BASE_URL}/api/qr`)).json();
  assert.strictEqual(qrResp.ok, true);
  assert.ok(qrResp.qrDataUrl.startsWith('data:image/png;base64,'));

  // Register a dynamic public HTTPS URL (as launch-online.js does) & enable join code
  const regUrlResp = await (
    await fetch(`${BASE_URL}/api/system/public-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://demo-okzar.trycloudflare.com' }),
    })
  ).json();
  assert.strictEqual(regUrlResp.ok, true, 'Loopback public-url registration must succeed');

  const setCodeResp = await (
    await fetch(`${BASE_URL}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
      body: JSON.stringify({ joinCode: 'OKZAR26', requireJoinCode: true }),
    })
  ).json();
  assert.strictEqual(setCodeResp.ok, true);
  assert.strictEqual(setCodeResp.meta.settings.requireJoinCode, true);

  assert.doesNotMatch((await (await fetch(`${BASE_URL}/api/qr`)).json()).url, /OKZAR26/, 'Without a panel session the QR must not reveal the join code');
  const qrWithCode = await (await fetch(`${BASE_URL}/api/qr`, { headers: { 'x-admin-token': adminToken } })).json();
  assert.strictEqual(qrWithCode.activeMode, 'online', 'QR must prioritize registered public HTTPS URL');
  assert.strictEqual(
    qrWithCode.url,
    'https://demo-okzar.trycloudflare.com/?k=DAMYO&code=OKZAR26',
    'QR URL must embed active join code for automatic scan verification'
  );

  const badCodeVerify = await fetch(`${BASE_URL}/api/verify-join-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'YANLIS' }),
  });
  assert.strictEqual(badCodeVerify.status, 401, 'Wrong join code must be rejected');

  const goodCodeVerify = await (
    await fetch(`${BASE_URL}/api/verify-join-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'okzar26' }),
    })
  ).json();
  assert.strictEqual(goodCodeVerify.ok, true, 'Case-insensitive join code must pass');

  // Verify socket join enforces password when enabled
  const sCode = await connectClient();
  const rejectedJoin = await emitAck(sCode, 'athlete:join', {
    name: 'Şifresiz Deneme',
    mode: 'competition',
    disciplineId: 'recurve_indoor',
  });
  assert.strictEqual(rejectedJoin.ok, false, 'Athlete without join code must be rejected when required');
  const acceptedJoin = await emitAck(sCode, 'athlete:join', {
    name: 'Şifreli Katılım',
    mode: 'competition',
    disciplineId: 'recurve_indoor',
    joinCode: 'OKZAR26',
  });
  assert.strictEqual(acceptedJoin.ok, true, 'Athlete with valid join code must succeed');
  sCode.disconnect();

  // Disable join code before concurrency load test (and clean up extra athlete)
  await fetch(`${BASE_URL}/api/admin/athletes/${acceptedJoin.athlete.id}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  await fetch(`${BASE_URL}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ joinCode: '', requireJoinCode: false }),
  });
  console.log('✅ 6. Excel CSV export, Online HTTPS QR auto-detection & Join-Code password sharing verified.');

  // 7. Concurrency Load Test: 40 simultaneous athletes across all 4 disciplines
  const discs = ['recurve_indoor', 'recurve_outdoor', 'compound_indoor', 'compound_outdoor'];
  const sockets = [s1, s2, s3, s4, s5];
  const t0 = Date.now();
  const concurrentJobs = Array.from({ length: 40 }, async (_, idx) => {
    const sock = await connectClient();
    sockets.push(sock);
    const disc = discs[idx % 4];
    const mode = idx % 3 === 0 ? 'training' : 'competition';
    const joined = await emitAck(sock, 'athlete:join', {
      name: `Sporcu Test ${idx + 1}`,
      rankTitle: `Dz.Asb.Ögr. ${(idx % 2) + 1}. Snf`,
      mode,
      disciplineId: disc,
    });
    assert.strictEqual(joined.ok, true);
    const arrows = disc.includes('indoor') ? ['X', '10', '9'] : ['X', '10', '9', '9', '8', '8'];
    const sub = await emitAck(sock, 'score:submitEnd', {
      athleteId: joined.athlete.id,
      arrows,
    });
    assert.strictEqual(sub.ok, true);
  });
  await Promise.all(concurrentJobs);
  const elapsedMs = Date.now() - t0;
  console.log(`✅ 7. 40 concurrent athletes joined & scored across all 4 styles in ${elapsedMs}ms!`);

  // Verify final leaderboard integrity
  const lb = await (await fetch(`${BASE_URL}/api/leaderboards`)).json();
  assert.strictEqual(lb.counts.totalAthletes, 45, 'Expected 45 total athletes (5 + 40)');

  // 8. Admin-Only 30+ Day Persistent History Vault & Per-Athlete Deep Analytics
  // 8a. Strictly Admin-only: unauthorized calls MUST return 401
  const unauthChecks = [
    `${BASE_URL}/api/admin/history`,
    `${BASE_URL}/api/admin/analytics/athletes`,
    `${BASE_URL}/api/admin/analytics/reports`,
    `${BASE_URL}/api/admin/analytics/athlete/deniz%20demir`,
    `${BASE_URL}/api/admin/export/history-csv`,
    `${BASE_URL}/api/admin/export/athlete-csv/deniz%20demir`,
  ];
  for (const url of unauthChecks) {
    const r = await fetch(url);
    assert.strictEqual(r.status, 401, `Endpoint ${url} must require Admin auth (401)`);
  }
  const unauthDel = await fetch(`${BASE_URL}/api/admin/history/nonexistent`, { method: 'DELETE' });
  assert.strictEqual(unauthDel.status, 401, 'DELETE /api/admin/history/:id must require Admin auth (401)');

  // 8b. Archive & reset live session -> scored records MUST remain in persistent 30+ day vault!
  await fetch(`${BASE_URL}/api/admin/archive-and-reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ mode: 'all' }),
  });

  const histAfterReset = await (
    await fetch(`${BASE_URL}/api/admin/history?days=30`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(histAfterReset.ok, true);
  assert.ok(histAfterReset.records.length >= 45, `Expected >=45 archived records in vault, got ${histAfterReset.records.length}`);
  const denizRec1 = histAfterReset.records.find((r) => r.name === 'Deniz Demir');
  assert.ok(denizRec1, 'Deniz Demir must survive archive-and-reset in persistent history vault');
  assert.strictEqual(denizRec1.status, 'archived');
  assert.strictEqual(denizRec1.totalScore, 29);

  // 8c. Same athlete returns in a NEW session -> individual analytics aggregates both sessions
  const sDeniz2 = await connectClient();
  sockets.push(sDeniz2);
  const jDeniz2 = await emitAck(sDeniz2, 'athlete:join', {
    name: 'Deniz Demir',
    rankTitle: 'Dz.Asb.Ögr. 2. Snf',
    mode: 'training',
    disciplineId: 'recurve_indoor',
  });
  assert.strictEqual(jDeniz2.ok, true);
  const eDeniz2a = await emitAck(sDeniz2, 'score:submitEnd', {
    athleteId: jDeniz2.athlete.id,
    arrows: ['X', '10', '10'],
  });
  const eDeniz2b = await emitAck(sDeniz2, 'score:submitEnd', {
    athleteId: jDeniz2.athlete.id,
    arrows: ['9', '9', '8'],
  });
  assert.strictEqual(eDeniz2a.ok, true);
  assert.strictEqual(eDeniz2b.ok, true);

  const dirResp = await (
    await fetch(`${BASE_URL}/api/admin/analytics/athletes?days=30&q=Deniz`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(dirResp.ok, true);
  assert.strictEqual(dirResp.athletes.length, 1, 'Filtered athlete directory should find Deniz Demir');
  const denizDir = dirResp.athletes[0];
  assert.ok(denizDir.sessionCount >= 2, 'Deniz Demir should aggregate >= 2 sessions across competition & training');
  assert.ok(denizDir.totalArrows >= 9, 'Deniz Demir should aggregate >= 9 arrows');

  const repResp = await (
    await fetch(`${BASE_URL}/api/admin/analytics/athlete/${encodeURIComponent(denizDir.nameKey)}?days=30`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(repResp.ok, true);
  assert.strictEqual(repResp.report.name, 'Deniz Demir');
  assert.ok(repResp.report.totalScore >= 85, `Expected combined score >= 85, got ${repResp.report.totalScore}`);
  assert.ok(repResp.report.averagePerArrow > 9, 'Expected average per arrow > 9');
  assert.ok(typeof repResp.report.consistencyScore === 'number', 'Consistency score must be numeric');
  assert.ok(typeof repResp.report.goldRate === 'number', 'Gold rate must be numeric');
  assert.ok(Array.isArray(repResp.report.insights) && repResp.report.insights.length > 0, 'Automated coaching insights must be generated');
  assert.ok(Array.isArray(repResp.report.timeline) && repResp.report.timeline.length >= 2, 'Timeline must include all sessions');
  const xBucket = Array.isArray(repResp.report.hitDistribution)
    ? repResp.report.hitDistribution.find((b) => b.label === 'X')
    : null;
  assert.ok(xBucket && xBucket.count >= 2, 'Hit distribution must count X hits');

  // Bulk PDF source: one full report per athlete, identical to the individual analysis
  const bulkResp = await (
    await fetch(`${BASE_URL}/api/admin/analytics/reports?days=30`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(bulkResp.ok, true);
  assert.ok(bulkResp.count >= 45, `Expected >=45 athlete reports for bulk PDF, got ${bulkResp.count}`);
  assert.deepStrictEqual(
    bulkResp.reports.find((r) => r.nameKey === denizDir.nameKey),
    repResp.report,
    'Bulk PDF report must match the individual analysis'
  );
  const bulkTraining = await (
    await fetch(`${BASE_URL}/api/admin/analytics/reports?days=30&mode=training&q=Deniz`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(bulkTraining.count, 1);
  assert.strictEqual(bulkTraining.reports[0].competitionSessions, 0, 'Bulk PDF must respect the mode filter');

  // 8d. History CSV & Individual Athlete CSV exports
  const histCsvResp = await fetch(`${BASE_URL}/api/admin/export/history-csv?days=30`, {
    headers: { 'x-admin-token': adminToken },
  });
  assert.strictEqual(histCsvResp.status, 200);
  const histCsvText = await histCsvResp.text();
  assert.ok(histCsvText.includes('Deniz Demir'), 'History CSV must contain Deniz Demir');
  assert.ok(histCsvText.includes('Son Atış Tarihi/Saati'), 'History CSV must include date/time headers');

  const athCsvResp = await fetch(
    `${BASE_URL}/api/admin/export/athlete-csv/${encodeURIComponent(denizDir.nameKey)}?days=30`,
    { headers: { 'x-admin-token': adminToken } }
  );
  assert.strictEqual(athCsvResp.status, 200);
  const athCsvText = await athCsvResp.text();
  assert.ok(athCsvText.includes('BİREYSEL SPORCU PERFORMANS RAPORU'), 'Athlete CSV must include Turkish report banner');
  assert.ok(athCsvText.includes('Deniz Demir'), 'Athlete CSV must include athlete name');

  // 8e. Admin explicit permanent delete removes the record from vault
  const delHistRes = await (
    await fetch(`${BASE_URL}/api/admin/history/${denizRec1.id}`, {
      method: 'DELETE',
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(delHistRes.ok, true, 'Admin permanent delete from history vault must succeed');

  const histAfterDel = await (
    await fetch(`${BASE_URL}/api/admin/history?days=all&q=Deniz`, {
      headers: { 'x-admin-token': adminToken },
    })
  ).json();
  assert.strictEqual(
    histAfterDel.records.some((r) => r.id === denizRec1.id),
    false,
    'Deleted history record must be permanently removed'
  );
  assert.strictEqual(
    histAfterDel.records.some((r) => r.id === jDeniz2.athlete.id),
    true,
    'Other sessions of the same athlete must remain intact'
  );

  console.log('✅ 8. Admin-only 30+ day persistent vault, per-athlete deep analytics, CSV reports & permanent delete verified.');

  // 9. Admin PIN change must actually take effect (old PIN rejected, new PIN accepted)
  const NEW_PIN = 'Dmy7391';
  const badPinResp = await fetch(`${BASE_URL}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ newPin: '12' }),
  });
  assert.strictEqual(badPinResp.status, 400, 'Too-short PIN must be rejected with a clear error');

  const pinChangeResp = await (
    await fetch(`${BASE_URL}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
      body: JSON.stringify({ newPin: NEW_PIN }),
    })
  ).json();
  assert.strictEqual(pinChangeResp.ok, true);
  assert.strictEqual(pinChangeResp.pinChanged, true, 'PIN change must be reported');
  assert.ok(pinChangeResp.token, 'Fresh token must be issued after PIN change');

  const oldTokenCheck = await fetch(`${BASE_URL}/api/admin/history`, { headers: { 'x-admin-token': adminToken } });
  assert.strictEqual(oldTokenCheck.status, 401, 'Old admin tokens must be invalidated after PIN change');

  const oldPinLogin = await fetch(`${BASE_URL}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: ADMIN_PIN }),
  });
  assert.strictEqual(oldPinLogin.status, 401, 'Old PIN must no longer work');

  const newPinLogin = await (
    await fetch(`${BASE_URL}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: NEW_PIN }),
    })
  ).json();
  assert.strictEqual(newPinLogin.ok, true, 'New PIN must work');
  adminToken = newPinLogin.token;

  // Restore original PIN so the environment stays predictable
  const restorePin = await (
    await fetch(`${BASE_URL}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
      body: JSON.stringify({ newPin: ADMIN_PIN }),
    })
  ).json();
  assert.strictEqual(restorePin.ok, true);
  adminToken = restorePin.token;
  console.log('✅ 9. Admin PIN change (validation, old PIN/token revoked, new PIN works) verified.');

  // Clean up test data & sockets so app starts fresh
  sockets.forEach((s) => s.disconnect());
  await fetch(`${BASE_URL}/api/admin/archive-and-reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ mode: 'all' }),
  });

  console.log('\n🎉 ALL AUTOMATED VERIFICATION TESTS PASSED 100%!\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
