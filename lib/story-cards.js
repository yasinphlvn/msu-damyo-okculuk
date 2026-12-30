'use strict';

/* ==========================================================================
   Paylaşım kartları ve okçu unvanları: hikâyedeki her başarı ayrı bir karttır.
   - Unvan yalnızca sporcunun kendi kayıtlarından çıkar ve gerekçesiyle gelir.
   - Elmas çerçeve yalnızca rekor kırana ve kemeri hâlâ elinde tutana verilir.
   - Rakibin adı karta girmez. Metinleri public/js/story-cards.js yazar.
   ========================================================================== */

const Pressure = require('../public/js/pressure-rules');

const YELLOW = ['X', '10', '9'];
const sum = (list) => list.reduce((a, b) => a + b, 0);
const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
const round2 = (n) => Number(n.toFixed(2));

const MIN_TITLE_ARROWS = 60;
const MIN_ENDS = 20;
const NEAR_PER_ARROW = 2 / 3; // 3 okluk seride ±2, 6 okluk seride ±4 puan
const FINISH_GAIN = 0.3;

/** Serilerin kaçı sporcunun kendi ortalamasına yakın */
function steadiness(sessions, arrowsPerEnd) {
  const totals = sessions.flatMap((s) => s.endTotals || []);
  if (totals.length < MIN_ENDS) return null;
  const mean = sum(totals) / totals.length;
  return { near: percent(totals.filter((t) => Math.abs(t - mean) <= NEAR_PER_ARROW * arrowsPerEnd).length, totals.length), average: mean / arrowsPerEnd };
}

/** Tamamlanan turların son çeyreğindeki ok ortalaması, öncesinden ne kadar yüksek */
function finishGain(sessions, { arrowsPerEnd, maxArrows }) {
  const rounds = sessions.filter((s) => s.arrowsShot === maxArrows && (s.endTotals || []).length === maxArrows / arrowsPerEnd);
  if (rounds.length < 2) return null;
  const parts = rounds.map(({ endTotals }) => {
    const cut = endTotals.length - endTotals.length / 4;
    const mean = (list) => sum(list) / list.length / arrowsPerEnd;
    return mean(endTotals.slice(cut)) - mean(endTotals.slice(0, cut));
  });
  return round2(sum(parts) / parts.length);
}

/**
 * Kazanılan unvanlar, en ayırt edici olan önce.
 * @param {{ story: object, sessions: object[], moments: object[], disciplineId: string, discipline: object }} input
 * @returns {{ id: string, values: number[] }[]}
 */
function titlesOf({ story, sessions, moments, disciplineId, discipline }) {
  const { totals, duels, trend } = story;
  const main = sessions.filter((s) => s.disciplineId === disciplineId);
  const { compared } = Pressure.analyze(moments, disciplineId);
  const last = moments.filter((m) => m.kind === 'last');
  const lastWins = last.filter((m) => m.won).length;
  const steady = steadiness(main, discipline.arrowsPerEnd);
  const finish = finishGain(main, discipline);
  const enough = totals.arrows >= MIN_TITLE_ARROWS;
  const duelCount = duels ? duels.wins + duels.losses : 0;
  const rules = [
    ['ice', compared.kind === 'better', [compared.actual, compared.expected]],
    ['last', last.length >= 10 && percent(lastWins, last.length) >= 70, [last.length, lastWins]],
    ['hunter', duelCount && duels.wins >= 5 && duels.wins / duelCount >= 0.6, [duelCount, duels?.wins]],
    ['riser', trend && trend.gain >= 0.3, [trend?.before, trend?.after]],
    ['finisher', finish !== null && finish >= FINISH_GAIN, [finish]],
    ['golden', enough && totals.yellowPercent >= 80, [totals.yellowPercent]],
    ['steady', steady && steady.near >= 80 && steady.average >= 7, [steady?.near]],
    ['tireless', totals.days >= 20 || totals.arrows >= 1000, [totals.days, totals.arrows]],
  ];
  return rules.filter(([, earned]) => earned).map(([id, , values]) => ({ id, values }));
}

const recordCard = ({ round, previous, scope }) => ({ kind: 'record', tier: 'diamond', scope, score: round.score, maxScore: round.maxScore, previous, gain: round.score - previous, disciplineId: round.disciplineId });

/** @returns {object[]} hikâyenin kartları, en etkileyicisi önce */
function cardsOf(story) {
  const { rounds, belts, awards, duels, trend, titles, totals } = story;
  const cards = [];
  // En çok atılan kategori ilk tur olmayabilir: gerçekten rekor kırılan ilk kategori seçilir
  const best = rounds.find((r) => r.previousBest !== null && r.score > r.previousBest);
  if (best) cards.push(recordCard({ round: best, previous: best.previousBest, scope: 'season' }));
  for (const b of belts) cards.push({ kind: 'belt', tier: b.holds ? 'diamond' : 'gold', disciplineId: b.disciplineId, holds: b.holds, defences: b.defences, won: b.won });
  if (titles[0]) cards.push({ kind: 'title', tier: 'gold', ...titles[0] });
  if (awards.length) cards.push({ kind: 'award', tier: 'gold', count: sum(awards.map((a) => a.count)), awards });
  if (trend && trend.gain > 0) cards.push({ kind: 'trend', tier: trend.gain >= 0.5 ? 'gold' : 'silver', ...trend });
  if (duels && duels.wins) {
    const isStrong = duels.wins >= 5 && duels.wins / (duels.wins + duels.losses) >= 0.6;
    cards.push({ kind: 'duels', tier: isStrong ? 'gold' : 'silver', wins: duels.wins, losses: duels.losses });
  }
  cards.push({ kind: 'arrows', tier: totals.arrows >= 1000 ? 'gold' : 'silver', arrows: totals.arrows, days: totals.days });
  return cards;
}

module.exports = { titlesOf, cardsOf, recordCard, YELLOW, percent };
