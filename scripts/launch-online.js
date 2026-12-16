/* ==========================================================================
   MSÜ DAMYO Okçuluk — Smart Cross-Platform Online Launcher
   1. Ensures dependencies are installed and starts server.js (0.0.0.0:3000)
   2. Starts Cloudflare Quick Tunnel for instant global HTTPS access
      (uses ASCII .cache dir on Windows to avoid Turkish username/TEMP bugs)
   3. Automatically registers the HTTPS tunnel URL on the server so Admin QR
      immediately encodes the global HTTPS link (works on 4G/5G + Wi-Fi)
   4. Opens the Admin Panel automatically in the default browser
   ========================================================================== */

const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const LOCAL_BASE = `http://localhost:${PORT}`;
const ROOT_DIR = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

let serverProc = null;
let tunnelProc = null;
let browserOpened = false;
let registeredTunnelUrl = '';

function httpRequestJson(method, urlPath, bodyObj = null) {
  return new Promise((resolve) => {
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        timeout: 3000,
        headers: bodyStr
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(bodyStr),
            }
          : {},
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(raw) });
          } catch {
            resolve({ ok: false, status: res.statusCode, data: null });
          }
        });
      }
    );
    req.on('error', () => resolve({ ok: false, status: 0, data: null }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, data: null });
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function openBrowser(url) {
  if (browserOpened) return;
  browserOpened = true;
  try {
    if (IS_WIN) {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // User can open URL manually from console
  }
}

async function waitForHealth(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await httpRequestJson('GET', '/api/health');
    if (res.ok && res.data && res.data.ok) {
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

async function registerPublicUrl(url) {
  const res = await httpRequestJson('POST', '/api/system/public-url', { url });
  return Boolean(res.ok);
}

function getSafeChildEnv() {
  const env = { ...process.env };
  if (IS_WIN) {
    // Avoid Windows 8.3 short-path / Turkish character issues in TEMP & npm cache
    const cacheRoot = path.join(ROOT_DIR, '.cache');
    const tmpDir = path.join(cacheRoot, 'tmp');
    const npmCache = path.join(cacheRoot, 'npm');
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.mkdirSync(npmCache, { recursive: true });
      env.TEMP = tmpDir;
      env.TMP = tmpDir;
      env.npm_config_cache = npmCache;
    } catch {
      // ignore if unwritable
    }
  }
  return env;
}

function cleanup() {
  if (tunnelProc && !tunnelProc.killed) {
    try {
      tunnelProc.kill();
    } catch {
      // ignore
    }
  }
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
  }
}

process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});
process.on('exit', cleanup);

async function main() {
  console.log('=======================================================================');
  console.log(' MSU Deniz Astsubay MYO Okculuk Takimi - Canli Skor Sistemi');
  console.log(' Y.G APEX - Dr. Yasin Goksin');
  console.log('=======================================================================\n');

  const safeEnv = getSafeChildEnv();

  // Ensure node_modules exists
  if (!fs.existsSync(path.join(ROOT_DIR, 'node_modules', 'express'))) {
    console.log('[0/2] Paketler eksik, otomatik kuruluyor (npm install)...');
    const npmRes = spawnSync(IS_WIN ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: safeEnv,
      shell: IS_WIN,
    });
    if (npmRes.status !== 0) {
      console.error('\n[HATA] npm install basarisiz oldu. Internet baglantinizi kontrol edin.');
      process.exit(1);
    }
  }

  // Check if server is already running
  let health = await waitForHealth(1200);
  if (health && health.ok) {
    console.log(`[OK] Sunucu zaten ${LOCAL_BASE} adresinde calisiyor.`);
  } else {
    console.log(`[1/2] Sunucu ${PORT} portunda baslatiliyor...`);
    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: safeEnv,
    });
    serverProc.on('error', (err) => {
      console.error(`\n[HATA] Sunucu baslatilamadi: ${err.message}`);
    });
    serverProc.on('exit', (code) => {
      if (code !== null && code !== 0) {
        console.error(`\n[HATA] Sunucu kapandi (kod: ${code}).`);
      }
    });
    health = await waitForHealth(15000);
    if (!health || !health.ok) {
      console.error('[HATA] Sunucu 15 saniye icinde yanit vermedi. Port 3000 dolu olabilir.');
      process.exit(1);
    }
  }

  if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
    console.log(`\n[Wi-Fi] Yerel Ag / Hotspot Adresi: ${health.lanUrls[0]}`);
  }
  console.log(`[PANEL] Yonetici Paneli          : ${LOCAL_BASE}/admin (PIN: 2026)`);

  // Fallback timer: open Admin Panel even if offline / tunnel takes long
  const fallbackBrowserTimer = setTimeout(() => {
    if (!browserOpened) {
      console.log('\n[BILGI] Yonetici Paneli yerel ag (Wi-Fi) QR koduyla aciliyor...');
      openBrowser(`${LOCAL_BASE}/admin`);
    }
  }, 10000);

  console.log('\n[2/2] Ucretsiz Online HTTPS Tuneli (Cloudflare) aciliyor...');
  console.log('      Link olustugunda Yonetici Paneli ve QR kod otomatik guncellenecek!\n');

  const npxCmd = IS_WIN ? 'npx.cmd' : 'npx';
  tunnelProc = spawn(npxCmd, ['-y', 'cloudflared', 'tunnel', '--url', LOCAL_BASE], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: safeEnv,
    shell: IS_WIN,
  });

  let tunnelErrTail = '';
  const handleTunnelChunk = async (chunk) => {
    const text = chunk.toString('utf8');
    tunnelErrTail = (tunnelErrTail + text).slice(-600);
    const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
    if (match && match[0] !== registeredTunnelUrl) {
      registeredTunnelUrl = match[0];
      clearTimeout(fallbackBrowserTimer);
      await registerPublicUrl(registeredTunnelUrl);

      console.log('\n=======================================================================');
      console.log(' [OK] TUM CIHAZLAR ICIN ONLINE HTTPS BAGLANTISI HAZIR!');
      console.log('=======================================================================');
      console.log(` Sporcu Katilim Linki : ${registeredTunnelUrl}`);
      console.log(` Yonetici Paneli      : ${registeredTunnelUrl}/admin`);
      console.log(' QR Kodu Yonetici Panelinde bu linke OTOMATIK guncellendi!');
      console.log(' Bu pencereyi musabaka/antrenman boyunca acik tutun.');
      console.log('=======================================================================\n');

      openBrowser(`${LOCAL_BASE}/admin`);
    }
  };

  tunnelProc.stdout.on('data', handleTunnelChunk);
  tunnelProc.stderr.on('data', handleTunnelChunk);

  tunnelProc.on('error', (err) => {
    clearTimeout(fallbackBrowserTimer);
    console.log(`\n[UYARI] Online tunel baslatilamadi (${err.message}).`);
    console.log('        Sistem yerel Wi-Fi / Hotspot uzerinden calismaya devam ediyor!');
    openBrowser(`${LOCAL_BASE}/admin`);
  });

  tunnelProc.on('exit', (code) => {
    if (!registeredTunnelUrl) {
      clearTimeout(fallbackBrowserTimer);
      console.log(`\n[BILGI] Online tunel acilamadi (kod: ${code ?? '-'}). Yerel Wi-Fi / Hotspot aktif:`);
      if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
        console.log(`        ${health.lanUrls[0]}`);
      }
      if (tunnelErrTail.trim()) {
        console.log(`        Detay: ${tunnelErrTail.trim().split(/\r?\n/).slice(-3).join(' | ')}`);
      }
      openBrowser(`${LOCAL_BASE}/admin`);
    }
  });

  // Keep process alive if server was already running externally
  if (!serverProc) {
    setInterval(() => {}, 60000);
  }
}

main().catch((err) => {
  console.error('[HATA]', err && err.stack ? err.stack : err);
  process.exit(1);
});
