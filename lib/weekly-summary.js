'use strict';

/* ==========================================================================
   Pazartesi özeti: biten haftada (pazartesi 00.00 - pazar 24.00, Türkiye saati)
   gelişen, düşen ve alıştığından çok ok atan sporcular.
   Özet saklanmaz, her açılışta kalıcı oturum özetlerinden hesaplanır. Bu yüzden
   sunucu pazartesi sabahı uykuda veya yeniden başlıyor olsa da özet kaçmaz.
   Omuz durumu sağlık verisidir; özete hiç girmez.
   ========================================================================== */

const Rules = require('../public/js/training-rules');
const { critical, MIN_SESSION_ARROWS } = require('../public/js/insights');
const { weekStart } = require('./progress');
const { photoUrl } = require('./profile-photos');

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const BASELINE_WEEKS = 4;
const MIN_ARROWS = 30; // hem biten haftada hem önceki dönemde
const MIN_BEFORE = 3; // karşılaştırma için önceki oturum sayısı
const MIN_CHANGE = 0.1;
const REST_STREAK = 7;

const timeOf = (s) => Date.parse(s.updatedAt) || 0;
const sum = (list, of) => list.reduce((acc, x) => acc + of(x), 0);
const arrowsOf = (sessions) => sum(sessions, (s) => s.arrowsShot);
const averageOf = (sessions) => sum(sessions, (s) => s.totalScore) / arrowsOf(sessions);

/**
 * Biten haftanın ok ortalaması önceki dört haftadan gerçekten farklı mı?
 * Kategoriler karışmaz: haftanın en çok atılan kategorisine bakılır.
 * Kural Gelişim analiziyle aynıdır: oturumlar arası olağan dalgalanma %1
 * yanılma düzeyindeki t sınırını geçmezse gelişme veya düşüş sayılmaz.
 * @returns {{ disciplineId: string, average: number, before: number, change: number, clear: boolean }|null}
 */
function compareScores(sessions, start) {
  const usable = sessions.filter((s) => s.arrowsShot >= MIN_SESSION_ARROWS);
  const groups = {};
  for (const s of usable) {
    const at = timeOf(s);
    if (at < start - BASELINE_WEEKS * WEEK_MS || at >= start + WEEK_MS) continue;
    const group = (groups[s.disciplineId] = groups[s.disciplineId] || { week: [], before: [] });
    group[at >= start ? 'week' : 'before'].push(s);
  }
  const [main] = Object.entries(groups)
    .filter(([, g]) => arrowsOf(g.week) >= MIN_ARROWS && arrowsOf(g.before) >= MIN_ARROWS && g.before.length >= MIN_BEFORE)
    .sort(([, a], [, b]) => arrowsOf(b.week) - arrowsOf(a.week));
  if (!main) return null;

  const [disciplineId, { week, before }] = main;
  const [average, old] = [averageOf(week), averageOf(before)];
  const spread = (list, mean) => sum(list, (s) => s.arrowsShot * (s.totalScore / s.arrowsShot - mean) ** 2);
  const dof = week.length + before.length - 2;
  const variance = (spread(week, average) + spread(before, old)) / dof;
  const error = Math.sqrt(variance * (1 / arrowsOf(week) + 1 / arrowsOf(before)));
  const change = average - old;
  const round = (n) => Number(n.toFixed(2));
  return {
    disciplineId,
    average: round(average),
    before: round(old),
    change: round(change),
    clear: Math.abs(change) >= MIN_CHANGE && Math.abs(change) > critical(dof) * Math.max(error, 1e-9),
  };
}

function athleteRow(profile, start) {
  const sessions = Object.values(profile.sessions || {}).filter((s) => s.arrowsShot);
  const { kind, week, usual, ratio, streak } = Rules.loadStatus(Rules.dailyArrows(sessions, profile.load?.diary), start + WEEK_MS - 1);
  return {
    id: profile.id,
    name: profile.name,
    photo: photoUrl(profile),
    arrows: week,
    usual,
    ratio, // null: karşılaştırmak için geçmiş yetersiz
    overload: kind === 'spike',
    streak: streak >= REST_STREAK ? streak : 0,
    score: compareScores(sessions, start),
  };
}

/**
 * @param {object[]} profiles
 * @param {number} now
 * @returns {{ start: number, end: number, athletes: object[] }} son dört-beş haftada ok atan sporcular, ada göre
 */
function buildWeeklySummary(profiles, now = Date.now()) {
  const start = weekStart(now) - WEEK_MS;
  return {
    start,
    end: start + WEEK_MS,
    athletes: profiles
      .map((p) => athleteRow(p, start))
      .filter((a) => a.arrows || a.usual)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
  };
}

module.exports = { buildWeeklySummary, compareScores };
