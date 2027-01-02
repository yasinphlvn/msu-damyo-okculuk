/* ==========================================================================
   Uygulamayı Android emülatöründe gerçek sunucuyla uçtan uca dener: bireysel
   kullanım, uçak modu, kamerayla profil fotoğrafı, karekod okutma, kulübe
   giriş, kart, çevrimdışı açılış, geri tuşu, paylaşma.
   Emülatörün kamerası, qr-poster.js'in astığı karekoda bakar.
   Sayfaya WebView'in hata ayıklama kapısından (CDP) bağlanır.
   Kullanım: node emulator-test.js <deneme.apk> <mağaza.apk> <görüntü klasörü>
   ========================================================================== */
import assert from 'node:assert';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [debugApk, releaseApk, shotsDir] = process.argv.slice(2);
const PORT = 3995;
const BASE = `http://127.0.0.1:${PORT}`;
const PKG = 'app.okzar';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okzar-mobil-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();

let server;
let page;
let shotNo = 0;

function screenshot(name) {
  shotNo += 1;
  fs.writeFileSync(path.join(shotsDir, `${String(shotNo).padStart(2, '0')}-${name}.png`), adb('exec-out', 'screencap', '-p'));
}

async function until(label, check, timeoutMs = 40000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(400);
  }
  screenshot('zaman-asimi');
  if (page) console.log('Ekrandaki yazı:', await page.eval(() => document.body.innerText.slice(0, 600)).catch((err) => err.message));
  throw new Error(`Zaman aşımı: ${label} (son: ${last})`);
}

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '' },
    stdio: 'ignore',
  });
  await until('sunucu', () => fetch(`${BASE}/api/health`).then((r) => r.ok));
}

/** Açık sayfada kod çalıştırır. Sayfa yenilenince bağlantı aynı kalır. */
async function connect() {
  const pid = await until('uygulama süreci', () => shell('pidof', PKG).trim());
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const target = await until('sayfa', async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page'));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const waiting = new Map();
  let id = 0;
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  };
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      id += 1;
      const timer = setTimeout(() => reject(new Error(`${method} yanıtsız`)), 10000);
      waiting.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return {
    async eval(fn, ...args) {
      const res = await send('Runtime.evaluate', {
        expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true,
      });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result.value;
    },
    close: () => ws.close(),
  };
}

/** Ekranda yazısı veya açıklaması uyan ilk öğeye dokunur (izin penceresi, kamera uygulaması). */
function tapUi(pattern) {
  shell('uiautomator', 'dump', '/sdcard/ui.xml');
  for (const [node] of shell('cat', '/sdcard/ui.xml').matchAll(/<node [^>]*>/g)) {
    const label = /\btext="([^"]+)"/.exec(node)?.[1] || /content-desc="([^"]+)"/.exec(node)?.[1] || '';
    if (!pattern.test(label)) continue;
    const [x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).slice(1).map(Number);
    shell('input', 'tap', String((x1 + x2) / 2), String((y1 + y2) / 2));
    return label;
  }
  return null;
}
const allowCamera = () => until('kamera izni penceresi', () => tapUi(/^While using the app$/i));
const pageText = () => page.eval(() => document.body.innerText);

const launch = () => shell('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
const visible = (selector) => page.eval((s) => Boolean(document.querySelector(s)?.getClientRects().length), selector);
const click = async (selector) => {
  await until(selector, () => visible(selector));
  await page.eval((s) => document.querySelector(s).click(), selector);
};
const focused = () => shell('dumpsys', 'window').match(/mCurrentFocus=.*/g)?.join(' ') || '';
const back = () => shell('input', 'keyevent', 'KEYCODE_BACK');

/** Yavaş emülatörde menü, dokunuşu dinlemeye başlamadan görünebilir. */
const openTraining = () => until('antrenman ayarları', async () => {
  if (await visible('#step-setup')) return true;
  await page.eval(() => document.querySelector('[data-menu="training"]').click());
  return false;
});

async function enterEnd(values) {
  for (const v of values) await click(`[data-score="${v}"]`);
  await click('#submit-end-btn');
}
const serverEnds = async () => {
  const id = await page.eval(() => JSON.parse(localStorage.getItem('msu_damyo_archery_session_v1')).athleteId);
  return (await (await fetch(`${BASE}/api/athletes/${id}`)).json()).athlete.endsCompleted;
};

/** Bireysel alanın kartları dışarıya kapalıdır; sunucunun dosyasından bakılır. */
function soloState() {
  return JSON.parse(fs.readFileSync(path.join(TMP, 'clubs/BIREYSEL/archery-db.json'), 'utf8'));
}
const soloEnds = () => Object.values(soloState().athletes).find((a) => a.name === 'Deniz Demir')?.ends.length || 0;

/** Emülatörün dili İngilizce: kaydı silinmiş uygulama da İngilizce açılmalı. Adımlar Türkçe seçilerek sürer. */
async function chooseTurkish() {
  const isLang = (lang) => () => page.eval((l) => document.documentElement.lang === l && Boolean(document.querySelector('#club-gate [data-lang-switch] button')), lang);
  await until('İngilizce telefonda İngilizce açılış', isLang('en'));
  await page.eval(() => document.querySelector('#club-gate [data-lang-switch] button[lang="tr"]').click());
  await until('elle seçilen Türkçe', isLang('tr'));
}

async function soloUse() {
  await click('[data-solo]');
  await until('bireysel menü', () => page.eval(() => document.documentElement.classList.contains('solo') && Boolean(document.querySelector('[data-menu="training"]')?.getClientRects().length)));
  await page.eval(() => document.getElementById('intro-skip-btn')?.click());
  await openTraining();
  await sleep(800);
  await page.eval(() => {
    document.getElementById('athlete-name-input').value = 'Deniz Demir';
    document.getElementById('athlete-join-form').requestSubmit();
  });
  await until('atış ekranı', () => visible('[data-score="X"]'));
  await sleep(1500);
  await enterEnd(['X', '10', '9']);
  await until('seri bireysel alanda', () => soloEnds() === 1);
  await sleep(2500);
  screenshot('hemen-basla');
  console.log('✅ A. Hemen Başla: kulüpsüz kart ve seri');

  shell('cmd', 'connectivity', 'airplane-mode', 'enable');
  const gone = new Promise((resolve) => server.once('exit', resolve));
  server.kill(); // adb bağlantısı uçak modundan etkilenmez, sunucu da ulaşılamaz olmalı
  await gone;
  await until('telefon çevrimdışı', () => page.eval(() => !navigator.onLine));
  await enterEnd(['9', '9', '8']);
  await until('bekleyen seri yazısı', () => page.eval(() => document.getElementById('pending-bar').textContent.includes('1 seri')));
  await sleep(4500);
  screenshot('ucak-modu');
  assert.strictEqual(soloEnds(), 1);
  await startServer();
  shell('cmd', 'connectivity', 'airplane-mode', 'disable');
  await until('bekleyen seri gönderilir', () => soloEnds() === 2, 90000);
  await until('uyarı kalkar', async () => !(await visible('#pending-bar')));
  console.log('✅ B. Uçak modunda girilen seri internet gelince gönderildi');

  await click('#nav-profile-btn');
  await click('#profile-tab-register');
  await page.eval(() => {
    const values = { 'reg-name': 'Deniz Demir', 'reg-username': 'deniz.deneme', 'reg-password': 'deneme-123', 'reg-password2': 'deneme-123' };
    for (const [id, value] of Object.entries(values)) document.getElementById(id).value = value;
    document.getElementById('profile-register-form').requestSubmit();
  });
  await click('[data-photo="camera"]');
  await allowCamera();
  await until('kamera uygulaması', () => !focused().includes(PKG) && !/permission/i.test(focused()) && /camera/i.test(focused()));
  await sleep(4000);
  tapUi(/^(next|got it|ok|no thanks|while using the app)$/i); // kamera uygulamasının ilk açılış soruları
  await sleep(2000);
  screenshot('kamera');
  shell('input', 'keyevent', 'KEYCODE_CAMERA');
  await until('çekilen fotoğraf onaylanır', () => tapUi(/^(done|ok|use photo)$/i));
  await until('kırpma ekranı', () => visible('#photo-send'));
  await sleep(1000);
  screenshot('foto-kirpma');
  await click('#photo-send');
  await until('fotoğraf yayında yazısı', async () => (await pageText()).includes('Fotoğrafın yayında.'));
  await until('kırpma ekranı kapanır', async () => !(await visible('#photo-crop')));
  await until('fotoğraf sunucuda', () => JSON.stringify(soloState().profiles).includes('"photo"') && page.eval(() => Boolean(document.querySelector('#profile-photo img')?.naturalWidth)));
  await sleep(1000);
  screenshot('foto-profilde');
  console.log('✅ C. Profil fotoğrafı kamerayla çekildi ve yüklendi');
  page.close();

  shell('pm', 'clear', PKG);
  launch();
  page = await connect();
  await click('#club-gate [data-scan-qr]');
  await allowCamera();
  await sleep(1500);
  if (/scan/i.test(focused())) screenshot('karekod-okuma');
  await until('karekod okundu, kulübe girildi', () => page.eval(() => localStorage.getItem('okzar_club_v1') === 'DAMYO' && Boolean(document.querySelector('[data-menu="training"]')?.getClientRects().length)), 60000);
  await sleep(1500);
  screenshot('karekodla-girildi');
  console.log('✅ D. Karekod kameradan okundu, kulüp açıldı');
  page.close();

  shell('pm', 'clear', PKG);
  launch();
  page = await connect();
  await chooseTurkish(); // silme, dil seçimini de sildi
}

async function run() {
  fs.mkdirSync(shotsDir, { recursive: true });
  await startServer();
  shell('settings', 'put', 'global', 'window_animation_scale', '0');
  adb('install', '-r', debugApk);
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  launch();
  page = await connect();
  await chooseTurkish();
  console.log('✅ 0. Telefonun dilinde açılış ve elle dil seçimi');
  await soloUse();

  await until('kulüp kodu ekranı', () => visible('#club-code'));
  assert.ok(await visible('#club-gate [data-scan-qr]'), 'Karekod düğmesi uygulamada görünmeli');
  await sleep(1500);
  screenshot('kulup-girisi');
  await page.eval(() => {
    document.getElementById('club-code').value = 'DAMYO';
    document.querySelector('form[data-way="code"]').requestSubmit();
  });
  await until('menü', () => visible('[data-menu="training"]'));
  await page.eval(() => document.getElementById('intro-skip-btn')?.click());
  await until('sunucu ayarları', () => page.eval(() => Boolean(document.querySelector('#club-line strong'))));
  await sleep(1500);
  screenshot('menu');
  console.log('✅ 1. Uygulama açıldı, kulübe girildi');

  await openTraining();
  await sleep(800);
  back();
  await until('geri tuşu menüye döner', () => visible('#step-menu'));
  await openTraining();
  await page.eval(() => {
    document.getElementById('athlete-name-input').value = 'Deniz Demir';
    document.getElementById('athlete-join-form').requestSubmit();
  });
  await until('atış ekranı', () => visible('[data-score="X"]'));
  await sleep(1500);
  await enterEnd(['X', '10', '9']);
  await until('seri sunucuda', async () => (await serverEnds()) === 1);
  await sleep(2500);
  screenshot('atis');
  console.log('✅ 2. Geri tuşu, kart ve çevrimiçi seri');

  page.close();
  adb('reverse', '--remove', `tcp:${PORT}`);
  shell('am', 'force-stop', PKG);
  launch();
  page = await connect();
  await until('kart bağlantısız açılır', () => visible('[data-score="X"]'));
  await enterEnd(['9', '9', '8']);
  await until('bekleyen seri yazısı', () => page.eval(() => document.getElementById('pending-bar').textContent.includes('1 seri')));
  await sleep(1000);
  screenshot('internetsiz');
  assert.strictEqual(await serverEnds(), 1);
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  await until('bekleyen seri gönderilir', async () => (await serverEnds()) === 2);
  await until('uyarı kalkar', async () => !(await visible('#pending-bar')));
  console.log('✅ 3. İnternetsiz açılış ve puan girişi');

  shell('pm', 'grant', PKG, 'android.permission.CAMERA');
  await page.eval(() => {
    window.beforeScan = true;
    const btn = document.createElement('button');
    btn.dataset.scanQr = '';
    document.body.append(btn);
    btn.click();
    btn.remove();
  });
  const scanner = await until('karekod ekranı', () => focused().match(/\S*[Ss]can\S*/)?.[0]);
  screenshot('karekod');
  // Kamera duvardaki kulüp karekodunu kendiliğinden okur: sayfa kulübü yeniden açar, kart yerinde kalır
  await until('okununca uygulamaya döner', () => focused().includes('.MainActivity'));
  await until('kart yeniden açılır', () => page.eval(() => !window.beforeScan && Boolean(document.querySelector('[data-score="X"]')?.getClientRects().length)));
  console.log(`✅ 4. Kamera ve karekod ekranı (${scanner})`);

  await page.eval(() => {
    window.shareResult = 'bekliyor';
    navigator.share({ files: [new File(['deneme'], 'okzar.txt', { type: 'text/plain' })], title: 'OKZAR' }).then(
      () => { window.shareResult = 'tamam'; },
      (err) => { window.shareResult = err.name; }
    );
  });
  await until('paylaşma penceresi', () => /chooser|resolver|intentresolver/i.test(focused()));
  await sleep(1000);
  screenshot('paylas');
  back();
  await until('paylaşmadan vazgeçildi', async () => (await page.eval(() => window.shareResult)) !== 'bekliyor');
  assert.strictEqual(await page.eval(() => window.shareResult), 'AbortError');
  console.log('✅ 5. Paylaşma penceresi');
  page.close();

  // Mağaza sürümü: kodu deneme sürümünden daha çok küçültülür, bu yüzden ayrıca açılıp bakılır.
  // (Emülatörün sistemi, hata ayıklaması kapalı uygulamanın sayfasına da bağlanmaya izin verir.)
  adb('uninstall', PKG);
  adb('install', releaseApk);
  adb('logcat', '-c');
  launch();
  page = await connect();
  await until('mağaza sürümünde kulüp ekranı', () => visible('#club-code'), 90000);
  assert.ok(await page.eval(async () => (await window.Capacitor.Plugins.App.getInfo()).id === 'app.okzar'), 'Telefon eklentileri çalışmalı');
  await sleep(1500);
  screenshot('magaza-surumu');
  // Duvardaki karekod bu sürüme yabancıdır: okunur ama açılmaz
  await click('#club-gate [data-scan-qr]');
  await allowCamera();
  await until('mağaza sürümü karekod okur', async () => (await pageText()).includes('This is not an OKZAR QR code.'), 60000);
  assert.ok(!/pkgFlags=\[[^\]]*DEBUGGABLE/.test(shell('dumpsys', 'package', PKG)), 'Mağaza sürümünde hata ayıklama kapalı olmalı');
  console.log('✅ 6. Mağaza sürümü açılıyor ve karekod okuyor');
}

try {
  await run();
} catch (err) {
  console.error(err);
  try {
    screenshot('hata');
    console.error(adb('logcat', '-d', 'Capacitor:V', 'Capacitor/Console:V', 'chromium:V', 'AndroidRuntime:V', 'cr_LibraryLoader:V', '*:S').toString());
  } catch {
    // emülatör kapanmış olabilir
  }
  process.exitCode = 1;
} finally {
  server?.kill();
  page?.close();
}
