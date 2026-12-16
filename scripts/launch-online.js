/* ==========================================================================
   MSÜ DAMYO Okçuluk — Verified Multi-Provider Online HTTPS Launcher
   1. Starts server.js (listening on 0.0.0.0:3000 for Wi-Fi / LAN access)
   2. Tries verified HTTPS tunnels in Turkey-carrier-friendly order:
      - Provider 1: localhost.run (*.lhr.life via built-in OpenSSH)
      - Provider 2: cloudflared (*.trycloudflare.com over HTTP/2 TCP-443)
      - Provider 3: pinggy.io (*.a.free.pinggy.link over SSH TCP-443)
   3. Actively verifies HTTPS reachability (GET <url>/api/health -> 200 OK)
      BEFORE registering the URL into the Admin QR code!
   4. Opens the Admin Panel automatically once a verified HTTPS QR is live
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

function probeExternalHealthOnce(baseUrl) {
  return new Promise((resolve) => {
    try {
      const target = `${baseUrl.replace(/\/+$/, '')}/api/health`;
      const client = target.startsWith('https:') ? https : http;
      const req = client.get(
        target,
        {
          timeout: 5000,
          headers: {
            'User-Agent': 'msu-damyo-okculuk-healthcheck',
            'Bypass-Tunnel-Reminder': 'true',
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (chunk) => {
            raw += chunk.toString('utf8');
          });
          res.on('end', () => {
            try {
              const json = JSON.parse(raw);
              resolve(res.statusCode === 200 && json && json.service === 'msu-damyo-okculuk');
            } catch {
              resolve(false);
            }
          });
        }
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

async function verifyExternalTunnel(baseUrl, maxWaitMs = 16000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const ok = await probeExternalHealthOnce(baseUrl);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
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
  const cachedBin = path.join(CACHE_DIR, IS_WIN ? 'cloudflared.exe' : 'cloudflared');
  if (fs.existsSync(cachedBin) && fs.statSync(cachedBin).size > 1000000) {
    return cachedBin;
  }

  const check = spawnSync(IS_WIN ? 'where' : 'which', ['cloudflared'], { stdio: 'ignore' });
  if (check.status === 0) {
    return 'cloudflared';
  }

  const dlUrl = getCloudflaredDownloadUrl();
  if (dlUrl) {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      console.log('      -> Cloudflare HTTPS istemcisi indiriliyor (~35MB)...');
      await downloadFileWithRedirects(dlUrl, cachedBin);
      return cachedBin;
    } catch {
      return null;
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
    // ignore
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

function killProc(proc) {
  if (proc && !proc.killed) {
    try { proc.kill(); } catch { /* ignore */ }
  }
}

function cleanup() {
  killProc(tunnelProc);
  killProc(serverProc);
}

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

function tryVerifiedTunnel(cmd, args, urlRegex, label, safeEnv, onVerified) {
  return new Promise((resolve) => {
    let settled = false;
    let verifying = false;
    let errTail = '';
    const proc = spawn(cmd, args, {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: safeEnv,
      shell: false,
    });
    tunnelProc = proc;

    const fail = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      killProc(proc);
      if (tunnelProc === proc) tunnelProc = null;
      resolve({ ok: false, reason });
    };

    const succeed = (url) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      resolve({ ok: true, url, proc });
    };

    const timeoutHandle = setTimeout(() => {
      if (!verifying && !registeredTunnelUrl) {
        fail(`${label} zaman asimina ugradi`);
      }
    }, 18000);

    const onChunk = async (chunk) => {
      const text = chunk.toString('utf8');
      errTail = (errTail + text).slice(-600);
      if (settled || verifying) return;
      const match = text.match(urlRegex);
      if (match && match[0]) {
        const candidateUrl = match[0].replace(/[.,;)\]]+$/, '');
        verifying = true;
        console.log(`      -> ${label} adresi alindi (${candidateUrl}), canli HTTPS erisimi test ediliyor...`);
        const reachable = await verifyExternalTunnel(candidateUrl, 16000);
        if (reachable) {
          await onVerified(candidateUrl, label);
          succeed(candidateUrl);
        } else {
          fail(`${candidateUrl} disaridan HTTPS yaniti vermedi (DNS/operator engeli olabilir)`);
        }
      }
    };

    proc.stdout.on('data', onChunk);
    proc.stderr.on('data', onChunk);

    proc.on('error', (err) => fail(err.message));
    proc.on('exit', (code) => {
      if (!settled) {
        const tailLine = errTail.trim().split(/\r?\n/).slice(-2).join(' | ');
        fail(`kod ${code ?? '-'}${tailLine ? ` (${tailLine})` : ''}`);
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
  console.log('\n[2/2] Dogrulanmis Online HTTPS Tuneli kuruluyor (4G/5G + Wi-Fi)...');

  const onVerified = async (url, provider) => {
    registeredTunnelUrl = url;
    await registerPublicUrl(registeredTunnelUrl);
    console.log('\n=======================================================================');
    console.log(` [OK] DOGRULANMIS ONLINE HTTPS BAGLANTISI HAZIR! (${provider})`);
    console.log('=======================================================================');
    console.log(` Sporcu Katilim Linki : ${registeredTunnelUrl}`);
    console.log(` Yonetici Paneli      : ${registeredTunnelUrl}/admin`);
    console.log(' HTTPS erisimi test edilip onaylandi ve QR koduna otomatik islendi!');
    console.log(' Bu pencereyi musabaka/antrenman boyunca acik tutun.');
    console.log('=======================================================================\n');
    openBrowser(`${LOCAL_BASE}/admin`);
  };

  const sshCmd = IS_WIN ? 'ssh.exe' : 'ssh';
  const hasSsh = spawnSync(IS_WIN ? 'where' : 'which', [sshCmd], { stdio: 'ignore' }).status === 0;
  let result = { ok: false, reason: 'henuz denenmedi' };

  // Provider 1: localhost.run (*.lhr.life) — works cleanly on Turkish mobile carriers (Turkcell/Vodafone/TT)
  if (hasSsh && process.env.TUNNEL_PROVIDER !== 'cloudflare') {
    console.log('      [Deneme 1/3] localhost.run HTTPS (*.lhr.life) baglaniyor...');
    result = await tryVerifiedTunnel(
      sshCmd,
      [
        '-T',
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'UserKnownHostsFile=' + (IS_WIN ? 'NUL' : '/dev/null'),
        '-o', 'ServerAliveInterval=30',
        '-o', 'ConnectTimeout=10',
        '-o', 'ExitOnForwardFailure=yes',
        '-R', `80:127.0.0.1:${PORT}`,
        'nokey@localhost.run',
      ],
      /https:\/\/[a-zA-Z0-9-]+\.lhr\.life/,
      'localhost.run HTTPS',
      safeEnv,
      onVerified
    );
    if (!result.ok) {
      console.log(`      [Bilgi] localhost.run gecildi: ${result.reason}`);
    }
  }

  // Provider 2: Cloudflare Tunnel (--protocol http2 over TCP/443)
  if (!result.ok) {
    const cfBin = await resolveCloudflaredBinary();
    if (cfBin) {
      console.log('      [Deneme 2/3] Cloudflare HTTPS (HTTP/2 TCP-443) baglaniyor...');
      result = await tryVerifiedTunnel(
        cfBin,
        ['tunnel', '--url', LOOPBACK_URL, '--no-autoupdate', '--protocol', 'http2'],
        /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/,
        'Cloudflare HTTPS',
        safeEnv,
        onVerified
      );
      if (!result.ok) {
        console.log(`      [Bilgi] Cloudflare gecildi: ${result.reason}`);
      }
    }
  }

  // Provider 3: Pinggy.io over SSH port 443 (works even if port 22 & Cloudflare are both blocked)
  if (!result.ok && hasSsh) {
    console.log('      [Deneme 3/3] Pinggy HTTPS (Port 443) baglaniyor...');
    result = await tryVerifiedTunnel(
      sshCmd,
      [
        '-T',
        '-p', '443',
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'UserKnownHostsFile=' + (IS_WIN ? 'NUL' : '/dev/null'),
        '-o', 'ServerAliveInterval=30',
        '-o', 'ConnectTimeout=10',
        '-R', `0:127.0.0.1:${PORT}`,
        'a.pinggy.io',
      ],
      /https:\/\/[a-zA-Z0-9-]+\.a\.free\.pinggy\.link/,
      'Pinggy HTTPS',
      safeEnv,
      onVerified
    );
    if (!result.ok) {
      console.log(`      [Bilgi] Pinggy gecildi: ${result.reason}`);
    }
  }

  if (!result.ok) {
    console.log('\n=======================================================================');
    console.log(' [UYARI] Hicbir gecici HTTPS tuneline ulasilamadi (kurum agi engeli olabilir).');
    console.log('         Yerel Wi-Fi / Hotspot modu aktif:');
    if (Array.isArray(health.lanUrls) && health.lanUrls.length > 0) {
      console.log(`         ${health.lanUrls[0]}`);
    }
    console.log('         %100 garantili 7/24 Online HTTPS icin Render.com uzerinden ucretsiz');
    console.log('         yayinlayabilirsiniz: https://render.com/deploy?repo=https://github.com/yasinphlvn/msu-damyo-okculuk');
    console.log('=======================================================================\n');
    openBrowser(`${LOCAL_BASE}/admin`);
  }

  if (!serverProc) {
    setInterval(() => {}, 60000);
  }
}

main().catch((err) => {
  console.error('[HATA]', err && err.stack ? err.stack : err);
  process.exit(1);
});
