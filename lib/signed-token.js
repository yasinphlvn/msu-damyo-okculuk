'use strict';

const crypto = require('crypto');

/**
 * HMAC imzalı yönetici oturumları. Sunucu yeniden başlasa da geçerlidir; getKey'in
 * verdiği anahtar değişince (ör. PIN değişimi) eski oturumlar kendiliğinden düşer.
 * @param {{ getKey: () => string, ttlMs: number }} opts
 */
function createTokenIssuer({ getKey, ttlMs }) {
  const revoked = new Set();
  const sign = (payload) => crypto.createHmac('sha256', getKey()).update(payload).digest('base64url');

  function issue() {
    const claims = { iat: Date.now(), exp: Date.now() + ttlMs, nonce: crypto.randomBytes(8).toString('hex') };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }

  function isValid(token) {
    if (!token || typeof token !== 'string' || revoked.has(token)) return false;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const given = Buffer.from(sig);
    const expected = Buffer.from(sign(payload));
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;
    try {
      const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return Boolean(exp) && Date.now() <= exp;
    } catch {
      return false;
    }
  }

  return { issue, isValid, revoke: (token) => revoked.add(token) };
}

module.exports = { createTokenIssuer };
