'use strict';

/* ==========================================================================
   Sezon Hikâyesi: sporcunun bir sezonunun kısa özeti
   - Salon sezonu 1 Ekim - 31 Mart, açık hava sezonu 1 Nisan - 30 Eylül
     (Türkiye saati). Sezon tarihe göre ayrılır; o tarihlerde atılan bütün
     kategoriler hikâyeye girer.
   - Profildeki oturum özetleri ile state.honors kayıtlarından hesaplanır,
     ayrıca bir şey saklanmaz. Ham atışlar silinse de çalışır.
   - Sayı uydurulmaz: verisi olmayan bölüm null döner ve ekranda çıkmaz.
   ========================================================================== */

const { compareEnds, weeksIn, WEEK_MS } = require('./honors');
const { dayOf } = require('../public/js/training-rules');
const { titlesOf, cardsOf, recordCard, YELLOW, percent } = require('./story-cards');

const MIN_ARROWS = 30; // sezon başı ve sonu karşılaştırmasında iki tarafta da gereken ok
const AWARD_KINDS = ['bestEnd', 'improved', 'duels'];

const sum = (list) => list.reduce((a, b) => a + b, 0);
const average = (score, arrows) => (arrows ? Number((score / arrows).toFixed(2)) : 0);

/** @param {string} day 2026-12-30 */
function seasonOf(day) {
  const [year, month] = day.split('-').map(Number);
  if (month >= 4 && month <= 9) {
    return { id: `acik-${year}`, name: `${year} Açık Hava Sezonu`, from: `${year}-04-01`, to: `${year}-09-30` };
  }
  const first = month >= 10 ? year : year - 1;
  const lastDay = new Date(Date.UTC(first + 1, 3, 0)).toISOString().slice(0, 10);
  return { id: `salon-${first}`, name: `${first}-${first + 1} Salon Sezonu`, from: `${first}-10-01`, to: lastDay };
}

/** Oturum, son okunun atıldığı günün sezonuna yazılır. */
const dayOfSession = (s) => Object.keys(s.days || {}).sort().at(-1) || dayOf(Date.parse(s.updatedAt));

/**
 * @param {object} deps
 * @param {Record<string, object>} deps.disciplines
 * @param {() => object} deps.getHonors               state.honors
 * @param {(id: string) => object|null} deps.getProfile
 * @param {(sessionId: string) => number} deps.deductionOf  karttan düşen ceza puanı
 * @param {(profileId: string) => boolean} deps.isHeld       süren cezası var mı
 */
function createSeasonStory({ disciplines, getHonors, getProfile, deductionOf, isHeld }) {
  const isIn = (season, iso) => {
    const day = dayOf(typeof iso === 'number' ? iso : Date.parse(iso));
    return day >= season.from && day <= season.to;
  };

  /** Yalnızca resmî ok sayısı tamamlanan turlar karşılaştırılabilir. */
  function bestRound(sessions, disciplineId) {
    const { maxArrows, maxScore } = disciplines[disciplineId];
    const rounds = sessions
      .filter((s) => s.disciplineId === disciplineId && s.arrowsShot === maxArrows)
      .map((s) => ({ disciplineId, score: Math.max(0, s.totalScore - deductionOf(s.id)), maxScore, xs: s.xs || 0, day: dayOfSession(s), mode: s.mode }));
    return rounds.sort((a, b) => b.score - a.score || b.xs - a.xs || a.day.localeCompare(b.day))[0] || null;
  }

  function trendOf(sessions, disciplineId) {
    const weeks = {};
    for (const s of sessions.filter((x) => x.disciplineId === disciplineId)) {
      for (const [key, w] of Object.entries(weeksIn(s, disciplines))) {
        const week = (weeks[key] = weeks[key] || { start: Number(key), arrows: 0, score: 0 });
        week.arrows += w.arrows;
        week.score += w.score;
      }
    }
    const list = Object.values(weeks).filter((w) => w.arrows).sort((a, b) => a.start - b.start);
    const take = (from) => {
      const picked = [];
      while (picked.length < from.length && sum(picked.map((w) => w.arrows)) < MIN_ARROWS) picked.push(from[picked.length]);
      return { weeks: picked.length, arrows: sum(picked.map((w) => w.arrows)), score: sum(picked.map((w) => w.score)) };
    };
    const [early, late] = [take(list), take([...list].reverse())];
    if (early.arrows < MIN_ARROWS || late.arrows < MIN_ARROWS || early.weeks + late.weeks > list.length) return null;
    const [before, after] = [average(early.score, early.arrows), average(late.score, late.arrows)];
    return {
      disciplineId,
      before,
      after,
      gain: Number((after - before).toFixed(2)),
      weeks: list.map((w) => ({ start: w.start, arrows: w.arrows, average: average(w.score, w.arrows) })),
    };
  }

  /** Kayıtlı sporcularla bitirilen düellolar; çekilme ve misafir düellosu kaydedilmez. */
  function duelsOf(profileId, season) {
    const mine = Object.values(getHonors().duels).filter((d) => [d.winner, d.loser].includes(profileId) && isIn(season, d.at));
    if (!mine.length) return null;
    const rivals = {};
    for (const d of mine) {
      const won = d.winner === profileId;
      const id = won ? d.loser : d.winner;
      const rival = (rivals[id] = rivals[id] || { id, wins: 0, losses: 0 });
      rival[won ? 'wins' : 'losses'] += 1;
    }
    const known = Object.values(rivals).filter((r) => getProfile(r.id));
    const [top] = known.sort((a, b) => b.wins + b.losses - (a.wins + a.losses) || b.wins - a.wins);
    const wins = mine.filter((d) => d.winner === profileId).length;
    return {
      wins,
      losses: mine.length - wins,
      rival: top && top.wins + top.losses > 1 ? { name: getProfile(top.id).name, wins: top.wins, losses: top.losses } : null,
    };
  }

  function beltsOf(profileId, season) {
    return Object.entries(getHonors().belts)
      .map(([disciplineId, belt]) => ({
        disciplineId,
        won: [belt, ...(belt.past || [])].filter((h) => h.profileId === profileId && h.wonAt && isIn(season, h.wonAt)).length,
        holds: belt.profileId === profileId,
        defences: belt.profileId === profileId ? belt.defences || 0 : 0,
      }))
      .filter((b) => b.won);
  }

  /** Haftanın okçusu birincilikleri, türüne göre */
  function awardsOf(profileId, season) {
    const weeks = Object.values(getHonors().awards).filter((w) => isIn(season, w.start + WEEK_MS - 1));
    const wins = (kind) => sum(weeks.map((w) => Object.keys(disciplines).filter((id) => w[id]?.[kind][0]?.profileId === profileId).length));
    return AWARD_KINDS.map((kind) => ({ kind, count: wins(kind) })).filter((a) => a.count);
  }

  /** Kartların ortak bilgisi: her ok bir noktadır, renkleri isabet dağılımından gelir. */
  function totalsOf(sessions) {
    const total = (key) => sum(sessions.map((s) => s[key] || 0));
    const arrows = total('arrowsShot');
    const hits = {};
    for (const [arrow, n] of sessions.flatMap((s) => Object.entries(s.hits || {}))) hits[arrow] = (hits[arrow] || 0) + n;
    return {
      arrows,
      hits,
      average: average(total('totalScore'), arrows),
      tensAndXs: total('tensAndXs'),
      xs: total('xs'),
      yellowPercent: percent(sum(YELLOW.map((k) => hits[k] || 0)), arrows),
    };
  }

  function storyOf(profile, season, all, now) {
    const sessions = all.filter((s) => s.day >= season.from && s.day <= season.to);
    const earlier = all.filter((s) => s.day < season.from);
    const byDiscipline = {};
    for (const s of sessions) byDiscipline[s.disciplineId] = (byDiscipline[s.disciplineId] || 0) + s.arrowsShot;
    const order = Object.keys(byDiscipline).sort((a, b) => byDiscipline[b] - byDiscipline[a]);

    const rounds = order.map((id) => bestRound(sessions, id)).filter(Boolean);
    for (const round of rounds) round.previousBest = bestRound(earlier, round.disciplineId)?.score ?? null;
    const ends = sessions.flatMap((s) =>
      Object.values(weeksIn(s, disciplines))
        .filter((w) => w.best)
        .map((w) => ({ ...w.best, disciplineId: s.disciplineId }))
    );
    const isPerfect = (s) => (t) => t === disciplines[s.disciplineId].arrowsPerEnd * 10;
    const days = new Set(sessions.flatMap((s) => (s.days ? Object.keys(s.days) : [s.day])).filter((d) => d >= season.from && d <= season.to));
    const today = dayOf(now);
    const story = {
      season: { ...season, isOver: today > season.to },
      asOf: today,
      totals: {
        ...totalsOf(sessions),
        sessions: sessions.length,
        days: days.size,
        competitions: sessions.filter((s) => s.mode === 'competition').length,
      },
      rounds,
      bestEnd: ends.sort(compareEnds)[0] || null,
      perfectEnds: sum(sessions.map((s) => (s.endTotals || []).filter(isPerfect(s)).length)),
      trend: trendOf(sessions, order[0]),
      duels: duelsOf(profile.id, season),
      belts: beltsOf(profile.id, season),
      awards: awardsOf(profile.id, season),
      // Cezası süren sporcunun sonucu tur sonu kartında da paylaşılamaz
      canShare: !isHeld(profile.id),
    };
    const moments = (profile.pressure || []).filter((m) => isIn(season, m.at));
    story.titles = titlesOf({ story, sessions, moments, disciplineId: order[0], discipline: disciplines[order[0]] });
    story.cards = cardsOf(story);
    return story;
  }

  const sessionsOf = (profile) =>
    Object.values(profile.sessions || {})
      .filter((s) => s.arrowsShot && disciplines[s.disciplineId])
      .map((s) => ({ ...s, day: dayOfSession(s) }))
      .sort((a, b) => b.day.localeCompare(a.day));

  /** Az önce biten tur, önceki bütün resmî turların en iyisini geçti mi? İlk tur rekor sayılmaz. */
  function recordMoment(profile, sessionId) {
    const session = sessionsOf(profile).find((s) => s.id === sessionId);
    if (!session) return null;
    const round = bestRound([session], session.disciplineId);
    const earlier = sessionsOf(profile).filter((s) => s.id !== sessionId && s.createdAt < session.createdAt);
    const previous = bestRound(earlier, session.disciplineId);
    if (!round || !previous || round.score <= previous.score) return null;
    return { card: recordCard({ round, previous: previous.score, scope: 'all' }), totals: totalsOf([session]) };
  }

  function beltMoment(profile, disciplineId) {
    const belt = getHonors().belts[disciplineId];
    if (belt?.profileId !== profile.id) return null;
    const mine = sessionsOf(profile).filter((s) => s.disciplineId === disciplineId);
    return { card: { kind: 'belt', tier: 'diamond', disciplineId, holds: true, defences: belt.defences || 0, won: 1 }, totals: totalsOf(mine) };
  }

  /** Rekor kırıldığı veya kemer kazanıldığı anda hazır gelen kart. Süren cezası olana gelmez. */
  function moment(profile, { session, belt }) {
    if (isHeld(profile.id)) return null;
    return session ? recordMoment(profile, session) : beltMoment(profile, belt);
  }

  /** @returns {{ seasons: { id: string, name: string }[], story: object|null }} istenen sezon yoksa en yenisi */
  function view(profile, seasonId, now = Date.now()) {
    const all = sessionsOf(profile);
    const seasons = [...new Map(all.map((s) => seasonOf(s.day)).map((s) => [s.id, s])).values()];
    const season = seasons.find((s) => s.id === seasonId) || seasons[0];
    return {
      seasons: seasons.map(({ id, name }) => ({ id, name })),
      story: season ? storyOf(profile, season, all, now) : null,
    };
  }

  return { view, moment };
}

module.exports = { createSeasonStory, seasonOf };
