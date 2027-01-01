'use strict';

/* ==========================================================================
   Hayalet Rakip: sporcu, kayıtlı bir seriye karşı düello yapar
   - Hayalet, skor kartında art arda atılmış en iyi 15 oku (3'erli 5 set) atar.
     Kendi rekoru her sporcuya açıktır; Altın Kemer sahibinin serisi yalnızca
     sahibi izin verdiyse kullanılır. İzin kalkınca süren düellolar da kapanır.
   - Kategoriler karışmaz: klasik ve makaralı, salon ve açık hava ayrıdır.
   - Maç kuralları lib/matches.js'ten gelir. Eşitlikte hayalet, kendi serisinden
     rastgele bir ok atar.
   - Sonuç skor kartını, sıralamayı, kemeri ve rekoru değiştirmez; son
     hareketten 24 saat sonra silinir.
   ========================================================================== */

const crypto = require('crypto');
const { photoUrl } = require('./profile-photos');
const { profileRef } = require('./safety');

const SETS = 5;
const ARROWS_PER_SET = 3;
const RUN_ARROWS = SETS * ARROWS_PER_SET;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MATCH_ID = 'r2-1';
const KINDS = ['own', 'belt'];

const points = (arrow) => (arrow === 'X' ? 10 : arrow === 'M' ? 0 : Number(arrow));
const sum = (values) => values.reduce((a, b) => a + b, 0);
const ghostError = (message) => Object.assign(new Error(message), { status: 400 });

/** Oklar kartta büyükten küçüğe durur; 6 okluk seri dengeli iki sete dağıtılır. */
function setsOf(end) {
  const count = Math.floor((end.arrows || []).length / ARROWS_PER_SET);
  return Array.from({ length: count }, (_, k) => ({ arrows: end.arrows.filter((_a, i) => i % count === k), at: end.recordedAt }));
}

const isBetter = (run, best) => !best || run.total > best.total || (run.total === best.total && run.xs > best.xs);

/** @returns {{ arrows: string[], total: number, xs: number, at: string }|null} art arda en iyi 15 ok */
function bestRunOf(ends) {
  const sets = (ends || []).flatMap(setsOf);
  let best = null;
  for (let i = 0; i + SETS <= sets.length; i += 1) {
    const window = sets.slice(i, i + SETS);
    const arrows = window.flatMap((s) => s.arrows);
    const run = { arrows, total: sum(arrows.map(points)), xs: arrows.filter((a) => a === 'X').length, at: window[SETS - 1].at };
    if (isBetter(run, best)) best = run;
  }
  return best;
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./matches').createMatchEngine>} deps.engine
 * @param {() => Record<string, object>} deps.getDuels        state.ghostDuels
 * @param {(id: string) => object|null} deps.getProfile
 * @param {(disciplineId: string) => object|null} deps.beltHolder  o yayın kemer sahibi (profil)
 * @param {(athleteId: string) => boolean} deps.isDueling      gerçek bir düelloda mı
 * @param {(profile: object) => void} deps.saveProfile
 * @param {() => void} deps.onChanged
 * @param {(athleteId: string, message: string) => void} deps.notify
 */
function createGhostRivals({ engine, getDuels, getProfile, beltHolder, isDueling, saveProfile, onChanged, notify }) {
  const matchOf = (duel) => duel.matches[0];
  const ownerOf = (duel) => matchOf(duel).a.athleteId;
  const mayUse = (profile) => Boolean(profile?.ghostConsentAt);

  function prune() {
    const duels = getDuels();
    for (const duel of Object.values(duels)) {
      const isOld = Date.now() - new Date(duel.updatedAt).getTime() >= KEEP_MS;
      const isWithdrawn = duel.ghost.kind === 'belt' && !mayUse(getProfile(duel.ghost.profileId));
      if (isOld || isWithdrawn) delete duels[duel.id];
    }
  }

  function duelsOf(athleteId) {
    prune();
    return Object.values(getDuels())
      .filter((d) => ownerOf(d) === athleteId)
      .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  }

  function profileRun(profile, disciplineId) {
    let best = null;
    for (const s of Object.values(profile?.sessions || {})) {
      if (s.disciplineId === disciplineId && s.run && isBetter(s.run, best)) best = s.run;
    }
    return best;
  }

  /** Misafirin geçmişi tutulmaz; rekoru açık kartındaki en iyi seridir. */
  function ownRun(me) {
    return me.profileId ? profileRun(getProfile(me.profileId), me.disciplineId) : bestRunOf(me.ends);
  }

  /** @returns {{ status: 'vacant'|'mine'|'private'|'empty'|'ready', holder: object|null, run: object|null }} */
  function beltRival(me) {
    const holder = beltHolder(me.disciplineId);
    if (!holder) return { status: 'vacant', holder: null, run: null };
    if (holder.id === me.profileId) return { status: 'mine', holder, run: null };
    if (!mayUse(holder)) return { status: 'private', holder, run: null };
    const run = profileRun(holder, me.disciplineId);
    return { status: run ? 'ready' : 'empty', holder, run };
  }

  function start(me, kind) {
    if (!KINDS.includes(kind)) throw ghostError('Hayalet rakibini seç.');
    if (isDueling(me.id)) throw ghostError('Önce süren düellonu bitir.');
    if (duelsOf(me.id).some((d) => !matchOf(d).winner)) throw ghostError('Önce süren hayalet düellonu bitir.');
    const rival = kind === 'own' ? { holder: null, run: ownRun(me) } : beltRival(me);
    if (!rival.run) throw ghostError(kind === 'own' ? 'Rekorun için aynı skor kartında art arda 15 ok atmış olmalısın.' : 'Kemer sahibinin serisi şu an kullanılamıyor.');
    const ranked = [me, { id: `ghost:${kind}`, name: rival.holder ? rival.holder.name : 'Rekorun' }];
    const duel = engine.create({ disciplineId: me.disciplineId, ranked, size: 2, firstTarget: 1, title: 'Hayalet Rakip' });
    duel.selfJudged = true;
    duel.ghost = { kind, profileId: rival.holder?.id || null, ...rival.run };
    getDuels()[duel.id] = duel;
    onChanged();
  }

  function requireDuel(me, duelId) {
    prune();
    const duel = Object.prototype.hasOwnProperty.call(getDuels(), duelId) ? getDuels()[duelId] : null;
    if (!duel || ownerOf(duel) !== me.id) throw ghostError('Düello bulunamadı.');
    return duel;
  }

  function submit(me, duelId, entry) {
    const duel = requireDuel(me, duelId);
    const { setIndex } = entry;
    const shootOff = entry.shootOff === true;
    engine.submit(duel, MATCH_ID, 'a', { shootOff, setIndex, arrows: entry.arrows });
    const match = matchOf(duel);
    // Yanıtı kaybolan istek yeniden gelirse hayalet ikinci kez atmaz
    if (!(shootOff ? match.shootOffs : match.sets)[setIndex].b) {
      const { arrows } = duel.ghost;
      const shot = shootOff ? [arrows[crypto.randomInt(arrows.length)]] : arrows.slice(setIndex * ARROWS_PER_SET, (setIndex + 1) * ARROWS_PER_SET);
      engine.submit(duel, MATCH_ID, 'b', { shootOff, setIndex, arrows: shot });
    }
    onChanged();
  }

  /** Karşıda bekleyen kimse yok: bırakılan düello sonuçsuz silinir. */
  function leave(me, duelId) {
    const duel = requireDuel(me, duelId);
    if (matchOf(duel).winner) return;
    delete getDuels()[duel.id];
    onChanged();
  }

  function setConsent(me, allowed) {
    const profile = getProfile(me.profileId);
    if (!profile) throw ghostError('Bu izin yalnızca kayıtlı sporcular içindir.');
    if (allowed === mayUse(profile)) return;
    if (allowed) profile.ghostConsentAt = new Date().toISOString();
    else {
      for (const duel of Object.values(getDuels())) {
        if (duel.ghost.profileId === profile.id && !matchOf(duel).winner) notify(ownerOf(duel), 'Kemer sahibi serisini paylaşmayı kapattı, hayalet düello sona erdi.');
      }
      delete profile.ghostConsentAt;
    }
    saveProfile(profile);
    onChanged();
  }

  // ---- Sporcunun ekranı ---------------------------------------------------
  /** Düello ekranının beklediği biçim. Hayaletin sıradaki okları hiçbir zaman gönderilmez. */
  function duelView(duel) {
    const match = engine.view(duel).matches[0];
    const rows = (list) => list.map((row) => ({ me: row.a, opponent: row.b, opponentReady: Boolean(row.b) }));
    const { phase, setIndex, score } = match.status;
    const { kind, profileId, total, xs } = duel.ghost;
    return {
      id: duel.id,
      disciplineId: duel.disciplineId,
      setSystem: duel.setSystem,
      createdAt: duel.createdAt,
      updatedAt: duel.updatedAt,
      ghost: { kind, total, xs },
      me: match.a.name,
      opponent: { id: null, ref: profileId ? profileRef(profileId) : '', name: match.b.name, online: true, photo: photoUrl(getProfile(profileId)) },
      sets: rows(match.sets),
      shootOffs: rows(match.shootOffs),
      phase,
      setIndex,
      score: { me: score.a, opponent: score.b },
      result: match.winner ? (match.winner === 'a' ? 'win' : 'loss') : null,
      forfeit: false,
      belt: null,
      canLeaveFreely: true,
    };
  }

  const runView = (run) => (run ? { total: run.total, xs: run.xs, at: run.at } : null);

  function snapshotFor(me) {
    const profile = getProfile(me.profileId);
    const { status, holder, run } = beltRival(me);
    return {
      athleteId: me.id,
      own: runView(ownRun(me)),
      belt: { status, ref: holder ? profileRef(holder.id) : '', name: holder?.name || '', photo: photoUrl(holder), run: runView(run) },
      consent: profile ? mayUse(profile) : null, // misafir izin veremez
      duels: duelsOf(me.id).map(duelView),
    };
  }

  return { start, submit, leave, setConsent, snapshotFor, prune };
}

module.exports = { createGhostRivals, bestRunOf, RUN_ARROWS };
