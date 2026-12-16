/* ==========================================================================
   MSÜ DAMYO Okçuluk — Smart Cross-Platform Online Launcher
   1. Starts server.js (listening on 0.0.0.0:3000 for Wi-Fi / LAN access)
   2. Starts Cloudflare Quick Tunnel for instant global HTTPS access
   3. Automatically registers the HTTPS tunnel URL on the server so Admin QR
      immediately encodes the global HTTPS link (works on 4G/5G + Wi-Fi)
   4. Opens the Admin Panel automatically in the default browser
   ========================================================================== */

const { spawn } = require('child_process');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const LOCAL_BASE = `http://localhost:${PORT}`;
const ROOT_DIR = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

let serverProc = null;
let tunnelProc = null;
let browserOpened = false;
let registeredTunnelUrl = '';

function openBrowser(url) {
  if (browserOpened) return;
  browserOpened = true;
  try {
    if (IS_WIN) {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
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
    try {
      const resp = await fetch(`${LOCAL_BASE}/api/health`);
      if (resp.ok) {
        return await resp.json();
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

async function registerPublicUrl(url) {
  try {
    const resp = await fetch(`${LOCAL_BASE}/api/system/public-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    return resp.ok;
  } catch {
    return false;
  }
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
  console.log(' 🏹 MSÜ Deniz Astsubay MYO Okçuluk Takımı — Canlı Skor Sistemi');
  console.log('    Y·G APEX™ — Dr. Yasin Gökşin');
  console.log('=======================================================================\n');

  // Check if server is already running
  let health = await waitForHealth(1200);
  if (health && health.ok) {
    console.log(`[OK] Sunucu zaten ${LOCAL_BASE} adresinde çalışıyor.`);
  } else {
    console.log(`[1/2] Sunucu ${PORT} portunda başlatılıyor...`);
    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: process.env,
    });
    serverProc.on('exit', (code) => {
      if (code !== null && code !== 0) {
        console.error(`\n[HATA] Sunucu kapandı (kod: ${code}).`);
      }
    });
    health = await waitForHealth(15000);
    if (!health || !health.ok) {
      console.error('[HATA] Sunucu başlatılamadı. Port 3000 başka bir program tarafından kullanılıyor olabilir.');
      process.exit(1);
    }
  }

  if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
    console.log(`\n📶 Yerel Wi-Fi / Hotspot Adresi: ${health.lanUrls[0]}`);
  }

  // Fallback timer: open Admin Panel even if offline / tunnel takes long
  const fallbackBrowserTimer = setTimeout(() => {
    if (!browserOpened) {
      console.log('\n[BİLGİ] Yönetici Paneli yerel ağ (Wi-Fi) QR koduyla açılıyor...');
      openBrowser(`${LOCAL_BASE}/admin`);
    }
  }, 10000);

  console.log('[2/2] Ücretsiz Online HTTPS Tüneli (Cloudflare) açılıyor...');
  console.log('      Link oluştuğunda Yönetici Paneli ve QR kod otomatik güncellenecek!\n');

  const npxCmd = IS_WIN ? 'npx.cmd' : 'npx';
  tunnelProc = spawn(npxCmd, ['-y', 'cloudflared', 'tunnel', '--url', LOCAL_BASE], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: IS_WIN,
  });

  const handleTunnelChunk = async (chunk) => {
    const text = chunk.toString('utf8');
    const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
    if (match && match[0] !== registeredTunnelUrl) {
      registeredTunnelUrl = match[0];
      clearTimeout(fallbackBrowserTimer);
      await registerPublicUrl(registeredTunnelUrl);

      console.log('\n=======================================================================');
      console.log(' ✅ TÜM CİHAZLAR İÇİN ONLINE HTTPS BAĞLANTISI HAZIR!');
      console.log('=======================================================================');
      console.log(` 📱 Sporcu Katılım Linki : ${registeredTunnelUrl}`);
      console.log(` 🔐 Yönetici Paneli      : ${registeredTunnelUrl}/admin`);
      console.log(' 📌 QR Kodu Yönetici Panelinde bu linke OTOMATİK güncellendi!');
      console.log(' ⚠️  Bu pencereyi müsabaka/antrenman boyunca açık tutun.');
      console.log('=======================================================================\n');

      openBrowser(`${LOCAL_BASE}/admin`);
    }
  };

  tunnelProc.stdout.on('data', handleTunnelChunk);
  tunnelProc.stderr.on('data', handleTunnelChunk);

  tunnelProc.on('error', () => {
    console.log('\n[UYARI] Online tünel başlatılamadı (internet bağlantısı olmayabilir).');
    console.log('        Sistem yerel Wi-Fi / Hotspot üzerinden çalışmaya devam ediyor!');
    openBrowser(`${LOCAL_BASE}/admin`);
  });

  tunnelProc.on('exit', () => {
    if (!registeredTunnelUrl) {
      console.log('\n[BİLGİ] Online tünel kapalı. Yerel Wi-Fi / Hotspot erişimi aktif:');
      if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
        console.log(`        ${health.lanUrls[0]}`);
      }
      openBrowser(`${LOCAL_BASE}/admin`);
    }
  });
}

main().catch((err) => {
  console.error('[HATA]', err.message);
  process.exit(1);
});
