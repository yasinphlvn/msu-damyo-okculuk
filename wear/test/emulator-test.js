/* ==========================================================================
   Saat uygulamasını Wear OS emülatöründe gerçek sunucuyla uçtan uca dener:
   eşleştirme, nabızlı atış, puan girişi, bağlantı kopması, müsabaka, düello ve resmî süre.
   Kullanım: node emulator-test.js <uygulama.apk> <ekran görüntüsü klasörü>
   ========================================================================== */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { io } = require('socket.io-client');

const [apk, shotsDir] = process.argv.slice(2);
const PORT = 3995;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-wear-'));
const BPM = 92;
const VALUES = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });

let server;
let phone;
let rival;
let size;
let shotNo = 0;

function screenshot(name) {
  shotNo += 1;
  fs.writeFileSync(path.join(shotsDir, `${String(shotNo).padStart(2, '0')}-${name}.png`), adb('exec-out', 'screencap', '-p'));
}

/** Konum, uygulamadaki gibi yarıçap cinsindendir: x -1..1, y 0..2. */
function tap(x, y) {
  const r = size / 2;
  adb('shell', 'input', 'tap', String(Math.round(r + x * r)), String(Math.round(y * r)));
}

function tapArrow(value) {
  const angle = ((-90 + VALUES.indexOf(value) * 30) * Math.PI) / 180;
  tap(0.78 * Math.cos(angle), 1 + 0.78 * Math.sin(angle));
}

function description() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  const xml = adb('exec-out', 'cat', '/sdcard/ui.xml').toString();
  return [...xml.matchAll(/content-desc="([^"]+)"/g)].map((m) => m[1]).join(' | ');
}

async function waitFor(pattern, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  let seen = '';
  while (Date.now() < end) {
    try {
      seen = description();
    } catch {
      // Ekran değişirken döküm alınamayabilir
    }
    const match = seen.match(pattern);
    if (match) return match;
    await sleep(500);
  }
  screenshot('zaman-asimi');
  throw new Error(`Ekranda beklenen yok: ${pattern}. Görünen: ${seen}`);
}

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: 'ignore',
  });
  for (let i = 0; ; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    assert.ok(i < 100, 'Sunucu açılmadı');
    await sleep(100);
  }
}

async function call(method, url, { body, token } = {}) {
  const resp = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: resp.status, ...(await resp.json()) };
}

async function openCard(token, disciplineId, trainingTargetEnds, mode = 'training') {
  phone?.disconnect();
  phone = io(BASE, { transports: ['websocket'], forceNew: true });
  const res = await phone.emitWithAck('athlete:join', { mode, disciplineId, trainingTargetEnds, profileToken: token });
  assert.ok(res.ok, res.error);
  return res.athlete.id;
}

const card = async (id) => (await call('GET', `/api/athletes/${id}`)).athlete;

async function until(label, check, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(300);
  }
  screenshot('zaman-asimi');
  throw new Error(`Zaman aşımı: ${label}`);
}

async function run() {
  fs.mkdirSync(shotsDir, { recursive: true });
  await startServer();
  const { token } = await call('POST', '/api/profile/register', {
    body: { username: 'deniz', password: 'okcu-123', name: 'Deniz Demir' },
  });

  size = Number(adb('shell', 'wm', 'size').toString().match(/(\d+)x\d+/)[1]);
  adb('install', '-r', '-g', apk);
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
  // Açılış sürerken başlatılan uygulamanın üstüne saat kadranı gelir; önce kadranı bekle
  await waitFor(/\d{1,2}:\d{2}/, 120000);
  // Sunucuya adb üzerinden bağlanır: emülatörün sanal Wi-Fi'ı her açılışta gelmiyor
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  adb('shell', 'am', 'start', '-W', '-n', 'app.okzar.wear/.MainActivity');

  const [, a, b] = await waitFor(/SAATİ BAĞLA\. (\d{3}) (\d{3})/);
  screenshot('eslestirme');
  const linked = await call('POST', '/api/profile/watch', { token, body: { code: a + b, pulseConsent: true } });
  assert.strictEqual(linked.status, 200);
  await waitFor(/HAZIR.*Deniz Demir/);
  screenshot('bekleme');
  console.log('✅ 1. Eşleştirme');

  const first = await openCard(token, 'recurve_indoor', 2);
  await waitFor(/Seri 1 atış ekranı/);
  // Sanal algılayıcı yalnızca açıkken değişen değeri bildirir
  console.log('Sanal nabız:', adb('emu', 'sensor', 'set', 'heart-rate', String(BPM)).toString().trim());
  await waitFor(/Seri 1 atış ekranı.*Nabız 92/);
  console.log(adb('logcat', '-d', 'OKZAR:V', '*:S').toString().trim());
  tap(0, 1.43);
  await sleep(500);
  screenshot('atis');
  tap(0, 1.43);
  await sleep(500);
  tap(0, 1.43);
  await waitFor(/Seri 1 puan girişi/);
  for (const value of ['X', '1', 'M']) tapArrow(value);
  await waitFor(/puan girişi\. X 1 M/);
  tap(0, 1.42); // geri al
  tap(0, 1.42);
  await waitFor(/puan girişi\. X"?$/);
  tapArrow('10');
  await sleep(300);
  screenshot('puan');
  tapArrow('8');
  await waitFor(/puan girişi\. X 10 8/);
  screenshot('kaydet');
  tap(0, 1.16);
  await sleep(700);
  screenshot('kaydedildi');
  await until('ilk seri', async () => (await card(first)).totalScore === 28);
  const session = (await call('GET', '/api/profile/me', { token })).stats.sessions.find((s) => s.id === first);
  assert.deepStrictEqual(Object.values(session.pulse).map((end) => end.shots), [[BPM, BPM, BPM]]);
  console.log('✅ 2. Nabızlı seri sunucuya ulaştı');

  // Sunucu kapalıyken girilen seri saatte saklanır, dönünce gönderilir
  await waitFor(/Seri 2 atış ekranı/);
  const gone = new Promise((r) => server.once('exit', r));
  phone.disconnect();
  server.kill('SIGKILL');
  await gone;
  tap(0, 1.78); // atışları atla
  await waitFor(/Seri 2 puan girişi/);
  for (const value of ['9', '9', 'M']) tapArrow(value);
  await waitFor(/puan girişi\. 9 9 M/);
  tap(0, 1.16);
  await waitFor(/TAMAMLANDI\. 46\. 1 seri gönderilmeyi bekliyor/);
  adb('shell', 'am', 'force-stop', 'app.okzar.wear');
  adb('shell', 'am', 'start', '-W', '-n', 'app.okzar.wear/.MainActivity');
  await sleep(1500);
  await startServer();
  await waitFor(/TAMAMLANDI\. 46\. 2 seri kaydedildi/);
  screenshot('tamamlandi');
  assert.strictEqual((await card(first)).endsCompleted, 2);
  console.log('✅ 3. Bağlantı kopunca seri kaybolmuyor');

  // Altı oklu kategori
  await openCard(token, 'recurve_outdoor', 0);
  await waitFor(/Seri 1 atış ekranı/);
  tap(0, 1.78);
  await waitFor(/Seri 1 puan girişi/);
  for (const value of ['10', '9', '7', '5', '3', '2']) tapArrow(value);
  await waitFor(/10 9 7 5 3 2/);
  screenshot('alti-ok');

  // Müsabaka ve düello: saat telefonda açılan moda kendiliğinden geçer
  const mine = await openCard(token, 'recurve_indoor', 0, 'competition');
  await waitFor(/Seri 1 atış ekranı.*Müsabaka · 0 puan/);
  screenshot('musabaka');
  const { token: rivalToken } = await call('POST', '/api/profile/register', {
    body: { username: 'mert', password: 'okcu-123', name: 'Mert Kaya' },
  });
  rival = io(BASE, { transports: ['websocket'], forceNew: true });
  const theirs = await rival.emitWithAck('athlete:join', { mode: 'competition', disciplineId: 'recurve_indoor', profileToken: rivalToken });
  const rivalProof = { athleteId: theirs.athlete.id, profileToken: rivalToken };
  let rivalState = { incoming: [], duels: [] };
  rival.on('duel:state', (state) => (rivalState = state));

  // Düello saatten başlatılır, rakip telefonundan kabul eder
  tap(-0.3, 1.74);
  await waitFor(/RAKİP SEÇ\. Mert Kaya/);
  screenshot('rakip-sec');
  tap(0, 0.62);
  await waitFor(/DÜELLO\. Mert Kaya\. Yanıtı bekleniyor/);
  screenshot('davet-bekliyor');
  await until('davet', () => rivalState.incoming.length === 1);
  const accepted = await rival.emitWithAck('duel:respond', { ...rivalProof, inviteId: rivalState.incoming[0].id, accept: true });
  assert.ok(accepted.ok, accepted.error);
  await waitFor(/1\. set atış ekranı.*Düello · 0 - 0/);
  screenshot('duello');
  const duelId = rivalState.duels[0].id;
  // Final Gecesi perdesi açılınca, izin verdiyse nabzı maç boyunca canlı gider
  const { token: coach } = await call('POST', '/api/admin/login', { body: { pin: '2026' } });
  const projector = io(BASE, { transports: ['websocket'], forceNew: true });
  let live = [];
  projector.on('final:pulse', (list) => (live = list));
  await call('PUT', '/api/profile/watch', { token, body: { livePulseConsent: true } });
  projector.emit('final:watch', { token: coach });
  await waitFor(/1\. set atış ekranı/);
  adb('emu', 'sensor', 'set', 'heart-rate', String(BPM + 20));
  await until('canlı nabız', () => live[0]?.bpm === BPM + 20 && live[0].id === `duel:${duelId}`);
  // Aynı profilin arkadaki antrenman sekmesi yeniden bağlanır: saat düelloda kalmalı
  const oldTab = io(BASE, { transports: ['websocket'], forceNew: true });
  await oldTab.emitWithAck('athlete:join', { mode: 'training', disciplineId: 'recurve_indoor', profileToken: token });
  oldTab.disconnect();
  await sleep(3000);
  for (let set = 0; set < 3; set += 1) {
    await waitFor(new RegExp(`${set + 1}\\. set atış ekranı`));
    tap(0, 1.78);
    await waitFor(new RegExp(`${set + 1}\\. set puan girişi`));
    for (const value of ['10', '9', '9']) tapArrow(value);
    await waitFor(/puan girişi\. 10 9 9/);
    tap(0, 1.16);
    await waitFor(new RegExp(`DÜELLO\\. ${set * 2} - 0\\. Puanın kaydedildi`));
    if (set === 0) screenshot('rakip-bekleniyor');
    const sent = await rival.emitWithAck('duel:submit', { ...rivalProof, duelId, setIndex: set, arrows: ['7', '7', '7'] });
    assert.ok(sent.ok, sent.error);
  }
  await waitFor(/ZAFER!\. 6 - 0/);
  projector.disconnect();
  screenshot('zafer');
  tap(0, 1.6);
  await waitFor(/Seri 1 atış ekranı.*Müsabaka/);

  // Gelen davet saatten kabul edilir; telefondan çekilince sonuç saatte görünür
  const challenged = await rival.emitWithAck('duel:invite', { ...rivalProof, opponentId: mine });
  assert.ok(challenged.ok, challenged.error);
  await waitFor(/DÜELLO DAVETİ\. Mert Kaya/);
  screenshot('gelen-davet');
  tap(0, 1.45);
  await waitFor(/1\. set atış ekranı.*Düello · 0 - 0/);
  const left = await phone.emitWithAck('duel:leave', {
    athleteId: mine, profileToken: token, duelId: rivalState.duels.find((d) => !d.result).id,
  });
  assert.ok(left.ok, left.error);
  await waitFor(/BU KEZ OLMADI/);
  tap(0, 1.6);
  await waitFor(/Seri 1 atış ekranı.*Müsabaka/);
  console.log('✅ 4. Müsabaka ve düello saatten oynanıyor');

  // Resmî süre: aşamalar saate anında gelir, süre bitince puan girişine geçilir
  const { token: admin } = await call('POST', '/api/admin/login', { body: { pin: '2026' } });
  const clock = async (action, data) => {
    const res = await phone.emitWithAck('clock:admin', { token: admin, action, ...data });
    assert.ok(res.ok, res.error);
  };
  await clock('start', { kind: 'qualification', venue: 'indoor', end: 1 });
  await waitFor(/Süre Hatta geç/);
  screenshot('sure-hazirlik');
  await waitFor(/Süre Atış serbest/);
  tap(0, 1.43);
  await waitFor(/1\/3 ok.*Süre Atış serbest/);
  screenshot('sure-atis');
  await clock('halt');
  await waitFor(/Süre Atışı durdur/);
  tap(0, 1.43); // durdurulmuşken ok sayılmaz
  await waitFor(/1\/3 ok/);
  screenshot('sure-durduruldu');
  await clock('resume', { arrowsLeft: 2 });
  await waitFor(/Süre Atış serbest/);
  await clock('finish');
  await waitFor(/Süre Atış bitti/);
  screenshot('sure-bitti');
  tap(0, 1.43);
  await waitFor(/Seri 1 puan girişi/);
  console.log('✅ 5. Resmî süre saatte görünüyor');

  await call('DELETE', '/api/profile/watch', { token });
  await waitFor(/SAATİ BAĞLA/);
  console.log('✅ 6. Telefondan kaldırılınca saat eşleştirmeye dönüyor');
}

run()
  .then(() => console.log('\n🎉 Saat uygulaması emülatör testi geçti.'))
  .catch((err) => {
    console.error('\n❌ Saat uygulaması testi başarısız:', err);
    try {
      console.error(adb('shell', 'dumpsys connectivity | grep -i NetworkAgentInfo').toString());
      console.error(adb('shell', 'dumpsys sensorservice | grep -i heart').toString());
      console.error(adb('logcat', '-d', 'OKZAR:V', 'AndroidRuntime:E', 'ActivityTaskManager:I', '*:S').toString().slice(-8000));
    } catch {
      // Emülatör kapandıysa günlük yok
    }
    process.exitCode = 1;
  })
  .finally(() => {
    phone?.disconnect();
    rival?.disconnect();
    server?.kill('SIGKILL');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit();
  });
