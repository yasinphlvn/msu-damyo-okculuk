/* ==========================================================================
   Uygulamayı Android emülatöründe gerçek sunucuyla uçtan uca dener: kulübe
   giriş, kart, çevrimdışı açılış ve puan, geri tuşu, kamera, paylaşma.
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

const launch = () => shell('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
const visible = (selector) => page.eval((s) => Boolean(document.querySelector(s)?.getClientRects().length), selector);
const click = async (selector) => {
  await until(selector, () => visible(selector));
  await page.eval((s) => document.querySelector(s).click(), selector);
};
const focused = () => shell('dumpsys', 'window').match(/mCurrentFocus=.*/g)?.join(' ') || '';
const back = () => shell('input', 'keyevent', 'KEYCODE_BACK');

async function enterEnd(values) {
  for (const v of values) await click(`[data-score="${v}"]`);
  await click('#submit-end-btn');
}
const serverEnds = async () => {
  const id = await page.eval(() => JSON.parse(localStorage.getItem('msu_damyo_archery_session_v1')).athleteId);
  return (await (await fetch(`${BASE}/api/athletes/${id}`)).json()).athlete.endsCompleted;
};

async function run() {
  fs.mkdirSync(shotsDir, { recursive: true });
  await startServer();
  shell('settings', 'put', 'global', 'window_animation_scale', '0');
  adb('install', '-r', debugApk);
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  launch();
  page = await connect();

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

  await click('[data-menu="training"]');
  await sleep(800);
  back();
  await until('geri tuşu menüye döner', () => visible('#step-menu'));
  await click('[data-menu="training"]');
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
    const btn = document.createElement('button');
    btn.dataset.scanQr = '';
    document.body.append(btn);
    btn.click();
    btn.remove();
  });
  const scanner = await until('karekod ekranı', () => focused().match(/\S*[Ss]can\S*/)?.[0]);
  await sleep(2500);
  screenshot('karekod');
  back();
  await until('uygulamaya döner', () => focused().includes('.MainActivity'));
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
  assert.ok(!/pkgFlags=\[[^\]]*DEBUGGABLE/.test(shell('dumpsys', 'package', PKG)), 'Mağaza sürümünde hata ayıklama kapalı olmalı');
  console.log('✅ 6. Mağaza sürümü açılıyor');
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
