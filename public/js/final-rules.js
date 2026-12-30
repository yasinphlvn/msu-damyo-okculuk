/* ==========================================================================
   Final Gecesi yayınının hesapları: skor, maç seti ve son ok.
   Tarayıcı ve testler aynı dosyayı kullanır. Maçın gerçek kuralları
   lib/matches.js'tedir; burada yalnızca açıklanmış oklar okunur.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FinalRules = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const SETS = 5;
  const WIN = 6; // set puanı
  const points = (arrow) => (arrow === 'X' ? 10 : arrow === 'M' ? 0 : Number(arrow));
  const asList = (entry) => (Array.isArray(entry) ? entry : [entry]);
  const sum = (arrows) => arrows.reduce((acc, a) => acc + points(a), 0);
  const other = (side) => (side === 'a' ? 'b' : 'a');

  /** İki tarafı da belli setler ve tek oklar, atılış sırasıyla */
  const roundsOf = (match) => [
    ...match.sets.map((r, i) => ({ a: asList(r.a), b: asList(r.b), label: `${i + 1}. set`, shootOff: false })),
    ...match.shootOffs.map((r) => ({ a: asList(r.a), b: asList(r.b), label: 'Tek ok', shootOff: true })),
  ];

  /** İlk `count` turdan sonraki skor. Tek ok skoru değiştirmez. */
  function scoreAfter(match, count) {
    const score = { a: 0, b: 0 };
    for (const r of roundsOf(match).slice(0, count)) {
      if (r.shootOff) break;
      const [a, b] = [sum(r.a), sum(r.b)];
      score.a += match.setSystem ? (a > b ? 2 : a === b ? 1 : 0) : a;
      score.b += match.setSystem ? (b > a ? 2 : a === b ? 1 : 0) : b;
    }
    return score;
  }

  /** Sıradaki turda maçı bitirebilecek taraflar; `done` tamamlanan tur sayısıdır. */
  function matchPoint(match, done) {
    if (done >= SETS) return ['a', 'b'];
    const score = scoreAfter(match, done);
    if (match.setSystem) return ['a', 'b'].filter((s) => score[s] + 2 >= WIN);
    return done === SETS - 1 ? ['a', 'b'] : [];
  }

  /**
   * Bir tarafın bütün okları, diğerinin de sonuncusu dışındakiler açıkken son oktan beklenen.
   * @returns {{ goal: 'win'|'level'|'stay', value: string }|null} beklenti yoksa veya artık olanaksızsa null
   */
  function lastArrowNeeds(match, index, side) {
    const round = roundsOf(match)[index];
    const rival = round[other(side)];
    if (round.shootOff) {
      const target = points(rival[0]);
      if (target < 10) return { goal: 'win', value: String(target + 1) };
      if (!match.selfJudged) return { goal: 'level', value: '10' };
      return rival[0] === 'X' ? { goal: 'level', value: 'X' } : { goal: 'win', value: 'X' };
    }
    const score = scoreAfter(match, index);
    const gap = sum(rival) - sum(round[side].slice(0, -1)); // seti eşitleyen ok
    const need = (goal, value) => (value >= 1 && value <= 10 ? { goal, value: String(value) } : null);
    if (match.setSystem) {
      const win = score[side] + 2 >= WIN ? need('win', score[side] + 1 >= WIN ? gap : gap + 1) : null;
      if (win) return win;
      const rivalScore = score[other(side)];
      if (rivalScore + 2 < WIN) return null;
      return need('stay', rivalScore + 1 >= WIN ? gap + 1 : gap);
    }
    if (index !== SETS - 1) return null;
    const total = gap + score[other(side)] - score[side];
    return need('win', total + 1) || need('level', total);
  }

  return { roundsOf, scoreAfter, matchPoint, lastArrowNeeds, sum, other };
});
