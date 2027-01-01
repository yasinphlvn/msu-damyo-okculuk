'use strict';

/* ==========================================================================
   Puan Güvenliği
   - Misafir skor kartı, onu açan cihazın anahtarına bağlanır. Kart kimlikleri
     herkese açık sıralamada göründüğü için tek başına yetki vermez.
   - Seri düzeltme ve silmeleri kartın içinde kayıt altına alınır.
   - Hatalı giriş denemeleri sınırlanır.
   ========================================================================== */

const crypto = require('crypto');

const MAX_CORRECTIONS = 500;

function hashKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function isUsableKey(key) {
  return typeof key === 'string' && key.length >= 32 && key.length <= 128;
}

function isClaimed(athlete) {
  return Boolean(athlete.ownerKeyHash);
}

function holdsCard(athlete, key) {
  return isClaimed(athlete) && isUsableKey(key) && athlete.ownerKeyHash === hashKey(key);
}

/** Sahipsiz kartı cihaza bağlar; sahipli karta dokunmaz. */
function claimCard(athlete, key) {
  if (!isClaimed(athlete) && isUsableKey(key)) athlete.ownerKeyHash = hashKey(key);
}

function releaseCard(athlete) {
  delete athlete.ownerKeyHash;
}

/** @param {{ action: 'edit'|'delete', endNumber: number, before: string[], after: string[]|null, by: 'athlete'|'admin' }} entry */
function recordCorrection(athlete, entry) {
  const list = Array.isArray(athlete.corrections) ? athlete.corrections : [];
  list.push({ at: new Date().toISOString(), ...entry });
  athlete.corrections = list.slice(-MAX_CORRECTIONS);
}

/**
 * Belirli bir süre içindeki hatalı denemeleri sayar. İstemci adresi vekil sunucu
 * başlığıyla taklit edilebildiği için adres başına sınırın yanında toplam sınır da vardır.
 */
function createAttemptLimiter({ windowMs, maxPerClient, maxTotal }) {
  const perClient = new Map(); // istemci -> hatalı deneme sayısı
  const known = new Set(); // daha önce doğru girenler: yabancıların denemeleri onları dışarıda bırakmaz
  let total = 0;
  let resetAt = 0;

  function roll() {
    if (Date.now() < resetAt) return;
    perClient.clear();
    total = 0;
    resetAt = Date.now() + windowMs;
  }

  return {
    /** Engelliyse kalan saniye, değilse 0 */
    blockedFor(client) {
      roll();
      const blocked = (total >= maxTotal && !known.has(client)) || (perClient.get(client) || 0) >= maxPerClient;
      return blocked ? Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)) : 0;
    },
    fail(client) {
      roll();
      total += 1;
      perClient.set(client, (perClient.get(client) || 0) + 1);
    },
    succeed(client) {
      total -= perClient.get(client) || 0;
      perClient.delete(client);
      if (known.size < 5000) known.add(client);
    },
  };
}

module.exports = {
  hashKey,
  isUsableKey,
  isClaimed,
  holdsCard,
  claimCard,
  releaseCard,
  recordCorrection,
  createAttemptLimiter,
};
