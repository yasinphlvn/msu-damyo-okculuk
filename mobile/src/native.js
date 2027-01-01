/* ==========================================================================
   Mağaza uygulamasının telefonla konuşan parçası.
   Arayüz telefonun içinden (https://localhost) açılır, veriler ORIGIN'deki
   sunucudan gelir. Site kodu buradan yalnızca window.OkzarApp'i tanır.
   ========================================================================== */
import { App } from '@capacitor/app';
import { CapacitorBarcodeScanner, CapacitorBarcodeScannerTypeHint } from '@capacitor/barcode-scanner';
import { Browser } from '@capacitor/browser';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { PushNotifications } from '@capacitor/push-notifications';
import { Share } from '@capacitor/share';

/* global ORIGIN, BUILD, PUSH */

const CACHE_PREFIX = 'okzar_cache:';
const SLOW_MS = 4000; // sunucu uykudaysa bu süreden sonra telefondaki kopya kullanılır
const CHANNEL = 'okzar'; // lib/push.js ile aynı
const STORE_URL = 'https://play.google.com/store/apps/details?id=app.okzar';

const t = (text) => window.I18n.t(text);
function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast error';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.getElementById('toast-container').append(el);
  setTimeout(() => el.remove(), 5000);
}
document.documentElement.classList.add('native-app');

// ---- Sunucu adresi ve bağlantısız açılış -------------------------------------
const webFetch = window.fetch.bind(window);
// Uygulamanın açılması için gerekenler: kulüp ayarları ve kulüp kodu
const keepsCopy = (path) => /^(\/k\/[^/]+)?\/api\/(app|config|clubs\/[^/]+)$/.test(path);

async function fetchWithCopy(url, init, key) {
  const load = async () => {
    const resp = await webFetch(url, init);
    if (resp.ok) localStorage.setItem(key, await resp.clone().text());
    return resp;
  };
  const saved = localStorage.getItem(key);
  if (!saved) return load();
  const copy = () => new Response(saved, { headers: { 'Content-Type': 'application/json' } });
  const live = load().catch(copy);
  return Promise.race([live, new Promise((resolve) => setTimeout(() => resolve(copy()), SLOW_MS))]);
}

window.fetch = (input, init) => {
  if (typeof input !== 'string') return webFetch(input, init);
  const path = input.startsWith(ORIGIN) ? input.slice(ORIGIN.length) : input;
  if (!/^(\/k\/[^/]+)?\/api\//.test(path)) return webFetch(input, init);
  const url = ORIGIN + path;
  if (!init?.method && keepsCopy(path)) return fetchWithCopy(url, init, CACHE_PREFIX + path);
  return webFetch(url, init);
};

const webIo = window.io;
window.io = (namespace, opts) => webIo(ORIGIN + namespace, opts);

// ---- Bağlantılar ve karekod ---------------------------------------------------
/** okzar bağlantısını uygulamanın içinde açar; antrenör gibi web sayfaları tarayıcıda açılır. */
function openLink(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.origin !== ORIGIN) return false;
  if (url.pathname === '/') window.location.href = `/${url.search}`;
  else Browser.open({ url: url.href });
  return true;
}

async function scan() {
  let text;
  try {
    const result = await CapacitorBarcodeScanner.scanBarcode({
      hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
      scanInstructions: t('Karekodu çerçevenin içine getir'),
    });
    text = result.ScanResult?.trim();
  } catch (err) {
    console.warn('Karekod okunamadı', err);
    if (/permission|access/i.test(err.message)) toast(t('Karekod okutmak için telefon ayarlarından kamera izni ver.'));
    return;
  }
  if (text && !openLink(text)) toast(t('Bu bir OKZAR karekodu değil.'));
}

document.addEventListener(
  'click',
  (e) => {
    if (e.target.closest('[data-scan-qr]')) {
      scan();
      return;
    }
    const a = e.target.closest('a[href]');
    if (!a || a.hasAttribute('download') || a.origin !== window.location.origin || a.pathname === '/') return;
    e.preventDefault();
    Browser.open({ url: ORIGIN + a.pathname + a.search + a.hash });
  },
  true
);

App.addListener('appUrlOpen', ({ url }) => openLink(url));
App.getLaunchUrl().then((launch) => {
  // Sayfa yenilenince aynı bağlantı yeniden açılmasın
  if (!launch?.url || sessionStorage.getItem('okzar_launch') === launch.url) return;
  sessionStorage.setItem('okzar_launch', launch.url);
  openLink(launch.url);
});

// ---- Geri tuşu ------------------------------------------------------------------
const CLOSERS = '[id$="-close"], [id^="close-"], [id$="-cancel"], [data-cancel], .step-back, [data-rs="close"], #intro-skip-btn';

/** En üstte duran pencerenin kapatma düğmesi; altta kalanların üstü örtülüdür. */
function topCloser() {
  return [...document.querySelectorAll(CLOSERS)].find((btn) => {
    const box = btn.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    return btn.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
}
App.addListener('backButton', () => {
  const closer = topCloser();
  if (closer) closer.click();
  else App.minimizeApp();
});

// ---- Paylaşma ---------------------------------------------------------------------
const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

async function share({ files = [], title, text, url }) {
  const uris = [];
  for (const file of files) {
    const saved = await Filesystem.writeFile({ path: file.name, data: await toBase64(file), directory: Directory.Cache });
    uris.push(saved.uri);
  }
  try {
    await Share.share({ title, text, url, files: uris.length ? uris : undefined });
  } catch (err) {
    // Tarayıcıdaki gibi: vazgeçmek hata sayılmaz
    throw /cancel/i.test(err.message) ? new DOMException(err.message, 'AbortError') : err;
  }
}
Object.defineProperty(navigator, 'share', { value: share, configurable: true });
Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });

// ---- Bildirim ------------------------------------------------------------------------
let pushToken = null;

async function startPush({ ask }) {
  if (!PUSH) return;
  let { receive } = await PushNotifications.checkPermissions();
  if (ask && receive.startsWith('prompt')) ({ receive } = await PushNotifications.requestPermissions());
  if (receive !== 'granted') return;
  await PushNotifications.createChannel({ id: CHANNEL, name: t('Duyuru ve düello'), importance: 4, vibration: true });
  await PushNotifications.register();
}

if (PUSH) {
  PushNotifications.addListener('registration', ({ value }) => {
    pushToken = value;
    window.Announcements.sync();
  });
  PushNotifications.addListener('registrationError', ({ error }) => console.warn('Bildirim kaydı olmadı:', error));
  PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const club = notification.data?.k;
    if (club && club !== window.Club.code) openLink(`${ORIGIN}/?k=${encodeURIComponent(club)}`);
  });
  startPush({ ask: false });
}

window.OkzarApp = {
  /** Sunucuya duyuru aboneliğiyle birlikte giden bildirim adresi */
  pushDevice: () => (pushToken ? { token: pushToken, lang: window.I18n.lang } : undefined),
  /** İzin, sporcu ilk kartını açınca istenir; telefonu reddederse yeniden sorulmaz. */
  askForPush: () => startPush({ ask: true }),
};

// ---- Sürüm --------------------------------------------------------------------------
// Arayüz uygulamayla geldiği için sunucudaki yeni arayüz sürümü sayfayı yenilemez
window.AppUpdate = { watch() {} };

fetch('/api/app')
  .then((resp) => resp.json())
  .then(({ minBuild, site }) => {
    window.OKZAR_SITE.contact = site.contact;
    if (BUILD >= minBuild) return;
    const box = document.createElement('div');
    box.className = 'club-gate';
    box.innerHTML = `<div class="club-gate-card"><img src="/img/okzar-logo.svg" alt="OKZAR" width="548" height="108">
      <h1>Uygulamayı güncelle</h1><p class="club-gate-note">Bu sürüm artık çalışmıyor. Kayıtların duruyor, yeni sürümü mağazadan indir.</p>
      <a class="btn-primary" href="${STORE_URL}" target="_blank" rel="noopener">Google Play'de Aç</a></div>`;
    document.body.append(box);
  })
  .catch(() => {
    // bağlantı yok; bir sonraki açılışta bakılır
  });
