const compression = require('compression');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { normalizePublicUrl, getLocalLanIPs } = require('./lib/club');
const { createClubs, CODE_PATTERN, SOLO_CODE } = require('./lib/clubs');
const { createDatabase } = require('./lib/database');
const { wordFilter } = require('./lib/word-filter');
const { trustProxyAddress } = require('./lib/client-ip');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SHUTDOWN_FLUSH_MS = 25000; // Render kills the process 30 s after SIGTERM

// Owner of everything recorded before clubs were separated. Changing it breaks shared links.
const FIRST_CLUB_CODE = String(process.env.FIRST_CLUB_CODE || 'DAMYO').trim().toUpperCase();
if (!CODE_PATTERN.test(FIRST_CLUB_CODE) || FIRST_CLUB_CODE === SOLO_CODE) throw new Error('FIRST_CLUB_CODE must be 3-12 letters or digits');

// Changes with every interface release; open pages compare it on reconnect and refresh themselves
const APP_VERSION = (() => {
  const hash = crypto.createHash('sha256');
  const addDir = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) addDir(file);
      else hash.update(entry.name).update(fs.readFileSync(file));
    }
  };
  addDir(PUBLIC_DIR);
  return hash.digest('hex').slice(0, 12);
})();

let server = null;
// One request's mistake must not close the site for everyone; the log tells what to fix
process.on('uncaughtException', (err) => {
  console.error('[HATA] Yakalanmayan hata:', err);
  if (!server?.listening) process.exit(1); // could not even start: the host must see that
});
process.on('unhandledRejection', (err) => console.error('[HATA] Yakalanmayan söz reddi:', err));

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(compression()); // phones on mobile data, and the hosting plan's monthly traffic limit
server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['polling', 'websocket'],
  pingInterval: 20000,
  pingTimeout: 30000,
  connectTimeout: 20000,
  // Leaderboards repeat the same words, so they shrink to a fraction. No memory is kept per connection.
  perMessageDeflate: { threshold: 1024, serverNoContextTakeover: true, clientNoContextTakeover: true, concurrencyLimit: 4 },
});
trustProxyAddress(server);

// publicUrl: tunnel / public address reported by the launcher or the environment
const net = { publicUrl: normalizePublicUrl(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '') };
// Main store of every record. Without it: the local file and the Google Drive backup.
const database = process.env.DATABASE_URL ? createDatabase(process.env.DATABASE_URL) : null;
const clubs = createClubs({ firstCode: FIRST_CLUB_CODE, dataDir: DATA_DIR, io, appVersion: APP_VERSION, port: PORT, net, database });

// Cross-device CORS & fresh API responses (prevents stale Safari/WebView caches)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-token');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (/^(\/k\/[^/]+)?\/api\//.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  }
  return next();
});

clubs.mountPublicRoutes(app);
// Phones must ask for the current file every time (unchanged files still answer 304)
app.use(express.static(PUBLIC_DIR, { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'img', 'okzar-icon.svg')));

const PAGES = {
  '/antrenor': 'admin.html', // a club's coach: signs in with the club's code and password
  '/yonetici': 'kulupler.html', // the site's manager: every club, applications and all athletes
  '/yonetici/kulup': 'admin.html', // one club's panel, opened with the manager's own sign-in
  '/gizlilik': 'yasal/gizlilik.html', // the store listings link to this and the next page; neither needs a login
  '/hesap-sil': 'hesap-sil.html',
  '/kvkk': 'yasal/kvkk.html',
  '/acik-riza': 'yasal/acik-riza.html',
  '/sure': 'sure.html', // full-screen shooting clock for a projector or TV; needs no login
};
for (const [url, file] of Object.entries(PAGES)) app.get(url, (req, res) => res.sendFile(path.join(PUBLIC_DIR, file)));

// Addresses from before the coach and manager sign-ins were separated
app.get('/admin', (req, res) => res.redirect(req.query.k ? `/antrenor?k=${encodeURIComponent(req.query.k)}` : '/antrenor'));
app.get('/kulupler', (req, res) => res.redirect('/yonetici'));

app.use(['/api/owner', '/api/coach', '/api/athlete'], express.json(), wordFilter);
clubs.mountOwnerRoutes(app);
clubs.mountClubRoutes(app);

// Graceful shutdown flush (ensures Render spin-down never loses pending shots!)
let shuttingDown = false;
async function handleGracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[SYS] ${signal} alındı — yerel veritabanı ve bekleyen Google Drive yedeği kaydediliyor...`);
  await Promise.race([clubs.shutdown(), new Promise((r) => setTimeout(r, SHUTDOWN_FLUSH_MS))]);
  process.exit(0);
}

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

server.on('error', (err) => {
  console.error('[SYS] Sunucu başlatılamadı:', err.message);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const lanIps = getLocalLanIPs();
  const access = clubs.first.describeAccess();
  console.log(`====================================================================`);
  console.log(` OKZAR Canlı Okçuluk Skoru`);
  console.log(` Designed by Dr. Yasin Gökşin`);
  console.log(` Yerel Bilgisayar:   http://localhost:${PORT}`);
  if (lanIps.length > 0) {
    console.log(` Wi-Fi / Yerel Ağ:   http://${lanIps[0]}:${PORT}`);
  }
  if (access.publicUrl) {
    console.log(` Online HTTPS Link:  ${access.publicUrl}`);
  }
  console.log(` Antrenör Paneli:    http://localhost:${PORT}/antrenor (kulüp şifresi: ${access.pin})`);
  if (access.joinCode) {
    console.log(` Katılım Şifresi:    ${access.joinCode} (Zorunlu)`);
  }
  console.log(` Yönetici Paneli:    http://localhost:${PORT}/yonetici`);
  console.log(`====================================================================`);

  // Automatically restore latest cloud vault from Google Drive on every boot (zero data loss on Render restarts!)
  clubs.boot().catch((err) => console.error('[DRIVE] Açılış geri yükleme hatası:', err.message));
});
