'use strict';

/* ==========================================================================
   Nabız ve puan analizi
   Puanlar saatte seri bitince girildiği için nabız tek okla değil, serinin
   ortalamasıyla eşleştirilir. Mesafe ve yay puanı değiştirdiğinden kategoriler
   birbirine karıştırılmaz. Sonuç yalnızca profil sahibine gönderilir.
   ========================================================================== */

const MIN_ENDS = 12; // Üç gruba en az dörder seri düşsün
const MAX_ENDS = 300; // Yalnızca en yeni seriler: eski form bugünü anlatmaz
const MIN_BPM_GAP = 5; // Düşük ve yüksek grubun ortalama nabzı en az bu kadar ayrılmalı
const CLEAR_SCORE_GAP = 0.1;
const CLEAR_ERRORS = 2.5; // Fark, rastlantı payının bu katını aşarsa "belirgin" sayılır

const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
const round = (v, digits) => Number(v.toFixed(digits));
const timeOf = (s) => new Date(s.updatedAt || s.createdAt || 0).getTime() || 0;

function errorSquared(values) {
  const avg = mean(values);
  return values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / (values.length - 1) / values.length;
}

function group(key, points) {
  const bpms = points.map((p) => p.bpm);
  return {
    key,
    ends: points.length,
    minBpm: Math.min(...bpms),
    maxBpm: Math.max(...bpms),
    average: round(mean(points.map((p) => p.average)), 2),
  };
}

/** Serileri nabza göre üç eşit parçaya böler; aynı nabız iki gruba dağılmaz. */
function analyzePoints(points) {
  if (points.length < MIN_ENDS) return { status: 'few' };
  const sorted = [...points].sort((a, b) => a.bpm - b.bpm);
  const third = Math.floor(sorted.length / 3);
  const lowMax = sorted[third - 1].bpm;
  const highMin = sorted[sorted.length - third].bpm;
  const low = sorted.filter((p) => p.bpm <= lowMax);
  const mid = sorted.filter((p) => p.bpm > lowMax && p.bpm < highMin);
  const high = sorted.filter((p) => p.bpm >= highMin);
  const bpmGap = mean(high.map((p) => p.bpm)) - mean(low.map((p) => p.bpm));
  if (highMin <= lowMax || bpmGap < MIN_BPM_GAP) return { status: 'narrow' };

  const scores = (list) => list.map((p) => p.average);
  const diff = mean(scores(low)) - mean(scores(high));
  const noise = Math.sqrt(errorSquared(scores(low)) + errorSquared(scores(high)));
  const clear = Math.abs(diff) >= CLEAR_SCORE_GAP && Math.abs(diff) > CLEAR_ERRORS * noise;
  return {
    status: 'ready',
    groups: [group('low', low), ...(mid.length ? [group('mid', mid)] : []), group('high', high)],
    better: clear ? (diff > 0 ? 'low' : 'high') : null,
  };
}

/** Maçın nabızlı setleri, atılış sırasıyla. */
function matchRounds(match) {
  return Object.entries(match.rounds)
    .map(([key, value]) => {
      const [kind, index] = key.split(':');
      const shootOff = kind === 'shootoff';
      return { ...value, shootOff, order: Number(index) + (shootOff ? 100 : 0), label: shootOff ? 'Tek ok' : `${Number(index) + 1}. set` };
    })
    .sort((a, b) => a.order - b.order);
}

/** Skor kartlarını ve maçları aynı biçime getirir. Tek ok atışı bir seri sayılmaz. */
function pulseSources(profile, disciplines) {
  const cards = Object.values(profile.sessions || {})
    .filter((s) => s.pulse && disciplines[s.disciplineId])
    .map((s) => ({
      disciplineId: s.disciplineId,
      updatedAt: s.updatedAt,
      createdAt: s.createdAt,
      ends: Object.values(s.pulse)
        .sort((a, b) => b.endNumber - a.endNumber)
        .map((end) => ({ ...end, arrows: disciplines[s.disciplineId].arrowsPerEnd, label: `${end.endNumber}. seri` })),
    }));
  const matches = Object.values(profile.matchPulse || {})
    .filter((m) => disciplines[m.disciplineId])
    .map((m) => ({
      disciplineId: m.disciplineId,
      updatedAt: m.updatedAt,
      createdAt: m.createdAt,
      ends: matchRounds(m)
        .filter((round) => !round.shootOff)
        .reverse()
        .map((round) => ({ ...round, arrows: round.shots.length, label: `${m.kind === 'duel' ? 'düello' : 'eleme'}, ${round.label}` })),
    }));
  return [...cards, ...matches].sort((a, b) => timeOf(b) - timeOf(a));
}

/** @returns {Array<object>} Kategori başına bir analiz; en son atılan kategori başta */
function buildPulseAnalysis(profile, disciplines) {
  const byDiscipline = new Map();
  for (const { disciplineId, updatedAt, ends } of pulseSources(profile, disciplines)) {
    for (const end of ends) {
      const measured = end.shots.filter((bpm) => bpm !== null);
      if (!measured.length) continue;
      if (!byDiscipline.has(disciplineId)) byDiscipline.set(disciplineId, []);
      byDiscipline.get(disciplineId).push({
        bpm: Math.round(mean(measured)),
        average: round(end.endTotal / end.arrows, 2),
        at: updatedAt,
        label: end.label,
      });
    }
  }
  return [...byDiscipline].map(([disciplineId, all]) => {
    const points = all.slice(0, MAX_ENDS);
    return { disciplineId, neededEnds: MIN_ENDS, points, ...analyzePoints(points) };
  });
}

module.exports = { buildPulseAnalysis, matchRounds, analyzePoints };
