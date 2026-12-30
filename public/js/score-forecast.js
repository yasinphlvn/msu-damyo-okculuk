/* ==========================================================================
   Yarışma tahmini: son oturumlardan beklenen tam tur puanı aralığı ve
   kaybedilen puanın dağılımı.
   Sunucu, tarayıcı ve testler aynı dosyayı kullanır.

   Aralık, sonraki turun yaklaşık %80 olasılıkla içinde kalacağı biçimde kurulur.
   Hesabın sporcuda ne kadar tuttuğu, geçmiş turlar kendi öncesindeki
   oturumlardan yeniden tahmin edilerek gösterilir.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./insights'));
  else root.ScoreForecast = factory(root.Insights);
})(typeof self !== 'undefined' ? self : this, function (Insights) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const WINDOW_DAYS = 60;
  const MAX_SESSIONS = 12;
  const MIN_SESSIONS = 3;
  const MIN_SESSION_ARROWS = 30;
  const MIN_PLOTTED = 18;
  const MIN_TRACK = 3;
  const MAX_TRACK = 10;
  // Tek yanlı %90 t değerleri (serbestlik derecesi 2'den başlar): aralık yaklaşık %80 kapsar
  const T90 = [1.886, 1.638, 1.533, 1.476, 1.44, 1.415, 1.397, 1.383, 1.372];

  const { points, Tuning } = Insights;
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const mean = (list) => sum(list) / list.length;
  const timeOf = (s) => Date.parse(s.updatedAt);
  const perArrow = (s) => s.totalScore / s.arrowsShot;

  /** Hesaba giren oturumlar, yeniden eskiye */
  function recentSessions(sessions, discipline, now) {
    return sessions
      .filter((s) => s.disciplineId === discipline.id && s.arrowsShot >= MIN_SESSION_ARROWS && now - timeOf(s) <= WINDOW_DAYS * DAY_MS)
      .sort((a, b) => timeOf(b) - timeOf(a))
      .slice(0, MAX_SESSIONS);
  }

  /** Aynı oturumdaki okların puan varyansı */
  function arrowVariance(sessions) {
    let squares = 0;
    let dof = 0;
    for (const s of sessions) {
      const hits = Object.entries(s.hits || {}).map(([arrow, n]) => [points(arrow), n]);
      const arrows = sum(hits.map(([, n]) => n));
      if (arrows < 2) continue;
      const m = sum(hits.map(([p, n]) => p * n)) / arrows;
      squares += sum(hits.map(([p, n]) => n * (p - m) ** 2));
      dof += arrows - 1;
    }
    return dof ? squares / dof : 0;
  }

  /**
   * @param {object[]} used recentSessions çıktısı
   * @param {'training'|'competition'} mode tahmin edilen turun türü
   * @param {number|null} gap antrenman ile müsabaka arasındaki kanıtlanmış ok başı fark
   */
  function rangeOf(used, discipline, mode, gap) {
    const n = used.length;
    const round = discipline.maxArrows;
    const isCompetition = (s) => s.mode === 'competition';
    const shift = (s) => (!gap || isCompetition(s) === (mode === 'competition') ? 0 : isCompetition(s) ? gap : -gap);
    const values = used.map((s) => perArrow(s) + shift(s));
    const center = mean(values);
    const between = sum(values.map((v) => (v - center) ** 2)) / (n - 1);
    // Kısa oturumun ortalaması tam turdan daha çok, uzun oturumunki daha az dalgalanır
    const chance = arrowVariance(used);
    const spread = Math.max(0, between + chance * (1 / round - mean(used.map((s) => 1 / s.arrowsShot))));
    // Birkaç oturum şans eseri birbirine yakınsa da aralık, okların kendi dalgalanmasından dar olamaz
    const half = Math.max((T90[n - 3] || 1.372) * Math.sqrt(spread), 1.282 * Math.sqrt(chance / round)) * Math.sqrt(1 + 1 / n);
    const clamp = (v) => Math.round(Math.max(0, Math.min(discipline.maxScore, v * round)));
    return { low: clamp(center - half), high: clamp(center + half), middle: clamp(center) };
  }

  /** Her geçmiş tam tur, yalnızca kendisinden önceki oturumlarla tahmin edilseydi tutar mıydı? */
  function trackOf(sessions, discipline, now) {
    const rounds = sessions
      .filter((s) => s.disciplineId === discipline.id && s.arrowsShot >= discipline.maxArrows && now - timeOf(s) <= Insights.WINDOW_DAYS * DAY_MS)
      .sort((a, b) => timeOf(b) - timeOf(a));
    let checked = 0;
    let inside = 0;
    for (const target of rounds) {
      if (checked === MAX_TRACK) break;
      const at = timeOf(target);
      const earlier = sessions.filter((s) => timeOf(s) < at);
      const used = recentSessions(earlier, discipline, at);
      if (used.length < MIN_SESSIONS) continue;
      const { low, high } = rangeOf(used, discipline, target.mode, Insights.modeGap(earlier, discipline, at));
      const score = Math.round(perArrow(target) * discipline.maxArrows);
      checked += 1;
      if (score >= low && score <= high) inside += 1;
    }
    return checked >= MIN_TRACK ? { checked, inside } : null;
  }

  // ---- Puan nerede kaybediliyor? -------------------------------------------------
  const RINGS = [
    ['9', (p) => p === 9],
    ['8', (p) => p === 8],
    ['7', (p) => p === 7],
    ['low', (p) => p >= 1 && p <= 6],
    ['miss', (p) => p === 0],
  ];

  /** Tam tura oranlanmış kayıp: hangi halkaya kaç ok gitti, kaç puan götürdü? */
  function ringLosses(used, discipline) {
    const hits = used.flatMap((s) => Object.entries(s.hits || {}).map(([arrow, n]) => [points(arrow), n]));
    const arrows = sum(hits.map(([, n]) => n));
    const lost = sum(hits.map(([p, n]) => n * (10 - p)));
    if (!lost) return null;
    const scale = discipline.maxArrows / arrows;
    const rows = RINGS.map(([key, match]) => {
      const mine = hits.filter(([p]) => match(p));
      const away = sum(mine.map(([p, n]) => n * (10 - p)));
      return { key, arrows: sum(mine.map(([, n]) => n)) * scale, lost: away * scale, share: away / lost };
    }).filter((r) => r.lost > 0);
    return { lost: lost * scale, rows, top: rows.reduce((a, b) => (b.lost > a.lost ? b : a)) };
  }

  /** Turun başı, ortası ve sonu: diğer bölümlerden belirgin kötü olan */
  function phaseLoss(used, discipline) {
    const series = Insights.endSeries(used, discipline);
    if (series.length < Insights.MIN_SESSIONS) return { kind: 'waiting', needed: Insights.MIN_SESSIONS - series.length };
    const parts = series.map((ends) => {
      const third = Math.round(ends.length / 3);
      return [ends.slice(0, third), ends.slice(third, -third), ends.slice(-third)];
    });
    const extra = [0, 1, 2].map((i) => Insights.clearMean(parts.map((p) => mean(p.filter((_, k) => k !== i).flat()) - mean(p[i]))) ?? 0);
    const worst = extra.indexOf(Math.max(...extra));
    return extra[worst] >= 0.1 ? { kind: ['start', 'middle', 'end'][worst], extra: extra[worst], sessions: series.length } : { kind: 'even', sessions: series.length };
  }

  /** Kayıp, hedefin bir yarısında oturumdan oturuma sürekli daha mı çok? */
  function sideLoss(used, discipline) {
    const plotted = used.map((s) => (s.plot || []).flatMap((e) => (e.hits || []).filter(Boolean))).filter((hits) => hits.length >= MIN_PLOTTED);
    if (plotted.length < Insights.MIN_SESSIONS) return { kind: 'waiting', needed: Insights.MIN_SESSIONS - plotted.length, minArrows: MIN_PLOTTED };
    const sides = [0, 1].map((axis) => {
      const balance = plotted.map((hits) => {
        const losses = hits.map((h) => [Math.sign(h[axis]), 10 - points(Tuning.scoreAt(h, discipline))]);
        const lost = sum(losses.map(([, l]) => l));
        return lost ? sum(losses.map(([side, l]) => side * l)) / lost : 0;
      });
      const clear = Insights.clearMean(balance) ?? 0;
      return { side: axis === 0 ? (clear < 0 ? 'left' : 'right') : clear < 0 ? 'bottom' : 'top', share: (1 + Math.abs(clear)) / 2 };
    });
    const worst = sides[0].share >= sides[1].share ? sides[0] : sides[1];
    return worst.share >= 0.6 ? { kind: worst.side, share: worst.share, sessions: plotted.length } : { kind: 'even', sessions: plotted.length };
  }

  /**
   * Bir kategorinin yarışma tahmini.
   * @param {{ sessions: object[], discipline: object, now: number }} input
   * @returns {object} yeterli oturum yoksa { sessions, needed, minArrows }; varsa low, high, middle,
   *   used, gap (müsabaka farkı), track (geçmişte tutma) ve losses (rings, phase, side)
   */
  function predict({ sessions, discipline, now }) {
    const used = recentSessions(sessions, discipline, now);
    if (used.length < MIN_SESSIONS) return { sessions: used.length, needed: MIN_SESSIONS, minArrows: MIN_SESSION_ARROWS };
    const gap = Insights.modeGap(sessions, discipline, now);
    return {
      sessions: used.length,
      ...rangeOf(used, discipline, 'competition', gap),
      used: used.slice().reverse(),
      gap,
      track: trackOf(sessions, discipline, now),
      losses: { rings: ringLosses(used, discipline), phase: phaseLoss(used, discipline), side: sideLoss(used, discipline) },
    };
  }

  return { WINDOW_DAYS, predict };
});
