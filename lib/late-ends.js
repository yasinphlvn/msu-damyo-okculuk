'use strict';

/* Yayın geçişi: eski sunucu birkaç dakika daha puan alır. Onun yedeğindeki seriler,
   yeni sunucunun kartına kaydedildikleri ana göre eklenir. */

const timeOf = (iso) => new Date(iso || 0).getTime() || 0;

/** @returns {object[]|null} birleşmiş seriler; yedekte yeni bir şey yoksa null */
function withLateEnds(mine, theirs) {
  // Yeni sunucuda seri silindiyse yedekteki kopya onu geri getirmesin
  if ((mine.corrections || []).length > (theirs.corrections || []).length) return null;
  const known = new Set(mine.ends.map((end) => end.recordedAt));
  const sent = new Set(mine.ends.map((end) => end.clientEndId).filter(Boolean)); // telefon aynı seriyi yeniden göndermiş olabilir
  const late = (theirs.ends || []).filter((end) => !known.has(end.recordedAt) && !sent.has(end.clientEndId));
  return late.length ? [...mine.ends, ...late].sort((a, b) => timeOf(a.recordedAt) - timeOf(b.recordedAt)) : null;
}

module.exports = { withLateEnds };
