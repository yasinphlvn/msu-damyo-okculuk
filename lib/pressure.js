'use strict';

/* ==========================================================================
   Baskı Antrenmanı kayıtları. Sonucu ve beklenen başarıyı sunucu hesaplar.
   Bu anlar skor kartına ve sıralamaya girmez, yalnızca ok yüküne eklenir.
   ========================================================================== */

const Pressure = require('../public/js/pressure-rules');
const { dayOf } = require('../public/js/training-rules');

const MAX_MOMENTS = 360; // 60 tur
const MAX_BATCH = 60;
const MAX_DIARY_DAYS = 90; // training.js ile aynı
const LATE_MS = 14 * 24 * 60 * 60 * 1000;
const ID_RE = /^[0-9a-f]{24}$/;

const has = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);

function readMoment(raw, disciplines, now) {
  const kind = has(Pressure.KINDS, raw?.kind) ? Pressure.KINDS[raw.kind] : null;
  const valid =
    kind &&
    ID_RE.test(raw.id) &&
    ID_RE.test(raw.round) &&
    has(disciplines, raw.d) &&
    kind.needs.includes(raw.need) &&
    Array.isArray(raw.arrows) &&
    raw.arrows.length === kind.arrows &&
    raw.arrows.every((a) => Pressure.VALUES.includes(a));
  if (!valid) throw Object.assign(new Error('Baskı Antrenmanı kaydı geçersiz.'), { status: 400 });
  // Bağlantı yokken atılan anlar sonradan, kendi zamanıyla gelir
  const at = Number(raw.at);
  return {
    id: raw.id,
    round: raw.round,
    at: at <= now && now - at <= LATE_MS ? at : now,
    d: raw.d,
    kind: raw.kind,
    need: raw.need,
    arrows: [...raw.arrows],
    won: Pressure.isWon(raw.need, raw.arrows),
  };
}

/** Aynı an iki kez gelirse bir kez sayılır. */
function saveMoments(profile, body, disciplines) {
  const now = Date.now();
  const rows = Array.isArray(body.moments) ? body.moments : [];
  if (rows.length === 0 || rows.length > MAX_BATCH) throw Object.assign(new Error('Baskı Antrenmanı kaydı geçersiz.'), { status: 400 });
  const moments = rows.map((raw) => readMoment(raw, disciplines, now));

  const saved = [...(profile.pressure || [])];
  const known = new Set(saved.map((m) => m.id));
  const sessions = Object.values(profile.sessions || {});
  const diary = { ...profile.load?.diary };
  for (const m of moments) {
    if (known.has(m.id)) continue;
    known.add(m.id);
    const base = Pressure.baseline(sessions, m.d, now);
    saved.push({ ...m, p: base.known ? Number(Pressure.chance(m.kind, m.need, base.hits).toFixed(4)) : null, base: base.arrows });
    const day = dayOf(m.at);
    diary[day] = { ...diary[day], pressure: (diary[day]?.pressure || 0) + m.arrows.length };
  }
  profile.pressure = saved.sort((a, b) => a.at - b.at).slice(-MAX_MOMENTS);
  const kept = Object.keys(diary).sort().slice(-MAX_DIARY_DAYS);
  profile.load = { ...profile.load, diary: Object.fromEntries(kept.map((d) => [d, diary[d]])) };
}

module.exports = { saveMoments };
