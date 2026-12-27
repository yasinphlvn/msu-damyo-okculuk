'use strict';

/* ==========================================================================
   Okların hedefteki yeri, numarası ve serinin rüzgârı. Seri, puanları WA
   sırasına dizdiği için yer ve numara da aynı sıraya alınır: hits[i] ve
   nums[i], arrows[i] okuna aittir (yoksa null).
   Birim ve yönler public/js/tuning.js başındaki açıklamadadır.
   ========================================================================== */

const LIMIT = 1.6; // Hedef yüzünün dışına düşen ıskalar da işaretlenebilir
const MAX_NUMBER = 24;
const WIND_FROM = ['left', 'right', 'front', 'back'];

function cleanHit(raw) {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [x, y] = raw;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > LIMIT || Math.abs(y) > LIMIT) return null;
  return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
}

/** Aynı numara bir seride iki kez atılamaz; ikincisi yok sayılır. */
function cleanNumbers(list) {
  const used = new Set();
  return list.map((n) => {
    if (!Number.isInteger(n) || n < 1 || n > MAX_NUMBER || used.has(n)) return null;
    used.add(n);
    return n;
  });
}

function cleanWind(raw) {
  if (!raw || !WIND_FROM.includes(raw.from) || ![1, 2, 3].includes(raw.level)) return null;
  return { from: raw.from, level: raw.level };
}

/**
 * @param {string[]} arrows Atış sırasıyla geçerli ok puanları
 * @param {{ hits?: unknown, nums?: unknown, wind?: unknown }} extra Aynı sırayla yer ve numaralar
 * @param {(arrow: string) => number} weight WA sıralama ağırlığı
 * @returns {{ arrows: string[], plot: { hits?: (number[]|null)[], nums?: (number|null)[], wind?: object } }}
 *   plot yalnızca dolu alanları taşır, seriye doğrudan eklenir.
 */
function sortWithPlot(arrows, extra, weight) {
  const aligned = (raw) => (Array.isArray(raw) && raw.length === arrows.length ? raw : arrows.map(() => null));
  const nums = cleanNumbers(aligned(extra.nums));
  const rows = aligned(extra.hits).map((hit, i) => ({ arrow: arrows[i], hit: cleanHit(hit), num: nums[i] }));
  rows.sort((a, b) => weight(b.arrow) - weight(a.arrow));
  const plot = {};
  if (rows.some((r) => r.hit)) plot.hits = rows.map((r) => r.hit);
  if (rows.some((r) => r.num)) plot.nums = rows.map((r) => r.num);
  const wind = cleanWind(extra.wind);
  if (wind) plot.wind = wind;
  return { arrows: rows.map((r) => r.arrow), plot };
}

module.exports = { sortWithPlot };
