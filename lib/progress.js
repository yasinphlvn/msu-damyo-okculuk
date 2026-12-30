'use strict';

/* ==========================================================================
   Gelişim takibi: haftalık seri, antrenör hedefleri ve rozetler.
   Yalnızca profil oturum özetlerinden hesaplanır; ham atışlar silinse de çalışır.
   ========================================================================== */

const DAY_MS = 24 * 60 * 60 * 1000;
const TR_OFFSET_MS = 3 * 60 * 60 * 1000; // Türkiye yıl boyu UTC+3
const WEEKS = 12;

const sumOf = (list, key) => list.reduce((acc, s) => acc + (s[key] || 0), 0);
const timeOf = (s) => new Date(s.updatedAt || s.createdAt || 0).getTime() || 0;

function average(sessions) {
  const arrows = sumOf(sessions, 'arrowsShot');
  return arrows ? Number((sumOf(sessions, 'totalScore') / arrows).toFixed(2)) : null;
}

/** Türkiye saatiyle haftanın pazartesi 00:00'ı */
function weekStart(ms) {
  const local = ms + TR_OFFSET_MS;
  const midnight = local - (local % DAY_MS);
  const daysSinceMonday = (new Date(midnight).getUTCDay() + 6) % 7;
  return midnight - daysSinceMonday * DAY_MS - TR_OFFSET_MS;
}

function weeklySeries(sessions, now) {
  const current = weekStart(now);
  return Array.from({ length: WEEKS }, (_, i) => {
    const start = current - (WEEKS - 1 - i) * 7 * DAY_MS;
    const inWeek = sessions.filter((s) => timeOf(s) >= start && timeOf(s) < start + 7 * DAY_MS);
    return { start: new Date(start).toISOString(), arrows: sumOf(inWeek, 'arrowsShot'), average: average(inWeek) };
  });
}

function badges(sessions) {
  const arrows = sumOf(sessions, 'arrowsShot');
  const xs = sumOf(sessions, 'xs');
  const competitions = sessions.filter((s) => s.mode === 'competition').length;
  const weeks = [...new Set(sessions.map((s) => weekStart(timeOf(s))))].sort((a, b) => a - b);
  let streak = 0;
  let bestStreak = 0;
  weeks.forEach((w, i) => {
    streak = i > 0 && w - weeks[i - 1] === 7 * DAY_MS ? streak + 1 : 1;
    bestStreak = Math.max(bestStreak, streak);
  });
  const isPerfect = sessions.some((s) => s.bestEndScore === (/_indoor$/.test(s.disciplineId) ? 30 : 60));
  const item = (icon, name, hint, value, target) => ({ icon, name, hint, value: Math.min(value, target), target, earned: value >= target });
  return [
    item('🏹', 'İlk Atış', 'İlk serini kaydet', arrows, 1),
    item('🎖️', 'Müsabık', 'Bir müsabakaya katıl', competitions, 1),
    item('💎', 'Kusursuz Seri', 'Bütün okları 10 olan bir seri at', isPerfect ? 1 : 0, 1),
    item('🎯', 'Bin Ok', 'Toplam 1.000 ok at', arrows, 1000),
    item('⚓', 'Beş Bin Ok', 'Toplam 5.000 ok at', arrows, 5000),
    item('⭐', 'Merkez Ustası', '100 X isabeti yap', xs, 100),
    item('🔥', 'İstikrar', 'Üst üste 4 hafta atış yap', bestStreak, 4),
  ];
}

/** Hedef resmî tura göredir: daha uzun oturum, resmî tur uzunluğundaki ortalamasıyla sayılır. */
function roundScore(session, maxArrows) {
  const total = session.totalScore || 0;
  return maxArrows && session.arrowsShot > maxArrows ? Math.floor((total / session.arrowsShot) * maxArrows) : total;
}

function coachProgress(coach, sessions, series, disciplines) {
  const goals = coach?.goals || {};
  const items = [];
  if (goals.weeklyArrows) {
    items.push({ type: 'weeklyArrows', value: series[series.length - 1].arrows, target: goals.weeklyArrows });
  }
  for (const [disciplineId, target] of Object.entries(goals.targetScores || {})) {
    // Hedef verildikten sonraki en iyi oturum sayılır
    const since = new Date(coach.goalsSetAt || 0).getTime();
    const best = Math.max(0, ...sessions.filter((s) => s.disciplineId === disciplineId && timeOf(s) >= since).map((s) => roundScore(s, disciplines?.[disciplineId]?.maxArrows)));
    items.push({ type: 'score', disciplineId, value: best, target });
  }
  return items;
}

function buildProgress(profile, now = Date.now(), disciplines = {}) {
  const sessions = Object.values(profile.sessions || {});
  const weekly = weeklySeries(sessions, now);
  const between = (from, to) => sessions.filter((s) => now - timeOf(s) >= from * DAY_MS && now - timeOf(s) < to * DAY_MS);
  return {
    weekly,
    last30: average(between(0, 30)),
    previous30: average(between(30, 60)),
    badges: badges(sessions),
    goals: coachProgress(profile.coach, sessions, weekly, disciplines),
    coachNote: profile.coach?.note || '',
  };
}

module.exports = { buildProgress, weekStart };
