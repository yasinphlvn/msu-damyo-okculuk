'use strict';

/* ==========================================================================
   Süre ekranındaki canlı sıralama
   - Müsabaka: kartın resmî toplamı, sıralama ekranındakiyle aynı.
   - Antrenman: yalnızca bu antrenmanın serileri. Sporcu menüden yeni antrenman
     başlatınca, antrenör ortak antrenmanı 1. seriden başlatınca veya uzun bir
     aradan sonra tablo sıfırdan sayar. Kartlardan hiçbir seri silinmez.
   - Ortak süre sürerken yalnızca o atışa girenler, yoksa atıştaki herkes.
   ========================================================================== */

const QUIET_MS = 3 * 60 * 60 * 1000; // bundan uzun aradan sonrası yeni antrenmandır
const LEFT_MS = 2 * 60 * 60 * 1000; // bağlantısı kopan sporcu son serisinden sonra bu kadar listede kalır

const timeOf = (iso) => new Date(iso || 0).getTime() || 0;

/** Kartın bu antrenmana ait serileri */
function sessionEnds(athlete, since) {
  const ends = athlete.ends.filter((end) => timeOf(end.recordedAt) >= since);
  for (let i = ends.length - 1; i > 0; i -= 1) {
    if (timeOf(ends[i].recordedAt) - timeOf(ends[i - 1].recordedAt) > QUIET_MS) return ends.slice(i);
  }
  return ends;
}

/**
 * @param {object} deps
 * @param {Record<string, object>} deps.disciplines
 * @param {string[]} deps.order kategori sırası
 * @param {() => object[]} deps.getAthletes
 * @param {(athleteId: string) => boolean} deps.isOnline
 * @param {(mode: string, disciplineId: string) => object[]} deps.rankedList resmî sıralama satırları
 * @param {(athlete: object) => object} deps.recompute serilerden toplamları hesaplar
 * @param {(a: object, b: object) => number} deps.compare
 * @param {(a: object, b: object) => boolean} deps.isTie
 * @param {(venue: string) => number} deps.practiceSince ortak antrenmanın 1. serisinin başladığı an
 * @param {() => { kind: string, venue: string }|null} deps.getActiveRange süren ortak sayaç
 */
function createRangeBoard(deps) {
  const venueOf = (disciplineId) => (disciplineId.endsWith('_outdoor') ? 'outdoor' : 'indoor');

  function trainingEnds(athlete, now = Date.now()) {
    const since = Math.max(athlete.trainingSince || 0, deps.practiceSince(venueOf(athlete.disciplineId)));
    const ends = sessionEnds(athlete, since);
    return ends.length && now - timeOf(ends.at(-1).recordedAt) > QUIET_MS ? [] : ends;
  }

  function isShooting(athlete, ends, now) {
    return deps.isOnline(athlete.id) || (ends.length > 0 && now - timeOf(ends.at(-1).recordedAt) < LEFT_MS);
  }

  /** Ortak antrenmanda puanı beklenenler */
  const practiceScorers = (venue) =>
    deps
      .getAthletes()
      .filter((a) => a.mode === 'training' && venueOf(a.disciplineId) === venue)
      .filter((a) => isShooting(a, trainingEnds(a), Date.now()));

  const row = (r, ends) => ({
    id: r.id,
    name: r.name,
    photo: r.photo,
    rank: r.rank,
    penalty: r.penalty,
    totalScore: r.totalScore,
    arrowsShot: r.arrowsShot,
    lastEnd: ends.at(-1)?.arrows || null,
  });

  function competitionRows(disciplineId, now, isFocused) {
    const cards = new Map(deps.getAthletes().map((a) => [a.id, a]));
    return deps
      .rankedList('competition', disciplineId)
      .filter(({ id }) => {
        const { ends } = cards.get(id);
        return isFocused ? ends.length > 0 || deps.isOnline(id) : isShooting(cards.get(id), ends, now);
      })
      .map((r) => row(r, cards.get(r.id).ends));
  }

  function trainingRows(disciplineId, now) {
    const cards = new Map(deps.getAthletes().map((a) => [a.id, a]));
    const list = deps
      .rankedList('training', disciplineId)
      .map((r) => ({ r, card: cards.get(r.id), ends: trainingEnds(cards.get(r.id), now) }))
      .filter(({ card, ends }) => isShooting(card, ends, now))
      .map(({ r, card, ends }) => {
        const session = deps.recompute({ ...card, ends });
        // Cezayı önce eski serilerin puanı karşılar
        const owed = Math.max(0, (r.penalty?.deducted || 0) - (card.totalScore - session.totalScore));
        return { ...r, ...session, held: r.rank === null, totalScore: r.rank === null ? r.totalScore : Math.max(0, session.totalScore - owed) };
      })
      .sort((a, b) => a.held - b.held || deps.compare(a, b));
    let rank = 0;
    return list.map((r, i) => {
      if (!i || !deps.isTie(list[i - 1], r)) rank = i + 1;
      return row({ ...r, rank: r.held ? null : rank }, r.ends);
    });
  }

  /** @returns {Array<{ id: string, mode: string, bow: string, venue: string, rows: object[] }>} boş kategoriler gelmez */
  function view() {
    const now = Date.now();
    const range = deps.getActiveRange();
    if (range && !['qualification', 'practice'].includes(range.kind)) return []; // eleme maçında tablo yok
    const modes = !range ? ['competition', 'training'] : range.kind === 'practice' ? ['training'] : ['competition'];
    const tables = [];
    for (const mode of modes) {
      for (const id of deps.order) {
        if (range && venueOf(id) !== range.venue) continue;
        const rows = mode === 'training' ? trainingRows(id, now) : competitionRows(id, now, Boolean(range));
        if (rows.length) tables.push({ id: `${mode}/${id}`, mode, bow: deps.disciplines[id].bowType, venue: deps.disciplines[id].venue, rows });
      }
    }
    return tables;
  }

  return { view, practiceScorers, trainingEnds };
}

module.exports = { createRangeBoard };
