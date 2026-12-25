'use strict';

/* ==========================================================================
   Eleme Maçları (World Archery bireysel eleme düzeni)
   - Klasik yay: 3 okluk setler; seti kazanan 2, berabere 1'er set puanı.
     6 set puanına ulaşan kazanır.
   - Makaralı yay: 5 seri x 3 ok, toplam puan.
   - 5 set sonunda eşitlik: birer ok atılır. Puan da eşitse merkeze yakın oku
     hakem (yönetici) belirler; ikisi de ıskaysa yeniden atılır.
   Tablo kendi içinde tamdır: skor kartları arşivlense de maçlar çalışır.
   ========================================================================== */

const crypto = require('crypto');

const SETS = 5;
const ARROWS_PER_SET = 3;
const SET_POINTS_TO_WIN = 6;
const SIDES = ['a', 'b'];
const EMPTY = { empty: true }; // rakip yok (bay)

const other = (side) => (side === 'a' ? 'b' : 'a');
const isPlayer = (entrant) => Boolean(entrant && !entrant.empty);

function matchError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/** 8'li tablo için [1,8,4,5,2,7,3,6]: ilk iki sıra ancak finalde karşılaşır. */
function seedOrder(size) {
  let order = [1];
  while (order.length < size) {
    const sum = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, sum - seed]);
  }
  return order;
}

/**
 * @param {object} deps
 * @param {(arrow: string) => number} deps.points
 * @param {(arrow: any) => string|null} deps.normalizeArrow
 * @param {(arrows: string[]) => string[]} deps.sortArrows
 * @param {Record<string, { bowCode: string, validValues: string[] }>} deps.disciplines
 */
function createMatchEngine({ points, normalizeArrow, sortArrows, disciplines }) {
  const sum = (arrows) => arrows.reduce((acc, a) => acc + points(a), 0);

  function create({ disciplineId, ranked, size, firstTarget, title }) {
    const disc = disciplines[disciplineId];
    if (!disc) throw matchError('Geçerli bir kategori seçin.');
    if (![2, 4, 8, 16, 32].includes(size)) throw matchError('Tablo büyüklüğü 2, 4, 8, 16 veya 32 olmalı.');
    const entrants = ranked.slice(0, size).map((r, i) => ({ athleteId: r.id, name: r.name, seed: i + 1 }));
    if (entrants.length < 2) throw matchError('Eleme için bu kategoride puanı olan en az 2 sporcu gerekli.');
    let tableSize = size;
    while (tableSize / 2 >= entrants.length) tableSize /= 2;

    const matches = [];
    const order = seedOrder(tableSize);
    for (let round = tableSize; round >= 2; round /= 2) {
      for (let slot = 0; slot < round / 2; slot += 1) {
        const first = round === tableSize;
        matches.push(newMatch(`r${round}-${slot + 1}`, round, slot, firstTarget + slot * 2, {
          a: first ? entrants[order[slot * 2] - 1] || EMPTY : null,
          b: first ? entrants[order[slot * 2 + 1] - 1] || EMPTY : null,
        }));
      }
    }
    if (tableSize >= 4) matches.push(newMatch('bronze', 2, 1, firstTarget + 2, { a: null, b: null }));

    const now = new Date().toISOString();
    const bracket = {
      id: crypto.randomUUID(),
      disciplineId,
      title,
      size: tableSize,
      setSystem: disc.bowCode === 'R',
      matches,
      createdAt: now,
      updatedAt: now,
    };
    settle(bracket);
    return bracket;
  }

  function newMatch(id, round, slot, target, sides) {
    return { id, round, slot, targets: [target, target + 1], ...sides, sets: [], shootOffs: [], winner: null, decidedBy: null };
  }

  function findMatch(bracket, matchId) {
    const match = bracket.matches.find((m) => m.id === matchId);
    if (!match) throw matchError('Maç bulunamadı.', 404);
    return match;
  }

  /** Ham oklardan maçın durumunu hesaplar; saklanan tek gerçek bilgi oklardır. */
  function evaluate(bracket, match) {
    const setPoints = { a: 0, b: 0 };
    const total = { a: 0, b: 0 };
    let done = 0;
    for (const set of match.sets) {
      if (!set.a || !set.b) break;
      const s = { a: sum(set.a), b: sum(set.b) };
      total.a += s.a;
      total.b += s.b;
      setPoints.a += s.a > s.b ? 2 : s.a === s.b ? 1 : 0;
      setPoints.b += s.b > s.a ? 2 : s.a === s.b ? 1 : 0;
      done += 1;
      if (bracket.setSystem && Math.max(setPoints.a, setPoints.b) >= SET_POINTS_TO_WIN) break;
    }
    const score = bracket.setSystem ? setPoints : total;
    const result = { score, setPoints, total, setIndex: done, phase: 'set', winner: null };

    const decided = bracket.setSystem ? Math.max(score.a, score.b) >= SET_POINTS_TO_WIN : done === SETS && score.a !== score.b;
    if (decided) return { ...result, phase: 'done', winner: score.a > score.b ? 'a' : 'b' };
    if (done < SETS) return result;

    // Hakemsiz maçta (düello) X, 10'u geçer; tam eşitlikte yeniden atılır
    const value = (arrow) => points(arrow) + (bracket.selfJudged && arrow === 'X' ? 0.5 : 0);
    for (let i = 0; i < match.shootOffs.length; i += 1) {
      const so = match.shootOffs[i];
      if (!so.a || !so.b) return { ...result, phase: 'shootoff', setIndex: i };
      if (value(so.a) !== value(so.b)) return { ...result, phase: 'done', winner: value(so.a) > value(so.b) ? 'a' : 'b' };
      if (points(so.a) > 0 && !bracket.selfJudged) return { ...result, phase: 'judge', setIndex: i };
    }
    return { ...result, phase: 'shootoff', setIndex: match.shootOffs.length };
  }

  /** Kazananları bir üst tura, yarı final kaybedenlerini üçüncülük maçına taşır. */
  function settle(bracket) {
    for (const match of bracket.matches) {
      if (match.a && match.b) {
        const players = SIDES.filter((s) => isPlayer(match[s]));
        if (players.length < 2) {
          match.winner = players[0] || null;
          match.decidedBy = 'bye';
        } else if (!['judge', 'forfeit'].includes(match.decidedBy)) {
          match.winner = evaluate(bracket, match).winner;
          match.decidedBy = match.winner ? 'score' : null;
        }
      } else {
        match.winner = null;
        match.decidedBy = null;
      }
      if (match.round === 2) continue;
      const side = match.slot % 2 === 0 ? 'a' : 'b';
      const resolved = Boolean(match.winner) || match.decidedBy === 'bye';
      const next = bracket.matches.find((m) => m.id === `r${match.round / 2}-${Math.floor(match.slot / 2) + 1}`);
      next[side] = resolved ? (match.winner ? match[match.winner] : EMPTY) : null;
      if (match.round === 4) {
        const bronze = bracket.matches.find((m) => m.id === 'bronze');
        bronze[side] = resolved && match.winner ? match[other(match.winner)] : resolved ? EMPTY : null;
      }
    }
    bracket.updatedAt = new Date().toISOString();
  }

  function laterStarted(bracket, match) {
    if (match.round === 2) return false;
    const next = bracket.matches.filter(
      (m) => m.id === `r${match.round / 2}-${Math.floor(match.slot / 2) + 1}` || (match.round === 4 && m.id === 'bronze')
    );
    return next.some((m) => m.sets.length > 0 || m.decidedBy === 'judge');
  }

  function assertPlayable(match) {
    if (!isPlayer(match.a) || !isPlayer(match.b)) throw matchError('Bu maçın iki tarafı da henüz belli değil.');
  }

  function cleanArrows(bracket, raw, count) {
    const valid = disciplines[bracket.disciplineId].validValues;
    const arrows = (Array.isArray(raw) ? raw : []).map(normalizeArrow);
    if (arrows.length !== count || arrows.some((a) => !a || !valid.includes(a))) {
      throw matchError(count === 1 ? 'Tek okun puanını girin.' : `Her sette ${count} geçerli ok girilmelidir.`);
    }
    return sortArrows(arrows);
  }

  /** Sıradaki seti (veya tek oku) yazar. Yanıtı kaybolan aynı istek ikinci kez geldiğinde zararsızdır. */
  function submit(bracket, matchId, side, { shootOff, setIndex, arrows }) {
    const match = findMatch(bracket, matchId);
    assertPlayable(match);
    const list = shootOff ? match.shootOffs : match.sets;
    const values = cleanArrows(bracket, arrows, shootOff ? 1 : ARROWS_PER_SET);
    const entry = shootOff ? values[0] : values;
    const existing = Number.isInteger(setIndex) ? list[setIndex]?.[side] : null;
    if (existing) {
      if (String(existing) === String(entry)) return;
      throw matchError('Bu set zaten kaydedildi. Düzeltme için yöneticiye başvurun.');
    }
    const status = evaluate(bracket, match);
    if (match.winner) throw matchError('Bu maç sonuçlandı.');
    if (status.phase !== (shootOff ? 'shootoff' : 'set') || status.setIndex !== setIndex) {
      throw matchError('Sıradaki set değişti. Ekran yenilendi, lütfen tekrar girin.');
    }
    if (!list[setIndex]) list[setIndex] = { a: null, b: null };
    list[setIndex][side] = entry;
    settle(bracket);
  }

  /** Yönetici düzeltmesi: maçın bütün oklarını yeniden yazar. */
  function correct(bracket, matchId, { sets, shootOffs }) {
    const match = findMatch(bracket, matchId);
    assertPlayable(match);
    if (laterStarted(bracket, match)) throw matchError('Sonraki turun puanları girildiği için bu maç artık değiştirilemez.');
    const clean = (rows, max, count) =>
      (Array.isArray(rows) ? rows : []).slice(0, max).map((row) => {
        const out = {};
        for (const side of SIDES) {
          const raw = count === 1 ? [row?.[side]] : row?.[side];
          const blank = !raw || raw.length === 0 || (count === 1 && !raw[0]);
          const values = blank ? null : cleanArrows(bracket, raw, count);
          out[side] = values && count === 1 ? values[0] : values;
        }
        return out;
      });
    const next = { ...match, sets: clean(sets, SETS, ARROWS_PER_SET), shootOffs: clean(shootOffs, 20, 1) };
    for (const rows of [next.sets, next.shootOffs]) {
      while (rows.length && !rows[rows.length - 1].a && !rows[rows.length - 1].b) rows.pop();
      if (rows.slice(0, -1).some((r) => !r.a || !r.b)) throw matchError('Arada boş set bırakılamaz.');
    }
    const status = evaluate(bracket, { ...next, shootOffs: [] });
    if (status.phase === 'done') {
      next.sets = next.sets.slice(0, status.setIndex); // maç bittikten sonraki setler geçersiz
      next.shootOffs = [];
    } else if (status.phase === 'set' && next.shootOffs.length) {
      throw matchError('Tek ok atışı ancak 5 set sonunda eşitlikte girilir.');
    }
    Object.assign(match, { sets: next.sets, shootOffs: next.shootOffs, winner: null, decidedBy: null });
    settle(bracket);
  }

  /** Merkeze yakın ok veya hükmen galibiyet kararı. */
  function decide(bracket, matchId, side) {
    const match = findMatch(bracket, matchId);
    assertPlayable(match);
    if (!SIDES.includes(side)) throw matchError('Kazanan tarafı seçin.');
    if (match.winner && match.decidedBy === 'score') throw matchError('Bu maç puanla sonuçlandı.');
    if (laterStarted(bracket, match)) throw matchError('Sonraki turun puanları girildiği için bu maç artık değiştirilemez.');
    match.winner = side;
    match.decidedBy = 'judge';
    settle(bracket);
  }

  /** Çekilen taraf kaybeder. */
  function forfeit(bracket, matchId, side) {
    const match = findMatch(bracket, matchId);
    assertPlayable(match);
    if (match.winner) throw matchError('Bu maç sonuçlandı.');
    match.winner = other(side);
    match.decidedBy = 'forfeit';
    settle(bracket);
  }

  function view(bracket) {
    return { ...bracket, matches: bracket.matches.map((m) => ({ ...m, status: evaluate(bracket, m) })) };
  }

  return { create, submit, correct, decide, forfeit, findMatch, view };
}

/** Yedekten birleştirme: her tablo için son güncellenen kopya kalır. */
function mergeBrackets(local, incoming) {
  const merged = { ...(local || {}) };
  for (const b of Object.values(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!b?.id || !Array.isArray(b.matches)) continue;
    const mine = merged[b.id];
    if (!mine || new Date(b.updatedAt) > new Date(mine.updatedAt)) merged[b.id] = b;
  }
  return merged;
}

module.exports = { createMatchEngine, mergeBrackets, seedOrder };
