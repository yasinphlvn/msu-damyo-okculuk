'use strict';

/* ==========================================================================
   Saatin maçları: düello ve eleme maçını saatin tek kart biçimine çevirir.
   Puan, telefonla aynı maç kurallarından geçer. Tamamlanmamış sette rakibin
   okları saate gönderilmez, yalnızca kendi sırası ve skor gider.
   ========================================================================== */

const SIDES = ['a', 'b'];
const DUEL_ID = /^duel:([0-9a-f-]{36})$/;
const MATCH_ID = /^match:([0-9a-f-]{36}):(r\d{1,2}-\d{1,2}|bronze)$/;
const ROUND = /^(set|shootoff):(\d{1,2})$/;

const other = (side) => (side === 'a' ? 'b' : 'a');
const isPlayer = (entrant) => Boolean(entrant && !entrant.empty);
const sideOf = (match, athleteId) => SIDES.find((s) => match[s]?.athleteId === athleteId);

function roundName(match) {
  if (match.id === 'bronze') return 'Üçüncülük';
  return { 2: 'Final', 4: 'Yarı Final', 8: 'Çeyrek Final' }[match.round] || `Son ${match.round}`;
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./matches').createMatchEngine>} deps.engine
 * @param {() => Record<string, object>} deps.getDuels
 * @param {() => Record<string, object>} deps.getBrackets
 * @param {(athlete: object, duelId: string, entry: object) => void} deps.submitDuel
 * @param {(bracket: object, matchId: string, side: string, entry: object) => void} deps.submitMatch
 */
function createWatchMatches({ engine, getDuels, getBrackets, submitDuel, submitMatch }) {
  const own = (records, id) => (Object.prototype.hasOwnProperty.call(records, id) ? records[id] : null);

  /** Sporcunun iki tarafı da belli maçları; önce düellolar, her grupta yeniden eskiye. */
  function matchesOf(athleteId) {
    const collect = (records, kind) =>
      Object.values(records)
        .filter((record) => record.matches.some((m) => sideOf(m, athleteId)))
        .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt))
        .flatMap((record) =>
          engine
            .view(record)
            .matches.filter((m) => sideOf(m, athleteId) && isPlayer(m.a) && isPlayer(m.b))
            .map((match) => ({ kind, record, match, side: sideOf(match, athleteId) }))
        );
    return [...collect(getDuels(), 'duel'), ...collect(getBrackets(), 'match')];
  }

  const idOf = ({ kind, record, match }) => (kind === 'duel' ? `duel:${record.id}` : `match:${record.id}:${match.id}`);
  const scoreOf = ({ match, side }) => ({ me: match.status.score[side], opponent: match.status.score[other(side)] });

  function cardOf(entry) {
    const { kind, match, side } = entry;
    const { phase, setIndex } = match.status;
    const shootOff = phase === 'shootoff';
    const sent = Boolean((shootOff ? match.shootOffs : match.sets)[setIndex]?.[side]);
    return {
      id: idOf(entry),
      kind,
      title: kind === 'duel' ? 'Düello' : roundName(match),
      round: `${shootOff ? 'shootoff' : 'set'}:${setIndex}`,
      roundLabel: shootOff ? 'Tek ok' : `${setIndex + 1}. set`,
      arrowsPerEnd: shootOff ? 1 : 3,
      status: phase === 'judge' ? 'judge' : sent ? 'waiting' : 'shoot',
      opponent: match[other(side)].name,
      target: kind === 'duel' ? null : match.targets[side === 'a' ? 0 : 1],
      score: scoreOf(entry),
    };
  }

  function resultOf(entry) {
    return {
      id: idOf(entry),
      won: entry.match.winner === entry.side,
      forfeit: entry.match.decidedBy === 'forfeit',
      opponent: entry.match[other(entry.side)].name,
      score: scoreOf(entry),
    };
  }

  /** @returns {{ card: object|null, updatedAt: string|null, finished: object[] }} Süren maç ve biten maçların sonuçları */
  function view(athleteId) {
    const all = matchesOf(athleteId);
    const live = all.find((entry) => !entry.match.winner);
    return {
      card: live ? cardOf(live) : null,
      updatedAt: live ? live.record.updatedAt : null,
      finished: all.filter((entry) => entry.match.winner).map(resultOf),
    };
  }

  /**
   * Maça saatten puan yazar.
   * @param {(athleteId: string) => object|null} ownAthlete Saatin sahibine ait kart, değilse null
   * @returns {object|null} Kart kimliği maç değilse veya maç sahibin değilse null
   */
  function submit(cardId, round, arrows, ownAthlete) {
    const [, roundKind, index] = ROUND.exec(round) || [];
    const duelId = DUEL_ID.exec(cardId)?.[1];
    const [, bracketId, matchId] = MATCH_ID.exec(cardId) || [];
    const record = duelId ? own(getDuels(), duelId) : bracketId ? own(getBrackets(), bracketId) : null;
    const match = record && (duelId ? record.matches[0] : record.matches.find((m) => m.id === matchId));
    const side = match && SIDES.find((s) => match[s]?.athleteId && ownAthlete(match[s].athleteId));
    if (!side || !roundKind) return null;

    const athlete = ownAthlete(match[side].athleteId);
    const entry = { shootOff: roundKind === 'shootoff', setIndex: Number(index), arrows };
    if (duelId) submitDuel(athlete, duelId, entry);
    else submitMatch(record, matchId, side, entry);
    const saved = (entry.shootOff ? match.shootOffs : match.sets)[entry.setIndex][side];
    return {
      athleteId: athlete.id,
      kind: duelId ? 'duel' : 'match',
      disciplineId: record.disciplineId,
      createdAt: record.createdAt,
      round: `${roundKind}:${entry.setIndex}`,
      arrows: Array.isArray(saved) ? saved : [saved],
    };
  }

  return { view, submit, isMatchId: (id) => DUEL_ID.test(id) || MATCH_ID.test(id) };
}

module.exports = { createWatchMatches };
