'use strict';

/* ==========================================================================
   Yay kartı: sporcunun klasik ve makaralı yay ayarları ile değişiklik günlüğü.
   Profilin içinde durur; günlük, ayar öncesi ve sonrası grupları karşılaştırmaya
   ve eski değere dönmeye yarar.
   ========================================================================== */

const { BOW_FIELDS } = require('../public/js/tuning');

const MAX_LOG = 200;
const MAX_SIGHTS = 12;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

/** Boş alan null, geçersiz sayı hata; virgüllü ondalık kabul edilir. */
function number(raw, label, min, max) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${label} ${min} ile ${max} arasında olmalı.`);
  return Math.round(n * 1000) / 1000;
}

function cleanBow(type, body) {
  const values = {};
  for (const f of BOW_FIELDS[type]) {
    const value = number(body.values?.[f.key], f.label, f.min, f.max);
    if (value !== null) values[f.key] = value;
  }
  const arrow = String(body.values?.arrow || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (arrow) values.arrow = arrow;

  const sights = {};
  const rows = Array.isArray(body.sights) ? body.sights : [];
  if (rows.length > MAX_SIGHTS) throw badRequest(`En çok ${MAX_SIGHTS} mesafe kaydedilebilir.`);
  for (const row of rows) {
    const distance = number(row?.distance, 'Mesafe', 5, 100);
    const v = number(row?.v, 'Nişangâh yüksekliği', -200, 200);
    const h = number(row?.h, 'Nişangâh yan ayarı', -200, 200);
    if (v === null && h === null) continue;
    if (distance === null || !Number.isInteger(distance)) throw badRequest('Nişangâh mesafesini tam metre olarak yazın.');
    if (sights[distance]) throw badRequest(`${distance} metre iki kez yazılmış.`);
    sights[distance] = { v, h };
  }
  return { hand: body.hand === 'left' ? 'left' : 'right', values, sights };
}

function flatten(bow) {
  const flat = { ...bow?.values };
  for (const [distance, { v, h }] of Object.entries(bow?.sights || {})) {
    if (v !== null) flat[`sight:${distance}:v`] = v;
    if (h !== null) flat[`sight:${distance}:h`] = h;
  }
  return flat;
}

/** İlk kez yazılan değer ayar değişikliği değildir, günlüğe girmez. */
function saveBow(previous, type, body, now) {
  const next = cleanBow(type, body || {});
  const before = flatten(previous);
  const after = flatten(next);
  const changes = Object.keys({ ...before, ...after })
    .filter((key) => before[key] !== undefined && before[key] !== after[key])
    .map((key) => ({ at: now, key, from: before[key], to: after[key] ?? null }));
  const arrowSetAt = body?.newArrowSet === true ? now : previous?.arrowSetAt;
  return { ...next, updatedAt: now, ...(arrowSetAt ? { arrowSetAt } : {}), log: [...(previous?.log || []), ...changes].slice(-MAX_LOG) };
}

const isBowType = (type) => Object.prototype.hasOwnProperty.call(BOW_FIELDS, type);

module.exports = { saveBow, isBowType };
