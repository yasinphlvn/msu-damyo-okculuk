'use strict';

/* ==========================================================================
   Ceza puanı
   - Yönetici bir sporcuya eksi puan verir. Cezadan sonra kaydedilen serilerin
     puanı önce bu borçtan düşer; borç bitene kadar sporcu sıralamaya giremez.
   - Borç bitince ceza onay bekler. Normal sonuca yalnızca yönetici onayı döndürür.
   - Ceza karta değil sporcuya aittir: kart dolar veya arşivlenirse borcun kalanı
     sporcunun sonraki kartında sürer.
   - Ham atışlar değişmez; ortalama ve analizler gerçek performansı gösterir.
   ========================================================================== */

const crypto = require('crypto');

const MAX_POINTS = 2000;

const isOpen = (p) => p.status === 'active' || p.status === 'awaiting';
const sum = (list) => list.reduce((acc, n) => acc + n, 0);
const paidOf = (p) => sum(Object.values(p.payments));
const byCreation = (a, b) => a.createdAt.localeCompare(b.createdAt);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function createPenaltyStore({ getPenalties, getAthletes, getProfile, normalizeNameKey }) {
  const all = () => Object.values(getPenalties());

  /** Misafirin yeni kartı, aynı telefonda aynı adla açıldıysa ona aittir. */
  function belongsTo(p, athlete) {
    if (p.athleteId === athlete.id) return true;
    if (p.profileId) return athlete.profileId === p.profileId;
    return (
      !athlete.profileId &&
      Boolean(p.ownerKeyHash) &&
      athlete.ownerKeyHash === p.ownerKeyHash &&
      normalizeNameKey(athlete.name) === normalizeNameKey(p.name)
    );
  }

  const penaltiesOf = (athlete) => all().filter((p) => p.status !== 'cancelled' && belongsTo(p, athlete)).sort(byCreation);
  const cardsOf = (list) => Object.values(getAthletes()).filter((a) => list.some((p) => belongsTo(p, a)));

  const deductionOf = (cardId) =>
    sum(all().filter((p) => p.status !== 'cancelled').map((p) => p.payments[cardId] || 0));

  /** Serilerin puanını eskiden yeniye borçlara dağıtır. @returns {string[]} cezası değişen kartların kimlikleri */
  function settle(athlete) {
    const list = penaltiesOf(athlete);
    if (!list.length) return [];
    const before = JSON.stringify(list);
    for (const p of list) {
      // Misafir kartı profile bağlandıysa ceza da profile geçer
      if (!p.profileId && p.athleteId === athlete.id && athlete.profileId) p.profileId = athlete.profileId;
    }
    const cards = cardsOf(list);
    const live = new Set(cards.map((c) => c.id));
    const ends = cards
      .flatMap((c) => c.ends.map((e) => ({ cardId: c.id, at: e.recordedAt, left: e.endTotal })))
      .sort((a, b) => a.at.localeCompare(b.at));

    const pay = (p, end, limit) => {
      if (end.at <= p.createdAt) return 0;
      const points = Math.min(end.left, limit);
      end.left -= points;
      return points;
    };
    // Onaylanmış cezanın ödemesi kesindir; o puanlar yeni borca sayılmaz
    for (const p of list.filter((x) => !isOpen(x))) {
      for (const [cardId, points] of Object.entries(p.payments)) {
        let need = points;
        for (const end of ends) if (end.cardId === cardId) need -= pay(p, end, need);
      }
    }
    for (const p of list.filter(isOpen)) {
      p.payments = Object.fromEntries(Object.entries(p.payments).filter(([cardId]) => !live.has(cardId)));
      let need = p.points - paidOf(p);
      for (const end of ends) {
        const points = pay(p, end, need);
        if (!points) continue;
        need -= points;
        p.payments[end.cardId] = (p.payments[end.cardId] || 0) + points;
      }
      p.status = need > 0 ? 'active' : 'awaiting';
      p.completedAt = need > 0 ? null : p.completedAt || new Date().toISOString();
    }
    if (JSON.stringify(list) === before) return [];
    for (const p of list) p.updatedAt = new Date().toISOString();
    return [...live];
  }

  function give({ athleteId, profileId, points, reason }) {
    const amount = Math.abs(Number(points));
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_POINTS) {
      fail(400, `Ceza 1 ile ${MAX_POINTS} puan arasında tam sayı olmalıdır.`);
    }
    const athlete = athleteId ? getAthletes()[athleteId] : null;
    const profile = getProfile(athlete ? athlete.profileId : profileId);
    if (!athlete && !profile) fail(404, 'Sporcu bulunamadı.');
    const now = new Date().toISOString();
    const penalty = {
      id: crypto.randomUUID(),
      athleteId: athlete?.id || null,
      profileId: profile?.id || null,
      ownerKeyHash: (!profile && athlete.ownerKeyHash) || null,
      name: (athlete || profile).name,
      points: amount,
      reason: String(reason || '').trim().slice(0, 140),
      status: 'active',
      payments: {},
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      closedAt: null,
    };
    getPenalties()[penalty.id] = penalty;
    return penalty;
  }

  const cardIdsOf = (p) => cardsOf([p]).map((c) => c.id);

  function close(id, status) {
    const p = getPenalties()[id];
    if (!p) fail(404, 'Ceza bulunamadı.');
    if (status === 'approved' && p.status !== 'awaiting') {
      fail(409, p.status === 'active' ? 'Sporcu ceza puanını henüz tamamlamadı.' : 'Bu ceza zaten kapatılmış.');
    }
    if (status === 'cancelled' && !isOpen(p)) fail(409, 'Bu ceza zaten kapatılmış.');
    p.status = status;
    p.closedAt = p.updatedAt = new Date().toISOString();
    return p;
  }

  /**
   * Kartın ceza durumu; cezası hiç yoksa null.
   * @returns {{ status: 'active'|'awaiting'|'cleared', points: number, remaining: number, deducted: number }|null}
   */
  function infoFor(athlete) {
    const open = penaltiesOf(athlete).filter(isOpen);
    const deducted = deductionOf(athlete.id);
    if (!open.length) return deducted ? { status: 'cleared', points: 0, remaining: 0, deducted } : null;
    const points = sum(open.map((p) => p.points));
    const remaining = points - sum(open.map(paidOf));
    return { status: remaining > 0 ? 'active' : 'awaiting', points, remaining, deducted };
  }

  /** Gerekçe herkese açık sıralamaya konmaz; yalnızca sporcunun kendisine gider. */
  function privateInfoFor(athlete) {
    const info = infoFor(athlete);
    if (!info) return null;
    return { ...info, reasons: penaltiesOf(athlete).filter((p) => isOpen(p) && p.reason).map((p) => p.reason) };
  }

  const isProfileHeld = (profileId) => all().some((p) => isOpen(p) && p.profileId === profileId);

  const isHeld = (info) => info?.status === 'active' || info?.status === 'awaiting';

  /** Cezası düşülmüş puan. Yönetici sonradan seri silse bile eksiye inmez. */
  const netScore = (athlete) => Math.max(0, athlete.totalScore - deductionOf(athlete.id));

  /** Ekranda görünen puan: borç sürerken kalan borç, onay beklerken 0 */
  function shownScore(athlete) {
    const info = infoFor(athlete);
    if (info?.status === 'active') return -info.remaining;
    return info?.status === 'awaiting' ? 0 : netScore(athlete);
  }

  const adminList = () =>
    all()
      .sort((a, b) => byCreation(b, a))
      .map(({ ownerKeyHash, payments, ...p }) => {
        const cards = cardsOf([{ ...p, ownerKeyHash }]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return { ...p, paid: sum(Object.values(payments)), cardId: cards[0]?.id || null };
      });

  return { settle, give, close, cardIdsOf, infoFor, privateInfoFor, isHeld, isProfileHeld, deductionOf, netScore, shownScore, adminList };
}

/** Yedekten gelen cezaları ekler; aynı cezanın son güncellenen hali kalır. */
function mergePenalties(local, incoming) {
  const merged = { ...(local || {}) };
  for (const p of Object.values(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!p?.id || !p.payments) continue;
    if (!merged[p.id] || p.updatedAt > merged[p.id].updatedAt) merged[p.id] = p;
  }
  return merged;
}

module.exports = { createPenaltyStore, mergePenalties };
