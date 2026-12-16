/* ==========================================================================
   MSÜ DAMYO Okçuluk — Smart Cross-Platform Online HTTPS Launcher
   1. Starts server.js (listening on 0.0.0.0:3000 for Wi-Fi / LAN access)
   2. Uses native cloudflared binary with --protocol http2 (TCP/443 — bypasses
      UDP/QUIC firewall blocks on campus/military/ISP networks!)
   3. Automatically falls back to OpenSSH localhost.run if Cloudflare is blocked
   4. Automatically registers the live HTTPS URL on the server so Admin QR
      immediately encodes the global HTTPS link (works on 4G/5G + Wi-Fi)
   5. Opens the Admin Panel automatically once HTTPS QR is ready
   ========================================================================== */

const { spawn, spawnSync } = require('child_process');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const LOCAL_BASE = `http://localhost:${PORT}`;
const LOOPBACK_URL = `http://127.0.0.1:${PORT}`;
const ROOT_DIR = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const CACHE_DIR = path.join(ROOT_DIR, '.cache');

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

function downloadFileWithRedirects(url, destPath, maxRedirects = 6) {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) return reject(new Error('Too many redirects'));
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'msu-damyo-okculuk-launcher' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return downloadFileWithRedirects(nextUrl, destPath, maxRedirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const tmpDest = `${destPath}.part`;
      const out = fs.createWriteStream(tmpDest);
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          try {
            fs.renameSync(tmpDest, destPath);
            if (!IS_WIN) fs.chmodSync(destPath, 0o755);
            resolve(destPath);
          } catch (e) {
            reject(e);
          }
        });
      });
      out.on('error', (err) => {
        try { fs.unlinkSync(tmpDest); } catch { /* ignore */ }
        reject(err);
      });
    });
    req.setTimeout(45000, () => {
      req.destroy(new Error('Indirme zaman asimina ugradi'));
    });
    req.on('error', reject);
  });
}

function getCloudflaredDownloadUrl() {
  if (IS_WIN) {
    return process.arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-arm64.exe'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
  }
  if (process.platform === 'linux') {
    return process.arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';
  }
  return '';
}

async function resolveCloudflaredBinary() {
  // 1. Check cached native binary first
  const cachedBin = path.join(CACHE_DIR, IS_WIN ? 'cloudflared.exe' : 'cloudflared');
  if (fs.existsSync(cachedBin) && fs.statSync(cachedBin).size > 1000000) {
    return cachedBin;
  }

  // 2. Check if cloudflared is already on system PATH
  const check = spawnSync(IS_WIN ? 'where' : 'which', ['cloudflared'], { stdio: 'ignore' });
  if (check.status === 0) {
    return 'cloudflared';
  }

  // 3. Download standalone official binary directly (faster & more reliable than npx)
  const dlUrl = getCloudflaredDownloadUrl();
  if (dlUrl) {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      console.log('[TUNEL] Cloudflare HTTPS istemcisi indiriliyor (yalnizca ilk sefer, ~35MB)...');
      await downloadFileWithRedirects(dlUrl, cachedBin);
      console.log('[TUNEL] Cloudflare istemcisi hazir!');
      return cachedBin;
    } catch (err) {
      console.log(`[UYARI] Cloudflare ikili dosyasi indirilemedi (${err.message}), yedek yonteme geciliyor...`);
    }
  }

  return null;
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
    const tmpDir = path.join(CACHE_DIR, 'tmp');
    const npmCache = path.join(CACHE_DIR, 'npm');
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.mkdirSync(npmCache, { recursive: true });
      env.TEMP = tmpDir;
      env.TMP = tmpDir;
      env.npm_config_cache = npmCache;
    } catch {
      // ignore
    }
  }
  return env;
}

function cleanup() {
  if (tunnelProc && !tunnelProc.killed) {
    try { tunnelProc.kill(); } catch { /* ignore */ }
  }
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill(); } catch { /* ignore */ }
  }
}

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

function startTunnelProcess(cmd, args, urlRegex, label, safeEnv, onUrlFound) {
  return new Promise((resolve) => {
    let resolved = false;
    let errTail = '';
    const proc = spawn(cmd, args, {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: safeEnv,
      shell: false,
    });
    tunnelProc = proc;

    const finish = (ok, reason) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeoutHandle);
      resolve({ ok, reason, proc });
    };

    const timeoutHandle = setTimeout(() => {
      if (!registeredTunnelUrl) {
        try { proc.kill(); } catch { /* ignore */ }
        finish(false, `${label} 22 saniyede yanit vermedi`);
      }
    }, 22000);

    const onChunk = async (chunk) => {
      const text = chunk.toString('utf8');
      errTail = (errTail + text).slice(-600);
      const match = text.match(urlRegex);
      if (match && match[0] && match[0] !== registeredTunnelUrl) {
        const cleanUrl = match[0].replace(/[.,;)\]]+$/, '');
        await onUrlFound(cleanUrl, label);
        finish(true, 'ok');
      }
    };

    proc.stdout.on('data', onChunk);
    proc.stderr.on('data', onChunk);

    proc.on('error', (err) => {
      finish(false, err.message);
    });

    proc.on('exit', (code) => {
      if (!registeredTunnelUrl) {
        const tailLine = errTail.trim().split(/\r?\n/).slice(-2).join(' | ');
        finish(false, `kod ${code ?? '-'}${tailLine ? ` (${tailLine})` : ''}`);
      }
    });
  });
}

async function main() {
  console.log('=======================================================================');
  console.log(' MSU Deniz Astsubay MYO Okculuk Takimi - Canli Skor Sistemi');
  console.log(' Y.G APEX - Dr. Yasin Goksin');
  console.log('=======================================================================\n');

  const safeEnv = getSafeChildEnv();

  // Ensure node_modules exists
  if (!fs.existsSync(path.join(ROOT_DIR, 'node_modules', 'express'))) {
    console.log('[0/2] Paketler kuruluyor (npm install)...');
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

  console.log('\n[2/2] Ucretsiz Online HTTPS Tuneli aciliyor (4G/5G + tum Wi-Fi aglari icin)...');

  const onTunnelReady = async (url, provider) => {
    registeredTunnelUrl = url;
    await registerPublicUrl(registeredTunnelUrl);
    console.log('\n=======================================================================');
    console.log(` [OK] TUM CIHAZLAR ICIN ONLINE HTTPS BAGLANTISI HAZIR! (${provider})`);
    console.log('=======================================================================');
    console.log(` Sporcu Katilim Linki : ${registeredTunnelUrl}`);
    console.log(` Yonetici Paneli      : ${registeredTunnelUrl}/admin`);
    console.log(' QR Kodu Yonetici Panelinde bu HTTPS linkine OTOMATIK guncellendi!');
    console.log(' Bu pencereyi musabaka/antrenman boyunca acik tutun.');
    console.log('=======================================================================\n');
    openBrowser(`${LOCAL_BASE}/admin`);
  };

  // Provider 1: Native Cloudflare Tunnel over HTTP/2 (TCP/443 — bypasses UDP/QUIC blocks)
  const cfBin = await resolveCloudflaredBinary();
  let tunnelResult = { ok: false, reason: 'cloudflared bulunamadi' };
  if (cfBin) {
    console.log('      -> Cloudflare HTTPS (HTTP/2 TCP-443) baglaniyor...');
    tunnelResult = await startTunnelProcess(
      cfBin,
      ['tunnel', '--url', LOOPBACK_URL, '--no-autoupdate', '--protocol', 'http2'],
      /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/,
      'Cloudflare HTTPS',
      safeEnv,
      onTunnelReady
    );
  }

  // Provider 2: Fallback to built-in OpenSSH localhost.run (TCP/22 or 443, zero install on Win10/11 & macOS)
  if (!tunnelResult.ok) {
    console.log(`[BILGI] Cloudflare acilamadi (${tunnelResult.reason}). Yedek HTTPS tuneli (localhost.run) deneniyor...`);
    const sshCmd = IS_WIN ? 'ssh.exe' : 'ssh';
    const sshCheck = spawnSync(IS_WIN ? 'where' : 'which', [sshCmd], { stdio: 'ignore' });
    if (sshCheck.status === 0) {
      tunnelResult = await startTunnelProcess(
        sshCmd,
        [
          '-o', 'StrictHostKeyChecking=no',
          '-o', 'UserKnownHostsFile=' + (IS_WIN ? 'NUL' : '/dev/null'),
          '-o', 'ServerAliveInterval=30',
          '-o', 'ConnectTimeout=12',
          '-R', `80:127.0.0.1:${PORT}`,
          'nokey@localhost.run',
        ],
        /https:\/\/[a-zA-Z0-9.-]+\.(?:lhr\.life|localhost\.run)/,
        'localhost.run HTTPS',
        safeEnv,
        onTunnelReady
      );
    }
  }

  if (!tunnelResult.ok) {
    console.log('\n=======================================================================');
    console.log(' [UYARI] Online HTTPS tuneli su an kurulamadi (guvenlik duvari veya internet yok).');
    console.log('         Sistem yerel Wi-Fi / Hotspot uzerinden calismaya devam ediyor!');
    if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
      console.log(`         Yerel Wi-Fi Katilim Linki: ${health.lanUrls[0]}`);
    }
    console.log('         7/24 kalici HTTPS icin GitHub sayfasindaki "Deploy to Render" kullanabilirsiniz.');
    console.log('=======================================================================\n');
    openBrowser(`${LOCAL_BASE}/admin`);
  }

  // Keep launcher alive if server was already running externally
  if (!serverProc) {
    setInterval(() => {}, 60000);
  }
}

main().catch((err) => {
  console.error('[HATA]', err && err.stack ? err.stack : err);
  process.exit(1);
});
