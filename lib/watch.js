'use strict';

/* ==========================================================================
   Akıllı saat (Wear OS) bağlantısı
   - Saat ekranda 6 haneli kod gösterir, sporcu kodu telefonda kendi profiline
     girer. Saat bundan sonra yalnızca o profilin açık antrenman kartına yazar.
   - Nabız sağlık verisidir: yalnızca profil sahibinin açık izniyle saklanır,
     herkese açık sıralama ve kart yanıtlarına hiç girmez.
   ========================================================================== */

const crypto = require('crypto');
const { createAttemptLimiter } = require('./score-guard');

const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_OPEN_PAIRS = 500;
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
 * @param {object} deps.store            Profil deposu (lib/profiles.js)
 * @param {object} deps.disciplines
 * @param {(id: string) => object|undefined} deps.getAthlete
 * @param {(athlete: object, payload: object) => object} deps.submitEnd  Telefonla aynı seri kayıt yolu
 * @param {(athlete: object) => void} deps.onSubmitted                   Açık telefona yeni kartı gönderir
 */
function mountWatchRoutes(app, { store, disciplines, getAthlete, submitEnd, onSubmitted }) {
  const pairs = new Map(); // pairId -> { code, expiresAt, token, name }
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

  /** Sporcunun telefonda en son açtığı kart. Saat yalnızca antrenmanda puan yazar. */
  function openCard(profile) {
    const athlete = getAthlete(profile.activeCardId);
    if (!athlete || athlete.profileId !== profile.id) return { athlete: null, reason: 'none' };
    if (athlete.mode !== 'training') return { athlete: null, reason: 'competition' };
    return { athlete, reason: null };
  }

  function view(profile) {
    const { athlete, reason } = openCard(profile);
    const base = { name: profile.name, pulseConsent: Boolean(profile.watch.pulseConsentAt) };
    if (!athlete) return { ...base, card: null, reason };
    const disc = disciplines[athlete.disciplineId];
    return {
      ...base,
      card: {
        id: athlete.id,
        discipline: disc.shortName,
        arrowsPerEnd: disc.arrowsPerEnd,
        endsCompleted: athlete.endsCompleted,
        targetEnds: athlete.trainingTargetEnds || 0,
        totalScore: athlete.totalScore,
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

  app.get('/api/watch/state', handle((req) => view(requireWatch(req))));

  app.post('/api/watch/end', handle((req) => {
    const profile = requireWatch(req);
    const { cardId, clientEndId, arrows, shots } = req.body || {};
    if (!/^[0-9a-f]{24}$/.test(String(clientEndId || ''))) throw httpError(400, 'Geçersiz seri kimliği.');
    // Telefonda bu arada başka karta geçilse de seri, atıldığı karta yazılır
    const athlete = getAthlete(String(cardId || ''));
    if (!athlete || athlete.profileId !== profile.id || athlete.mode !== 'training') {
      throw httpError(409, 'Bu antrenman artık açık değil. Seri kaydedilmedi.');
    }
    const result = submitEnd(athlete, { arrows, clientEndId });
    if (!result.ok) throw httpError(422, result.error);
    const cleaned = profile.watch.pulseConsentAt
      ? cleanShots(shots, disciplines[athlete.disciplineId].arrowsPerEnd)
      : [];
    if (cleaned.length > 0) store.addPulse(profile, athlete.id, result.lastEnd, cleaned);
    onSubmitted(athlete);
    return { ...view(profile), endTotal: result.lastEnd.endTotal };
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
    store.linkWatch(profile, { keyHash: hash(secret), pulseConsent: req.body?.pulseConsent === true });
    pair.token = `${profile.id}.${secret}`;
    return { watch: store.watchView(profile) };
  }));

  app.put('/api/profile/watch', handle((req) => {
    const profile = requireProfile(req);
    if (!profile.watch) throw httpError(404, 'Bağlı saat yok.');
    store.setPulseConsent(profile, req.body?.pulseConsent === true);
    return { watch: store.watchView(profile) };
  }));

  app.delete('/api/profile/watch', handle((req) => {
    store.unlinkWatch(requireProfile(req));
    return { watch: null };
  }));

  app.delete('/api/profile/pulse', handle((req) => {
    store.deletePulse(requireProfile(req));
    return {};
  }));
}

module.exports = { mountWatchRoutes };
