'use strict';

/* ==========================================================================
   Akıllı saat (Wear OS) bağlantısı
   - Saat ekranda 6 haneli kod gösterir, sporcu kodu telefonda kendi profiline
     girer. Saat bundan sonra yalnızca o profilin açık kartına (antrenman veya
     müsabaka) ve o kartın düello ve eleme maçlarına yazar.
   - Nabız sağlık verisidir: yalnızca profil sahibinin açık izniyle saklanır,
     herkese açık sıralama ve kart yanıtlarına hiç girmez. Final Gecesi
     perdesindeki canlı nabız ayrı izin ister ve saklanmaz (lib/final-night.js).
   ========================================================================== */

const crypto = require('crypto');
const { createAttemptLimiter } = require('./score-guard');

const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_OPEN_PAIRS = 500;
const HOLD_MS = 20 * 1000; // değişiklik yoksa saatin sorusu en çok bu kadar bekletilir
const RECHECK_MS = 1000;
const SEEN_MS = HOLD_MS + 20 * 1000;
const SHOT_DRIFT_MS = 3000; // geç ulaşan ATTIM sonraki sırayı harcamasın
const DUEL_APP = 5; // davet ekranları bu sürümle geldi
const LIVE_PULSE_APP = 6;
const RECENT_MATCH_MS = 30 * 60 * 1000;
const BPM_MIN = 30;
const BPM_MAX = 230;

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

/** Her atış için bir nabız; ölçülemeyen atış null kalır. */
function cleanShots(raw, arrowsPerEnd) {
  if (!Array.isArray(raw)) return [];
  const shots = raw
    .slice(0, arrowsPerEnd)
    .map((bpm) => (Number.isInteger(bpm) && bpm >= BPM_MIN && bpm <= BPM_MAX ? bpm : null));
  return shots.some((bpm) => bpm !== null) ? shots : [];
}

/**
 * @param {object} app Express
 * @param {object} deps
 * @param {Map} deps.pairs               Bekleyen kodlar: pairId -> { code, expiresAt, token }. Bütün kulüplerde ortaktır
 * @param {string} deps.tokenPrefix       Saatin anahtarının başına eklenen kulüp işareti
 * @param {object} deps.store            Profil deposu (lib/profiles.js)
 * @param {object} deps.disciplines
 * @param {(id: string) => object|undefined} deps.getAthlete
 * @param {(profileId: string) => object[]} deps.getAthletesOf Profilin bütün kartları
 * @param {(id: string) => boolean} deps.isPhoneOnline
 * @param {ReturnType<import('./duels').createDuelManager>} deps.duels
 * @param {(athlete: object) => { id: string, name: string, inDuel: boolean }[]} deps.rivalsOf Davet edilebilecek çevrimiçi rakipler
 * @param {ReturnType<import('./watch-matches').createWatchMatches>} deps.matches Düello ve eleme maçları
 * @param {ReturnType<import('./final-night').createFinalNight>} deps.finalNight Canlı nabzın gittiği yayın
 * @param {() => boolean} deps.isCompetitionLocked
 * @param {(arrow: string) => number} deps.points
 * @param {(athlete: object, payload: object) => object} deps.submitEnd  Telefonla aynı seri kayıt yolu
 * @param {(athlete: object) => void} deps.onSubmitted                   Açık telefona yeni kartı gönderir
 * @param {(athlete: object) => object|null} [deps.clockFor]   Sporcunun resmî süre sayacı: { id, phase, label, remainingMs, totalMs, running, halted }
 * @param {(athlete: object) => boolean} [deps.clockShot]      Sıralı atışta sırayı rakibe geçirir
 * @returns {{ isActive: (athleteId: string) => boolean, clockChanged: () => void }}
 *   isActive: sporcunun saati şu an açık mı. clockChanged: bekleyen saatlere yeni durumu hemen gönderir.
 */
function mountWatchRoutes(app, { pairs, tokenPrefix, store, disciplines, getAthlete, getAthletesOf, isPhoneOnline, duels, rivalsOf, matches, finalNight, isCompetitionLocked, points, submitEnd, onSubmitted, shownScore = (athlete) => athlete.totalScore, clockFor = () => null, clockShot = () => false }) {
  const waiting = new Set(); // değişiklik bekleyen saat istekleri
  const lastSeen = new Map(); // athleteId -> saatin son sorduğu an
  const codeGuesses = createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 8, maxTotal: 100 });

  function prunePairs() {
    for (const [id, pair] of pairs) if (pair.expiresAt < Date.now()) pairs.delete(id);
  }

  const handle = (fn) => (req, res) => {
    try {
      res.json({ ok: true, ...fn(req) });
    } catch (err) {
      if (!err.status) console.error('[WATCH]', err.message);
      res
        .status(err.status || 500)
        .json({ ok: false, error: err.status ? err.message : 'Saat işlemi tamamlanamadı.', ...err.extra });
    }
  };

  function bearer(req) {
    const header = String(req.headers.authorization || '');
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  }

  function requireWatch(req) {
    const [profileId, secret] = bearer(req).split('.');
    const { profile, notReady } = store.resolveWatch(profileId, hash(secret || ''));
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Saatin bağlantısı kaldırılmış. Yeniden eşleştirin.');
    return profile;
  }

  function requireProfile(req) {
    const { profile, notReady } = store.resolveToken(bearer(req));
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  }

  function ownAthlete(profile, id) {
    const athlete = getAthlete(id);
    return athlete && athlete.profileId === profile.id ? athlete : null;
  }

  /** Maç ekranı 0.4 ile geldi; eski saat uygulaması yalnızca skor kartını tanır. */
  const appVersion = (req) => Number(req.headers['x-okzar-watch']) || 0;
  const knowsMatches = (version) => version >= 4;

  /**
   * Saatin göstereceği kart. Profil iki cihazda veya sekmede açık olabilir; arkadaki sekme yeniden
   * bağlanınca activeCardId ona döner. Bu yüzden süren maç ve bekleyen davet hangi karttaysa o seçilir.
   */
  function currentAthlete(profile, version) {
    const active = ownAthlete(profile, profile.activeCardId);
    if (!active || !knowsMatches(version)) return active;
    const cards = [active, ...getAthletesOf(profile.id).filter((a) => a.id !== active.id)];
    const playing = cards
      .map((athlete) => ({ athlete, at: new Date(matches.view(athlete.id).updatedAt || 0).getTime() }))
      .filter(({ athlete, at }) => at && (athlete === active || isPhoneOnline(athlete.id) || Date.now() - at < RECENT_MATCH_MS))
      .sort((a, b) => b.at - a.at)[0];
    if (playing) return playing.athlete;
    return cards.find((a) => a !== active && isPhoneOnline(a.id) && duels.invitesOf(a.id).incoming) || active;
  }

  /** Süren düello veya eleme maçı skor kartının önüne geçer. */
  function view(profile, version) {
    const athlete = currentAthlete(profile, version);
    const state = { ...cardView(profile, athlete, knowsMatches(version)), clock: athlete ? clockFor(athlete) : null };
    if (athlete && version >= DUEL_APP) state.duel = duels.invitesOf(athlete.id);
    if (version >= LIVE_PULSE_APP) state.livePulse = finalNight.allowsPulse(profile) && finalNight.isWatched();
    // Kalan süre kendiliğinden azalır, değişiklik sayılmaz
    const key = hash(JSON.stringify({ ...state, clock: state.clock && { ...state.clock, remainingMs: 0 } })).slice(0, 16);
    return { ...state, version: key };
  }

  function cardView(profile, athlete, withMatches) {
    const base = { name: profile.name, pulseConsent: Boolean(profile.watch.pulseConsentAt) };
    if (!athlete) return { ...base, card: null, reason: 'none' };
    lastSeen.set(athlete.id, Date.now());
    const match = withMatches ? matches.view(athlete.id).card : null;
    const finished = withMatches ? getAthletesOf(profile.id).flatMap((a) => matches.view(a.id).finished) : [];
    if (match) return { ...base, card: match, finished };
    const isCompetition = athlete.mode === 'competition';
    const disc = disciplines[athlete.disciplineId];
    return {
      ...base,
      finished,
      card: {
        id: athlete.id,
        kind: athlete.mode,
        locked: isCompetition && isCompetitionLocked(),
        discipline: disc.shortName,
        arrowsPerEnd: disc.arrowsPerEnd,
        endsCompleted: athlete.endsCompleted,
        targetEnds: isCompetition ? disc.officialEnds : athlete.trainingTargetEnds || 0,
        totalScore: shownScore(athlete), // cezalı sporcuda kalan borç eksi görünür
        averagePerArrow: athlete.averagePerArrow,
        isComplete: athlete.isComplete,
      },
    };
  }

  // ---- Saatin çağırdığı uçlar ----------------------------------------------
  app.post('/api/watch/pair/start', handle(() => {
    prunePairs();
    if (pairs.size >= MAX_OPEN_PAIRS) throw httpError(429, 'Şu an çok fazla eşleştirme var. Birazdan tekrar deneyin.');
    const used = new Set([...pairs.values()].map((p) => p.code));
    let code;
    do code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    while (used.has(code));
    const pairId = crypto.randomBytes(24).toString('hex');
    pairs.set(pairId, { code, expiresAt: Date.now() + PAIR_TTL_MS, token: null });
    return { pairId, code, expiresInSec: PAIR_TTL_MS / 1000 };
  }));

  app.post('/api/watch/pair/poll', handle((req) => {
    prunePairs();
    const pair = pairs.get(String(req.body?.pairId || ''));
    if (!pair) throw httpError(410, 'Kodun süresi doldu.');
    return { token: pair.token };
  }));

  /** Saatin son gördüğü sürüm hâlâ güncelse yanıt, bir şey değişene kadar bekletilir. */
  app.get('/api/watch/state', (req, res) => {
    const deadline = Date.now() + HOLD_MS;
    const answer = handle((r) => {
      const profile = requireWatch(r);
      store.setWatchApp(profile, appVersion(r));
      return view(profile, appVersion(r));
    });
    const isReady = () => {
      if (!req.query.seen || Date.now() >= deadline) return true;
      try {
        return view(requireWatch(req), appVersion(req)).version !== req.query.seen;
      } catch {
        return true; // hatayı answer yanıtlar
      }
    };
    if (isReady()) return answer(req, res);
    const waiter = () => {
      if (!isReady()) return;
      waiting.delete(waiter);
      answer(req, res);
    };
    waiting.add(waiter);
    return res.on('close', () => waiting.delete(waiter));
  });

  const recheck = () => [...waiting].forEach((waiter) => waiter());
  setInterval(recheck, RECHECK_MS).unref();

  app.post('/api/watch/shot', handle((req) => {
    const athlete = currentAthlete(requireWatch(req), appVersion(req));
    const clock = athlete && clockFor(athlete);
    const isCurrent = clock && clock.id === req.body?.clockId && Math.abs(clock.remainingMs - Number(req.body.remainingMs)) < SHOT_DRIFT_MS;
    return { passed: Boolean(isCurrent && clockShot(athlete)) };
  }));

  app.post('/api/watch/pulse', handle((req) => ({ shown: finalNight.pulse(requireWatch(req), req.body?.cardId, req.body?.bpm) })));

  // Düello: rakip listesi, davet, yanıt
  app.get('/api/watch/rivals', handle((req) => {
    const athlete = currentAthlete(requireWatch(req), appVersion(req));
    return { rivals: athlete ? rivalsOf(athlete) : [] };
  }));

  app.post('/api/watch/duel', handle((req) => {
    const profile = requireWatch(req);
    const athlete = currentAthlete(profile, appVersion(req));
    if (!athlete) throw httpError(409, 'Önce telefonda antrenmanı veya müsabakayı aç.');
    const { action, opponentId, inviteId } = req.body || {};
    if (action === 'invite') duels.invite(athlete, String(opponentId || ''));
    else if (action === 'accept' || action === 'decline') duels.respond(athlete, String(inviteId || ''), action === 'accept');
    else if (action === 'cancel') duels.cancelInvite(athlete);
    else throw httpError(400, 'Geçersiz düello işlemi.');
    return view(profile, appVersion(req));
  }));

  app.post('/api/watch/end', handle((req) => {
    const profile = requireWatch(req);
    const { clientEndId, arrows, shots, round } = req.body || {};
    const cardId = String(req.body?.cardId || '');
    if (!/^[0-9a-f]{24}$/.test(String(clientEndId || ''))) throw httpError(400, 'Geçersiz seri kimliği.');
    const consent = Boolean(profile.watch.pulseConsentAt);

    if (matches.isMatchId(cardId)) {
      const saved = matches.submit(cardId, String(round || ''), arrows, (id) => ownAthlete(profile, id));
      if (!saved) throw httpError(409, 'Bu maç artık açık değil. Set kaydedilmedi.');
      profile.activeCardId = saved.athleteId; // maç bitince saat bu maçın kartında kalsın
      const endTotal = saved.arrows.reduce((sum, arrow) => sum + points(arrow), 0);
      const cleaned = consent ? cleanShots(shots, saved.arrows.length) : [];
      if (cleaned.length > 0) store.addMatchPulse(profile, cardId, saved, { endTotal, shots: cleaned });
      return { ...view(profile, appVersion(req)), endTotal };
    }

    // Telefonda bu arada başka karta geçilse de seri, atıldığı karta yazılır
    const athlete = ownAthlete(profile, cardId);
    if (!athlete) throw httpError(409, 'Bu kart artık açık değil. Seri kaydedilmedi.');
    const result = submitEnd(athlete, { arrows, clientEndId });
    if (!result.ok) throw httpError(422, result.error);
    const cleaned = consent
      ? cleanShots(shots, disciplines[athlete.disciplineId].arrowsPerEnd)
      : [];
    if (cleaned.length > 0) store.addPulse(profile, athlete.id, result.lastEnd, cleaned);
    onSubmitted(athlete);
    return { ...view(profile, appVersion(req)), endTotal: result.lastEnd.endTotal };
  }));

  // ---- Telefondaki "Saatim" bölümünün çağırdığı uçlar ----------------------
  app.post('/api/profile/watch', handle((req) => {
    const profile = requireProfile(req);
    const wait = codeGuesses.blockedFor(profile.id);
    if (wait) throw httpError(429, `Çok fazla hatalı kod girildi. ${Math.ceil(wait / 60)} dakika sonra tekrar deneyin.`);
    prunePairs();
    const code = String(req.body?.code || '').replace(/\D/g, '');
    const pair = [...pairs.values()].find((p) => p.code === code && !p.token);
    if (!pair) {
      codeGuesses.fail(profile.id);
      throw httpError(404, 'Kod bulunamadı. Saatteki güncel kodu girin.');
    }
    codeGuesses.succeed(profile.id);
    const secret = crypto.randomBytes(32).toString('hex');
    finalNight.dropPulse(profile.id);
    store.linkWatch(profile, { keyHash: hash(secret), pulseConsent: req.body?.pulseConsent === true });
    pair.token = `${tokenPrefix}${profile.id}.${secret}`;
    return { watch: store.watchView(profile) };
  }));

  app.put('/api/profile/watch', handle((req) => {
    const profile = requireProfile(req);
    if (!profile.watch) throw httpError(404, 'Bağlı saat yok.');
    const { pulseConsent, livePulseConsent } = req.body || {};
    if (typeof livePulseConsent === 'boolean') {
      store.setLivePulseConsent(profile, livePulseConsent);
      if (!livePulseConsent) finalNight.dropPulse(profile.id);
      recheck();
    } else store.setPulseConsent(profile, pulseConsent === true);
    return { watch: store.watchView(profile) };
  }));

  app.delete('/api/profile/watch', handle((req) => {
    const profile = requireProfile(req);
    store.unlinkWatch(profile);
    finalNight.dropPulse(profile.id);
    return { watch: null };
  }));

  app.delete('/api/profile/pulse', handle((req) => {
    store.deletePulse(requireProfile(req));
    return {};
  }));

  return {
    isActive: (athleteId) => Date.now() - (lastSeen.get(athleteId) || 0) < SEEN_MS,
    clockChanged: recheck,
  };
}

module.exports = { mountWatchRoutes };
