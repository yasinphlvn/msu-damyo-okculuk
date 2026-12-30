'use strict';

/* ==========================================================================
   Unutulan yönetici şifresi: tek kullanımlık kod yöneticinin kendi Google
   Drive'ına yazılır. Drive'ı açabilen kişi kodla yeni şifre belirler.
   Kod yalnızca bellekte, özeti alınmış olarak durur.
   ========================================================================== */

const crypto = require('crypto');
const { createAttemptLimiter } = require('./score-guard');

const CODE_MINUTES = 15;
const CODE_MS = CODE_MINUTES * 60 * 1000;
const DRIVE_TIMEOUT_MS = 30000;

const digest = (text) => crypto.createHash('sha256').update(text).digest();
const httpError = (status, message) => Object.assign(new Error(message), { status });

/** @param {{ getDriveUrl: () => string }} deps */
function createOwnerRecovery({ getDriveUrl }) {
  const limiter = createAttemptLimiter({ windowMs: CODE_MS, maxPerClient: 8, maxTotal: 30 });
  let active = null; // { hash, expiresAt }
  let sending = null;

  const isActive = () => Boolean(active) && active.expiresAt > Date.now();

  function checkLimit(ip) {
    const wait = limiter.blockedFor(ip);
    if (wait) throw httpError(429, `Çok fazla hatalı deneme yapıldı. ${Math.ceil(wait / 60)} dakika sonra tekrar deneyin.`);
  }

  async function drive(params, body) {
    const url = new URL(getDriveUrl());
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const post = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const resp = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS), ...post });
    return resp.json();
  }

  async function writeCode() {
    // Eski Apps Script tanımadığı isteği yedek sanıp asıl yedeğin üzerine yazar; önce sürümü sorulur
    const info = await drive({ action: 'club_info' });
    if (!info.ownerCode) throw httpError(409, "Google Drive'daki Apps Script kodu eski olduğu için kod gönderilemedi. Render ayarlarında Environment bölümüne OWNER_PASSWORD adıyla yeni bir şifre yazıp onunla girebilirsin.");
    const code = String(crypto.randomInt(10000000, 100000000));
    const saved = await drive({}, { action: 'owner_code', code, minutes: CODE_MINUTES });
    if (!saved.ok) throw new Error(saved.error);
    active = { hash: digest(code), expiresAt: Date.now() + CODE_MS };
  }

  /** Geçerli bir kod varken yenisi üretilmez; başkası düğmeye basıp yöneticinin elindeki kodu bozamaz. */
  async function send(ip) {
    checkLimit(ip);
    if (!getDriveUrl()) throw httpError(409, 'Google Drive bağlı olmadığı için kod gönderilemedi. Render ayarlarında Environment bölümüne OWNER_PASSWORD adıyla yeni bir şifre yazıp onunla girebilirsin.');
    if (isActive()) return;
    sending = sending || writeCode().finally(() => {
      sending = null;
    });
    try {
      await sending;
    } catch (err) {
      limiter.fail(ip);
      if (err.status) throw err;
      console.error('[OWNER] Kod gönderilemedi:', err.message);
      throw httpError(502, "Google Drive'a ulaşılamadı. Birazdan tekrar deneyin.");
    }
  }

  function check(rawCode, ip) {
    checkLimit(ip);
    const code = String(rawCode || '').replace(/\s/g, '');
    if (isActive() && crypto.timingSafeEqual(digest(code), active.hash)) return;
    limiter.fail(ip);
    throw httpError(401, 'Kod hatalı veya süresi dolmuş.');
  }

  return {
    send,
    check,
    /** Kod bir kez kullanılır. */
    finish() {
      active = null;
    },
  };
}

module.exports = { createOwnerRecovery };
