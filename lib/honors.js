'use strict';

/* ==========================================================================
   Altın Kemer ve Haftanın Okçusu
   - Klasik (R) ve makaralı (C) yay ayrı yarışır; hiçbir sıralama karışmaz.
   - Kemer: boşsa iki kayıtlı sporcunun oynadığı ilk düelloyu kazanan alır.
     Sahibini düelloda yenen (sahibi çekilse de) kemeri devralır.
   - Hafta pazar 20.00'de kapanır (Türkiye saati). Sonuç o anda dondurulur;
     sonradan düzeltilen puan açıklanmış sonucu değiştirmez.
   - Yalnızca kayıtlı profiller yarışır: misafir kartı 24 saat sonra silinir.
   Sonuçlar ortalamaya bakar; çok ok atmak tek başına öne geçirmez.
   ========================================================================== */

const { weekStart } = require('./progress');
const { photoUrl } = require('./profile-photos');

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
const BOWS = ['R', 'C'];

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

/** Yedekten birleştirme: kemerin son hali, açıklanan haftanın ilk hali kalır. */
function mergeHonors(local, incoming) {
  const mine = { ...emptyHonors(), ...local };
  const theirs = { ...emptyHonors(), ...(incoming && typeof incoming === 'object' ? incoming : {}) };
  const merged = { belts: { ...mine.belts }, duels: { ...theirs.duels, ...mine.duels }, awards: { ...mine.awards } };
  for (const [bow, belt] of Object.entries(theirs.belts)) {
    if (!merged.belts[bow] || belt.updatedAt > merged.belts[bow].updatedAt) merged.belts[bow] = belt;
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
  const bowOf = (disciplineId) => disciplines[disciplineId].bowCode;
  /** Profili silinen sahibin kemeri boşa çıkar. */
  const holderOf = (bow) => profileOf(getHonors().belts[bow]?.profileId);

  // ---- Kemer --------------------------------------------------------------
  /** @returns {'title'|'vacant'|null} bu iki sporcunun düellosu kemeri belirler mi */
  function stakeOf(first, second, disciplineId) {
    const ids = [first?.profileId, second?.profileId];
    if (!ids.every(profileOf) || ids[0] === ids[1]) return null;
    const holder = holderOf(bowOf(disciplineId));
    if (!holder) return ids.some(isHeld) ? null : 'vacant';
    if (!ids.includes(holder.id)) return null;
    return isHeld(ids.find((id) => id !== holder.id)) ? null : 'title';
  }

  function passBelt(bow, profileId, now) {
    const old = getHonors().belts[bow];
    const past = old?.profileId ? [{ profileId: old.profileId, wonAt: old.wonAt, lostAt: now }] : [];
    getHonors().belts[bow] = {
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
    const bow = bowOf(disciplineId);
    const now = new Date().toISOString();
    const [won, lost] = [winner?.profileId, loser?.profileId];
    if (!forfeit && profileOf(won) && profileOf(lost) && won !== lost) {
      const { duels } = getHonors();
      duels[id] = { at: now, bow, winner: won, loser: lost };
      for (const [key, d] of Object.entries(duels)) if (Date.now() - timeOf(d.at) > KEEP_DUELS_MS) delete duels[key];
    }
    if (stake === 'title' && holderOf(bow).id === won) {
      const belt = getHonors().belts[bow];
      if (!forfeit) belt.defences += 1;
      belt.updatedAt = now;
      return 'kept';
    }
    // Boş kemer, rakibi hemen çekilen birine verilmez
    if (!stake || (stake === 'vacant' && forfeit)) return null;
    passBelt(bow, won, now);
    return 'won';
  }

  function vacate(bow) {
    if (!BOWS.includes(bow) || !holderOf(bow)) throw Object.assign(new Error('Bu kemerin şu an sahibi yok.'), { status: 404 });
    passBelt(bow, null, new Date().toISOString());
  }

  // ---- Haftanın okçusu ----------------------------------------------------
  /** @returns {{ best: object|null, average: number, improved: object|null }} */
  function weekOfProfile(profile, bow, start) {
    const from = start - BASELINE_WEEKS * WEEK_MS;
    const byDiscipline = {};
    let best = null;
    for (const s of Object.values(profile.sessions || {})) {
      if (disciplines[s.disciplineId]?.bowCode !== bow || !s.arrowsShot || timeOf(s.updatedAt) < from) continue;
      const sums = (byDiscipline[s.disciplineId] = byDiscipline[s.disciplineId] || { arrows: 0, score: 0, oldArrows: 0, oldScore: 0 });
      for (const [key, week] of Object.entries(weeksIn(s, disciplines))) {
        const at = Number(key);
        if (at === start) {
          sums.arrows += week.arrows;
          sums.score += week.score;
          if (!best || compareEnds(week.best, best) < 0) best = { ...week.best, disciplineId: s.disciplineId };
        } else if (at >= from && at < start) {
          sums.oldArrows += week.arrows;
          sums.oldScore += week.score;
        }
      }
    }
    const all = Object.entries(byDiscipline);
    const total = (key) => all.reduce((acc, [, d]) => acc + d[key], 0);
    // Mesafeler karışmasın diye gelişim, haftanın en çok atılan kategorisinde ölçülür
    const [main] = all.filter(([, d]) => d.arrows >= MIN_ARROWS && d.oldArrows >= MIN_ARROWS).sort(([, a], [, b]) => b.arrows - a.arrows);
    let improved = null;
    if (main) {
      const [disciplineId, d] = main;
      const [average, before] = [ratio(d.score, d.arrows), ratio(d.oldScore, d.oldArrows)];
      const gain = Number((average - before).toFixed(2));
      if (gain > 0) improved = { gain, before: Number(before.toFixed(2)), average: Number(average.toFixed(2)), disciplineId };
    }
    return { best, average: ratio(total('score'), total('arrows')), improved };
  }

  function duelWins(bow, start) {
    const people = {};
    const of = (id) => (people[id] = people[id] || { rivals: {}, losses: 0, last: '' });
    const list = Object.values(getHonors().duels)
      .filter((d) => d.bow === bow && timeOf(d.at) >= start && timeOf(d.at) < start + WEEK_MS)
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

  function standings(bow, start) {
    const eligible = (id) => profileOf(id) && !isHeld(id);
    const rows = Object.values(getProfiles())
      .filter((p) => !isHeld(p.id))
      .map((p) => ({ profileId: p.id, name: p.name, ...weekOfProfile(p, bow, start) }));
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
      duels: duelWins(bow, start)
        .filter((r) => eligible(r.profileId))
        .slice(0, TOP)
        .map(({ profileId, wins, losses }) => ({ profileId, wins, losses })),
    };
  }

  /** Kapanan haftayı bir kez hesaplayıp dondurur. @returns {boolean} yeni sonuç açıklandı mı */
  function publishClosedWeek(now = Date.now()) {
    const { awards } = getHonors();
    const start = honorWeek(now) - WEEK_MS;
    if (awards[start]) return false;
    awards[start] = { start, publishedAt: new Date(now).toISOString(), ...Object.fromEntries(BOWS.map((bow) => [bow, standings(bow, start)])) };
    for (const key of Object.keys(awards).sort((a, b) => b - a).slice(KEEP_AWARDS)) delete awards[key];
    return true;
  }

  // ---- Herkese açık görünüm (profil kimliği çıkmaz) -----------------------
  function person(id) {
    const p = profileOf(id);
    return p && { name: p.name, rankTitle: p.rankTitle || '', photo: photoUrl(p) };
  }

  const people = (rows) => rows.filter((r) => profileOf(r.profileId)).map(({ profileId, ...r }) => ({ ...r, ...person(profileId) }));
  const boardsView = (week) =>
    Object.fromEntries(BOWS.map((bow) => [bow, Object.fromEntries(['bestEnd', 'improved', 'duels'].map((kind) => [kind, people(week[bow][kind])]))]));

  function beltView(bow) {
    const belt = getHonors().belts[bow];
    const past = (belt?.past || []).filter((h) => profileOf(h.profileId)).slice(0, TOP);
    return {
      holder: holderOf(bow) ? { ...person(belt.profileId), wonAt: belt.wonAt, defences: belt.defences } : null,
      past: past.map((h) => ({ name: profileOf(h.profileId).name, wonAt: h.wonAt, lostAt: h.lostAt })),
    };
  }

  function view(now = Date.now()) {
    const start = honorWeek(now);
    const closed = getHonors().awards[start - WEEK_MS];
    return {
      belts: Object.fromEntries(BOWS.map((bow) => [bow, beltView(bow)])),
      week: { start, closesAt: start + WEEK_MS, ...boardsView(Object.fromEntries(BOWS.map((bow) => [bow, standings(bow, start)]))) },
      awards: closed ? { start: closed.start, closesAt: closed.start + WEEK_MS, ...boardsView(closed) } : null,
    };
  }

  return {
    stakeOf,
    duelFinished,
    vacate,
    publishClosedWeek,
    view,
    beltHolder: (disciplineId) => holderOf(bowOf(disciplineId)),
    holdsBelt: (profileId, disciplineId) => Boolean(profileId) && holderOf(bowOf(disciplineId))?.id === profileId,
  };
}

module.exports = { createHonors, mergeHonors, emptyHonors, weeksOf, weeksIn, compareEnds, honorWeek, BOWS, WEEK_MS };
