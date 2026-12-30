'use strict';

const crypto = require('crypto');

/**
 * HMAC imzalı antrenör ve yönetici oturumları. Sunucu yeniden başlasa da geçerlidir; getKey'in
 * verdiği anahtar değişince (ör. PIN değişimi) eski oturumlar kendiliğinden düşer.
 * @param {{ getKey: (sub?: string) => string|null, ttlMs: number }} opts sub: oturumun sahibi
 *   (ortak girişte yok). Anahtar null ise o sahibin hiçbir oturumu geçerli değildir.
 */
function createTokenIssuer({ getKey, ttlMs }) {
  const revoked = new Set();
  const sign = (payload, key) => crypto.createHmac('sha256', key).update(payload).digest('base64url');

  function issue(sub) {
    const claims = { iat: Date.now(), exp: Date.now() + ttlMs, nonce: crypto.randomBytes(8).toString('hex'), ...(sub ? { sub } : {}) };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${payload}.${sign(payload, getKey(sub))}`;
  }

  /** @returns {{ sub?: string }|null} Geçerli oturumun içeriği */
  function read(token) {
    if (!token || typeof token !== 'string' || revoked.has(token)) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    let claims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!claims?.exp || (claims.sub !== undefined && typeof claims.sub !== 'string')) return null;
    const key = getKey(claims.sub);
    if (key === null) return null;
    const given = Buffer.from(sig);
    const expected = Buffer.from(sign(payload, key));
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    return Date.now() <= claims.exp ? claims : null;
  }

  const isValid = (token) => Boolean(read(token));

  return { issue, read, isValid, revoke: (token) => revoked.add(token) };
}

module.exports = { createTokenIssuer };
