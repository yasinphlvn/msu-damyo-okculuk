'use strict';

/* ==========================================================================
   Okların hedefteki yeri. Seri, puanları WA sırasına dizdiği için yerler de
   aynı sıraya alınır: end.hits[i], end.arrows[i] okunun yeridir (yoksa null).
   Birim ve yönler public/js/tuning.js başındaki açıklamadadır.
   ========================================================================== */

const LIMIT = 1.6; // Hedef yüzünün dışına düşen ıskalar da işaretlenebilir

function cleanHit(raw) {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [x, y] = raw;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > LIMIT || Math.abs(y) > LIMIT) return null;
  return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
}

/**
 * @param {string[]} arrows Atış sırasıyla geçerli ok puanları
 * @param {unknown} rawHits Aynı sırayla yerler
 * @param {(arrow: string) => number} weight WA sıralama ağırlığı
 * @returns {{ arrows: string[], hits: (number[]|null)[]|null }}
 */
function sortWithHits(arrows, rawHits, weight) {
  const list = Array.isArray(rawHits) && rawHits.length === arrows.length ? rawHits : [];
  const pairs = arrows.map((arrow, i) => ({ arrow, hit: cleanHit(list[i]) }));
  pairs.sort((a, b) => weight(b.arrow) - weight(a.arrow));
  const hits = pairs.map((p) => p.hit);
  return { arrows: pairs.map((p) => p.arrow), hits: hits.some(Boolean) ? hits : null };
}

module.exports = { sortWithHits };
