'use strict';

/* ==========================================================================
   Altın Kemer ve Haftanın Okçusu
   - Dört kategori (klasik/makaralı, salon/açık hava) ayrı yarışır; her
     birinin kendi kemeri ve kendi haftalık birincileri vardır.
   - Kemer: boşsa iki kayıtlı sporcunun oynadığı ilk düelloyu kazanan alır.
     Sahibini düelloda yenen (sahibi çekilse de) kemeri devralır.
   - Hafta pazar 20.00'de kapanır (Türkiye saati). Sonuç o anda dondurulur;
     sonradan düzeltilen puan açıklanmış sonucu değiştirmez.
   - Yalnızca kayıtlı profiller yarışır: misafir kartı 24 saat sonra silinir.
   - Kulübe katılmadan önceki bireysel atışlar (session.solo) yarışmaya girmez.
   Sonuçlar ortalamaya bakar; çok ok atmak tek başına öne geçirmez.
   ========================================================================== */

const { weekStart } = require('./progress');
const { photoUrl } = require('./profile-photos');
const { profileRef } = require('./safety');

const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const CLOSE_EARLY_MS = 4 * HOUR_MS; // pazar 24.00 yerine 20.00
const BASELINE_WEEKS = 4;
const MIN_ARROWS = 30; // gelişim için hem bu hafta hem önceki dönemde gereken ok
const MAX_WINS_PER_RIVAL = 3;
const TOP = 3;
// Sezon Hikâyesi biten sezonu da gösterebilsin diye bir yıldan uzun (lib/season-story.js)
const KEEP_DUELS_MS = 400 * 24 * HOUR_MS;
const KEEP_AWARDS = 56;
const KEEP_HOLDERS = 20;
const KINDS = ['bestEnd', 'improved', 'duels'];

const honorWeek = (ms) => weekStart(ms + CLOSE_EARLY_MS) - CLOSE_EARLY_MS;
const timeOf = (iso) => new Date(iso || 0).getTime() || 0;
const ratio = (a, b) => (b ? a / b : 0);

/** Serinin gücü: ok başına puan, sonra uzun seri, sonra X oranı */
const compareEnds = (a, b) => ratio(b.total, b.arrows) - ratio(a.total, a.arrows) || b.arrows - a.arrows || ratio(b.xs, b.arrows) - ratio(a.xs, a.arrows);

/** Oturumun haftalara dağılımı; bir kart günlerce açık kalabilir. */
function weeksOf(ends) {
  const weeks = {};
  for (const end of ends || []) {
    const key = honorWeek(timeOf(end.recordedAt));
    const arrows = (end.arrows || []).length;
    const week = (weeks[key] = weeks[key] || { arrows: 0, score: 0, best: null });
    const candidate = { total: end.endTotal, arrows, xs: end.xs || 0 };
    week.arrows += arrows;
    week.score += end.endTotal;
    if (!week.best || compareEnds(candidate, week.best) < 0) week.best = candidate;
  }
  return weeks;
}

/** Bu özellikten önceki oturumlarda haftalık ayrım yoktur; tamamı son atış haftasına yazılır. */
const weeksIn = (s, disciplines) =>
  s.weeks || {
    [honorWeek(timeOf(s.updatedAt))]: {
      arrows: s.arrowsShot,
      score: s.totalScore,
      best: { total: s.bestEndScore, arrows: disciplines[s.disciplineId].arrowsPerEnd, xs: 0 },
    },
  };

const emptyHonors = () => ({ belts: {}, duels: {}, awards: {} });

/**
 * Eski kayıtlar yalnızca yayı (R, C) tutuyordu; salon ve açık hava birlikte yarışıyordu.
 * Her kaydı bir kategoriye taşır: kemer sahibinde, açıklanan birinciler listede kalır.
 * Sırasıyla düellonun kendisine, sporcunun o ana en yakın oturumuna bakılır; ikisi de yoksa salondur.
 * @param {{ honors?: object, duels?: object, profiles?: object }} backup  aynı yedeğin kayıtları
 */
function upgradeHonors(backup, disciplines) {
  const { honors, duels, profiles } = backup || {};
  if (!honors || typeof honors !== 'object') return emptyHonors();
  const idsOf = (bow) => Object.keys(disciplines).filter((id) => disciplines[id].bowCode === bow);
  const isOld = (key) => idsOf(key).length > 0;

  function nearest(bow, profileIds, at) {
    const sessions = profileIds
      .flatMap((id) => Object.values(profiles?.[id]?.sessions || {}))
      .filter((s) => disciplines[s.disciplineId]?.bowCode === bow);
    const gap = (s) => Math.abs(timeOf(s.updatedAt) - at);
    return sessions.sort((a, b) => gap(a) - gap(b))[0]?.disciplineId || idsOf(bow)[0];
  }

  const upgraded = { belts: {}, duels: {}, awards: {} };
  for (const [id, { bow, ...d }] of Object.entries(honors.duels || {})) {
    upgraded.duels[id] = bow ? { ...d, disciplineId: duels?.[id]?.disciplineId || nearest(bow, [d.winner, d.loser], timeOf(d.at)) } : d;
  }
  for (const [key, belt] of Object.entries(honors.belts || {})) {
    if (!isOld(key)) {
      upgraded.belts[key] = belt;
      continue;
    }
    // Boşa çıkarılmış kemerin yeri son sahibinden bulunur
    const last = belt.profileId ? belt : belt.past?.[0];
    const won = Object.values(upgraded.duels).find((d) => last && d.winner === last.profileId && d.at === last.wonAt);
    upgraded.belts[won?.disciplineId || nearest(key, [last?.profileId], timeOf(last?.wonAt))] = belt;
  }
  for (const [start, award] of Object.entries(honors.awards || {})) {
    if (!Object.keys(award).some(isOld)) {
      upgraded.awards[start] = award;
      continue;
    }
    const week = { start: award.start, publishedAt: award.publishedAt };
    for (const id of Object.keys(disciplines)) {
      const { bowCode } = disciplines[id];
      const placeOf = (r) => r.disciplineId || nearest(bowCode, [r.profileId], award.start + WEEK_MS);
      week[id] = Object.fromEntries(KINDS.map((kind) => [kind, (award[bowCode]?.[kind] || []).filter((r) => placeOf(r) === id)]));
    }
    upgraded.awards[start] = week;
  }
  return upgraded;
}

/** Yedekten birleştirme: kemerin son hali, açıklanan haftanın ilk hali kalır. */
function mergeHonors(local, incoming) {
  const mine = { ...emptyHonors(), ...local };
  const theirs = { ...emptyHonors(), ...(incoming && typeof incoming === 'object' ? incoming : {}) };
  const merged = { belts: { ...mine.belts }, duels: { ...theirs.duels, ...mine.duels }, awards: { ...mine.awards } };
  for (const [id, belt] of Object.entries(theirs.belts)) {
    if (!merged.belts[id] || belt.updatedAt > merged.belts[id].updatedAt) merged.belts[id] = belt;
  }
  for (const [key, award] of Object.entries(theirs.awards)) {
    if (!merged.awards[key] || award.publishedAt < merged.awards[key].publishedAt) merged.awards[key] = award;
  }
  return merged;
}

/**
 * @param {object} deps
 * @param {() => object} deps.getHonors              state.honors
 * @param {() => Record<string, object>} deps.getProfiles
 * @param {Record<string, object>} deps.disciplines
 * @param {(profileId: string) => boolean} deps.isHeld  Süren cezası var mı
 */
function createHonors({ getHonors, getProfiles, disciplines, isHeld }) {
  const profileOf = (id) => (id && Object.prototype.hasOwnProperty.call(getProfiles(), id) ? getProfiles()[id] : null);
  const DISCIPLINE_IDS = Object.keys(disciplines);
  /** Profili silinen sahibin kemeri boşa çıkar. */
  const holderOf = (disciplineId) => profileOf(getHonors().belts[disciplineId]?.profileId);

  // ---- Kemer --------------------------------------------------------------
  /** @returns {'title'|'vacant'|null} bu iki sporcunun düellosu kemeri belirler mi */
  function stakeOf(first, second, disciplineId) {
    const ids = [first?.profileId, second?.profileId];
    if (!ids.every(profileOf) || ids[0] === ids[1]) return null;
    const holder = holderOf(disciplineId);
    if (!holder) return ids.some(isHeld) ? null : 'vacant';
    if (!ids.includes(holder.id)) return null;
    return isHeld(ids.find((id) => id !== holder.id)) ? null : 'title';
  }

  function passBelt(disciplineId, profileId, now) {
    const old = getHonors().belts[disciplineId];
    const past = old?.profileId ? [{ profileId: old.profileId, wonAt: old.wonAt, lostAt: now }] : [];
    getHonors().belts[disciplineId] = {
      profileId,
      wonAt: profileId ? now : null,
      defences: 0,
      past: [...past, ...(old?.past || [])].slice(0, KEEP_HOLDERS),
      updatedAt: now,
    };
  }

  /** @returns {'won'|'kept'|null} düellonun kemere etkisi */
  function duelFinished({ id, disciplineId, winner, loser, forfeit }) {
    const stake = stakeOf(winner, loser, disciplineId);
    const now = new Date().toISOString();
    const [won, lost] = [winner?.profileId, loser?.profileId];
    if (!forfeit && profileOf(won) && profileOf(lost) && won !== lost) {
      const { duels } = getHonors();
      duels[id] = { at: now, disciplineId, winner: won, loser: lost };
      for (const [key, d] of Object.entries(duels)) if (Date.now() - timeOf(d.at) > KEEP_DUELS_MS) delete duels[key];
    }
    if (stake === 'title' && holderOf(disciplineId).id === won) {
      const belt = getHonors().belts[disciplineId];
      if (!forfeit) belt.defences += 1;
      belt.updatedAt = now;
      return 'kept';
    }
    // Boş kemer, rakibi hemen çekilen birine verilmez
    if (!stake || (stake === 'vacant' && forfeit)) return null;
    passBelt(disciplineId, won, now);
    return 'won';
  }

  function vacate(disciplineId) {
    if (!DISCIPLINE_IDS.includes(disciplineId) || !holderOf(disciplineId)) throw Object.assign(new Error('Bu kemerin şu an sahibi yok.'), { status: 404 });
    passBelt(disciplineId, null, new Date().toISOString());
  }

  // ---- Haftanın okçusu ----------------------------------------------------
  /** @returns {{ best: object|null, average: number, improved: object|null }} */
  function weekOfProfile(profile, disciplineId, start) {
    const from = start - BASELINE_WEEKS * WEEK_MS;
    const [now, old] = [{ arrows: 0, score: 0 }, { arrows: 0, score: 0 }];
    let best = null;
    for (const s of Object.values(profile.sessions || {})) {
      if (s.solo || s.disciplineId !== disciplineId || !s.arrowsShot || timeOf(s.updatedAt) < from) continue;
      for (const [key, week] of Object.entries(weeksIn(s, disciplines))) {
        const at = Number(key);
        if (at < from || at > start) continue;
        const sums = at === start ? now : old;
        sums.arrows += week.arrows;
        sums.score += week.score;
        if (at === start && (!best || compareEnds(week.best, best) < 0)) best = week.best;
      }
    }
    const [average, before] = [ratio(now.score, now.arrows), ratio(old.score, old.arrows)];
    const gain = Number((average - before).toFixed(2));
    const hasEnough = now.arrows >= MIN_ARROWS && old.arrows >= MIN_ARROWS;
    return {
      best,
      average,
      improved: hasEnough && gain > 0 ? { gain, before: Number(before.toFixed(2)), average: Number(average.toFixed(2)) } : null,
    };
  }

  function duelWins(disciplineId, start) {
    const people = {};
    const of = (id) => (people[id] = people[id] || { rivals: {}, losses: 0, last: '' });
    const list = Object.values(getHonors().duels)
      .filter((d) => d.disciplineId === disciplineId && timeOf(d.at) >= start && timeOf(d.at) < start + WEEK_MS)
      .sort((a, b) => a.at.localeCompare(b.at));
    for (const d of list) {
      const me = of(d.winner);
      const count = me.rivals[d.loser] || 0;
      if (count < MAX_WINS_PER_RIVAL) {
        me.rivals[d.loser] = count + 1;
        me.last = d.at;
      }
      of(d.loser).losses += 1;
    }
    return Object.entries(people)
      .map(([profileId, p]) => ({
        profileId,
        wins: Object.values(p.rivals).reduce((a, b) => a + b, 0),
        rivals: Object.keys(p.rivals).length,
        losses: p.losses,
        last: p.last,
      }))
      .filter((p) => p.wins > 0)
      .sort((a, b) => b.wins - a.wins || b.rivals - a.rivals || a.losses - b.losses || a.last.localeCompare(b.last));
  }

  function standings(disciplineId, start) {
    const eligible = (id) => profileOf(id) && !isHeld(id);
    const rows = Object.values(getProfiles())
      .filter((p) => !isHeld(p.id))
      .map((p) => ({ profileId: p.id, name: p.name, ...weekOfProfile(p, disciplineId, start) }));
    const byName = (a, b) => a.name.localeCompare(b.name, 'tr');
    return {
      bestEnd: rows
        .filter((r) => r.best)
        .sort((a, b) => compareEnds(a.best, b.best) || b.average - a.average || byName(a, b))
        .slice(0, TOP)
        .map((r) => ({ profileId: r.profileId, ...r.best })),
      improved: rows
        .filter((r) => r.improved)
        .sort((a, b) => b.improved.gain - a.improved.gain || b.improved.average - a.improved.average || byName(a, b))
        .slice(0, TOP)
        .map((r) => ({ profileId: r.profileId, ...r.improved })),
      duels: duelWins(disciplineId, start)
        .filter((r) => eligible(r.profileId))
        .slice(0, TOP)
        .map(({ profileId, wins, losses }) => ({ profileId, wins, losses })),
    };
  }

  const standingsOfAll = (start) => Object.fromEntries(DISCIPLINE_IDS.map((id) => [id, standings(id, start)]));

  /** Kapanan haftayı bir kez hesaplayıp dondurur. @returns {boolean} yeni sonuç açıklandı mı */
  function publishClosedWeek(now = Date.now()) {
    const { awards } = getHonors();
    const start = honorWeek(now) - WEEK_MS;
    if (awards[start]) return false;
    awards[start] = { start, publishedAt: new Date(now).toISOString(), ...standingsOfAll(start) };
    for (const key of Object.keys(awards).sort((a, b) => b - a).slice(KEEP_AWARDS)) delete awards[key];
    return true;
  }

  // ---- Herkese açık görünüm (profil kimliği çıkmaz) -----------------------
  function person(id) {
    const p = profileOf(id);
    return p && { ref: profileRef(id), name: p.name, rankTitle: p.rankTitle || '', photo: photoUrl(p) };
  }

  const people = (rows) => rows.filter((r) => profileOf(r.profileId)).map(({ profileId, ...r }) => ({ ...r, ...person(profileId) }));
  const boardsView = (week) =>
    Object.fromEntries(DISCIPLINE_IDS.map((id) => [id, Object.fromEntries(KINDS.map((kind) => [kind, people(week[id][kind])]))]));

  function beltView(disciplineId) {
    const belt = getHonors().belts[disciplineId];
    const past = (belt?.past || []).filter((h) => profileOf(h.profileId)).slice(0, TOP);
    return {
      holder: holderOf(disciplineId) ? { ...person(belt.profileId), wonAt: belt.wonAt, defences: belt.defences } : null,
      past: past.map((h) => ({ ref: profileRef(h.profileId), name: profileOf(h.profileId).name, wonAt: h.wonAt, lostAt: h.lostAt })),
    };
  }

  function view(now = Date.now()) {
    const start = honorWeek(now);
    const closed = getHonors().awards[start - WEEK_MS];
    return {
      belts: Object.fromEntries(DISCIPLINE_IDS.map((id) => [id, beltView(id)])),
      week: { start, closesAt: start + WEEK_MS, ...boardsView(standingsOfAll(start)) },
      awards: closed ? { start: closed.start, closesAt: closed.start + WEEK_MS, ...boardsView(closed) } : null,
    };
  }

  return {
    stakeOf,
    duelFinished,
    vacate,
    publishClosedWeek,
    view,
    beltHolder: holderOf,
    holdsBelt: (profileId, disciplineId) => Boolean(profileId) && holderOf(disciplineId)?.id === profileId,
  };
}

module.exports = { createHonors, mergeHonors, upgradeHonors, emptyHonors, weeksOf, weeksIn, compareEnds, honorWeek, WEEK_MS };
