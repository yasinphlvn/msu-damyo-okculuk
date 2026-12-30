'use strict';

/* ==========================================================================
   Final Gecesi: süren düello ve eleme maçlarının projeksiyon yayını
   - Yayını yalnızca antrenör veya yönetici girişi olan ekran alır.
   - Sporcular perdeyi görebildiği için tamamlanmamış setin okları gönderilmez,
     yalnızca kimin oklarını kilitlediği söylenir.
   - Canlı nabız sağlık verisidir: ayrı bir açık izin ister, hiçbir yere
     yazılmaz, bellekte birkaç saniye durur ve yalnızca yayın ekranı açıkken
     saatten istenir.
   ========================================================================== */

const { photoUrl } = require('./profile-photos');

const ROOM = 'final-night';
const PULSE_TTL_MS = 15 * 1000;
const FINISHED_SHOWN_MS = 10 * 60 * 1000;
const BPM_MIN = 30;
const BPM_MAX = 230;
const SIDES = ['a', 'b'];

const isPlayer = (entrant) => Boolean(entrant && !entrant.empty);

/**
 * @param {object} deps
 * @param {object} deps.io kulübün canlı bağlantı alanı
 * @param {ReturnType<import('./matches').createMatchEngine>} deps.engine
 * @param {() => Record<string, object>} deps.getDuels
 * @param {() => Record<string, object>} deps.getBrackets
 * @param {(id: string) => object|undefined} deps.getAthlete
 * @param {(id: string) => object|null} deps.getProfile
 * @param {Record<string, object>} deps.disciplines
 * @param {(first: object, second: object, disciplineId: string) => string|null} deps.stakeOf
 * @param {(profileId: string, disciplineId: string) => boolean} deps.holdsBelt
 * @param {() => void} deps.onAudience Yayın ekranı açıldı veya kapandı; saat nabız göndermeye başlar veya bırakır
 */
function createFinalNight({ io, engine, getDuels, getBrackets, getAthlete, getProfile, disciplines, stakeOf, holdsBelt, onAudience }) {
  const pulses = new Map(); // profileId -> { id, side, bpm, at }

  const isWatched = () => Boolean(io.adapter.rooms.get(ROOM)?.size);
  const allowsPulse = (profile) => Boolean(profile?.watch?.livePulseConsentAt);

  /** Kayıtlı sporcuda bu kategorideki bütün kartları, misafirde yalnızca açık kartı */
  function statsOf(athlete, profile, disciplineId) {
    const cards = profile
      ? Object.values(profile.sessions || {}).filter((s) => s.disciplineId === disciplineId)
      : [athlete].filter((a) => a?.disciplineId === disciplineId);
    const arrows = cards.reduce((acc, s) => acc + (s.arrowsShot || 0), 0);
    if (!arrows) return null;
    return {
      arrows,
      average: Number((cards.reduce((acc, s) => acc + (s.totalScore || 0), 0) / arrows).toFixed(2)),
      bestEnd: Math.max(...cards.map((s) => s.bestEndScore || 0)),
    };
  }

  function sideView(entrant, disciplineId) {
    const athlete = getAthlete(entrant.athleteId);
    const profile = athlete?.profileId ? getProfile(athlete.profileId) : null;
    return {
      name: entrant.name,
      rankTitle: athlete?.rankTitle || '',
      photo: photoUrl(profile),
      belt: Boolean(profile && holdsBelt(profile.id, disciplineId)),
      stats: statsOf(athlete, profile, disciplineId),
    };
  }

  function matchView(kind, record, match) {
    const { phase, setIndex } = match.status;
    const open = (phase === 'shootoff' ? match.shootOffs : match.sets)[setIndex];
    const done = (rows) => rows.filter((r) => r.a && r.b).map(({ a, b }) => ({ a, b }));
    const id = kind === 'duel' ? `duel:${record.id}` : `match:${record.id}:${match.id}`;
    const players = SIDES.map((s) => getAthlete(match[s].athleteId));
    return {
      id,
      kind,
      matchId: match.id,
      round: match.round,
      discipline: disciplines[record.disciplineId].name,
      setSystem: record.setSystem,
      selfJudged: Boolean(record.selfJudged),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      sides: Object.fromEntries(SIDES.map((s) => [s, sideView(match[s], record.disciplineId)])),
      sets: done(match.sets),
      shootOffs: done(match.shootOffs),
      phase,
      locked: Object.fromEntries(SIDES.map((s) => [s, !match.winner && phase !== 'judge' && Boolean(open?.[s])])),
      winner: match.winner,
      decidedBy: match.decidedBy,
      stake: kind === 'duel' && !match.winner ? stakeOf(...players, record.disciplineId) : null,
      belt: (match.winner && record.belt) || null,
    };
  }

  /** Süren maçlar ve az önce bitenler; en son hareket eden önce */
  function matches() {
    const collect = (records, kind) =>
      Object.values(records).flatMap((record) =>
        engine
          .view(record)
          .matches.filter((m) => isPlayer(m.a) && isPlayer(m.b))
          .filter((m) => !m.winner || Date.now() - new Date(record.updatedAt).getTime() < FINISHED_SHOWN_MS)
          .map((m) => matchView(kind, record, m))
      );
    return [...collect(getDuels(), 'duel'), ...collect(getBrackets(), 'match')].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
  }

  function livePulses() {
    for (const [profileId, p] of pulses) if (Date.now() - p.at >= PULSE_TTL_MS || !allowsPulse(getProfile(profileId))) pulses.delete(profileId);
    return [...pulses.values()].map(({ id, side, bpm, at }) => ({ id, side, bpm, leftMs: PULSE_TTL_MS - (Date.now() - at) }));
  }

  const sendPulses = () => io.to(ROOM).emit('final:pulse', livePulses());

  function changed() {
    if (isWatched()) io.to(ROOM).emit('final:update', matches());
  }

  function watch(socket) {
    const before = isWatched();
    socket.join(ROOM);
    socket.data.finalNight = true;
    socket.emit('final:update', matches());
    socket.emit('final:pulse', livePulses());
    if (!before) onAudience();
  }

  /** Düğmeyle veya bağlantı koparak kapanan ekran */
  function unwatch(socket) {
    if (!socket.data.finalNight) return;
    socket.data.finalNight = false;
    socket.leave(ROOM);
    if (isWatched()) return;
    pulses.clear();
    onAudience();
  }

  /** Saatten gelen anlık nabız. İzin yoksa, yayın kapalıysa veya maç sporcunun değilse yok sayılır. */
  function pulse(profile, cardId, bpm) {
    if (!allowsPulse(profile) || !isWatched()) return false;
    if (!Number.isInteger(bpm) || bpm < BPM_MIN || bpm > BPM_MAX) return false;
    const [kind, recordId, matchId = 'r2-1'] = String(cardId).split(':');
    const records = kind === 'duel' ? getDuels() : kind === 'match' ? getBrackets() : {};
    const record = Object.prototype.hasOwnProperty.call(records, recordId) ? records[recordId] : null;
    const match = record?.matches.find((m) => m.id === matchId);
    if (!match || match.winner) return false;
    const side = SIDES.find((s) => match[s]?.athleteId && getAthlete(match[s].athleteId)?.profileId === profile.id);
    if (!side) return false;
    pulses.set(profile.id, { id: String(cardId), side, bpm, at: Date.now() });
    sendPulses();
    return true;
  }

  /** İzin geri alındı veya saat kaldırıldı: nabız perdeden hemen silinir. */
  function dropPulse(profileId) {
    if (pulses.delete(profileId)) sendPulses();
  }

  return { watch, unwatch, isWatched, changed, pulse, dropPulse, allowsPulse };
}

module.exports = { createFinalNight };
