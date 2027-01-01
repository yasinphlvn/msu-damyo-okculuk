'use strict';

/* ==========================================================================
   Kalıcı Sporcu Profilleri
   Hesaplar state.profiles içinde tutulur ve Drive yedeğine dahil edilir.
   Her profil, oturumlarının özetini kendi içinde saklar; ham atış kayıtları
   (athletes / history / archives) silinse de profil istatistikleri kalır.
   ========================================================================== */

const crypto = require('crypto');
const { promisify } = require('util');
const { buildProgress } = require('./progress');
const { dayOf } = require('../public/js/training-rules');
const { buildPulseAnalysis, matchRounds } = require('./pulse-analysis');
const { saveBow, isBowType } = require('./bow-card');
const { photoUrl, photoStatus, publishWaiting } = require('./profile-photos');
const { refuseBadWords } = require('./word-filter');
const { forgetPerson } = require('./safety');
const { weeksOf } = require('./honors');
const { bestRunOf, RUN_ARROWS } = require('./ghosts');
const { createAttemptLimiter } = require('./score-guard');

const scrypt = promisify(crypto.scrypt);

const TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 72;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_CLIENT = 8;
const LOGIN_MAX_PER_USERNAME = 40;
const MAX_PULSE_MATCHES = 100;
const LATEST_WATCH_APP = 6; // wear/app/build.gradle.kts içindeki versionCode
const CONSENT_TEXT = '2027-01-01'; // public/acik-riza.html değişince ilerletilir
const MAX_PLOTTED_SESSIONS = 30; // ok yerleri yalnızca en yeni oturumlarda saklanır

const NOT_READY_ERROR =
  "Kayıtlı profiller Google Drive'dan henüz yüklenemedi. Lütfen birazdan tekrar deneyin; bu sırada profilsiz atış yapabilirsiniz.";

const PENDING_ERROR = 'Kaydın antrenörünün onayını bekliyor. Onaylanınca atışa başlayabilirsin.';

// Kulübe geçerken bireysel profilden taşınmayanlar: kimlik ve giriş kulüp kaydınındır; izinler,
// saat ve antrenör kararları yeni kulüpte baştan verilir
const NOT_CARRIED = [
  'id', 'username', 'name', 'rankTitle', 'department', 'branch', 'createdAt', 'updatedAt', 'approval', 'sessions',
  'passwordSalt', 'passwordHash', 'tokenKey', 'recovery', 'resetAskedAt', 'watch', 'activeCardId', 'joinedClub',
  'coach', 'plan', 'advice', 'photoPending', 'photoRejectedAt', 'ghostConsentAt',
];
const RECOVERY_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // birbirine benzeyen harf ve rakam yok
const RECOVERY_LENGTH = 12;
const cleanRecovery = (raw) => String(raw || '').toLocaleUpperCase('en-US').replace(/[^A-Z0-9]/g, '');
const SOLO_FORGOT_ERROR = 'Bireysel hesabın şifresi kurtarma koduyla yenilenir. Bireysel Okçu ekranında Giriş bölümündeki "Şifremi unuttum" düğmesine bas.';

const TR_ASCII = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c' };

function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/[ışğüöç]/g, (ch) => TR_ASCII[ch]);
}

function cleanText(raw, max) {
  return String(raw || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function timeOf(iso) {
  return new Date(iso || 0).getTime() || 0;
}

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

/**
 * @param {object} deps
 * @param {object} deps.disciplines          Kategori tanımları (hedef puan sınırı için)
 * @param {() => object} deps.getState       Güncel state (yeniden atanabildiği için fonksiyon)
 * @param {() => boolean} deps.isReady       Drive geri yüklemesi bitti mi, ya da yerel veri zaten var mı
 * @param {() => void} deps.persist          Diske yaz + Drive yedeğini tetikle
 * @param {(name: string) => string} deps.normalizeNameKey
 * @param {() => boolean} deps.needsApproval   Yeni profil antrenör onayını beklesin mi
 * @param {boolean} deps.isSolo              Bireysel Okçu alanı mı (antrenörü yoktur)
 * @param {(id: string) => object|null} deps.getSoloProfile Sporcunun bireysel profili; kayıtlar hazır değilse hata verir
 */
function createProfileStore({ disciplines, getState, isReady, persist, normalizeNameKey, needsApproval, isSolo = false, getSoloProfile = () => null }) {
  const registerLimiter = createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: isSolo ? 60 : 200, maxTotal: isSolo ? 600 : Infinity });
  const forgotLimiter = createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 20, maxTotal: 300 });
  const loginFailures = new Map(); // anahtar -> { count, resetAt }
  const deletedIds = new Set(); // bu süreçte bilerek silinen profil ve oturumlar

  function profiles() {
    const state = getState();
    if (!state.profiles || typeof state.profiles !== 'object') state.profiles = {};
    return state.profiles;
  }

  function findByUsername(username) {
    return Object.values(profiles()).find((p) => p.username === username) || null;
  }

  // ---- Şifre ve oturum anahtarı ------------------------------------------
  async function setPassword(profile, password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await scrypt(password, salt, 32);
    profile.passwordSalt = salt;
    profile.passwordHash = hash.toString('hex');
    // Anahtar değişince eski cihazlardaki oturumlar geçersiz olur
    profile.tokenKey = crypto.randomBytes(24).toString('hex');
    delete profile.watch;
    delete profile.resetAskedAt;
  }

  async function passwordMatches(profile, password) {
    const actual = await scrypt(String(password || ''), profile.passwordSalt, 32);
    const expected = Buffer.from(profile.passwordHash, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }

  function validatePassword(password) {
    const pw = typeof password === 'string' ? password : '';
    if (pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX) {
      throw httpError(400, `Şifre ${PASSWORD_MIN}-${PASSWORD_MAX} karakter olmalıdır.`);
    }
    return pw;
  }

  // Anahtar profilin içinde (ve yedekte) durduğu için girişler yeniden başlatmada düşmez
  function sign(profile, body) {
    return crypto.createHmac('sha256', profile.tokenKey).update(body).digest('base64url');
  }

  function issueToken(profile) {
    const body = `${profile.id}.${Date.now() + TOKEN_TTL_MS}`;
    return `${body}.${sign(profile, body)}`;
  }

  /** @returns {{ profile: object|null, notReady: boolean }} */
  function resolveToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return { profile: null, notReady: false };
    const [id, exp, sig] = parts;
    const profile = Object.prototype.hasOwnProperty.call(profiles(), id) ? profiles()[id] : null;
    if (!profile) return { profile: null, notReady: !isReady() };
    const expected = Buffer.from(sign(profile, `${id}.${exp}`));
    const given = Buffer.from(sig);
    const valid =
      given.length === expected.length && crypto.timingSafeEqual(given, expected) && Number(exp) > Date.now();
    return { profile: valid ? profile : null, notReady: false };
  }

  // ---- Akıllı saat (lib/watch.js) -----------------------------------------
  /** @returns {{ profile: object|null, notReady: boolean }} */
  function resolveWatch(profileId, keyHash) {
    const all = profiles();
    const profile = Object.prototype.hasOwnProperty.call(all, profileId) ? all[profileId] : null;
    if (!profile) return { profile: null, notReady: !isReady() };
    return { profile: profile.watch?.keyHash === keyHash ? profile : null, notReady: false };
  }

  // updatedAt ilerlemezse yedekle birleştirme eski saat bilgisini geri getirir
  function touch(profile) {
    profile.updatedAt = new Date().toISOString();
    persist();
  }

  /** Hangi açık rıza metnine ne zaman izin verildiği; saat kaldırılsa da nabız kayıtlarıyla birlikte durur. */
  function noteConsent(profile, kind, allowed = true) {
    const consents = { ...profile.consents };
    if (allowed) consents[kind] = { at: new Date().toISOString(), text: CONSENT_TEXT };
    else delete consents[kind];
    profile.consents = consents;
  }

  function linkWatch(profile, { keyHash, pulseConsent }) {
    const now = new Date().toISOString();
    profile.watch = { keyHash, linkedAt: now, pulseConsentAt: pulseConsent ? now : null };
    if (pulseConsent) noteConsent(profile, 'pulse');
    touch(profile);
  }

  function setPulseConsent(profile, allowed) {
    profile.watch.pulseConsentAt = allowed ? new Date().toISOString() : null;
    noteConsent(profile, 'pulse', allowed);
    if (allowed) touch(profile);
    else deletePulse(profile); // rıza geri alınınca kayıtlar da silinir
  }

  /** Final Gecesi perdesindeki canlı nabız; kayıt izninden ayrıdır. */
  function setLivePulseConsent(profile, allowed) {
    profile.watch.livePulseConsentAt = allowed ? new Date().toISOString() : null;
    noteConsent(profile, 'livePulse', allowed);
    touch(profile);
  }

  function unlinkWatch(profile) {
    delete profile.watch;
    touch(profile);
  }

  function addPulse(profile, sessionId, end, shots) {
    const session = profile.sessions[sessionId];
    session.pulse = {
      ...session.pulse,
      [end.clientEndId]: { endNumber: end.endNumber, endTotal: end.endTotal, shots },
    };
    persist();
  }

  /** Düello ve eleme setleri skor kartına girmediği için nabızları ayrı durur. */
  function addMatchPulse(profile, matchId, { kind, disciplineId, createdAt, round }, { endTotal, shots }) {
    const all = profile.matchPulse || {};
    const rounds = { ...all[matchId]?.rounds, [round]: { endTotal, shots } };
    const next = { ...all, [matchId]: { kind, disciplineId, createdAt, updatedAt: new Date().toISOString(), rounds } };
    const newest = Object.entries(next).sort(([, a], [, b]) => timeOf(b.updatedAt) - timeOf(a.updatedAt));
    profile.matchPulse = Object.fromEntries(newest.slice(0, MAX_PULSE_MATCHES));
    touch(profile);
  }

  function saveBowCard(profile, type, body) {
    if (!isBowType(type)) throw httpError(404, 'Yay türü bulunamadı.');
    const bow = saveBow(profile.bows?.[type], type, body, new Date().toISOString());
    profile.bows = { ...profile.bows, [type]: bow };
    touch(profile);
  }

  /** Değerlendirme için ok yerleri; ham kayıt arşive gidince de profilde kalır. */
  function plotOf(ends) {
    const plot = (ends || [])
      .filter((end) => end.hits)
      .map(({ recordedAt, arrows, hits, nums, wind }) => ({ recordedAt, arrows, hits, ...(nums ? { nums } : {}), ...(wind ? { wind } : {}) }));
    return plot.length > 0 ? { plot } : {};
  }

  /** Yük takibi için gün başına ok sayısı */
  function daysOf(ends) {
    const days = {};
    for (const end of ends || []) {
      const day = dayOf(timeOf(end.recordedAt));
      days[day] = (days[day] || 0) + (end.arrows || []).length;
    }
    return days;
  }

  function dropOldPlots(profile) {
    Object.values(profile.sessions)
      .filter((s) => s.plot)
      .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
      .slice(MAX_PLOTTED_SESSIONS)
      .forEach((s) => delete s.plot);
  }

  /** @returns {{ kind: string, updatedAt: string, rows: object[] }|null} En son atılan nabızlı kart veya maç */
  function latestPulse(profile) {
    const cards = Object.values(profile.sessions || {})
      .filter((s) => s.pulse)
      .map((s) => ({
        kind: s.mode,
        updatedAt: s.updatedAt,
        rows: Object.values(s.pulse)
          .sort((a, b) => a.endNumber - b.endNumber)
          .map(({ endNumber, endTotal, shots }) => ({ label: String(endNumber), endTotal, shots })),
      }));
    const matches = Object.values(profile.matchPulse || {}).map((m) => ({
      kind: m.kind,
      updatedAt: m.updatedAt,
      rows: matchRounds(m).map(({ label, endTotal, shots }) => ({ label, endTotal, shots })),
    }));
    return [...cards, ...matches].sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))[0] || null;
  }

  function deletePulse(profile) {
    delete profile.matchPulse;
    for (const session of Object.values(profile.sessions || {})) delete session.pulse;
    touch(profile);
  }

  function watchView(profile) {
    return profile.watch
      ? {
          linkedAt: profile.watch.linkedAt,
          pulseConsent: Boolean(profile.watch.pulseConsentAt),
          livePulseConsent: Boolean(profile.watch.livePulseConsentAt),
          // Hiç bağlanmamış saatin sürümü bilinmez
          outdated: profile.watch.app !== undefined && profile.watch.app < LATEST_WATCH_APP,
        }
      : null;
  }

  /** Saatteki uygulamanın sürümü. 0.4'ten eskiler sürüm bildirmez ve 0 görünür. */
  function setWatchApp(profile, app) {
    if (profile.watch.app === app) return;
    profile.watch.app = app;
    touch(profile);
  }

  /** Düzeltilen serinin puanı güncellenir, silinen serinin nabzı da silinir. */
  function keepPulse(previous, ends) {
    const kept = {};
    for (const end of ends || []) {
      const pulse = Object.entries(previous || {}).find(([id]) => id === end.clientEndId)?.[1];
      if (pulse) kept[end.clientEndId] = { ...pulse, endNumber: end.endNumber, endTotal: end.endTotal };
    }
    return Object.keys(kept).length > 0 ? { pulse: kept } : {};
  }

  // ---- Deneme sınırı ------------------------------------------------------
  function failureCount(key) {
    const entry = loginFailures.get(key);
    if (!entry) return 0;
    if (entry.resetAt < Date.now()) {
      loginFailures.delete(key);
      return 0;
    }
    return entry.count;
  }

  function noteFailure(key) {
    if (loginFailures.size > 5000) {
      for (const [k, v] of loginFailures) if (v.resetAt < Date.now()) loginFailures.delete(k);
    }
    const count = failureCount(key);
    const resetAt = count ? loginFailures.get(key).resetAt : Date.now() + LOGIN_WINDOW_MS;
    loginFailures.set(key, { count: count + 1, resetAt });
  }

  // ---- Hesap işlemleri ----------------------------------------------------
  async function register({ username, password, name, rankTitle, department, branch, client }) {
    if (!isReady()) throw httpError(503, NOT_READY_ERROR, { notReady: true });
    // Toplu sahte kayıt sınırlanır; bireysel kaydı onaylayan kimse olmadığı için orada sınır daha dar
    if (registerLimiter.blockedFor(client)) throw httpError(429, 'Çok fazla kayıt yapıldı. Bir saat sonra tekrar deneyin.');
    const cleanUsername = normalizeUsername(username);
    if (!/^[a-z0-9._-]{3,24}$/.test(cleanUsername)) {
      throw httpError(400, 'Kullanıcı adı 3-24 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi içerebilir.');
    }
    const cleanName = cleanText(name, 60);
    if (cleanName.length < 2) throw httpError(400, 'Lütfen geçerli bir Ad Soyad girin (en az 2 karakter).');
    refuseBadWords(cleanUsername);
    const pw = validatePassword(password);
    const takenError = () =>
      httpError(409, "Bu kullanıcı adı zaten kayıtlı. Profil sizinse Giriş Yap'ı kullanın, değilse başka bir ad seçin.", {
        usernameTaken: true,
      });
    if (findByUsername(cleanUsername)) throw takenError();

    const now = new Date().toISOString();
    const profile = {
      id: crypto.randomUUID(),
      username: cleanUsername,
      name: cleanName,
      rankTitle: cleanText(rankTitle, 40),
      department: cleanText(department, 40),
      branch: cleanText(branch, 40),
      createdAt: now,
      updatedAt: now,
      sessions: {},
      ...(needsApproval() ? { approval: 'pending' } : {}),
    };
    await setPassword(profile, pw);
    // Şifre hesaplanırken aynı ad başka bir istekle alınmış olabilir
    if (findByUsername(cleanUsername)) throw takenError();
    profiles()[profile.id] = profile;
    registerLimiter.fail(client); // her kayıt sayılır
    persist();
    return profile;
  }

  // ---- Bireysel alan ile kulüp arasında geçiş -------------------------------
  /** Aynı kişiyi buraya da ekler: kimliği ve şifresi aynı kalır, kulüpte antrenör onayını bekler. */
  function adopt(source) {
    if (!isReady()) throw httpError(503, NOT_READY_ERROR, { notReady: true });
    const existing = Object.prototype.hasOwnProperty.call(profiles(), source.id) ? profiles()[source.id] : null;
    if (existing) return existing;
    let username = source.username;
    for (let n = 2; findByUsername(username); n += 1) username = `${source.username.slice(0, 21)}${n}`;
    const now = new Date().toISOString();
    const { id, name, rankTitle, department, branch, passwordSalt, passwordHash, tokenKey } = source;
    const profile = {
      id, username, name, rankTitle, department, branch, passwordSalt, passwordHash, tokenKey,
      createdAt: now,
      updatedAt: now,
      sessions: {},
      ...(needsApproval() ? { approval: 'pending' } : {}),
    };
    if (!isSolo && !isPending(profile)) bringSoloHistory(profile);
    deletedIds.delete(id); // reddedilen sporcu yeniden başvurabilir
    profiles()[id] = profile;
    persist();
    return profile;
  }

  /** Bireysel geçmişi kulüp profiline kopyalar; bu oturumlar kulübün haftalık yarışına girmez. */
  function bringSoloHistory(profile) {
    const own = getSoloProfile(profile.id);
    if (!own) return;
    const copy = JSON.parse(JSON.stringify(own));
    const sessions = Object.fromEntries(Object.entries(copy.sessions || {}).map(([id, s]) => [id, { ...s, solo: true }]));
    for (const key of NOT_CARRIED) delete copy[key];
    if (copy.load) copy.load.shareShoulder = false; // omuz kaydını antrenörle paylaşma izni ayrıca sorulur
    Object.assign(profile, copy);
    profile.sessions = { ...sessions, ...profile.sessions };
    dropOldPlots(profile);
  }

  // ---- Kurtarma kodu (yalnızca bireysel hesap: şifreyi yenileyecek antrenör yok) ---
  async function newRecoveryCode(profile) {
    const code = Array.from({ length: RECOVERY_LENGTH }, () => RECOVERY_LETTERS[crypto.randomInt(RECOVERY_LETTERS.length)]).join('');
    const salt = crypto.randomBytes(16).toString('hex');
    profile.recovery = { salt, hash: (await scrypt(code, salt, 32)).toString('hex'), at: new Date().toISOString() };
    touch(profile);
    return code.match(/.{4}/g).join('-');
  }

  /** @returns {Promise<{ profile: object, recoveryCode: string }>} kod bir kez kullanılır, yenisi verilir */
  async function recover({ username, code, newPassword, client }) {
    const cleanUsername = normalizeUsername(username);
    const keys = [`kurtar:${cleanUsername}|${client}`, `kurtar:${cleanUsername}`];
    if (failureCount(keys[0]) >= LOGIN_MAX_PER_CLIENT || failureCount(keys[1]) >= LOGIN_MAX_PER_USERNAME) {
      throw httpError(429, 'Çok fazla hatalı deneme yapıldı. Lütfen 15 dakika sonra tekrar deneyin.');
    }
    if (!isReady()) throw httpError(503, NOT_READY_ERROR, { notReady: true });
    const profile = findByUsername(cleanUsername);
    const stored = profile?.recovery;
    const actual = stored && (await scrypt(cleanRecovery(code), stored.salt, 32));
    if (!stored || !crypto.timingSafeEqual(actual, Buffer.from(stored.hash, 'hex'))) {
      keys.forEach(noteFailure);
      throw httpError(401, 'Kullanıcı adı veya kurtarma kodu hatalı.');
    }
    const pw = validatePassword(newPassword);
    if (profile.recovery !== stored) throw httpError(401, 'Kullanıcı adı veya kurtarma kodu hatalı.'); // aynı kod iki kez gönderildi
    delete profile.recovery;
    await setPassword(profile, pw);
    return { profile, recoveryCode: await newRecoveryCode(profile) };
  }

  async function login({ username, password, client }) {
    const cleanUsername = normalizeUsername(username);
    const clientKey = `${cleanUsername}|${client}`;
    if (
      failureCount(clientKey) >= LOGIN_MAX_PER_CLIENT ||
      failureCount(cleanUsername) >= LOGIN_MAX_PER_USERNAME
    ) {
      throw httpError(429, 'Çok fazla hatalı deneme yapıldı. Lütfen 15 dakika sonra tekrar deneyin.');
    }
    const profile = findByUsername(cleanUsername);
    if (!profile && !isReady()) throw httpError(503, NOT_READY_ERROR, { notReady: true });
    // Kayıt ekranı da adın alınıp alınmadığını söylediği için bu ayrım yeni bir bilgi sızdırmaz
    if (!profile) {
      throw httpError(401, `"${cleanUsername}" adıyla kayıtlı profil yok. Yazımını kontrol et ya da Kayıt Ol'u kullan.`, { unknownUser: true });
    }
    if (!(await passwordMatches(profile, password))) {
      noteFailure(clientKey);
      noteFailure(cleanUsername);
      throw httpError(401, 'Şifre hatalı. Unuttuysan "Şifremi unuttum" düğmesine bas.');
    }
    loginFailures.delete(clientKey);
    dismissReset(profile); // şifresini hatırlamış
    return profile;
  }

  /** Girişi açık sporcudan, geri alınamaz bir işlemden önce şifresini yeniden ister. */
  async function confirmPassword(profile, password, client) {
    const clientKey = `${profile.username}|${client}`;
    if (failureCount(clientKey) >= LOGIN_MAX_PER_CLIENT) throw httpError(429, 'Çok fazla hatalı deneme yapıldı. Lütfen 15 dakika sonra tekrar deneyin.');
    if (await passwordMatches(profile, password)) return;
    noteFailure(clientKey);
    noteFailure(profile.username);
    throw httpError(403, 'Şifre hatalı. Hesabın silinmedi.');
  }

  /** Şifresini unutan sporcuyu antrenörüne bildirir. Şifre burada değişmez: isteği yapanın kim olduğu bilinmez. */
  function askReset({ username, client }) {
    if (isSolo) throw httpError(409, SOLO_FORGOT_ERROR, { unknownUser: !findByUsername(normalizeUsername(username)) });
    if (forgotLimiter.blockedFor(client)) throw httpError(429, 'Çok fazla istek gönderildi. Bir saat sonra tekrar deneyin.');
    const cleanUsername = normalizeUsername(username);
    const profile = findByUsername(cleanUsername);
    if (!profile && !isReady()) throw httpError(503, NOT_READY_ERROR, { notReady: true });
    forgotLimiter.fail(client); // her istek sayılır
    if (!profile) throw httpError(404, `"${cleanUsername}" adıyla kayıtlı profil yok. Yazımını kontrol et.`, { unknownUser: true });
    if (profile.resetAskedAt) return;
    profile.resetAskedAt = new Date().toISOString();
    touch(profile);
  }

  function dismissReset(profile) {
    if (!profile.resetAskedAt) return;
    delete profile.resetAskedAt;
    touch(profile);
  }

  async function update(profile, { name, rankTitle, department, branch, currentPassword, newPassword }) {
    let cleanName = profile.name;
    if (typeof name === 'string') {
      cleanName = cleanText(name, 60);
      if (cleanName.length < 2) throw httpError(400, 'Lütfen geçerli bir Ad Soyad girin (en az 2 karakter).');
    }
    if (newPassword) {
      const pw = validatePassword(newPassword);
      if (!(await passwordMatches(profile, currentPassword))) throw httpError(400, 'Mevcut şifre hatalı.');
      await setPassword(profile, pw);
    }
    profile.name = cleanName;
    if (typeof rankTitle === 'string') profile.rankTitle = cleanText(rankTitle, 40);
    if (typeof department === 'string') profile.department = cleanText(department, 40);
    if (typeof branch === 'string') profile.branch = cleanText(branch, 40);
    profile.updatedAt = new Date().toISOString();

    const state = getState();
    for (const rec of [...Object.values(state.athletes || {}), ...Object.values(state.history || {})]) {
      if (rec.profileId !== profile.id) continue;
      rec.name = profile.name;
      rec.rankTitle = profile.rankTitle;
      if (rec.nameKey) rec.nameKey = normalizeNameKey(profile.name);
    }
    persist();
    return profile;
  }

  /** Drive arşivine giden atışlar eski adı taşır; sporcunun kayıtları raporlarda bölünmesin. */
  function withCurrentIdentity(rec) {
    const profile = rec.profileId ? profiles()[rec.profileId] : null;
    if (!profile) return rec;
    return { ...rec, name: profile.name, nameKey: normalizeNameKey(profile.name), rankTitle: profile.rankTitle || '' };
  }

  async function adminResetPassword(id) {
    const profile = profiles()[id];
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    const temporaryPassword = String(crypto.randomInt(10000000, 100000000));
    await setPassword(profile, temporaryPassword);
    profile.updatedAt = new Date().toISOString();
    for (const key of loginFailures.keys()) {
      if (key === profile.username || key.startsWith(`${profile.username}|`)) loginFailures.delete(key);
    }
    persist();
    return temporaryPassword;
  }

  /** Antrenörün hedefleri ve notu */
  function setCoach(id, { weeklyArrows, targetScores, note }) {
    const profile = profiles()[id];
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    const goal = (raw, max, label) => {
      if (raw === '' || raw === null || raw === undefined) return 0;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > max) throw httpError(400, `${label} 0 ile ${max} arasında bir tam sayı olmalı.`);
      return n;
    };
    const scores = {};
    for (const [disciplineId, disc] of Object.entries(disciplines)) {
      const target = goal(targetScores?.[disciplineId], disc.maxScore, `${disc.shortName} hedefi`);
      if (target) scores[disciplineId] = target;
    }
    const goals = { weeklyArrows: goal(weeklyArrows, 5000, 'Haftalık ok hedefi'), targetScores: scores };
    const now = new Date().toISOString();
    const sameGoals = JSON.stringify(profile.coach?.goals) === JSON.stringify(goals);
    profile.coach = { goals, goalsSetAt: sameGoals ? profile.coach.goalsSetAt : now, note: String(note || '').trim().slice(0, 500) };
    profile.updatedAt = now;
    persist();
  }

  // Onay alanı olmayan profiller bu özellikten önce açılmıştır ve onaylı sayılır
  const isPending = (profile) => profile.approval === 'pending';

  function approve(id) {
    const profile = Object.prototype.hasOwnProperty.call(profiles(), id) ? profiles()[id] : null;
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    bringSoloHistory(profile);
    delete profile.approval;
    touch(profile);
  }

  function remove(id) {
    if (!profiles()[id]) throw httpError(404, 'Profil bulunamadı.');
    delete profiles()[id];
    deletedIds.add(id);
    const state = getState();
    for (const rec of [...Object.values(state.athletes || {}), ...Object.values(state.history || {})]) {
      if (rec.profileId === id) delete rec.profileId;
    }
    for (const day of Object.values(state.attendance || {})) delete day.marks[id];
    forgetPerson(state, id);
    persist();
  }

  // ---- Oturum özetleri ----------------------------------------------------
  function recordSession(rec) {
    const profile = rec && rec.profileId ? profiles()[rec.profileId] : null;
    if (!profile) return;
    if (!profile.sessions) profile.sessions = {};
    if (!rec.arrowsShot) {
      delete profile.sessions[rec.id];
      return;
    }
    const hits = {};
    for (const end of rec.ends || []) {
      for (const arrow of end.arrows || []) hits[arrow] = (hits[arrow] || 0) + 1;
    }
    profile.sessions[rec.id] = {
      id: rec.id,
      sessionTitle: rec.sessionTitle || '',
      mode: rec.mode,
      disciplineId: rec.disciplineId,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      totalScore: rec.totalScore,
      arrowsShot: rec.arrowsShot,
      endsCompleted: rec.endsCompleted,
      averagePerArrow: rec.averagePerArrow,
      bestEndScore: rec.bestEndScore,
      tensAndXs: rec.tensAndXs,
      xs: rec.xs,
      hits,
      ...keepPulse(profile.sessions[rec.id]?.pulse, rec.ends),
      ...plotOf(rec.ends),
      days: daysOf(rec.ends),
      weeks: weeksOf(rec.ends),
      run: bestRunOf(rec.ends),
      endTotals: (rec.ends || []).map((end) => end.endTotal),
    };
    dropOldPlots(profile);
  }

  /** Hayalet Rakip'ten önceki oturumların en iyi serisi ham kayıtlardan bir kez hesaplanır. */
  function sessionsWithoutRun() {
    return Object.values(profiles())
      .flatMap((p) => Object.values(p.sessions || {}))
      .filter((s) => s.run === undefined && s.arrowsShot >= RUN_ARROWS);
  }

  /** Yalnızca yönetici bir atış kaydını bilerek kalıcı sildiğinde çağrılır. */
  function forgetSession(recordId) {
    deletedIds.add(recordId);
    for (const profile of Object.values(profiles())) {
      if (profile.sessions) delete profile.sessions[recordId];
    }
  }

  // ---- Yedekten birleştirme -----------------------------------------------
  /**
   * Yerel ve yedekteki profilleri birleştirir; hiçbir profili silmez.
   * skipDeleted: bu süreçte bilerek silinenler yedekten geri gelmesin
   */
  function mergeFrom(incoming, { skipDeleted = false } = {}) {
    if (!incoming || typeof incoming !== 'object') return;
    const local = profiles();
    for (const cloud of Object.values(incoming)) {
      if (!cloud || !cloud.id || !cloud.username || !cloud.passwordHash || !cloud.passwordSalt || !cloud.tokenKey) {
        continue;
      }
      if (getState().erasures?.[cloud.id]) continue; // hesabını kendisi sildi (lib/erasure.js)
      if (skipDeleted && deletedIds.has(cloud.id)) continue;
      const mine = Object.prototype.hasOwnProperty.call(local, cloud.id) ? local[cloud.id] : null;
      const sessions = { ...(cloud.sessions || {}) };
      if (skipDeleted) for (const id of Object.keys(sessions)) if (deletedIds.has(id)) delete sessions[id];
      for (const [id, s] of Object.entries(mine?.sessions || {})) {
        if (!sessions[id] || timeOf(s.updatedAt) >= timeOf(sessions[id].updatedAt)) sessions[id] = s;
      }
      if (!mine) {
        local[cloud.id] = { ...cloud, sessions };
        continue;
      }
      // Aynı nesne korunur: o sırada süren bir istek profili elinde tutuyor olabilir
      if (timeOf(cloud.updatedAt) > timeOf(mine.updatedAt)) {
        for (const key of Object.keys(mine)) delete mine[key];
        Object.assign(mine, cloud);
      }
      mine.sessions = sessions;
    }
    Object.values(local).forEach(publishWaiting);
    // İki kopyada ayrı ayrı alınmış aynı kullanıcı adı: önce kaydolan adı korur
    const used = new Set();
    const byAge = Object.values(local).sort(
      (a, b) => timeOf(a.createdAt) - timeOf(b.createdAt) || a.id.localeCompare(b.id)
    );
    for (const p of byAge) {
      const base = p.username;
      for (let n = 2; used.has(p.username); n += 1) p.username = `${base}${n}`;
      used.add(p.username);
    }
  }

  // ---- Dışarı verilen görünümler (şifre alanları asla çıkmaz) -------------
  function summarize(profile) {
    const sessions = Object.values(profile.sessions || {}).sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt));
    const hits = {};
    const byDiscipline = {};
    const totals = { sessions: sessions.length, arrows: 0, score: 0, tensAndXs: 0, xs: 0 };
    for (const s of sessions) {
      totals.arrows += s.arrowsShot || 0;
      totals.score += s.totalScore || 0;
      totals.tensAndXs += s.tensAndXs || 0;
      totals.xs += s.xs || 0;
      for (const [arrow, n] of Object.entries(s.hits || {})) hits[arrow] = (hits[arrow] || 0) + n;
      const d = (byDiscipline[s.disciplineId] = byDiscipline[s.disciplineId] || {
        disciplineId: s.disciplineId,
        sessions: 0,
        arrows: 0,
        score: 0,
        bestScore: 0,
      });
      d.sessions += 1;
      d.arrows += s.arrowsShot || 0;
      d.score += s.totalScore || 0;
      d.bestScore = Math.max(d.bestScore, s.totalScore || 0);
    }
    const avg = (score, arrows) => (arrows > 0 ? Number((score / arrows).toFixed(2)) : 0);
    return {
      totals: { ...totals, averagePerArrow: avg(totals.score, totals.arrows) },
      hits,
      disciplines: Object.values(byDiscipline).map((d) => ({ ...d, averagePerArrow: avg(d.score, d.arrows) })),
      sessions,
    };
  }

  const progress = (profile) => buildProgress(profile, Date.now(), disciplines);
  const pulseAnalysis = (profile) => buildPulseAnalysis(profile, disciplines);

  function publicProfile(profile) {
    return {
      id: profile.id,
      username: profile.username,
      name: profile.name,
      rankTitle: profile.rankTitle || '',
      department: profile.department || '',
      branch: profile.branch || '',
      createdAt: profile.createdAt,
      photo: photoUrl(profile),
      pending: isPending(profile),
    };
  }

  /** @param {(profile: object) => string[]} getFlags */
  function listForAdmin(getFlags) {
    return Object.values(profiles())
      .map((p) => {
        const { totals, sessions } = summarize(p);
        const { weekly, last30, previous30, goals } = progress(p);
        return {
          ...publicProfile(p),
          totals,
          lastShotAt: sessions[0]?.updatedAt || null,
          coach: p.coach || null,
          weekly,
          last30,
          previous30,
          goals,
          flags: getFlags(p),
          resetAsked: Boolean(p.resetAskedAt),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  /** Yöneticinin bütün kulüpler tablosu */
  const listForSite = () =>
    Object.values(profiles()).map((p) => {
      const { totals, sessions } = summarize(p);
      const { name, username, pending } = publicProfile(p);
      return { id: p.id, name, username, pending, resetAsked: Boolean(p.resetAskedAt), sessions: totals.sessions, arrows: totals.arrows, average: totals.averagePerArrow, lastShotAt: sessions[0]?.updatedAt || null };
    });

  /** Bütün oturumlardaki ok sayısı ve son atış */
  function totals() {
    const sessions = Object.values(profiles()).flatMap((p) => Object.values(p.sessions || {}));
    return {
      arrows: sessions.reduce((sum, s) => sum + (s.arrowsShot || 0), 0),
      lastShotAt: sessions.map((s) => s.updatedAt).sort((a, b) => timeOf(b) - timeOf(a))[0] || null,
    };
  }

  return {
    isPending,
    approve,
    pendingCount: () => Object.values(profiles()).filter(isPending).length,
    listForSite,
    totals,
    PENDING_ERROR,
    adopt,
    newRecoveryCode,
    recover,
    register,
    login,
    confirmPassword,
    askReset,
    dismissReset,
    resetCount: () => Object.values(profiles()).filter((p) => p.resetAskedAt).length,
    update,
    withCurrentIdentity,
    adminResetPassword,
    setCoach,
    remove,
    issueToken,
    resolveToken,
    resolveWatch,
    linkWatch,
    noteConsent,
    setPulseConsent,
    setLivePulseConsent,
    unlinkWatch,
    addPulse,
    addMatchPulse,
    latestPulse,
    deletePulse,
    watchView,
    setWatchApp,
    progress,
    pulseAnalysis,
    saveBowCard,
    touch,
    getById: (id) => (Object.prototype.hasOwnProperty.call(profiles(), id) ? profiles()[id] : null),
    recordSession,
    sessionsWithoutRun,
    forgetSession,
    isDeleted: (id) => deletedIds.has(id),
    deletedProfiles: () => [...deletedIds],
    mergeFrom,
    summarize,
    publicProfile,
    listForAdmin,
    NOT_READY_ERROR,
  };
}

/** HTTP uç noktalarını bağlar. */
function mountProfileRoutes(app, { store, requireAdmin, refuseJoinCode, onChange, onEditedByAdmin, getAdminInfo, getTraining, getFlags, seasonStory, eraseAccount, isSolo = false }) {
  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!err.status) console.error('[PROFILE]', err.message);
      res
        .status(err.status || 500)
        .json({ ok: false, error: err.status ? err.message : 'Profil işlemi sırasında bir hata oluştu.', ...err.extra });
    }
  };

  const requireProfile = (req) => {
    const header = String(req.headers.authorization || '');
    const { profile, notReady } = store.resolveToken(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  };

  const fullView = (profile) => ({ profile: store.publicProfile(profile), photoStatus: photoStatus(profile), stats: store.summarize(profile), progress: store.progress(profile), hasRecovery: Boolean(profile.recovery), watch: store.watchView(profile), pulseAnalysis: store.pulseAnalysis(profile), latestPulse: store.latestPulse(profile), bows: profile.bows || {}, ...getTraining(profile) });

  app.post('/api/profile/register', handle(async (req, res) => {
    const body = req.body || {};
    const refused = refuseJoinCode(body.joinCode, req.ip, 'Kayıt için geçerli katılım şifresi gereklidir.');
    if (refused) throw httpError(refused.status, refused.error, { codeRequired: true });
    let profile;
    try {
      profile = await store.register({ ...body, client: req.ip });
    } catch (err) {
      if (!err.extra?.usernameTaken) throw err;
      // Hesabını kendi şifresiyle yeniden açmaya çalışan kişi doğrudan girer
      const existing = await store
        .login({ username: body.username, password: body.password, client: req.ip })
        .catch(() => null);
      if (!existing) throw err;
      return res.json({ ok: true, existing: true, token: store.issueToken(existing), ...fullView(existing) });
    }
    const recovery = isSolo ? { recoveryCode: await store.newRecoveryCode(profile) } : {};
    onChange();
    res.status(201).json({ ok: true, token: store.issueToken(profile), ...fullView(profile), ...recovery });
  }));

  if (isSolo) {
    app.post('/api/profile/recovery-code', handle(async (req, res) => {
      const recoveryCode = await store.newRecoveryCode(requireProfile(req));
      res.json({ ok: true, recoveryCode });
    }));
    app.post('/api/profile/recover', handle(async (req, res) => {
      const { username, code, newPassword } = req.body || {};
      const { profile, recoveryCode } = await store.recover({ username, code, newPassword, client: req.ip });
      res.json({ ok: true, token: store.issueToken(profile), ...fullView(profile), recoveryCode });
    }));
  }

  app.post('/api/profile/login', handle(async (req, res) => {
    const { username, password } = req.body || {};
    const profile = await store.login({ username, password, client: req.ip });
    res.json({ ok: true, token: store.issueToken(profile), ...fullView(profile) });
  }));

  app.post('/api/profile/forgot', handle(async (req, res) => {
    store.askReset({ username: req.body?.username, client: req.ip });
    onChange();
    res.json({ ok: true });
  }));

  app.get('/api/profile/me', handle(async (req, res) => {
    res.json({ ok: true, ...fullView(requireProfile(req)) });
  }));

  app.get('/api/profile/season', handle(async (req, res) => {
    res.json({ ok: true, ...seasonStory.view(requireProfile(req), String(req.query.id || '')) });
  }));

  app.get('/api/profile/moment', handle(async (req, res) => {
    const { session = '', belt = '' } = req.query;
    res.json({ ok: true, moment: seasonStory.moment(requireProfile(req), { session: String(session), belt: String(belt) }) });
  }));

  app.put('/api/profile/me', handle(async (req, res) => {
    const profile = await store.update(requireProfile(req), req.body || {});
    onChange();
    res.json({ ok: true, token: store.issueToken(profile), ...fullView(profile) });
  }));

  const erasing = new Set();
  app.post('/api/profile/delete', handle(async (req, res) => {
    const profile = requireProfile(req);
    await store.confirmPassword(profile, req.body?.password, req.ip);
    if (erasing.has(profile.id)) throw httpError(409, 'Hesabın şu an siliniyor.');
    erasing.add(profile.id);
    try {
      await eraseAccount(profile);
    } finally {
      erasing.delete(profile.id);
    }
    res.json({ ok: true });
  }));

  app.put('/api/profile/bows/:type', handle(async (req, res) => {
    const profile = requireProfile(req);
    store.saveBowCard(profile, req.params.type, req.body);
    res.json({ ok: true, bows: profile.bows });
  }));

  app.get('/api/admin/profiles', requireAdmin, handle(async (req, res) => {
    res.json({ ok: true, profiles: store.listForAdmin(getFlags), ...getAdminInfo() });
  }));

  // Şifre bu yoldan değişmez; onun için sıfırlama var
  app.put('/api/admin/profiles/:id', requireAdmin, handle(async (req, res) => {
    const profile = store.getById(req.params.id);
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    const { name, department, branch, rankTitle } = req.body || {};
    await store.update(profile, { name, department, branch, rankTitle });
    onChange();
    onEditedByAdmin(profile);
    res.json({ ok: true, profile: store.publicProfile(profile) });
  }));

  app.post('/api/admin/profiles/:id/reset-password', requireAdmin, handle(async (req, res) => {
    const temporaryPassword = await store.adminResetPassword(req.params.id);
    onChange();
    res.json({ ok: true, temporaryPassword });
  }));

  app.delete('/api/admin/profiles/:id/reset-request', requireAdmin, handle(async (req, res) => {
    const profile = store.getById(req.params.id);
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    store.dismissReset(profile);
    onChange();
    res.json({ ok: true });
  }));

  app.put('/api/admin/profiles/:id/coach', requireAdmin, handle(async (req, res) => {
    store.setCoach(req.params.id, req.body || {});
    res.json({ ok: true });
  }));

  app.post('/api/admin/profiles/:id/approve', requireAdmin, handle(async (req, res) => {
    store.approve(req.params.id);
    onChange();
    res.json({ ok: true });
  }));

  app.delete('/api/admin/profiles/:id', requireAdmin, handle(async (req, res) => {
    store.remove(req.params.id);
    onChange();
    res.json({ ok: true });
  }));
}

module.exports = { createProfileStore, mountProfileRoutes, normalizeUsername };
