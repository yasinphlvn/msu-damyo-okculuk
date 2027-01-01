/**
 * Tek bir kulübün tamamı: verisi, Drive yedeği, uçları ve canlı bağlantıları.
 * server.js her kulüp için ayrı bir örnek kurar; kulüpler birbirinin verisine erişemez.
 */
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');
const { createProfileStore, mountProfileRoutes } = require('./profiles');
const { mountWatchRoutes } = require('./watch');
const { createWatchMatches } = require('./watch-matches');
const scoreGuard = require('./score-guard');
const { csvCell: escapeCsv, asPlainText } = require('./csv');
const { createDriveArchive, canonicalJson, recordTime } = require('./drive-archive');
const { RETRY_DELAYS_MS } = require('./database');
const { createMatchEngine, mergeBrackets } = require('./matches');
const { createDuelManager } = require('./duels');
const { createShotClock, collectSeconds } = require('./shot-clock');
const { createRangeBoard } = require('./range-board');
const { isFromEarlierDay } = require('./card-day');
const { withLateEnds } = require('./late-ends');
const { sortWithPlot } = require('./arrow-plot');
const { mountTrainingRoutes } = require('./training');
const { buildWeeklySummary } = require('./weekly-summary');
const { createPenaltyStore, mergePenalties } = require('./penalties');
const { mountPhotoRoutes, photoUrl, readImage } = require('./profile-photos');
const { mountSafety, mergeReports, mergeBlocks, forgetPerson, cardRef } = require('./safety');
const { wordFilter, hasBadWords, MESSAGE: BAD_WORDS_ERROR } = require('./word-filter');
const { createActivityLog, mergeActivity } = require('./activity');
const { mountAnnouncements, mergeAnnouncements } = require('./announcements');
const { createPush } = require('./push');
const { mountAttendance, mergeAttendance } = require('./attendance');
const { createTokenIssuer } = require('./signed-token');
const { createCoachStore, mountCoachRoutes, mergeCoaches } = require('./coaches');
const { createHonors, mergeHonors, upgradeHonors, emptyHonors } = require('./honors');
const { createFinalNight } = require('./final-night');
const { createGhostRivals, bestRunOf } = require('./ghosts');
const { createSeasonStory } = require('./season-story');
const { mergeErasures, cardsOf, forget, isErasedRecord, scrubCopy } = require('./erasure');

function normalizePublicUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

function getLocalLanIPs() {
  const interfaces = os.networkInterfaces();
  const preferred = [];
  const fallback = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!Array.isArray(addrs)) continue;
    const isVirtual = /^(docker|veth|br-|virbr|vmnet|vbox|lo|utun|tun|tap|tailscale)/i.test(name);
    for (const addr of addrs) {
      const family = typeof addr.family === 'string' ? addr.family : String(addr.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local APPA
      if (!isVirtual) {
        preferred.push(addr.address);
      } else {
        fallback.push(addr.address);
      }
    }
  }
  // Prefer private RFC1918 LAN addresses (192.168.x.x first, then 10.x.x.x, then 172.x.x.x)
  const rankIp = (ip) => {
    if (ip.startsWith('192.168.')) return 1;
    if (ip.startsWith('10.')) return 2;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 3;
    return 4;
  };
  preferred.sort((a, b) => rankIp(a) - rankIp(b));
  fallback.sort((a, b) => rankIp(a) - rankIp(b));
  return [...new Set([...preferred, ...fallback])];
}

function isLocalHostname(hostHeader) {
  const h = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return !h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0';
}

function clientIp(socket) {
  return String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || '').split(',')[0].trim();
}

function isLoopbackRequest(req) {
  if (req.headers['x-forwarded-for']) return false; // a proxy on this computer passes on strangers' requests
  const ip = String(req.socket?.remoteAddress || req.ip || '').toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// ============================================================================
// WORLD ARCHERY (WA) / TOF DISCIPLINE DEFINITIONS
// ============================================================================
const DISCIPLINES = {
  recurve_indoor: {
    id: 'recurve_indoor',
    order: 1,
    name: 'Klasik Yay — Kapalı Salon',
    shortName: 'Klasik Salon',
    bowType: 'Klasik Yay',
    bowCode: 'R',
    venue: 'Kapalı Salon',
    distance: '18m',
    targetFace: '40 cm (10 Bölge / 3-Spot)',
    distanceM: 18,
    faceRadiusCm: 20,
    faceMinRing: 1,
    arrowsPerEnd: 3,
    officialEnds: 20,
    halfEnds: 10,
    maxArrows: 60,
    maxScore: 600,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: false,
    ruleSummary: 'WA 18m Kapalı Salon: 20 seri × 3 ok (60 ok, maks 600 puan). X ve 10 = 10 puan. Eşitlikte önce 10+X, sonra X sayısına bakılır.',
  },
  recurve_outdoor: {
    id: 'recurve_outdoor',
    order: 2,
    name: 'Klasik Yay — Açık Hava',
    shortName: 'Klasik Açık',
    bowType: 'Klasik Yay',
    bowCode: 'R',
    venue: 'Açık Hava',
    distance: '70m',
    targetFace: '122 cm (10 Bölge)',
    distanceM: 70,
    faceRadiusCm: 61,
    faceMinRing: 1,
    arrowsPerEnd: 6,
    officialEnds: 12,
    halfEnds: 6,
    maxArrows: 72,
    maxScore: 720,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: false,
    ruleSummary: 'WA 720 Açık Hava (70m): 12 seri × 6 ok (72 ok, maks 720 puan). 122 cm hedef yüzü. Eşitlikte 10+X ve X sayısına bakılır.',
  },
  compound_indoor: {
    id: 'compound_indoor',
    order: 3,
    name: 'Makaralı Yay — Kapalı Salon',
    shortName: 'Makaralı Salon',
    bowType: 'Makaralı Yay',
    bowCode: 'C',
    venue: 'Kapalı Salon',
    distance: '18m',
    targetFace: '40 cm Triple Spot (İç 10)',
    distanceM: 18,
    faceRadiusCm: 20,
    faceMinRing: 6,
    arrowsPerEnd: 3,
    officialEnds: 20,
    halfEnds: 10,
    maxArrows: 60,
    maxScore: 600,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: true,
    ruleSummary: 'WA 18m Makaralı Salon: 20 seri × 3 ok (60 ok, maks 600 puan). WA kuralına göre sadece iç 10 (2 cm) halkası 10 puan, dış 10 halkası 9 puandır.',
  },
  compound_outdoor: {
    id: 'compound_outdoor',
    order: 4,
    name: 'Makaralı Yay — Açık Hava',
    shortName: 'Makaralı Açık',
    bowType: 'Makaralı Yay',
    bowCode: 'C',
    venue: 'Açık Hava',
    distance: '50m',
    targetFace: '80 cm 6-Halka (10-5)',
    distanceM: 50,
    faceRadiusCm: 40,
    faceMinRing: 5,
    arrowsPerEnd: 6,
    officialEnds: 12,
    halfEnds: 6,
    maxArrows: 72,
    maxScore: 720,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6', '5'],
    compoundInnerTen: false,
    ruleSummary: 'WA 50m Makaralı Açık Hava: 12 seri × 6 ok (72 ok, maks 720 puan). 80 cm 6-halka hedef yüzü. Eşitlikte 10+X ve X sayısına bakılır.',
  },
};
Object.setPrototypeOf(DISCIPLINES, null); // 'constructor' gibi bir ad dal sayılmasın

const DISCIPLINE_ORDER = ['recurve_indoor', 'recurve_outdoor', 'compound_indoor', 'compound_outdoor'];

const MODES = {
  competition: {
    id: 'competition',
    name: 'Müsabaka',
    description: 'Resmi World Archery seri limitli yarışma modu ve anlık kategori sıralaması',
  },
  training: {
    id: 'training',
    name: 'Antrenman',
    description: 'Esnek seri sayısı, ok ortalaması ve performans takibi',
  },
};

const ARROW_SCORE_MAP = {
  X: 10, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6,
  '5': 5, '4': 4, '3': 3, '2': 2, '1': 1, M: 0,
};

const ARROW_SORT_WEIGHT = {
  X: 11, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6,
  '5': 5, '4': 4, '3': 3, '2': 2, '1': 1, M: 0,
};

function hashAdminPin(pin, salt) {
  return crypto.scryptSync(String(pin), String(salt), 32).toString('hex');
}

/** @param {{ salt: string, hash: string }} stored */
function matchesAdminPin(pin, { salt, hash }) {
  const candidate = String(pin || '').trim();
  return Boolean(candidate) && crypto.timingSafeEqual(Buffer.from(hashAdminPin(candidate, salt)), Buffer.from(hash));
}
function createAdminPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    salt,
    hash: hashAdminPin(String(pin).trim(), salt),
    tokenSecret: crypto.randomBytes(24).toString('hex'),
    changedAt: new Date().toISOString(),
  };
}

const cleanClubName = (name) => String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
const isUsablePin = (pin) => pin.length >= 4 && pin.length <= 16 && !/\s/.test(pin);

/**
 * @param {object} deps
 * @param {string} deps.code                       Değişmeyen kulüp kodu
 * @param {boolean} deps.isFirst                   Kulüp ayrımından önceki kayıtların sahibi
 * @param {import('socket.io').Namespace} deps.nsp  Yalnızca bu kulübün canlı bağlantıları
 * @param {{ publicUrl: string }} deps.net         Sitenin dış adresi (bütün kulüplerde ortak)
 * @param {() => string} deps.getSharedDriveUrl
 * @param {(code: string) => Promise<void>} deps.requireDriveClubs Drive kodu kulüpleri tanımıyorsa hata verir
 * @param {Map} deps.watchPairs                    Saat eşleştirme kodları (saat, kulübünü henüz bilmez)
 * @param {{ name?: string, adminPin?: object }} deps.initial Yeni kulübün ilk adı ve PIN'i
 * @param {(token: string) => boolean} deps.isOwnerToken Site yöneticisinin oturumu mu (her kulübe girer)
 * @param {boolean} deps.isNew                    Kulüp şimdi açıldı: beklenecek yedeği yok
 * @param {() => boolean} deps.hasOwner            Yönetici şifresi belirlendi mi
 * @param {ReturnType<typeof import('./database').createDatabase>|null} deps.database Kalıcı veritabanı; yoksa kayıt yerel dosyada ve Drive'da
 * @param {object} deps.site                       Yalnızca ilk kulüpte: kulüp listesinin yedeği ({ backup, merge, driveChanged })
 * @param {object} deps.solo                       Yalnızca Bireysel Okçu alanında: { isReady, isWaitingForBackup, backup, joinedClub }.
 *   Antrenörü, sıralaması, kemeri ve kendi Drive klasörü yoktur; yedeği ilk kulübün yedeğinin içinde gider.
 * @param {(id: string) => Promise<void>} deps.eraseEverywhere Hesabı, kayıtlı olduğu bütün kulüplerden siler
 * @param {(id: string) => object|null} deps.getSoloProfile Kulübe katılan sporcunun bireysel profili
 */
function createClub({ code, isFirst, dataDir, nsp, appVersion, port, net, getSharedDriveUrl, requireDriveClubs, watchPairs, initial = {}, isOwnerToken, hasOwner, site, solo = null, getSoloProfile = () => null, eraseEverywhere, database, isNew = false }) {
  const isSolo = Boolean(solo);
  const DB_FILE = path.join(dataDir, 'archery-db.json');
  // Render's environment settings belong to the first club; the others are set up in the app
  const clubEnv = isFirst ? process.env : {};
  fs.mkdirSync(dataDir, { recursive: true });

  /** İlk kulüp kendi Drive adresini, diğerleri aynı Drive'da kendi klasörünü kullanır. */
  function driveUrl() {
    if (isSolo) return '';
    if (isFirst) return (state.settings.driveWebhookUrl || '').trim();
    const shared = getSharedDriveUrl();
    if (!shared) return '';
    const url = new URL(shared);
    url.searchParams.set('club', code);
    return url.href;
  }

  // An Apps Script that does not know clubs would answer with (or overwrite) the first club's files
  async function driveFetch(url, options) {
    if (!isFirst) await requireDriveClubs(code);
    return fetch(url, options);
  }

  // ============================================================================
  // PERSISTENT DATABASE STATE
  // ============================================================================
  function createDefaultState() {
    const today = new Date().toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const envJoinCode = String(clubEnv.JOIN_CODE || '').trim().toUpperCase().slice(0, 24);
    return {
      version: 2,
      settings: {
        sessionTitle: `OKZAR — ${today}`,
        adminPin: clubEnv.ADMIN_PIN || '2026',
        joinCode: envJoinCode,
        clubName: initial.name || '',
        clubLogo: '', // base64 JPEG, 256x256
        requireJoinCode: Boolean(envJoinCode),
        publicUrl: normalizePublicUrl(clubEnv.PUBLIC_URL || ''),
        tokenSecret: crypto.randomBytes(24).toString('hex'),
        competitionLocked: false,
        approveAthletes: !isSolo && process.env.ATHLETE_APPROVAL !== 'off', // new profiles wait for the coach
        clockPerArrowSec: 30,
        clockCollectSec: 90,
        clockBreak: false,
        driveWebhookUrl: clubEnv.GDRIVE_WEBHOOK_URL || '',
        driveAutoSync: true,
        driveFolderUrl: '',
        driveSheetUrl: '',
        lastDriveSyncAt: null,
        lastDriveSyncStatus: null,
      },
      athletes: {}, // athleteId -> AthleteRecord (active scoreboard)
      history: {},  // recordId -> Persistent HistoryRecord (moved to the Drive archive 24h after the last shot)
      archives: [], // historical archived sessions
      brackets: {}, // bracketId -> elimination bracket (kept until Admin deletes it)
      duels: {}, // duelId -> athlete-vs-athlete duel (deleted 24h after the last move)
      ghostDuels: {}, // duelId -> duel against a recorded run (deleted 24h after the last move, lib/ghosts.js)
      honors: emptyHonors(), // golden belts, counted duel wins and the published weekly winners (lib/honors.js)
      penalties: {}, // penaltyId -> penalty points owed by an athlete (kept after approval as a record)
      profiles: {}, // profileId -> registered athlete account + session summaries (never auto-deleted)
      reports: {}, // reportId -> complaint about an athlete (closed ones are dropped after 90 days, lib/safety.js)
      blocks: {}, // "from>to" -> athlete who blocked another one
      activity: [], // last changes made from the panels (the site's manager and lead coaches see them)
      coaches: {}, // coachId -> a coach's own sign-in (closed accounts stay, lib/coaches.js)
      announcements: {}, // announcementId -> notice from the Admin to everyone or to chosen athletes
      pushDevices: {}, // phone's notification address -> its athlete (never in the Drive backup, lib/push.js)
      erasures: {}, // profileId -> deleted account: random ids only, so an old backup cannot bring it back (lib/erasure.js)
      attendance: {}, // YYYY-MM-DD -> roll call of that day (lib/attendance.js)
      ...(isFirst ? { site: {} } : {}), // site owner's password and club list (lib/clubs.js)
      syncLogs: [], // last 25 Google Drive sync logs
    };
  }

  let state = createDefaultState();
  const vault = database
    ? database.forClub(code, {
        getState: () => ({ ...state, erasures: mergeErasures(state.erasures, pendingErasures) }),
        beforeSave: mergeLateRows,
        onStatus() {
          if (vault.status() === 'error') {
            writeFile();
            if (isBackupRead()) scheduleDriveAutoSync('database_error'); // Drive is the only lasting copy until it answers
          }
          broadcastAdminMeta();
        },
        onSaved: dropFile,
      })
    : null;
  let localDbLoaded = false; // false on a fresh disk whose Drive backup has not been read yet

  /** Sessions opened before the rename carry the old default title in the local DB and Drive backup. */
  function renameLegacyTitle(title) {
    return String(title).replace(/^MSÜ DAMYO Okçuluk(?= — |$)/, 'OKZAR');
  }

  function normalizeNameKey(name) {
    return String(name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('tr-TR');
  }

  // Registered athlete accounts. New sign-ups wait for the boot restore on a fresh disk,
  // otherwise a username that already exists in the Drive backup could be taken twice.
  const profileStore = createProfileStore({
    disciplines: DISCIPLINES,
    getState: () => state,
    isReady: () => isReady(),
    isSolo,
    getSoloProfile,
    persist: () => {
      saveDatabaseNow();
      if (isSolo) solo.backup('profile_changed');
      else if (state.settings.driveAutoSync) scheduleDriveAutoSync('profile_changed');
      else if (driveUrl()) syncToGoogleDrive('profile_changed').catch(() => {});
    },
    normalizeNameKey,
    needsApproval: () => !isSolo && state.settings.approveAthletes,
  });

  const penaltyStore = createPenaltyStore({
    getPenalties: () => state.penalties,
    getAthletes: () => state.athletes,
    getProfile: (id) => (id && state.profiles[id]) || null,
    normalizeNameKey,
  });

  const coachStore = createCoachStore({ getCoaches: () => state.coaches, clubCode: code });

  const honors = createHonors({
    getHonors: () => state.honors,
    getProfiles: () => state.profiles,
    disciplines: DISCIPLINES,
    isHeld: penaltyStore.isProfileHeld,
  });

  const seasonStory = createSeasonStory({
    disciplines: DISCIPLINES,
    getHonors: () => state.honors,
    getProfile: (id) => (id && state.profiles[id]) || null,
    deductionOf: penaltyStore.deductionOf,
    isHeld: penaltyStore.isProfileHeld,
  });

  // ============================================================================
  // ADMIN PIN SECURITY (salted scrypt hash — persisted locally AND in Drive backup
  // so a PIN changed from the panel survives Render restarts / disk wipes)
  // ============================================================================
  function setAdminPin(newPin, source = 'panel') {
    applyAdminPin(createAdminPin(newPin), source);
  }

  /** @param {ReturnType<typeof createAdminPin>} pin */
  function applyAdminPin(pin, source = 'panel') {
    state.settings.adminPinSalt = pin.salt;
    state.settings.adminPinHash = pin.hash;
    state.settings.tokenSecret = pin.tokenSecret;
    state.settings.adminPinChangedAt = pin.changedAt;
    state.settings.adminPinSource = source;
    state.settings.adminPin = null; // never keep plaintext PIN on disk
  }

  function ensureAdminPinHashed() {
    if (!isFirst) {
      // Chosen by the site owner; a restart that finds no backup must not fall back to a known default
      if (!state.settings.adminPinHash) applyAdminPin(initial.adminPin);
      return;
    }
    const forced = String(clubEnv.ADMIN_PIN_FORCE || '').trim();
    if (forced) {
      // Emergency recovery: Render env ADMIN_PIN_FORCE always wins
      if (!state.settings.adminPinHash || !verifyAdminPin(forced)) setAdminPin(forced, 'force');
      return;
    }
    if (!state.settings.adminPinHash || !state.settings.adminPinSalt) {
      const legacyPanelPin = state.settings.adminPin && state.settings.adminPin !== (clubEnv.ADMIN_PIN || '2026');
      setAdminPin(state.settings.adminPin || clubEnv.ADMIN_PIN || '2026', legacyPanelPin ? 'panel' : 'default');
    } else {
      state.settings.adminPin = null;
      const envPin = String(clubEnv.ADMIN_PIN || '').trim();
      if (state.settings.adminPinSource !== 'panel' && envPin && !verifyAdminPin(envPin)) {
        setAdminPin(envPin, 'default');
      }
    }
  }

  /** May coaches still enter with the club's shared password? The emergency PIN always opens it. */
  const isPinForced = () => Boolean(String(clubEnv.ADMIN_PIN_FORCE || '').trim());
  const isSharedLoginOpen = () => isPinForced() || state.settings.sharedLogin?.open !== false;
  function setSharedLogin(open) {
    state.settings.sharedLogin = { open, changedAt: new Date().toISOString() };
  }

  function verifyAdminPin(pin) {
    const candidate = String(pin || '').trim();
    if (!candidate) return false;
    const { adminPinHash, adminPinSalt } = state.settings;
    if (!adminPinHash || !adminPinSalt) {
      return candidate === String(state.settings.adminPin || clubEnv.ADMIN_PIN || '2026');
    }
    return matchesAdminPin(candidate, { salt: adminPinSalt, hash: adminPinHash });
  }

  function upsertHistoryFromAthlete(athlete, status = 'active', sessionTitleOverride = null) {
    if (!athlete || !athlete.id) return null;
    if (!state.history || typeof state.history !== 'object') state.history = {};
    const existing = state.history[athlete.id];
    const clonedEnds = Array.isArray(athlete.ends)
      ? athlete.ends.map((e) => ({
          ...e,
          arrows: Array.isArray(e.arrows) ? [...e.arrows] : [],
        }))
      : [];

    const rec = {
      id: athlete.id,
      name: athlete.name,
      nameKey: normalizeNameKey(athlete.name),
      rankTitle: athlete.rankTitle || existing?.rankTitle || '',
      mode: athlete.mode === 'training' ? 'training' : 'competition',
      disciplineId: DISCIPLINES[athlete.disciplineId] ? athlete.disciplineId : 'recurve_indoor',
      trainingTargetEnds: athlete.trainingTargetEnds || 0,
      sessionTitle: sessionTitleOverride || existing?.sessionTitle || state.settings.sessionTitle,
      status: status || existing?.status || 'active',
      ends: clonedEnds,
      createdAt: athlete.createdAt || existing?.createdAt || new Date().toISOString(),
      updatedAt: athlete.updatedAt || new Date().toISOString(),
    };
    const profileId = athlete.profileId || existing?.profileId;
    if (profileId) rec.profileId = profileId;
    const corrections = athlete.corrections || existing?.corrections;
    if (corrections) rec.corrections = [...corrections];
    const penaltyPoints = penaltyStore.deductionOf(rec.id);
    if (penaltyPoints) rec.penaltyPoints = penaltyPoints;
    recomputeAthleteStats(rec);
    state.history[rec.id] = rec;
    profileStore.recordSession(rec);
    return rec;
  }

  function backfillHistoryFromState() {
    if (!state.history || typeof state.history !== 'object') state.history = {};
    for (const rec of Object.values(state.history)) {
      if (!rec.nameKey) rec.nameKey = normalizeNameKey(rec.name);
      recomputeAthleteStats(rec);
    }
    for (const ath of Object.values(state.athletes || {})) {
      upsertHistoryFromAthlete(ath, 'active', state.settings.sessionTitle);
    }
    for (const arch of state.archives || []) {
      const archAthletes = arch.athletes || {};
      for (const ath of Object.values(archAthletes)) {
        if (!state.history[ath.id]) {
          upsertHistoryFromAthlete(ath, 'archived', arch.title || state.settings.sessionTitle);
        }
      }
    }
  }

  function loadDatabase() {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        const defaults = createDefaultState();
        state = {
          ...defaults,
          ...parsed,
          settings: {
            ...defaults.settings,
            ...(parsed.settings || {}),
          },
          athletes: parsed.athletes || {},
          history: parsed.history && typeof parsed.history === 'object' ? parsed.history : {},
          archives: Array.isArray(parsed.archives) ? parsed.archives : [],
          syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
          profiles: parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {},
          brackets: parsed.brackets && typeof parsed.brackets === 'object' ? parsed.brackets : {},
          penalties: parsed.penalties && typeof parsed.penalties === 'object' ? parsed.penalties : {},
          duels: parsed.duels && typeof parsed.duels === 'object' ? parsed.duels : {},
          ghostDuels: mergeBrackets({}, parsed.ghostDuels),
          honors: upgradeHonors(parsed, DISCIPLINES),
          announcements: mergeAnnouncements({}, parsed.announcements),
          coaches: mergeCoaches({}, parsed.coaches),
          attendance: mergeAttendance({}, parsed.attendance),
          erasures: mergeErasures({}, parsed.erasures),
          reports: mergeReports({}, parsed.reports),
          blocks: mergeBlocks({}, parsed.blocks),
        };
        // A process that crashed before the restore leaves an empty file behind: not real local data
        localDbLoaded = !state.awaitingDriveRestore;
        state.settings.sessionTitle = renameLegacyTitle(state.settings.sessionTitle);
        // Ensure persistent token secret exists
        if (!state.settings.tokenSecret) {
          state.settings.tokenSecret = crypto.randomBytes(24).toString('hex');
        }
        // Migrate/ensure salted Admin PIN hash (panel-changed PIN always preserved)
        ensureAdminPinHashed();
        if (clubEnv.GDRIVE_WEBHOOK_URL && !state.settings.driveWebhookUrl) {
          state.settings.driveWebhookUrl = clubEnv.GDRIVE_WEBHOOK_URL;
        }
        if (clubEnv.PUBLIC_URL && !state.settings.publicUrl) {
          state.settings.publicUrl = normalizePublicUrl(clubEnv.PUBLIC_URL);
        }
        // Recompute all athlete stats & ensure persistent history vault is hydrated
        for (const athlete of Object.values(state.athletes)) {
          recomputeAthleteStats(athlete);
        }
        backfillHistoryFromState();
        console.log(
          `[DB] Loaded ${Object.keys(state.athletes).length} active athletes, ${Object.keys(state.history).length} history records, ${state.archives.length} archived sessions.`
        );
      } else {
        state.awaitingDriveRestore = true;
        ensureAdminPinHashed();
        saveDatabaseNow();
      }
    } catch (err) {
      console.error('[DB] Failed to load database, initializing fresh state:', err.message);
      state = createDefaultState();
      state.awaitingDriveRestore = true;
      ensureAdminPinHashed();
      saveDatabaseNow();
    }
  }

  let saveTimer = null;
  function writeFile() {
    try {
      const tmpFile = `${DB_FILE}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
      fs.renameSync(tmpFile, DB_FILE);
    } catch (err) {
      console.error('[DB] Save error:', err.message);
    }
  }

  /** The database holds everything: an older file left behind would bring deleted records back after a crash. */
  function dropFile() {
    fs.rmSync(DB_FILE, { force: true });
  }

  /** The file is the store only without a database, or while the database cannot be reached. */
  function saveDatabaseNow() {
    if (vault?.status() !== 'ok') writeFile();
    if (vault) vault.changed();
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveDatabaseNow();
    }, 250);
  }

  // ============================================================================
  // SCORING & WORLD ARCHERY RANKING ENGINE
  // ============================================================================
  function normalizeArrow(val) {
    if (val === null || val === undefined) return null;
    const s = String(val).trim().toUpperCase();
    if (s === '0' || s === 'MISS') return 'M';
    if (Object.prototype.hasOwnProperty.call(ARROW_SCORE_MAP, s)) return s;
    return null;
  }

  const arrowWeight = (arrow) => ARROW_SORT_WEIGHT[arrow] ?? 0;

  function sortArrowsWA(arrows) {
    return [...arrows].sort((a, b) => arrowWeight(b) - arrowWeight(a));
  }

  function computeEndMetrics(arrows) {
    let total = 0;
    let tensAndXs = 0;
    let xs = 0;
    let nines = 0;
    let misses = 0;
    for (const a of arrows) {
      const pts = ARROW_SCORE_MAP[a] ?? 0;
      total += pts;
      if (a === 'X') {
        xs += 1;
        tensAndXs += 1;
      } else if (a === '10') {
        tensAndXs += 1;
      } else if (a === '9') {
        nines += 1;
      } else if (a === 'M') {
        misses += 1;
      }
    }
    return { total, tensAndXs, xs, nines, misses };
  }

  function recomputeAthleteStats(athlete) {
    const disc = DISCIPLINES[athlete.disciplineId] || DISCIPLINES.recurve_indoor;
    let totalScore = 0;
    let firstHalfScore = 0;
    let secondHalfScore = 0;
    let tensAndXs = 0;
    let xs = 0;
    let nines = 0;
    let misses = 0;
    let arrowsShot = 0;
    let bestEndScore = 0;
    let runningTotal = 0;

    const ends = Array.isArray(athlete.ends) ? athlete.ends : [];
    athlete.ends = ends.map((end, idx) => {
      const { arrows: sorted, plot } = sortWithPlot(end.arrows.map(normalizeArrow).filter(Boolean), end, arrowWeight);
      const m = computeEndMetrics(sorted);
      runningTotal += m.total;
      totalScore += m.total;
      tensAndXs += m.tensAndXs;
      xs += m.xs;
      nines += m.nines;
      misses += m.misses;
      arrowsShot += sorted.length;
      if (m.total > bestEndScore) bestEndScore = m.total;
      if (idx < disc.halfEnds) {
        firstHalfScore += m.total;
      } else if (idx < disc.officialEnds) {
        secondHalfScore += m.total;
      }
      return {
        endNumber: idx + 1,
        arrows: sorted,
        endTotal: m.total,
        runningTotal,
        tensAndXs: m.tensAndXs,
        xs: m.xs,
        recordedAt: end.recordedAt || new Date().toISOString(),
        editedAt: end.editedAt || null,
        ...(end.clientEndId ? { clientEndId: end.clientEndId } : {}),
        ...plot,
      };
    });

    const endsCompleted = athlete.ends.length;
    const targetEnds =
      athlete.mode === 'competition'
        ? disc.officialEnds
        : athlete.trainingTargetEnds || 0; // 0 = sınırsız antrenman
    const isComplete =
      athlete.mode === 'competition'
        ? endsCompleted >= disc.officialEnds
        : targetEnds > 0 && endsCompleted >= targetEnds;

    athlete.totalScore = totalScore;
    athlete.firstHalfScore = firstHalfScore;
    athlete.secondHalfScore = secondHalfScore;
    athlete.tensAndXs = tensAndXs;
    athlete.xs = xs;
    athlete.nines = nines;
    athlete.misses = misses;
    athlete.arrowsShot = arrowsShot;
    athlete.endsCompleted = endsCompleted;
    athlete.bestEndScore = bestEndScore;
    athlete.averagePerArrow = arrowsShot > 0 ? Number((totalScore / arrowsShot).toFixed(2)) : 0;
    athlete.averagePerEnd = endsCompleted > 0 ? Number((totalScore / endsCompleted).toFixed(2)) : 0;
    athlete.isComplete = isComplete;
    return athlete;
  }

  // Compound indoor has a single 10 ring, the inner one: X and 10 name the same arrow there
  const countsXs = (card) => !DISCIPLINES[card.disciplineId]?.compoundInnerTen;

  function compareAthletesWA(a, b) {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.tensAndXs !== a.tensAndXs) return b.tensAndXs - a.tensAndXs;
    if (countsXs(a) && b.xs !== a.xs) return b.xs - a.xs;
    if (b.averagePerArrow !== a.averagePerArrow) return b.averagePerArrow - a.averagePerArrow;
    return a.name.localeCompare(b.name, 'tr');
  }

  function isExactWATie(a, b) {
    return (
      a.totalScore === b.totalScore &&
      a.tensAndXs === b.tensAndXs &&
      (!countsXs(a) || a.xs === b.xs) &&
      a.arrowsShot === b.arrowsShot
    );
  }

  // Track live online socket presence per athleteId
  const onlineAthletes = new Map(); // athleteId -> Set<socketId>

  function isAthleteOnline(athleteId) {
    const set = onlineAthletes.get(athleteId);
    return Boolean(set && set.size > 0);
  }

  function buildRankedList(mode, disciplineId, cards = Object.values(state.athletes)) {
    // Points that paid off a penalty do not count, and an athlete with an open penalty has no rank
    const list = cards
      .filter((a) => a.mode === mode && a.disciplineId === disciplineId)
      .map((a) => {
        const penalty = penaltyStore.infoFor(a);
        return { ...a, totalScore: penaltyStore.netScore(a), penalty, held: penaltyStore.isHeld(penalty) };
      });
    list.sort((a, b) => a.held - b.held || compareAthletesWA(a, b));

    let currentRank = 0;
    let prev = null;
    return list.map((athlete, idx) => {
      if (!prev || !isExactWATie(prev, athlete)) {
        currentRank = idx + 1;
      }
      prev = athlete;
      const disc = DISCIPLINES[athlete.disciplineId];
      const lastEnd = athlete.ends.length > 0 ? athlete.ends[athlete.ends.length - 1] : null;
      return {
        id: athlete.id,
        ref: cardRef(athlete),
        name: athlete.name,
        rankTitle: athlete.rankTitle || '',
        photo: photoUrl(profileStore.getById(athlete.profileId)),
        mode: athlete.mode,
        disciplineId: athlete.disciplineId,
        disciplineShort: disc.shortName,
        rank: athlete.held || isSolo ? null : currentRank,
        penalty: athlete.penalty,
        totalScore: athlete.totalScore,
        firstHalfScore: athlete.firstHalfScore,
        secondHalfScore: athlete.secondHalfScore,
        tensAndXs: athlete.tensAndXs,
        xs: athlete.xs,
        nines: athlete.nines,
        misses: athlete.misses,
        arrowsShot: athlete.arrowsShot,
        endsCompleted: athlete.endsCompleted,
        officialEnds: disc.officialEnds,
        trainingTargetEnds: athlete.trainingTargetEnds || 0,
        arrowsPerEnd: disc.arrowsPerEnd,
        maxScore: disc.maxScore,
        averagePerArrow: athlete.averagePerArrow,
        averagePerEnd: athlete.averagePerEnd,
        bestEndScore: athlete.bestEndScore,
        isComplete: athlete.isComplete,
        online: isAthleteOnline(athlete.id),
        inDuel: duelManager.isDueling(athlete.id),
        belt: honors.holdsBelt(athlete.profileId, athlete.disciplineId),
        lastEnd,
        updatedAt: athlete.updatedAt,
        createdAt: athlete.createdAt,
      };
    });
  }

  /** What anyone may see. Individual archers are strangers to each other, so there nobody is listed. */
  const publicBoards = () => buildAllLeaderboards(isSolo ? [] : undefined);

  /** An individual archer sees their own cards and the people they duel with or have invited. */
  function soloBoards(athleteId) {
    const me = state.athletes[athleteId];
    const ids = new Set([athleteId, ...duelManager.contactsOf(athleteId)]);
    return buildAllLeaderboards(Object.values(state.athletes).filter((a) => ids.has(a.id) || (me?.profileId && a.profileId === me.profileId)));
  }

  function buildAllLeaderboards(cards = Object.values(state.athletes)) {
    const boards = {
      competition: {},
      training: {},
    };
    const counts = {
      totalAthletes: cards.length,
      onlineCount: 0,
      competition: { total: 0 },
      training: { total: 0 },
    };

    for (const { id } of cards) {
      if (isAthleteOnline(id)) counts.onlineCount += 1;
    }

    for (const mode of ['competition', 'training']) {
      for (const discId of DISCIPLINE_ORDER) {
        const ranked = buildRankedList(mode, discId, cards);
        boards[mode][discId] = ranked;
        counts[mode][discId] = ranked.length;
        counts[mode].total += ranked.length;
      }
    }

    return {
      sessionTitle: state.settings.sessionTitle,
      competitionLocked: state.settings.competitionLocked,
      updatedAt: new Date().toISOString(),
      counts,
      boards,
    };
  }

  function getAthleteRankInfo(athleteId) {
    const athlete = state.athletes[athleteId];
    if (!athlete) return null;
    if (isSolo) return { rank: null, totalInDiscipline: 1, penalty: null };
    const list = buildRankedList(athlete.mode, athlete.disciplineId);
    const found = list.find((item) => item.id === athleteId);
    return {
      rank: found ? found.rank : null,
      totalInDiscipline: list.length,
      penalty: penaltyStore.privateInfoFor(athlete),
    };
  }

  // ============================================================================
  // TURKEY DATE & TIME FORMATTERS (Europe/Istanbul)
  // ============================================================================
  function formatDateTR(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString('tr-TR', {
      timeZone: 'Europe/Istanbul',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function formatTimeTR(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleTimeString('tr-TR', {
      timeZone: 'Europe/Istanbul',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }

  function formatDateTimeTR(iso) {
    return `${formatDateTR(iso)} ${formatTimeTR(iso)}`;
  }

  // ============================================================================
  // GOOGLE DRIVE CLOUD SYNC (APPS SCRIPT WEBHOOK — ZERO-LOSS QUEUE + AUTO-RESTORE)
  // ============================================================================
  let driveSyncDebounce = null;
  let shuttingDown = false;
  let driveSyncInFlight = false;
  let driveSyncPending = false;
  let driveSyncPendingReason = 'auto';
  let driveRetryTimer = null;
  let driveRetryCount = 0;
  const DRIVE_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 300000];
  // With the database as the main store, Drive is a second copy. Every backup sends all records and the
  // hosting plan has a monthly traffic limit, so the copy is made less often as it grows.
  const DRIVE_MIN_MS = Number(process.env.DRIVE_BACKUP_MIN_MS ?? 10 * 60 * 1000);
  const DRIVE_DAILY_BYTES = 30 * 1024 * 1024;
  const DAY_MS = 24 * 60 * 60 * 1000;
  /** @returns {number} how long an automatic backup may still wait; 0 when Drive is the only lasting store */
  function driveBackupWait() {
    if (databaseStatus() !== 'ok' || !DRIVE_MIN_MS) return 0;
    const interval = Math.min(DAY_MS, Math.max(DRIVE_MIN_MS, ((state.settings.lastDriveSyncBytes || 0) / DRIVE_DAILY_BYTES) * DAY_MS));
    const last = new Date(state.settings.lastDriveSyncAt || 0).getTime() || 0;
    return Math.min(interval, Math.max(0, last + interval - Date.now()));
  }
  let driveBootRestoreDone = false;
  let driveReadFailed = false; // the first try to read the backup did not work
  const isBackupRead = () => driveBootRestoreDone;
  function isWaitingForBackup() {
    if (!isSolo) return isLoadingBackup() && !driveReadFailed;
    // With a database the solo area opens from its own rows; only an empty one waits for the first club's backup
    return solo.isWaitingForBackup() || (Boolean(vault) && !localDbLoaded && !solo.isBackupRead() && !solo.hasReadFailed());
  }
  const isLoadingBackup = () => !driveBootRestoreDone && !localDbLoaded && Boolean(driveUrl() || vault);

  // activeRank: live rank of an athlete on the scoreboard, or null for an archived record
  function buildSheetRow(rec, activeRank = null) {
    const disc = DISCIPLINES[rec.disciplineId] || DISCIPLINES.recurve_indoor;
    const tsRef = rec.updatedAt || rec.createdAt;
    const endsSummary = (rec.ends || [])
      .map((e) => `S${e.endNumber}:[${e.arrows.join(',')}]=(${e.endTotal}) [${formatDateTimeTR(e.recordedAt)}]`)
      .join(' | ');
    const penaltyPoints = rec.penaltyPoints || 0;
    const isActive = activeRank !== null;
    return {
      sessionTitle: asPlainText(`${rec.sessionTitle || state.settings.sessionTitle}${isActive ? '' : ' [Arşiv]'}`),
      dateOnly: formatDateTR(tsRef),
      timeOnly: formatTimeTR(tsRef),
      date: formatDateTimeTR(tsRef),
      createdAtFormatted: formatDateTimeTR(rec.createdAt),
      updatedAtFormatted: formatDateTimeTR(tsRef),
      mode: rec.mode === 'competition' ? 'Müsabaka' : 'Antrenman',
      discipline: disc.name,
      distance: disc.distance,
      rank: isActive ? activeRank : 'Arşiv',
      name: asPlainText(rec.name),
      rankTitle: asPlainText(rec.rankTitle || ''),
      totalScore: Math.max(0, (rec.totalScore || 0) - penaltyPoints),
      firstHalf: rec.firstHalfScore || 0,
      secondHalf: rec.secondHalfScore || 0,
      tensAndXs: rec.tensAndXs || 0,
      xs: rec.xs || 0,
      arrowsShot: rec.arrowsShot || 0,
      endsCompleted: rec.endsCompleted || 0,
      averagePerArrow: rec.averagePerArrow || 0,
      bestEnd: rec.bestEndScore || 0,
      endsSummary: penaltyPoints ? `CEZA -${penaltyPoints} (atılan ${rec.totalScore}) | ${endsSummary}` : endsSummary,
    };
  }

  function buildCloudSnapshot(triggerReason = 'auto', { databaseStamp = null } = {}) {
    duelManager.prune();
    ghostRivals.prune();
    backfillHistoryFromState();
    const snapshot = buildAllLeaderboards();

    // Build quick lookup of live ranks for active athletes
    const liveRankMap = new Map();
    for (const mode of ['competition', 'training']) {
      for (const discId of DISCIPLINE_ORDER) {
        for (const r of snapshot.boards[mode][discId]) {
          liveRankMap.set(r.id, r.rank);
        }
      }
    }

    // Export ALL non-deleted records (active + archived history) sorted newest first
    // so Google Sheet NEVER wipes previous sessions' shooting data!
    const allHistory = Object.values(state.history || {}).sort(
      (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
    );

    const rows = allHistory.map((rec) =>
      buildSheetRow(rec, state.athletes[rec.id] ? liveRankMap.get(rec.id) || '-' : null)
    );

    return {
      app: 'OKZAR',
      triggerReason,
      syncedAt: new Date().toISOString(),
      syncedAtTR: formatDateTimeTR(new Date().toISOString()),
      sessionTitle: state.settings.sessionTitle,
      summaryCounts: {
        ...snapshot.counts,
        totalHistoryRecords: allHistory.length,
      },
      rows,
      backupState: {
        version: 2,
        databaseStamp, // the database holds all of this since then; a boot that read it can skip this backup
        settings: {
          sessionTitle: state.settings.sessionTitle,
          competitionLocked: state.settings.competitionLocked,
          joinCode: state.settings.joinCode || '',
          requireJoinCode: Boolean(state.settings.requireJoinCode),
          approveAthletes: state.settings.approveAthletes,
          clubName: state.settings.clubName,
          clubLogo: state.settings.clubLogo,
          clockPerArrowSec: state.settings.clockPerArrowSec,
          clockCollectSec: state.settings.clockCollectSec,
          clockBreak: state.settings.clockBreak,
          publicUrl: state.settings.publicUrl,
        },
        // Never in a downloaded file: it holds the other clubs' PIN hashes
        ...(isFirst && triggerReason !== 'json_download' ? { site: site.backup() } : {}),
        security: {
          adminPinHash: state.settings.adminPinHash || null,
          adminPinSalt: state.settings.adminPinSalt || null,
          adminPinChangedAt: state.settings.adminPinChangedAt || null,
          adminPinSource: state.settings.adminPinSource || 'default',
          tokenSecret: state.settings.tokenSecret || null,
          sharedLogin: state.settings.sharedLogin || null,
          coaches: state.coaches,
        },
        athletes: state.athletes,
        history: state.history,
        archives: state.archives,
        profiles: state.profiles,
        brackets: state.brackets,
        duels: state.duels,
        ghostDuels: state.ghostDuels,
        penalties: state.penalties,
        honors: state.honors,
        announcements: state.announcements,
        attendance: state.attendance,
        reports: state.reports,
        blocks: state.blocks,
        activity: state.activity,
        erasures: mergeErasures(state.erasures, pendingErasures),
      },
    };
  }

  /** @returns {'off'|'loading'|'ok'|'error'} */
  function databaseStatus() {
    return vault ? vault.status() : 'off';
  }

  /** @returns {Promise<boolean>} true once the database holds everything; a slow database never holds up the Drive backup */
  async function flushDatabase() {
    if (!vault) return false;
    let timer;
    const limit = new Promise((resolve) => (timer = setTimeout(resolve, shuttingDown ? 8000 : 10000, false)));
    return Promise.race([vault.flush(), limit]).finally(() => clearTimeout(timer));
  }

  function appendSyncLog(entry) {
    state.syncLogs.unshift({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      ...entry,
    });
    if (state.syncLogs.length > 40) {
      state.syncLogs = state.syncLogs.slice(0, 40);
    }
  }

  async function syncToGoogleDrive(triggerReason = 'manual', options = {}) {
    const { force = false } = options;
    const url = driveUrl();
    if (!url) {
      return {
        ok: false,
        error: 'Google Drive Web App URL henüz tanımlanmadı.',
      };
    }
    if (!/^https:\/\/script\.google\.com\//i.test(url) && !/^https:\/\/script\.googleusercontent\.com\//i.test(url)) {
      return {
        ok: false,
        error: 'Geçerli bir Google Apps Script Web App URL (https://script.google.com/...) girilmelidir.',
      };
    }

    // Anti-clobber guard: never auto-overwrite Drive before initial boot restore finishes!
    if (!driveBootRestoreDone && !force && triggerReason !== 'manual' && triggerReason !== 'quick_header') {
      driveSyncPending = true;
      driveSyncPendingReason = triggerReason;
      return { ok: true, queued: true, message: 'Açılış geri yüklemesi bekleniyor; senkronizasyon sıraya alındı.' };
    }
    // A manual/forced sync before the restore must read the backup first, never replace it blindly
    if (!driveBootRestoreDone) {
      const restored = await restoreFromGoogleDrive({ merge: true, silent: true });
      if (!restored.ok && !restored.noBackup) {
        return {
          ok: false,
          error: `Drive'daki mevcut yedek okunamadığı için üzerine yazılmadı: ${restored.error}`,
        };
      }
      driveBootRestoreDone = true;
    }

    // Sequential queue: never drop shots while another Drive sync is in flight!
    if (driveSyncInFlight) {
      driveSyncPending = true;
      driveSyncPendingReason = triggerReason;
      return { ok: true, queued: true, message: 'Senkronizasyon kuyruğa alındı, mevcut işlem bitince otomatik gönderilecek.' };
    }

    if (driveRetryTimer) {
      clearTimeout(driveRetryTimer);
      driveRetryTimer = null;
    }

    driveSyncInFlight = true;
    driveSyncPending = false;
    if (Date.now() < deployOverlapUntil && !shuttingDown) await mergeOverlapProfiles();
    if (isFirst) await site.flushSolo(); // its records travel in this backup
    const databaseStamp = (await flushDatabase()) ? vault.stamp() : null;
    const body = JSON.stringify(buildCloudSnapshot(triggerReason, { databaseStamp }));
    const rowsCount = Object.keys(state.history).length;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const resp = await driveFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const text = await resp.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text.slice(0, 300) };
      }

      if (!resp.ok || (parsed && parsed.ok === false)) {
        const errMsg = parsed?.error || `HTTP ${resp.status}`;
        state.settings.lastDriveSyncStatus = `Hata: ${errMsg}`;
        appendSyncLog({ trigger: triggerReason, ok: false, message: errMsg });
        scheduleSave();
        broadcastAdminMeta();
        scheduleDriveRetry(triggerReason);
        return { ok: false, error: errMsg };
      }

      driveRetryCount = 0;
      state.settings.lastDriveSyncAt = new Date().toISOString();
      state.settings.lastDriveSyncBytes = Buffer.byteLength(body);
      state.settings.lastDriveSyncStatus = 'Başarılı';
      if (parsed?.folderUrl) state.settings.driveFolderUrl = parsed.folderUrl;
      if (parsed?.sheetUrl) state.settings.driveSheetUrl = parsed.sheetUrl;

      appendSyncLog({
        trigger: triggerReason,
        ok: true,
        message: `${rowsCount} toplam kayıt (aktif + geçmiş) Drive'a yedeklendi`,
        fileUrl: parsed?.sheetUrl || parsed?.fileUrl || '',
      });
      scheduleSave();
      broadcastAdminMeta();

      return {
        ok: true,
        syncedAt: state.settings.lastDriveSyncAt,
        rowsCount,
        folderUrl: state.settings.driveFolderUrl,
        sheetUrl: state.settings.driveSheetUrl,
        details: parsed,
      };
    } catch (err) {
      const msg = err.name === 'AbortError' ? 'Bağlantı zaman aşımına uğradı (30sn).' : err.message;
      state.settings.lastDriveSyncStatus = `Hata: ${msg}`;
      appendSyncLog({ trigger: triggerReason, ok: false, message: `${msg} (otomatik yeniden denenecek)` });
      scheduleSave();
      broadcastAdminMeta();
      scheduleDriveRetry(triggerReason);
      return { ok: false, error: msg };
    } finally {
      driveSyncInFlight = false;
      // Immediately flush any queued updates that arrived while this sync was in flight
      if (driveSyncPending && state.settings.driveAutoSync && driveUrl() && !shuttingDown) {
        const nextReason = driveSyncPendingReason || 'queued_update';
        driveSyncPending = false;
        setTimeout(() => {
          syncToGoogleDrive(nextReason).catch(() => {});
        }, 600);
      }
    }
  }

  /** Never gives up: until Drive answers, the newest ends exist only on this server's temporary disk. */
  function scheduleDriveRetry(reason) {
    if (!state.settings.driveAutoSync || !driveUrl() || shuttingDown) return;
    const delayMs = Math.max(
      DRIVE_RETRY_DELAYS_MS[Math.min(driveRetryCount, DRIVE_RETRY_DELAYS_MS.length - 1)],
      databaseStatus() === 'ok' ? DRIVE_MIN_MS : 0
    );
    driveRetryCount += 1;
    if (driveRetryTimer) clearTimeout(driveRetryTimer);
    driveRetryTimer = setTimeout(() => {
      driveRetryTimer = null;
      syncToGoogleDrive(`${reason.replace(/_retry\d+$/, '')}_retry${driveRetryCount}`).catch(() => {});
    }, delayMs);
  }

  function pickRicherRecord(localRec, cloudRec) {
    if (!localRec) return cloudRec;
    if (!cloudRec) return localRec;
    const localEnds = Array.isArray(localRec.ends) ? localRec.ends.length : 0;
    const cloudEnds = Array.isArray(cloudRec.ends) ? cloudRec.ends.length : 0;
    if (localEnds !== cloudEnds) return localEnds > cloudEnds ? localRec : cloudRec;
    const localTs = new Date(localRec.updatedAt || localRec.createdAt || 0).getTime();
    const cloudTs = new Date(cloudRec.updatedAt || cloudRec.createdAt || 0).getTime();
    return localTs >= cloudTs ? localRec : cloudRec;
  }

  /** Admin PIN (hashed), token secret and the coaches' own accounts */
  function applySecurity(sec) {
    if (
      sec.adminPinHash &&
      sec.adminPinSalt &&
      sec.adminPinSource === 'panel' &&
      !String(clubEnv.ADMIN_PIN_FORCE || '').trim()
    ) {
      const cloudChanged = new Date(sec.adminPinChangedAt || 0).getTime();
      const localChanged = new Date(state.settings.adminPinChangedAt || 0).getTime();
      const localFromPanel = state.settings.adminPinSource === 'panel';
      if (!localFromPanel || cloudChanged > localChanged) {
        state.settings.adminPinHash = sec.adminPinHash;
        state.settings.adminPinSalt = sec.adminPinSalt;
        state.settings.adminPinChangedAt = sec.adminPinChangedAt || null;
        state.settings.adminPinSource = 'panel';
        state.settings.adminPin = null;
        if (sec.tokenSecret) state.settings.tokenSecret = sec.tokenSecret;
      }
    }
    state.coaches = mergeCoaches(state.coaches, sec.coaches);
    if (sec.sharedLogin && !(new Date(state.settings.sharedLogin?.changedAt || 0) >= new Date(sec.sharedLogin.changedAt))) {
      state.settings.sharedLogin = sec.sharedLogin;
    }
  }

  function mergeArchives(incoming) {
    const byId = new Map((state.archives || []).map((a) => [a.id, a]));
    for (const a of incoming) {
      if (a && a.id && !byId.has(a.id)) byId.set(a.id, a);
    }
    return Array.from(byId.values())
      .sort((x, y) => new Date(y.archivedAt || 0) - new Date(x.archivedAt || 0))
      .slice(0, 120);
  }

  /** @param {object} b A Drive backup, or what the database holds in the same shape */
  function applyBackup(b, { merge }) {
    if (b.settings?.sessionTitle) state.settings.sessionTitle = renameLegacyTitle(b.settings.sessionTitle);
    if (typeof b.settings?.competitionLocked === 'boolean') {
      state.settings.competitionLocked = b.settings.competitionLocked;
    }
    if (typeof b.settings?.joinCode === 'string' && !state.settings.joinCode) {
      state.settings.joinCode = normalizeJoinCode(b.settings.joinCode);
    }
    if (typeof b.settings?.requireJoinCode === 'boolean' && state.settings.joinCode) {
      state.settings.requireJoinCode = b.settings.requireJoinCode;
    }

    if (typeof b.settings?.approveAthletes === 'boolean') state.settings.approveAthletes = b.settings.approveAthletes;
    if (typeof b.settings?.clubName === 'string') state.settings.clubName = b.settings.clubName;
    if (typeof b.settings?.clubLogo === 'string') state.settings.clubLogo = b.settings.clubLogo;
    if (b.settings?.clockPerArrowSec) state.settings.clockPerArrowSec = b.settings.clockPerArrowSec === 40 ? 40 : 30;
    if (b.settings?.clockCollectSec) state.settings.clockCollectSec = collectSeconds(b.settings.clockCollectSec);
    if (typeof b.settings?.clockBreak === 'boolean') state.settings.clockBreak = b.settings.clockBreak;
    if (!state.settings.publicUrl && b.settings?.publicUrl) state.settings.publicUrl = normalizePublicUrl(b.settings.publicUrl);

    applySecurity(b.security || {});

    // Profiles are always merged, so a restore can never drop a registered account
    state.erasures = mergeErasures(state.erasures, b.erasures);
    profileStore.mergeFrom(b.profiles);
    state.brackets = mergeBrackets(state.brackets, b.brackets);
    state.duels = mergeBrackets(state.duels, b.duels);
    state.ghostDuels = mergeBrackets(state.ghostDuels, b.ghostDuels);
    state.penalties = mergePenalties(state.penalties, b.penalties);
    state.honors = mergeHonors(state.honors, upgradeHonors(b, DISCIPLINES));
    state.announcements = mergeAnnouncements(state.announcements, b.announcements);
    state.attendance = mergeAttendance(state.attendance, b.attendance);
    state.reports = mergeReports(state.reports, b.reports);
    state.blocks = mergeBlocks(state.blocks, b.blocks);
    state.activity = mergeActivity(state.activity, b.activity);
    broadcastBrackets();

    const cloudAthletes = b.athletes && typeof b.athletes === 'object' ? b.athletes : {};
    if (merge) {
      for (const [id, cAth] of Object.entries(cloudAthletes)) {
        state.athletes[id] = pickRicherRecord(state.athletes[id], cAth);
      }
    } else {
      state.athletes = cloudAthletes;
    }
    for (const ath of Object.values(state.athletes)) {
      recomputeAthleteStats(ath);
    }

    const cloudHistory = b.history && typeof b.history === 'object' ? b.history : {};
    if (!state.history || typeof state.history !== 'object') state.history = {};
    if (merge) {
      for (const [id, cRec] of Object.entries(cloudHistory)) {
        state.history[id] = pickRicherRecord(state.history[id], cRec);
      }
    } else {
      state.history = { ...cloudHistory };
    }

    if (Array.isArray(b.archives)) {
      if (merge) {
        state.archives = mergeArchives(b.archives);
      } else {
        state.archives = b.archives;
      }
    }

    forget(state, state.erasures);
    backfillHistoryFromState();
    if (isFirst) site.merge(b.site);
  }

  async function restoreFromGoogleDrive(options = {}) {
    const { merge = false, silent = false, skipIfInDatabase = false } = options;
    const url = driveUrl();
    if (!url) {
      return { ok: false, error: 'Google Drive Web App URL tanımlı değil.' };
    }
    try {
      const sep = url.includes('?') ? '&' : '?';
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const resp = await driveFetch(`${url}${sep}action=restore`, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const data = await resp.json();
      if (!resp.ok || !data.ok || !data.backupState) {
        const noBackup = resp.ok && (data.ok ? !data.backupState : /yedek dosyası bulunamadı/i.test(data.error || ''));
        return { ok: false, noBackup, error: data.error || 'Drive üzerinde geri yüklenecek yedek bulunamadı.' };
      }

      const b = data.backupState;
      const isInDatabase = skipIfInDatabase && b.databaseStamp && databaseOpenedAt >= b.databaseStamp;
      if (!isInDatabase) applyBackup(b, { merge });
      else {
        state.erasures = mergeErasures(state.erasures, b.erasures);
        forget(state, state.erasures);
        if (isFirst) site.mergeSolo(b.site?.solo); // the solo area has rows and a stamp of its own
      }
      if (databaseOpenedAt && b.databaseStamp !== databaseOpenedAt) scheduleDriveAutoSync('database_newer');
      driveBootRestoreDone = true;
      state.settings.lastDriveSyncAt = data.syncedAt || new Date().toISOString();
      state.settings.lastDriveSyncStatus = 'Başarılı';

      appendSyncLog({
        trigger: silent ? 'boot_auto_restore' : 'restore',
        ok: true,
        message: `Drive yedeğinden ${Object.keys(state.athletes).length} aktif sporcu ve ${Object.keys(state.history).length} kalıcı geçmiş kaydı yüklendi`,
      });
      saveDatabaseNow();
      broadcastLeaderboards();
      broadcastAdminMeta();
      announcements.refresh();
      return {
        ok: true,
        restoredAthletes: Object.keys(state.athletes).length,
        restoredHistory: Object.keys(state.history).length,
        restoredArchives: state.archives.length,
        restoredProfiles: Object.keys(state.profiles || {}).length,
      };
    } catch (err) {
      return { ok: false, error: err.message, needsScriptUpdate: err.status === 409 };
    }
  }

  // During a deploy the old server keeps serving (and writing its backup) for a while after this
  // one has read Drive. Profiles registered there are picked up instead of being overwritten.
  const DEPLOY_OVERLAP_MS = 5 * 60 * 1000;
  let deployOverlapUntil = 0;
  let databaseOverlapUntil = 0;
  let databaseOpenedAt = ''; // stamp of the data this server opened from the database; '' if none

  /** Ends that athletes sent to the old server after this one had read Drive */
  function mergeOverlapCards(backup) {
    const changed = [];
    for (const theirs of Object.values(backup?.athletes || {})) {
      const { id } = theirs;
      if (!id || !Array.isArray(theirs.ends) || profileStore.isDeleted(id) || isErasedRecord(state.erasures, theirs)) continue;
      const mine = state.athletes[id] || state.history[id];
      if (!mine) {
        if (isStaleRecord(theirs)) continue; // already moved to the Drive archive
        state.athletes[id] = theirs;
      } else {
        const ends = withLateEnds(mine, theirs);
        if (!ends) continue;
        mine.ends = ends;
        mine.updatedAt = new Date().toISOString();
      }
      const card = state.athletes[id] || mine;
      recomputeAthleteStats(card);
      if (state.athletes[id]) settlePenalties(card);
      upsertHistoryFromAthlete(card, state.athletes[id] ? 'active' : 'archived');
      changed.push(id);
    }
    if (!changed.length) return false;
    broadcastLeaderboards();
    for (const id of changed) {
      const athlete = state.athletes[id];
      if (athlete) io.to(`athlete:${id}`).emit('athlete:sync', { athlete, rankInfo: getAthleteRankInfo(id) });
    }
    return true;
  }

  function mergeOverlapBackup(backup) {
    if (isFirst) site.merge(backup?.site);
    state.erasures = mergeErasures(state.erasures, backup?.erasures);
    profileStore.mergeFrom(backup?.profiles, { skipDeleted: true });
    state.attendance = mergeAttendance(state.attendance, backup?.attendance);
    state.reports = mergeReports(state.reports, backup?.reports);
    state.blocks = mergeBlocks(state.blocks, backup?.blocks);
    for (const id of profileStore.deletedProfiles()) forgetPerson(state, id); // the backup still held them
    state.honors = mergeHonors(state.honors, upgradeHonors(backup, DISCIPLINES));
    const gotCards = mergeOverlapCards(backup);
    return forget(state, state.erasures) || gotCards;
  }

  /** Rows the old server wrote to the database after this one had read it. Runs before each of our own writes. */
  async function mergeLateRows() {
    if (Date.now() > databaseOverlapUntil || shuttingDown) return;
    const late = await vault.readLate();
    if (!late) return;
    state.erasures = mergeErasures(state.erasures, late.erasures);
    for (const [id, rec] of Object.entries(late.history || {})) {
      if (!isErasedRecord(state.erasures, rec) && !state.history[id] && !profileStore.isDeleted(id)) state.history[id] = rec;
    }
    mergeOverlapBackup(late);
    applySecurity({ ...late.settings, coaches: late.coaches });
    state.brackets = mergeBrackets(state.brackets, late.brackets);
    state.duels = mergeBrackets(state.duels, late.duels);
    state.ghostDuels = mergeBrackets(state.ghostDuels, late.ghostDuels);
    state.penalties = mergePenalties(state.penalties, late.penalties);
    state.announcements = mergeAnnouncements(state.announcements, late.announcements);
    state.activity = mergeActivity(state.activity, late.activity);
    if (late.archives) state.archives = mergeArchives(late.archives);
    forget(state, state.erasures);
    broadcastBrackets();
    broadcastAdminMeta();
  }

  /** @returns {Promise<boolean>} true if Drive and this server held different profiles or cards */
  async function mergeOverlapProfiles() {
    try {
      const url = new URL(driveUrl());
      url.searchParams.set('action', 'restore');
      const resp = await driveFetch(url.href, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
      const backup = (await resp.json()).backupState;
      const cloud = backup?.profiles || {};
      const ids = (profiles) => Object.keys(profiles).sort().join();
      const differed = ids(cloud) !== ids(state.profiles);
      const rollCalls = JSON.stringify(state.attendance);
      const gotCards = mergeOverlapBackup(backup);
      const gotMarks = JSON.stringify(state.attendance) !== rollCalls;
      const changed = differed || gotCards || gotMarks;
      if (changed) saveDatabaseNow();
      return changed;
    } catch (err) {
      console.error('[DRIVE] Yayın geçişinde profiller okunamadı:', err.message);
      return false;
    }
  }

  function watchDeployOverlap() {
    deployOverlapUntil = Date.now() + DEPLOY_OVERLAP_MS;
    setTimeout(async () => {
      if (await mergeOverlapProfiles()) scheduleDriveAutoSync('deploy_overlap');
    }, DEPLOY_OVERLAP_MS - 30000).unref();
  }

  // ============================================================================
  // DATABASE: the main store when DATABASE_URL is set. If it cannot be reached the app opens from
  // the Drive backup, keeps working, and merges the two as soon as the database answers.
  // ============================================================================
  // applyBackup() merges these; any other field is taken over as it is when the disk is empty
  const MERGED_FIELDS = new Set([
    'settings', 'site', 'athletes', 'history', 'archives', 'profiles', 'brackets', 'duels', 'ghostDuels', 'penalties', 'honors', 'announcements', 'activity', 'coaches', 'attendance', 'reports', 'blocks', 'erasures',
  ]);

  async function loadFromDatabase() {
    const saved = await vault.load();
    databaseOverlapUntil = Date.now() + DEPLOY_OVERLAP_MS;
    if (saved) {
      databaseOpenedAt = vault.stamp();
      const isFresh = !localDbLoaded && !driveBootRestoreDone; // otherwise our own settings are newer
      if (isFresh) {
        // Render's environment settings win over the stored ones, as they do on an empty disk
        const stored = { ...saved.settings };
        if (clubEnv.GDRIVE_WEBHOOK_URL) delete stored.driveWebhookUrl;
        if (clubEnv.PUBLIC_URL) delete stored.publicUrl;
        if (clubEnv.JOIN_CODE) {
          delete stored.joinCode;
          delete stored.requireJoinCode;
        }
        Object.assign(state.settings, stored);
        for (const [name, value] of Object.entries(saved)) if (!MERGED_FIELDS.has(name)) state[name] = value;
      }
      applyBackup({ ...saved, settings: isFresh ? state.settings : {}, security: { ...saved.settings, coaches: saved.coaches } }, { merge: true });
      ensureAdminPinHashed();
      localDbLoaded = true;
      delete state.awaitingDriveRestore;
      broadcastLeaderboards();
      broadcastAdminMeta();
      announcements.refresh();
      if (driveBootRestoreDone) scheduleDriveAutoSync('database_connected'); // Drive has not seen these rows
      console.log(`[PG ${code}] Veritabanından ${Object.keys(state.profiles).length} profil, ${Object.keys(state.history).length} atış kaydı açıldı.`);
    }
    saveDatabaseNow(); // writes whatever the database does not have yet
    setTimeout(() => vault.changed(), DEPLOY_OVERLAP_MS - 30000).unref(); // last look at the old server's rows
  }

  async function keepTryingDatabase() {
    for (let attempt = 0; !vault.isLoaded(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]).unref());
      await loadFromDatabase().catch(() => {});
    }
    copyShotArchive().catch((err) => console.error(`[PG ${code}] Atış arşivi kopyalanamadı:`, err.message));
  }

  let booted = false;
  async function boot() {
    if (vault && !booted) {
      booted = true;
      try {
        await loadFromDatabase();
      } catch {
        keepTryingDatabase(); // the reason is already logged and shown to the site owner
      }
    }
    await bootAutoRestoreFromDrive();
    if (vault?.isLoaded()) await copyShotArchive().catch((err) => console.error(`[PG ${code}] Atış arşivi kopyalanamadı:`, err.message));
  }

  let driveBootRestoreRun = 0;

  // Keeps retrying until the backup is read (or Drive confirms there is none). Auto-sync stays
  // queued meanwhile, so an empty post-restart state can never overwrite the real backup.
  async function bootAutoRestoreFromDrive() {
    const run = ++driveBootRestoreRun;
    const isFirstRun = run === 1;
    driveBootRestoreDone = false;
    const retryDelaysMs = [2500, 10000, 30000, 60000, 300000];
    for (let attempt = 1; driveUrl() && !driveBootRestoreDone; attempt++) {
      console.log(`[DRIVE] Google Drive bulut yedeği kontrol ediliyor (deneme ${attempt})...`);
      const res = await restoreFromGoogleDrive({ merge: true, silent: true, skipIfInDatabase: isFirstRun });
      if (run !== driveBootRestoreRun) return; // a newer run (changed Drive URL) took over
      if (res.ok) {
        console.log(
          `[DRIVE] Otomatik geri yükleme başarılı: ${res.restoredAthletes} aktif, ${res.restoredHistory} geçmiş kayıt, ${res.restoredProfiles} profil.`
        );
        break;
      }
      console.log(`[DRIVE] Geri yükleme yapılamadı: ${res.error}`);
      driveReadFailed = true;
      if (res.noBackup) break;
      if (res.needsScriptUpdate && localDbLoaded) break; // this Drive cannot hold the club yet; the database does
      const delay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length) - 1];
      await new Promise((r) => setTimeout(r, delay));
      if (run !== driveBootRestoreRun) return;
    }
    driveBootRestoreDone = true;
    delete state.awaitingDriveRestore;
    publishWeek();
    saveDatabaseNow();
    closeEarlierTraining();
    if (driveUrl()) watchDeployOverlap();
    broadcastAdminMeta();
    if (driveSyncPending) {
      const reason = driveSyncPendingReason || 'post_boot_flush';
      driveSyncPending = false;
      syncToGoogleDrive(reason).catch(() => {});
    }
    backfillRuns().catch((err) => console.error('[GHOST] Eski seriler okunamadı:', err.message));
    finishErasures();
  }

  function scheduleDriveAutoSync(reason = 'score_update') {
    if (isSolo) return solo.backup(reason);
    if (!state.settings.driveAutoSync || !driveUrl()) return;
    if (driveSyncDebounce) clearTimeout(driveSyncDebounce);
    driveSyncDebounce = setTimeout(() => {
      driveSyncDebounce = null;
      syncToGoogleDrive(reason).catch(() => {});
    }, Math.max(1500, driveBackupWait()));
  }

  // ============================================================================
  // 24-HOUR DRIVE ARCHIVE: stale shots move to Drive and leave the app only after
  // their Drive copy has been read back and verified. Profiles are never touched.
  // ============================================================================
  const ARCHIVE_AFTER_MS = 24 * 60 * 60 * 1000;
  const ARCHIVE_CHECK_MS = 60 * 1000;
  const ARCHIVE_RETRY_MS = 10 * 60 * 1000;

  const driveArchive = createDriveArchive({ getUrl: driveUrl, fetch: driveFetch });
  /**
   * The Drive archive, with a copy in the database. The copy answers when Drive cannot be read;
   * settings.archiveInDatabase says whether it is complete.
   */
  const shotArchive = {
    async readAll() {
      const withoutErased = (archive) => ({ ...archive, records: archive.records.filter((rec) => !isErasedRecord(state.erasures, rec)) });
      const fromDrive = await driveArchive.readAll();
      if (!vault || !state.settings.archiveInDatabase || (fromDrive.ok && driveUrl())) return withoutErased(fromDrive);
      try {
        return withoutErased({ ok: true, supported: true, records: await vault.readArchive() });
      } catch {
        return withoutErased(fromDrive);
      }
    },
    async store(items, onVerified) {
      if (vault?.isLoaded()) {
        await vault.putArchive(items.map((item) => item.record)).catch((err) => {
          state.settings.archiveInDatabase = false; // the next start copies what is missing
          console.error(`[PG ${code}] Atış arşivi yazılamadı:`, err.message);
        });
      } else if (vault) state.settings.archiveInDatabase = false;
      await driveArchive.store(items, onVerified);
    },
    async remove(record) {
      if (vault) await vault.removeArchive(record.id);
      await driveArchive.remove(record);
    },
  };

  /** Shots archived to Drive before the database existed, or while it could not be reached */
  async function copyShotArchive() {
    const archive = await driveArchive.readAll();
    if (!archive.ok || !archive.supported) return; // the next start tries again
    const copied = await vault.archiveIds();
    await vault.putArchive(archive.records.filter((rec) => !copied.has(rec.id) && !isErasedRecord(state.erasures, rec)));
    if (state.settings.archiveInDatabase) return;
    state.settings.archiveInDatabase = true;
    saveDatabaseNow();
  }

  let archiveInFlight = null;
  let archiveNextAttemptAt = 0;
  const archiveStatus = { lastArchivedAt: null, lastArchivedCount: 0, error: null, needsScriptUpdate: false };

  function isStaleRecord(rec) {
    const ts = recordTime(rec);
    return ts > 0 && Date.now() - ts >= ARCHIVE_AFTER_MS;
  }

  function toArchiveRecord(rec) {
    return JSON.parse(JSON.stringify({ ...rec, status: 'archived' }));
  }

  function dropRecordsFromState(ids) {
    for (const id of ids) {
      delete state.history[id];
      if (state.athletes[id]) {
        delete state.athletes[id];
        io.emit('athlete:removed', { athleteId: id, reason: 'auto_archive' });
      }
      for (const arch of state.archives) {
        if (arch.athletes) delete arch.athletes[id];
      }
    }
    state.archives = state.archives.filter((arch) => Object.keys(arch.athletes || {}).length > 0);
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();
  }

  // ---- A new day starts from zero ------------------------------------------
  const isInOpenBracket = (id, counts = () => true) =>
    Object.values(state.brackets).some((b) => counts(b) && b.matches.some((m) => !m.winner && [m.a?.athleteId, m.b?.athleteId].includes(id)));
  // Athletes enter their match arrows through the card, so it stays until the elimination ends.
  // A bracket nobody has touched for a week no longer keeps it.
  const BRACKET_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
  const isInRecentBracket = (id) => isInOpenBracket(id, (b) => Date.now() - new Date(b.updatedAt || b.createdAt).getTime() < BRACKET_HOLD_MS);
  const isPlaying = (id) => duelManager.isDueling(id) || isInOpenBracket(id);

  /** The finished card stays in the history (and later the Drive archive); only the live card goes. */
  function closeCard(athlete) {
    upsertHistoryFromAthlete(athlete, 'archived');
    delete state.athletes[athlete.id];
    io.emit('athlete:removed', { athleteId: athlete.id, reason: 'new_day' });
  }

  /** Competition cards wait for their owner or the coach: the elimination may be drawn from them the next day. */
  function closeEarlierTraining() {
    if (!driveBootRestoreDone) return;
    const old = Object.values(state.athletes).filter((a) => a.mode === 'training' && isFromEarlierDay(a) && !isPlaying(a.id));
    if (!old.length) return;
    old.forEach(closeCard);
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();
    scheduleDriveAutoSync('new_day');
  }
  setInterval(closeEarlierTraining, 60 * 1000).unref();

  async function archiveStaleRecords() {
    backfillHistoryFromState();
    const stale = Object.values(state.history).filter((rec) => isStaleRecord(rec) && !isInRecentBracket(rec.id));
    if (stale.length === 0) return { ok: true, archivedCount: 0 };

    const shot = stale.filter((rec) => rec.arrowsShot > 0);
    const sent = new Map(shot.map((rec) => [rec.id, toArchiveRecord(rec)]));
    const items = [...sent.values()].map((record) => ({ record, row: buildSheetRow(record) }));

    let archivedCount = 0;
    let error = null;
    try {
      await shotArchive.store(items, (verifiedIds) => {
        // Skip anything edited while the upload was running
        const unchanged = verifiedIds.filter(
          (id) => state.history[id] && canonicalJson(toArchiveRecord(state.history[id])) === canonicalJson(sent.get(id))
        );
        if (unchanged.length === 0) return;
        dropRecordsFromState(unchanged);
        archivedCount += unchanged.length;
      });
      // Joined but never shot: there is nothing to archive
      const empty = stale.filter((rec) => {
        const current = state.history[rec.id];
        return rec.arrowsShot === 0 && current && current.arrowsShot === 0 && isStaleRecord(current);
      });
      if (empty.length > 0) dropRecordsFromState(empty.map((rec) => rec.id));
    } catch (err) {
      error = err;
    }

    if (archivedCount > 0) {
      archiveStatus.lastArchivedAt = new Date().toISOString();
      archiveStatus.lastArchivedCount = archivedCount;
      appendSyncLog({
        trigger: 'auto_archive',
        ok: true,
        message: `${archivedCount} kayıt Drive arşivinde doğrulandı ve uygulamadan silindi`,
      });
      scheduleDriveAutoSync('auto_archive');
    }
    if (error && error.message !== archiveStatus.error) {
      appendSyncLog({ trigger: 'auto_archive', ok: false, message: error.message });
    }
    archiveStatus.error = error ? error.message : null;
    archiveStatus.needsScriptUpdate = error?.code === 'SCRIPT_OUTDATED';
    scheduleSave();
    broadcastAdminMeta();
    return error ? { ok: false, archivedCount, error: error.message } : { ok: true, archivedCount };
  }

  async function runDriveArchive() {
    if (!driveUrl()) return { ok: false, error: 'Google Drive bağlı değil; hiçbir kayıt silinmedi.' };
    if (!driveBootRestoreDone) return { ok: false, error: 'Açılış geri yüklemesi bekleniyor.' };
    if (!archiveInFlight) {
      archiveInFlight = archiveStaleRecords().finally(() => {
        archiveInFlight = null;
      });
    }
    const result = await archiveInFlight;
    archiveNextAttemptAt = result.ok ? 0 : Date.now() + ARCHIVE_RETRY_MS;
    return result;
  }

  setInterval(() => {
    if (Date.now() < archiveNextAttemptAt || !driveUrl() || !driveBootRestoreDone) return;
    runDriveArchive().catch((err) => console.error('[ARCHIVE]', err.message));
  }, ARCHIVE_CHECK_MS).unref();

  // Individual archers have no coach who reads raw shots later: the profile keeps the summary, the
  // raw card goes a day after the last shot, without a Drive archive
  function dropStaleSoloCards() {
    if (!isReady()) return;
    const stale = Object.values({ ...state.history, ...state.athletes }).filter((rec) => isStaleRecord(rec) && !isPlaying(rec.id));
    if (!stale.length) return;
    dropRecordsFromState(stale.map((rec) => rec.id));
    scheduleDriveAutoSync('auto_archive');
  }
  if (isSolo) setInterval(dropStaleSoloCards, ARCHIVE_CHECK_MS).unref();

  // ============================================================================
  // ACCOUNT DELETION (lib/erasure.js). The order to delete reaches Drive first: a restart in between
  // then finishes the deletion instead of bringing the account back.
  // ============================================================================
  const pendingErasures = {}; // profileId -> order that Drive has not confirmed yet
  const ERASE_TIMEOUT_MS = 90 * 1000;
  const ERASE_RECHECK_MS = 10 * 60 * 1000; // a server being replaced may still write for a while
  const ERASE_NO_COPIES_MS = 6 * 60 * 60 * 1000;
  let eraseNextAttemptAt = 0;
  let eraseInFlight = null;

  /** Waits for its own turn, unlike syncToGoogleDrive, which queues behind a running backup. */
  async function syncNow(reason) {
    const deadline = Date.now() + ERASE_TIMEOUT_MS;
    for (;;) {
      while (driveSyncInFlight && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
      const result = await syncToGoogleDrive(reason, { force: true });
      if (!result.queued) return result;
      if (Date.now() >= deadline) return { ok: false, error: 'Google Drive meşgul.' };
    }
  }

  /**
   * Step 1: the order to delete reaches the database and this club's Drive backup. lib/clubs.js runs it in every club that knows
   * the person. The individual area has no backup of its own: its order travels in the first club's backup.
   */
  async function orderErasure(id, order) {
    pendingErasures[id] = order;
    if (vault) {
      vault.changed();
      if (!(await flushDatabase())) {
        console.error('[ERASE] Silme emri veritabanına yazılamadı.');
        return false;
      }
    }
    if (!driveUrl()) return true;
    const saved = await syncNow('account_deletion').catch((err) => ({ ok: false, error: err.message }));
    if (!saved.ok) console.error('[ERASE] Silme emri yedeğe yazılamadı:', saved.error);
    return saved.ok;
  }

  /** The order could not be given everywhere: nothing is deleted, and the next backup drops the order again. */
  function cancelErasure(id) {
    delete pendingErasures[id];
    if (vault) vault.changed();
    scheduleDriveAutoSync('account_deletion_cancelled');
  }

  /** Step 2: removes the person here, then from the Drive archive in the background. */
  function applyErasure(id, order) {
    // Arrows may have been shot while the order was on its way
    const mine = { ...order, cards: [...new Set([...order.cards, ...cardsOf(state, id)])] };
    const open = mine.cards.filter((cardId) => state.athletes[cardId]);
    const rivals = open.map((cardId) => duelManager.opponentOf(cardId)).filter(Boolean);
    for (const cardId of open) duelManager.cancelInvite({ id: cardId });
    finalNight.dropPulse(id);
    state.erasures = mergeErasures(state.erasures, { [id]: mine });
    delete pendingErasures[id];
    forget(state, state.erasures);
    saveDatabaseNow();
    for (const cardId of open) io.emit('athlete:removed', { athleteId: cardId, reason: 'account_deleted' });
    if (rivals.length) {
      duelManager.changed(rivals);
      for (const rival of rivals) io.to(athleteRoom(rival)).emit('duel:notice', { message: 'Rakibin hesabını sildi, düello sona erdi.' });
    }
    broadcastLeaderboards();
    broadcastBrackets();
    broadcastAdminMeta();
    announcements.refresh();
    if (isSolo) scheduleDriveAutoSync('account_deleted');
    eraseNextAttemptAt = 0;
    finishErasures();
  }

  /** Removes erased people from the shot archive (database and Drive) and old copies. @returns {Promise<{ found: boolean, next: number }>} */
  async function cleanArchives(open) {
    if (archiveInFlight) await archiveInFlight.catch(() => {});
    let found = false;
    if (vault) found = await vault.eraseFromArchive(Object.keys(open), Object.values(open).flatMap((e) => e.cards));
    if (!driveUrl()) return { found, next: 0 };
    const saved = await syncNow('account_deleted');
    if (!saved.ok) throw new Error(saved.error);
    const archive = await driveArchive.readAll();
    if (!archive.ok) throw new Error(archive.error);
    for (const rec of archive.records.filter((r) => isErasedRecord(open, r))) {
      await driveArchive.remove(rec);
      found = true;
    }
    const copies = await driveArchive.listCopies();
    if (!copies) return { found, next: ERASE_NO_COPIES_MS }; // the Apps Script is older than this feature
    for (const name of copies) {
      const clean = scrubCopy(await driveArchive.readCopy(name), open);
      if (!clean) continue;
      await driveArchive.saveCopy(name, clean);
      found = true;
    }
    return { found, next: found ? ERASE_RECHECK_MS : 0 };
  }

  async function finishErasures() {
    if (eraseInFlight || Date.now() < eraseNextAttemptAt || !(driveUrl() || vault) || (driveUrl() && !driveBootRestoreDone)) return;
    const open = Object.fromEntries(Object.entries(state.erasures).filter(([, e]) => !e.doneAt));
    if (!Object.keys(open).length) return;
    eraseInFlight = cleanArchives(open);
    try {
      const { found, next } = await eraseInFlight;
      eraseNextAttemptAt = Date.now() + (next || ERASE_RECHECK_MS);
      if (found || next) return;
      const settled = Object.entries(open).filter(([, e]) => Date.now() - new Date(e.at).getTime() >= ERASE_RECHECK_MS);
      if (!settled.length) return;
      for (const [id] of settled) state.erasures[id].doneAt = new Date().toISOString();
      saveDatabaseNow();
      scheduleDriveAutoSync('erasure_done');
    } catch (err) {
      eraseNextAttemptAt = Date.now() + ERASE_RECHECK_MS;
      console.error('[ERASE] Arşiv temizliği yeniden denenecek:', err.message);
    } finally {
      eraseInFlight = null;
    }
  }
  setInterval(finishErasures, 60 * 1000).unref();

  // ============================================================================
  // CLUB ROUTES & SOCKETS
  // ============================================================================
  const app = express.Router();
  const io = nsp;

  // A full backup also carries the profile photos, so only the admin's import may be this large
  app.use('/api/admin/import/json', requireOwner, express.json({ limit: '50mb' }));
  app.use(express.json({ limit: '5mb' }));
  app.use(wordFilter); // names and texts that other people will read
  // Persistent HMAC-signed Admin Auth Tokens (survive restarts & mobile reconnects; auto-invalidate on PIN change)
  const adminTokens = createTokenIssuer({
    getKey(coachId) {
      if (coachId !== undefined) return coachStore.get(coachId)?.secret || null;
      return isSharedLoginOpen() ? `${state.settings.tokenSecret || 'msu-damyo'}:${String(state.settings.adminPinHash || state.settings.adminPin)}` : null;
    },
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  });
  /** Without a coach: a session opened with the club's shared password */
  const createAdminToken = (coach) => adminTokens.issue(coach?.id);
  // Coaches sign in with their own account or the club's password; the site's manager enters every club with their own
  const isValidAdminToken = (token) => adminTokens.isValid(token) || isOwnerToken(token);
  /** Drive, backups and the site address. Until a manager password exists, the first club's PIN keeps them. */
  function isSystemToken(token) {
    if (isOwnerToken(token)) return true;
    const session = isFirst && !hasOwner() && adminTokens.read(token);
    return Boolean(session) && (session.sub === undefined || coachStore.get(session.sub).isLead);
  }
  /** Who is behind a valid token; coach is null for the shared password */
  function sessionOfToken(token) {
    if (isOwnerToken(token)) return { by: 'owner', coach: null };
    const id = adminTokens.read(token)?.sub;
    return { by: 'coach', coach: id === undefined ? null : coachStore.get(id) };
  }
  const sessionOf = (req) => sessionOfToken(extractAdminToken(req));

  const activity = createActivityLog({
    getState: () => state,
    sessionOf,
    save: () => scheduleSave(),
  });
  app.use(activity.middleware);

  function isJoinCodeRequired() {
    return Boolean(state.settings.requireJoinCode && String(state.settings.joinCode || '').trim());
  }

  function normalizeJoinCode(code) {
    return String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  function matchesJoinCode(candidate) {
    if (!isJoinCodeRequired()) return true;
    return normalizeJoinCode(candidate) === normalizeJoinCode(state.settings.joinCode);
  }

  function resolveShareEndpoints(req, targetMode = 'auto') {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${port}`).split(',')[0].trim();
    const requestBase = `${proto}://${host}`;
    const reqIsLocal = isLocalHostname(host);
    const reqIsPrivateIp = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host.replace(/:\d+$/, ''));

    const isCloudHost = Boolean(
      process.env.RENDER ||
        process.env.RENDER_EXTERNAL_URL ||
        process.env.RAILWAY_ENVIRONMENT ||
        process.env.FLY_APP_NAME
    );
    const configuredPublic = normalizePublicUrl(net.publicUrl || state.settings.publicUrl || '');
    const requestOnline = !reqIsLocal && !reqIsPrivateIp ? requestBase : '';
    const onlineUrl = configuredPublic || requestOnline;
    const lanUrls = isCloudHost ? [] : getLocalLanIPs().map((ip) => `http://${ip}:${port}`);

    let activeBaseUrl = requestBase;
    let activeMode = 'local';

    if (targetMode === 'lan' && lanUrls.length > 0) {
      activeBaseUrl = lanUrls[0];
      activeMode = 'lan';
    } else if (targetMode === 'online' && onlineUrl) {
      activeBaseUrl = onlineUrl;
      activeMode = 'online';
    } else if (onlineUrl) {
      activeBaseUrl = onlineUrl;
      activeMode = 'online';
    } else if (!reqIsLocal) {
      activeBaseUrl = requestBase;
      activeMode = reqIsPrivateIp ? 'lan' : 'online';
    } else if (lanUrls.length > 0) {
      activeBaseUrl = lanUrls[0];
      activeMode = 'lan';
    } else {
      activeBaseUrl = requestBase;
      activeMode = 'localhost';
    }

    return {
      activeBaseUrl,
      activeMode,
      onlineUrl,
      lanUrls,
      isLocalhostOnly: activeMode === 'localhost',
    };
  }

  function isReady() {
    if (!isSolo) return driveBootRestoreDone || localDbLoaded;
    return vault ? localDbLoaded || solo.isBackupRead() : solo.isReady();
  }
  const NOT_READY_ERROR = 'Sunucu yeni uyandı, kayıtlar yükleniyor. Birkaç saniye sonra tekrar deneyin.';

  function extractAdminToken(req) {
    const header = req.headers['x-admin-token'] || req.headers.authorization || '';
    if (header.startsWith('Bearer ')) return header.slice(7).trim();
    return header.trim();
  }

  function requireAdmin(req, res, next) {
    const token = extractAdminToken(req);
    if (!isValidAdminToken(token)) {
      return res.status(401).json({ ok: false, error: 'Oturum geçersiz veya süresi doldu.' });
    }
    return next();
  }

  function requireOwner(req, res, next) {
    return requireAdmin(req, res, () => {
      if (isSystemToken(extractAdminToken(req))) return next();
      return res.status(403).json({ ok: false, error: 'Bu ayarı yalnızca yönetici değiştirebilir.' });
    });
  }

  /** Call after an athlete's ends changed and before the card is copied to the history. */
  function settlePenalties(athlete) {
    const cardIds = penaltyStore.settle(athlete);
    if (cardIds.length) penaltyChanged(cardIds);
  }

  function penaltyChanged(cardIds) {
    for (const id of cardIds) {
      const card = state.athletes[id];
      if (!card) continue;
      upsertHistoryFromAthlete(card);
      io.to(athleteRoom(id)).emit('penalty:mine', { athleteId: id, penalty: penaltyStore.privateInfoFor(card) });
    }
    io.to('admins').emit('admin:penalties', penaltyStore.adminList());
    watch.clockChanged(); // a waiting watch shows the new score at once
  }

  const BOARD_GAP_MS = 500;
  let boardTimer = null;
  let isBoardStale = false;
  /** A whole line of archers saves together: the first change goes out at once, those right after it as one. */
  function sendClubBoards() {
    isBoardStale = Boolean(boardTimer);
    if (boardTimer) return;
    io.emit('leaderboards:update', buildAllLeaderboards());
    boardTimer = setTimeout(() => {
      boardTimer = null;
      if (isBoardStale) sendClubBoards();
    }, BOARD_GAP_MS);
    boardTimer.unref();
  }

  function broadcastLeaderboards() {
    if (isSolo) {
      if (io.adapter.rooms.get('admins')?.size) io.to('admins').emit('leaderboards:update', buildAllLeaderboards());
      [...onlineAthletes.keys()].forEach((id) => sendSoloBoard(id));
    } else sendClubBoards();
    shotClock.scoresChanged();
    honorsChanged();
    sendGhosts(onlineAthletes.keys());
    sendBoard();
  }

  const lastSoloBoards = new Map(); // athleteId -> last board sent: another archer's end must not wake every phone
  function sendSoloBoard(id, force = false) {
    const data = soloBoards(id);
    const json = JSON.stringify(data.boards);
    if (!force && lastSoloBoards.get(id) === json) return;
    lastSoloBoards.set(id, json);
    io.to(athleteRoom(id)).emit('leaderboards:update', data);
  }

  let lastHonors = '';
  /** Belts and weekly standings go out only when something in them changed. Pages still open from before the
      indoor/outdoor split listen to 'honors:update' and cannot read this shape, so the event has a new name. */
  function honorsChanged() {
    const view = honors.view();
    const json = JSON.stringify(view);
    if (json === lastHonors) return;
    lastHonors = json;
    io.emit('honors:state', view);
  }

  // The free server sleeps, so the week is closed by the first check after Sunday 20:00, not at a fixed moment
  function publishWeek() {
    if (isSolo || !driveBootRestoreDone) return; // never judge a week before the profiles are back
    if (honors.publishClosedWeek()) {
      saveDatabaseNow();
      scheduleDriveAutoSync('week_closed');
    }
    honorsChanged();
  }
  setInterval(publishWeek, 30 * 1000).unref();

  const matchEngine = createMatchEngine({
    points: (arrow) => ARROW_SCORE_MAP[arrow] ?? 0,
    normalizeArrow,
    sortArrows: sortArrowsWA,
    disciplines: DISCIPLINES,
  });

  function listBrackets() {
    return Object.values(state.brackets)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(matchEngine.view);
  }

  function broadcastBrackets() {
    io.emit('brackets:update', listBrackets());
  }

  function bracketsChanged(reason) {
    saveDatabaseNow();
    broadcastBrackets();
    finalNight.changed();
    shotClock.scoresChanged();
    sendClocks(onlineAthletes.keys()); // who is in a live match may have changed
    scheduleDriveAutoSync(reason);
  }

  function submitMatch(bracket, matchId, side, entry) {
    matchEngine.submit(bracket, matchId, side, entry);
    bracketsChanged('match_score');
  }

  // Every athlete gets their own view of their duels (the opponent's arrows stay hidden until the set is complete)
  const athleteRoom = (athleteId) => `athlete:${athleteId}`;

  function sendDuelState(athleteIds) {
    for (const id of new Set(athleteIds)) {
      if (isAthleteOnline(id)) io.to(athleteRoom(id)).emit('duel:state', duelManager.snapshotFor(id));
    }
  }

  const duelManager = createDuelManager({
    engine: matchEngine,
    getDuels: () => state.duels,
    getAthlete: (id) => state.athletes[id],
    // Telefon cepteyken bağlantısı uyur; saatinden oynayan sporcu ayrılmış sayılmaz
    isOnline: (id) => isAthleteOnline(id) || watch.isActive(id),
    onInvited(from, to) {
      push.toAthlete(to, { title: 'Düello daveti', titleEn: 'Duel invitation', text: `${from.name} seni düelloya çağırıyor.`, textEn: `${from.name} is challenging you to a duel.`, ttlSec: 60 });
    },
    onInvitesChanged(athleteIds) {
      sendDuelState(athleteIds);
      if (isSolo) for (const id of athleteIds) if (isAthleteOnline(id)) sendSoloBoard(id);
    },
    onDuelChanged(athleteIds) {
      saveDatabaseNow();
      sendDuelState(athleteIds);
      shotClock.duelChanged(athleteIds);
      sendClocks(athleteIds);
      finalNight.changed();
      broadcastLeaderboards();
      scheduleDriveAutoSync('duel_changed');
    },
    notify: (id, message) => io.to(athleteRoom(id)).emit('duel:notice', { message }),
    stakeOf: isSolo ? () => null : honors.stakeOf,
    onFinished: isSolo ? () => null : honors.duelFinished,
    isBlocked: (first, second) => safety.isBlockedBetween(first, second),
    refOf: cardRef,
  });

  // Final Gecesi: TV-style broadcast of live duels and matches for a coach's projector
  const finalNight = createFinalNight({
    io,
    engine: matchEngine,
    getDuels: () => state.duels,
    getBrackets: () => state.brackets,
    getAthlete: (id) => state.athletes[id],
    getProfile: (id) => profileStore.getById(id),
    disciplines: DISCIPLINES,
    stakeOf: honors.stakeOf,
    holdsBelt: honors.holdsBelt,
    onAudience: () => watch.clockChanged(),
  });

  const ghostRivals = createGhostRivals({
    engine: matchEngine,
    getDuels: () => state.ghostDuels,
    getProfile: (id) => (id ? profileStore.getById(id) : null),
    beltHolder: honors.beltHolder,
    isDueling: duelManager.isDueling,
    saveProfile: profileStore.touch,
    onChanged() {
      saveDatabaseNow();
      sendGhosts(onlineAthletes.keys());
      scheduleDriveAutoSync('ghost_duel_changed');
    },
    notify: (id, message) => io.to(athleteRoom(id)).emit('duel:notice', { message }),
  });

  const lastGhosts = new Map(); // athleteId -> last state sent, so unchanged records are not sent again

  function sendGhosts(athleteIds) {
    for (const id of athleteIds) {
      const athlete = state.athletes[id];
      if (!athlete || !isAthleteOnline(id)) continue;
      const view = ghostRivals.snapshotFor(athlete);
      const json = JSON.stringify(view);
      if (lastGhosts.get(id) === json) continue;
      lastGhosts.set(id, json);
      io.to(athleteRoom(id)).emit('ghost:state', view);
    }
  }

  /** Records shot before ghost duels existed: read their arrows once from the Drive archive. */
  async function backfillRuns() {
    const sessions = profileStore.sessionsWithoutRun();
    if (!sessions.length) return;
    const archive = await shotArchive.readAll();
    if (!archive.ok || !archive.supported) return; // the next start tries again
    const records = new Map([...archive.records, ...Object.values(state.history)].map((rec) => [rec.id, rec]));
    for (const session of sessions) session.run = bestRunOf(records.get(session.id)?.ends);
    saveDatabaseNow();
    sendGhosts(onlineAthletes.keys());
    scheduleDriveAutoSync('best_runs_read');
  }

  // Official shooting clocks: one shared range clock (Admin), one per duel, one per training athlete
  const CLOCK_SCREENS = 'clock-screens'; // projector pages and admin panels

  function sendClocks(athleteIds) {
    for (const id of new Set(athleteIds)) {
      const athlete = state.athletes[id];
      if (athlete && isAthleteOnline(id)) io.to(athleteRoom(id)).emit('clock:mine', { athleteId: id, ...shotClock.viewFor(athlete) });
    }
  }

  const sendClockScreens = () => io.to(CLOCK_SCREENS).emit('clock:public', shotClock.publicView());

  const shotClock = createShotClock({
    disciplines: DISCIPLINES,
    getPerArrowSec: () => (state.settings.clockPerArrowSec === 40 ? 40 : 30),
    getCollectSec: () => collectSeconds(state.settings.clockCollectSec),
    getBreak: () => state.settings.clockBreak === true,
    getMatch(bracketId, matchId) {
      const bracket = state.brackets[bracketId];
      const match = bracket && matchEngine.view(bracket).matches.find((m) => m.id === matchId);
      return match ? { bracket, match } : null;
    },
    getLiveMatch(athleteId) {
      for (const bracket of Object.values(state.brackets)) {
        const match = bracket.matches.find((m) => !m.winner && m.a?.athleteId && m.b?.athleteId && [m.a.athleteId, m.b.athleteId].includes(athleteId));
        if (match) return { bracket, match };
      }
      return null;
    },
    getDuel: (athleteId) => duelManager.liveMatchOf(athleteId),
    getScorers(program) {
      if (program.kind === 'practice') {
        return rangeBoard.practiceScorers(program.venue).map((a) => ({ id: a.id, name: a.name, mark: String(a.ends.length), done: a.isComplete }));
      }
      if (program.kind === 'qualification') {
        return Object.values(state.athletes)
          .filter((a) => a.mode === 'competition' && a.disciplineId.endsWith(`_${program.venue}`))
          // A card that was opened and never used is not shooting
          .filter((a) => a.ends.length || isAthleteOnline(a.id))
          .map((a) => ({ id: a.id, name: a.name, mark: String(a.ends.length), done: a.ends.length >= DISCIPLINES[a.disciplineId].officialEnds }));
      }
      return Object.values(state.brackets).flatMap((bracket) =>
        matchEngine
          .view(bracket)
          .matches.filter((m) => !m.winner && m.a?.athleteId && m.b?.athleteId)
          .filter((m) => program.kind !== 'alternate' || (bracket.id === program.bracketId && m.id === program.matchId))
          .map((m) => ({
            id: `${bracket.id}/${m.id}`,
            name: `${m.a.name} - ${m.b.name}`,
            mark: `${m.status.phase}/${m.status.setIndex}`,
            shootOff: m.status.phase !== 'set',
            outdoor: bracket.disciplineId.endsWith('_outdoor'),
          }))
      );
    },
    onRangeChanged() {
      sendClocks(onlineAthletes.keys());
      sendClockScreens();
      sendBoard();
    },
    onAthletesChanged(athleteIds) {
      sendClocks(athleteIds);
      sendClockScreens();
    },
    onTick() {
      watch.clockChanged();
      sendBoard(); // the shared clock may have ended
    },
  });

  // Live standings next to the clock: who is shooting now, recurve and compound apart
  const rangeBoard = createRangeBoard({
    disciplines: DISCIPLINES,
    order: DISCIPLINE_ORDER,
    getAthletes: () => Object.values(state.athletes),
    isOnline: isAthleteOnline,
    rankedList: buildRankedList,
    recompute: recomputeAthleteStats,
    compare: compareAthletesWA,
    isTie: isExactWATie,
    practiceSince: shotClock.practiceSince,
    getActiveRange: shotClock.activeRange,
  });

  let lastBoard = '';
  function sendBoard() {
    if (isSolo || !io.adapter.rooms.get(CLOCK_SCREENS)?.size) return;
    const tables = rangeBoard.view();
    const json = JSON.stringify(tables);
    if (json === lastBoard) return;
    lastBoard = json;
    io.to(CLOCK_SCREENS).emit('clock:board', tables);
  }
  setInterval(sendBoard, 60 * 1000).unref(); // athletes who left hours ago drop off

  function broadcastAdminMeta() {
    io.to('owners').emit('admin:meta', getAdminMetaPayload(true));
    io.to('admins').except('owners').emit('admin:meta', getAdminMetaPayload(false));
  }

  const clubView = () => ({
    code,
    isFirst,
    isSolo,
    name: state.settings.clubName,
    logo: state.settings.clubLogo ? `/api/club/logo?v=${crypto.createHash('sha1').update(state.settings.clubLogo).digest('hex').slice(0, 8)}` : '',
  });

  /** @param {boolean} isSystem Yalnızca yönetici Drive'ı görür; adresi bütün kulüplerin yedeğini açar */
  function getAdminMetaPayload(isSystem) {
    return {
      isSystem,
      hasOwner: hasOwner(),
      club: clubView(),
      pendingProfiles: profileStore.pendingCount(),
      coachResets: coachStore.resetCount(),
      settings: {
        sessionTitle: state.settings.sessionTitle,
        competitionLocked: state.settings.competitionLocked,
        joinCode: state.settings.joinCode || '',
        requireJoinCode: isJoinCodeRequired(),
        approveAthletes: state.settings.approveAthletes,
        publicUrl: state.settings.publicUrl || '',
        runtimePublicUrl: net.publicUrl || '',
        lanUrls: getLocalLanIPs().map((ip) => `http://${ip}:${port}`),
        driveConnected: Boolean(driveUrl()),
        driveWebhookUrl: isFirst && isSystem ? state.settings.driveWebhookUrl : '',
        driveAutoSync: state.settings.driveAutoSync,
        driveFolderUrl: isFirst && isSystem ? state.settings.driveFolderUrl : '',
        driveSheetUrl: isFirst && isSystem ? state.settings.driveSheetUrl : '',
        lastDriveSyncAt: state.settings.lastDriveSyncAt,
        lastDriveSyncStatus: state.settings.lastDriveSyncStatus,
        driveSyncInFlight,
        driveSyncPending,
        driveBootRestoreDone,
        database: isSystem ? databaseStatus() : null,
      },
      driveArchive: {
        ...archiveStatus,
        waitingCount: Object.values(state.history || {}).filter(isStaleRecord).length,
      },
      pendingPhotos: profilePhotos.pendingCount(),
      pendingResets: profileStore.resetCount(),
      openReports: safety.openCount(),
      historyCount: Object.keys(state.history || {}).length,
      archives: state.archives.map((a) => ({
        id: a.id,
        title: a.title,
        archivedAt: a.archivedAt,
        athleteCount: Object.keys(a.athletes || {}).length,
        summary: a.summary,
      })),
      syncLogs: isSystem ? state.syncLogs : [],
    };
  }

  // ============================================================================
  // PUBLIC ROUTES & API
  // ============================================================================
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'okzar',
      athletes: Object.keys(state.athletes).length,
      historyRecords: Object.keys(state.history || {}).length,
      requireJoinCode: isJoinCodeRequired(),
      driveConnected: Boolean(driveUrl()),
      driveBootRestoreDone,
      database: databaseStatus(),
      publicUrl: net.publicUrl || state.settings.publicUrl || '',
      lanUrls: getLocalLanIPs().map((ip) => `http://${ip}:${port}`),
      uptime: Math.floor(process.uptime()),
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      ok: true,
      disciplines: DISCIPLINES,
      disciplineOrder: DISCIPLINE_ORDER,
      modes: MODES,
      sessionTitle: state.settings.sessionTitle,
      competitionLocked: state.settings.competitionLocked,
      requireJoinCode: isJoinCodeRequired(),
      club: clubView(),
    });
  });

  app.get('/api/club/logo', (req, res) => {
    if (!state.settings.clubLogo) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.type('image/jpeg').send(Buffer.from(state.settings.clubLogo, 'base64'));
  });

  // Far more than one hall needs in an hour; stops a script from filling the board and the memory
  const guestCardLimiter = scoreGuard.createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 300, maxTotal: Infinity });
  // Wide enough for a whole club mistyping behind one Wi-Fi, too narrow to guess the code
  const joinCodeLimiter = scoreGuard.createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 100, maxTotal: Infinity });

  /** @returns {{ status: number, error: string }|null} null when the code is right or not needed */
  function refuseJoinCode(candidate, ip, error) {
    if (!isJoinCodeRequired()) return null;
    const wait = joinCodeLimiter.blockedFor(ip);
    if (wait) return { status: 429, error: `Çok fazla hatalı şifre denendi. ${Math.ceil(wait / 60)} dakika sonra tekrar deneyin.` };
    if (matchesJoinCode(candidate)) return null;
    if (String(candidate || '').trim()) joinCodeLimiter.fail(ip);
    return { status: 401, error };
  }

  app.post('/api/verify-join-code', (req, res) => {
    if (!isJoinCodeRequired()) {
      return res.json({ ok: true, required: false });
    }
    const refused = refuseJoinCode(req.body?.code, req.ip, 'Katılım şifresi hatalı. Lütfen antrenöründen güncel şifreyi veya QR kodu alın.');
    if (refused) return res.status(refused.status).json({ ok: false, required: true, error: refused.error });
    return res.json({ ok: true, required: true });
  });

  // Allows local launcher script (or admin) to register live Cloudflare Tunnel HTTPS URL dynamically
  app.post('/api/system/public-url', (req, res) => {
    const token = extractAdminToken(req);
    // The address is shared by the whole site, so other clubs' admins may not change it
    if (!isFirst || (!isLoopbackRequest(req) && !isSystemToken(token))) {
      return res.status(403).json({ ok: false, error: 'Yetkisiz istek.' });
    }
    const cleaned = normalizePublicUrl(req.body?.url || '');
    if (!cleaned) {
      return res.status(400).json({ ok: false, error: 'Geçerli bir http/https URL girin.' });
    }
    net.publicUrl = cleaned;
    console.log(`[NET] Active Public HTTPS URL registered for QR sharing: ${net.publicUrl}`);
    broadcastAdminMeta();
    return res.json({ ok: true, publicUrl: net.publicUrl });
  });

  app.get('/api/leaderboards', (req, res) => {
    res.json({
      ok: true,
      ...publicBoards(),
    });
  });

  app.get('/api/honors', (req, res) => {
    res.json({ ok: true, ...honors.view() });
  });

  app.get('/api/athletes/:id', (req, res) => {
    const athlete = isSolo && !isValidAdminToken(extractAdminToken(req)) ? null : state.athletes[req.params.id];
    if (!athlete) {
      return res.status(404).json({ ok: false, error: 'Sporcu kaydı bulunamadı.' });
    }
    const { ownerKeyHash, ...publicAthlete } = athlete;
    const rankInfo = { ...getAthleteRankInfo(athlete.id), penalty: penaltyStore.infoFor(athlete) }; // no reasons in public
    return res.json({
      ok: true,
      athlete: { ...publicAthlete, deviceLocked: Boolean(ownerKeyHash) },
      rankInfo,
    });
  });

  app.get('/api/qr', async (req, res) => {
    try {
      const targetMode = String(req.query.target || 'auto').toLowerCase();
      // The join code would be no secret if anyone could read it here: only the panels get it
      const includeCode = req.query.includeCode !== 'false' && isValidAdminToken(extractAdminToken(req));
      const endpoints = resolveShareEndpoints(req, targetMode);
      const explicitUrl = normalizePublicUrl(req.query.url || '');
      const baseUrl = explicitUrl || endpoints.activeBaseUrl;

      const query = new URLSearchParams({ k: code });
      if (includeCode && isJoinCodeRequired()) query.set('code', state.settings.joinCode);
      const joinUrl = `${baseUrl}/?${query}`;
      const adminUrl = `${baseUrl}/antrenor?k=${code}`;

      const dataUrl = await QRCode.toDataURL(joinUrl, {
        width: 360,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#06101F', light: '#FFFFFF' },
      });

      res.json({
        ok: true,
        url: joinUrl,
        baseUrl,
        adminUrl,
        activeMode: explicitUrl ? 'custom' : endpoints.activeMode,
        onlineUrl: endpoints.onlineUrl,
        lanUrls: endpoints.lanUrls,
        isLocalhostOnly: !explicitUrl && endpoints.isLocalhostOnly,
        requireJoinCode: isJoinCodeRequired(),
        qrDataUrl: dataUrl,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Download Google Apps Script file directly from the app
  app.get('/api/drive-script', (req, res) => {
    const scriptPath = path.join(__dirname, '..', 'scripts', 'google-drive-sync.gs');
    if (!fs.existsSync(scriptPath)) {
      return res.status(404).json({ ok: false, error: 'Script dosyası bulunamadı.' });
    }
    const content = fs.readFileSync(scriptPath, 'utf8');
    res.json({ ok: true, filename: 'google-drive-sync.gs', content });
  });

  // ============================================================================
  // ADMIN AUTH & MANAGEMENT API
  // ============================================================================
  const adminLoginLimiter = scoreGuard.createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 8, maxTotal: 30 });

  /** @returns {{ status: number, body: object }} */
  function signIn(rawPin, ip, rawUsername) {
    const waitSeconds = adminLoginLimiter.blockedFor(ip);
    if (waitSeconds > 0) {
      return { status: 429, body: { ok: false, error: `Çok fazla hatalı deneme yapıldı. ${Math.ceil(waitSeconds / 60)} dakika sonra tekrar deneyin.` } };
    }
    const username = coachStore.cleanUsername(rawUsername);
    // Accounts come back with the Drive restore; the shared password must work before it, to repair a broken Drive address
    if (username && !isReady()) return { status: 503, body: { ok: false, notReady: true, error: NOT_READY_ERROR } };
    if (!username && !isSharedLoginOpen()) {
      return { status: 401, body: { ok: false, error: 'Bu kulüpte ortak şifreyle giriş kapalı. Kendi kullanıcı adını ve şifreni yaz.' } };
    }
    const coach = username ? coachStore.verify(username, rawPin) : null;
    if (username ? !coach : !verifyAdminPin(rawPin)) {
      adminLoginLimiter.fail(ip);
      const hint = coachStore.count() ? 'Kulüp şifresi hatalı. Kendi hesabın varsa kullanıcı adını da yaz.' : 'Kulüp şifresi hatalı.';
      return { status: 401, body: { ok: false, error: username ? 'Kullanıcı adı veya şifre hatalı.' : hint } };
    }
    adminLoginLimiter.succeed(ip);
    if (coach) {
      const hadAsked = Boolean(coach.resetAskedAt);
      coachStore.signedIn(coach);
      if (hadAsked) coachesChanged();
    }
    activity.add({ by: 'coach', coach }, 'Panele giriş yaptı');
    const token = createAdminToken(coach);
    return { status: 200, body: { ok: true, token, meta: getAdminMetaPayload(isSystemToken(token)) } };
  }

  app.post('/api/admin/login', (req, res) => {
    const { status, body } = signIn(req.body?.pin, req.ip, req.body?.username);
    res.status(status).json(body);
  });

  app.post('/api/admin/logout', requireAdmin, (req, res) => {
    const token = extractAdminToken(req);
    adminTokens.revoke(token);
    res.json({ ok: true });
  });

  app.get('/api/admin/overview', requireAdmin, (req, res) => {
    res.json({
      ok: true,
      leaderboards: buildAllLeaderboards(),
      athletes: state.athletes,
      meta: getAdminMetaPayload(isSystemToken(extractAdminToken(req))),
    });
  });

  /** An account lost in a restart would lock its coach out, so Drive is written right away. */
  function coachesChanged() {
    saveDatabaseNow();
    broadcastAdminMeta();
    if (driveUrl()) syncToGoogleDrive('coaches_changed', { force: true }).catch(() => {});
  }

  mountCoachRoutes(app, {
    store: coachStore,
    requireAdmin,
    isReady,
    sessionOf,
    log: activity.add,
    listActivity: activity.list,
    issueToken: createAdminToken,
    limiter: adminLoginLimiter,
    sharedLogin: { isOpen: isSharedLoginOpen, set: setSharedLogin },
    hasOwner,
    /** @param {(session: string) => boolean} keep session: coach id, 'shared' or 'owner' */
    dropSessions(keep) {
      for (const socket of io.sockets.values()) if (socket.data.panel && !keep(socket.data.panel)) socket.disconnect(true);
    },
    changed: coachesChanged,
  });

  function setClubName(name) {
    state.settings.clubName = cleanClubName(name) || state.settings.clubName;
  }

  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const {
      sessionTitle,
      competitionLocked,
      newPin,
      joinCode,
      requireJoinCode,
      publicUrl,
      driveWebhookUrl,
      driveAutoSync,
      clubName,
      clubLogo,
      approveAthletes,
    } = req.body || {};
    const isSystem = isSystemToken(extractAdminToken(req));
    const session = sessionOf(req);
    if (session.coach && !session.coach.isLead && String(newPin || '').trim()) {
      return res.status(403).json({ ok: false, error: 'Ortak kulüp şifresini yalnızca baş antrenör veya yönetici değiştirebilir.' });
    }

    let pinChanged = false;

    if (typeof clubLogo === 'string') {
      try {
        state.settings.clubLogo = clubLogo ? readImage(clubLogo) : '';
      } catch {
        return res.status(400).json({ ok: false, error: 'Logo okunamadı. Lütfen başka bir resim seçin.' });
      }
    }
    if (typeof clubName === 'string') setClubName(clubName);

    if (typeof sessionTitle === 'string' && sessionTitle.trim().length > 0) {
      state.settings.sessionTitle = sessionTitle.trim().slice(0, 120);
    }
    if (typeof competitionLocked === 'boolean') {
      state.settings.competitionLocked = competitionLocked;
    }
    if (typeof approveAthletes === 'boolean') state.settings.approveAthletes = approveAthletes;
    if (typeof newPin === 'string' && newPin.trim().length > 0) {
      const cleanPin = newPin.trim();
      if (!isUsablePin(cleanPin)) {
        return res.status(400).json({ ok: false, error: 'Yeni şifre 4-16 karakter olmalı ve boşluk içermemelidir.' });
      }
      if (!verifyAdminPin(cleanPin)) {
        setAdminPin(cleanPin, 'panel');
        pinChanged = true;
        // Panels opened with the old password stop receiving data; the site manager signs in another way
        // Coaches with their own account stay signed in, so their panels stay live too
        for (const socket of io.sockets.values()) {
          if (socket.data.panel !== 'shared') continue;
          socket.leave('admins');
          socket.leave('owners');
        }
      }
    }
    if (typeof joinCode === 'string') {
      state.settings.joinCode = normalizeJoinCode(joinCode).slice(0, 24);
    }
    if (typeof requireJoinCode === 'boolean') {
      state.settings.requireJoinCode = requireJoinCode && Boolean(state.settings.joinCode);
    }
    if (isSystem && typeof publicUrl === 'string') {
      state.settings.publicUrl = publicUrl.trim() ? normalizePublicUrl(publicUrl) : '';
    }
    let driveUrlChanged = false;
    if (isFirst && isSystem && typeof driveWebhookUrl === 'string') {
      driveUrlChanged = driveWebhookUrl.trim() !== state.settings.driveWebhookUrl;
      state.settings.driveWebhookUrl = driveWebhookUrl.trim();
    }
    if (isFirst && isSystem && typeof driveAutoSync === 'boolean') {
      state.settings.driveAutoSync = driveAutoSync;
    }

    saveDatabaseNow();
    // A newly connected Drive may already hold a backup: merge it in before anything is written there
    if (driveUrlChanged) {
      bootAutoRestoreFromDrive().catch(() => {});
      site.driveChanged();
    }
    broadcastLeaderboards();
    broadcastAdminMeta();
    io.emit('config:update', {
      sessionTitle: state.settings.sessionTitle,
      competitionLocked: state.settings.competitionLocked,
      requireJoinCode: isJoinCodeRequired(),
      club: clubView(),
    });

    const response = { ok: true, meta: getAdminMetaPayload(isSystem) };
    if (pinChanged) {
      // Issue fresh token so the coach who changed the password stays logged in seamlessly
      if (session.by === 'coach' && !session.coach) response.token = createAdminToken();
      response.pinChanged = true;
      // Persist the new (hashed) PIN to Google Drive right away (survives Render restarts)
      if (driveUrl()) {
        syncToGoogleDrive('pin_changed', { force: true }).catch(() => {});
      }
    } else {
      scheduleDriveAutoSync('settings_changed');
    }
    res.json(response);
  });

  app.delete('/api/admin/athletes/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const ath = state.athletes[id];
    if (!ath) {
      return res.status(404).json({ ok: false, error: 'Sporcu bulunamadı.' });
    }
    const deleteHistory = req.query.deleteHistory === 'true' || req.query.permanent === 'true';
    if (deleteHistory) {
      delete state.history[id];
      profileStore.forgetSession(id);
    } else if (ath.arrowsShot > 0) {
      // Preserve scored sessions in permanent Admin history vault unless explicitly deleted there
      upsertHistoryFromAthlete(ath, 'archived', state.settings.sessionTitle);
    } else {
      delete state.history[id];
    }
    delete state.athletes[id];
    saveDatabaseNow();
    io.emit('athlete:removed', { athleteId: id });
    broadcastLeaderboards();
    broadcastAdminMeta();
    scheduleDriveAutoSync('athlete_removed');
    res.json({ ok: true });
  });

  // Lets a guest continue the same scorecard on another phone: the next device that joins
  // with the same name takes the card over
  app.post('/api/admin/athletes/:id/release-device', requireAdmin, (req, res) => {
    const ath = state.athletes[req.params.id];
    if (!ath) {
      return res.status(404).json({ ok: false, error: 'Sporcu bulunamadı.' });
    }
    if (ath.profileId) {
      return res.status(400).json({ ok: false, error: 'Bu kart bir profile bağlı; sporcu yeni cihazda profiline giriş yapmalı.' });
    }
    scoreGuard.releaseCard(ath);
    saveDatabaseNow();
    scheduleDriveAutoSync('device_released');
    res.json({ ok: true });
  });

  app.post('/api/admin/archive-and-reset', requireAdmin, async (req, res) => {
    const modeFilter = req.body?.mode || 'all'; // 'all' | 'competition' | 'training'
    const newTitle = typeof req.body?.newTitle === 'string' ? req.body.newTitle.trim() : '';

    const matchingEntries = Object.entries(state.athletes).filter(
      ([, a]) => modeFilter === 'all' || a.mode === modeFilter
    );

    if (matchingEntries.length > 0) {
      const archiveTitle = `${state.settings.sessionTitle}${modeFilter !== 'all' ? ` (${modeFilter === 'competition' ? 'Müsabaka' : 'Antrenman'})` : ''}`;
      const archivedAthletes = Object.fromEntries(matchingEntries);
      const summary = {};
      for (const discId of DISCIPLINE_ORDER) {
        summary[discId] = matchingEntries.filter(([, a]) => a.disciplineId === discId).length;
      }
      state.archives.unshift({
        id: crypto.randomUUID(),
        title: archiveTitle,
        archivedAt: new Date().toISOString(),
        modeFilter,
        athletes: archivedAthletes,
        summary,
      });
      if (state.archives.length > 120) {
        state.archives = state.archives.slice(0, 120);
      }

      for (const [id, ath] of matchingEntries) {
        // Always retain scored records in permanent 30+ day Admin History Vault
        if (ath.arrowsShot > 0) {
          upsertHistoryFromAthlete(ath, 'archived', archiveTitle);
        } else {
          delete state.history[id];
        }
        delete state.athletes[id];
        io.emit('athlete:removed', { athleteId: id });
      }
    }

    if (newTitle) {
      state.settings.sessionTitle = newTitle.slice(0, 120);
    }
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();

    let driveResult = null;
    if (driveUrl() && state.settings.driveAutoSync) {
      driveResult = await syncToGoogleDrive('archive_reset');
    }

    res.json({
      ok: true,
      archivedCount: matchingEntries.length,
      driveResult,
      meta: getAdminMetaPayload(isSystemToken(extractAdminToken(req))),
    });
  });

  app.get('/api/admin/archives/:id', requireAdmin, (req, res) => {
    const archive = state.archives.find((a) => a.id === req.params.id);
    if (!archive) return res.status(404).json({ ok: false, error: 'Arşiv bulunamadı.' });
    res.json({ ok: true, archive });
  });

  // ============================================================================
  // ADMIN-ONLY PERSISTENT HISTORY (app + Drive archive) & PER-ATHLETE ANALYTICS
  // (Strictly protected by requireAdmin — never accessible to athletes)
  // ============================================================================
  // Express 4 does not catch rejected async handlers
  const asyncRoute = (handler) => (req, res, next) => handler(req, res, next).catch(next);

  /**
   * Single read path for past shots: records still in the app merged with the Drive archive.
   * Returns { records, total, archive }. archive.ok === false means Drive could not be read, so
   * records older than 24 hours may be missing.
   */
  async function filterHistoryRecords({ days = '30', mode = 'all', discipline = 'all', q = '' } = {}) {
    const archive = await shotArchive.readAll();
    backfillHistoryFromState();
    const merged = new Map(archive.records.map((rec) => [rec.id, rec]));
    for (const rec of Object.values(state.history)) {
      const archived = merged.get(rec.id);
      if (!archived || recordTime(rec) >= recordTime(archived)) merged.set(rec.id, rec);
    }
    const nowMs = Date.now();
    const daysNum = String(days).toLowerCase() === 'all' ? 0 : Math.max(0, Number(days) || 30);
    const cutoffMs = daysNum > 0 ? nowMs - daysNum * 24 * 60 * 60 * 1000 : 0;
    const query = String(q || '').trim().toLocaleLowerCase('tr-TR');

    const records = [...merged.values()]
      .map(profileStore.withCurrentIdentity)
      .filter((rec) => {
        const ts = new Date(rec.updatedAt || rec.createdAt || 0).getTime();
        if (cutoffMs > 0 && ts < cutoffMs) return false;
        if (mode !== 'all' && rec.mode !== mode) return false;
        if (discipline !== 'all' && rec.disciplineId !== discipline) return false;
        if (query) {
          const hay = `${rec.name || ''} ${rec.rankTitle || ''} ${rec.sessionTitle || ''}`.toLocaleLowerCase('tr-TR');
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));

    return { records, total: merged.size, archive: { ok: archive.ok, error: archive.error || null } };
  }

  function sendArchiveUnavailable(res, archive) {
    return res.status(502).json({ ok: false, error: `Drive arşivi okunamadı, liste eksik olurdu: ${archive.error}` });
  }

  function buildIndividualAthleteReport(records) {
    // Sort chronologically (oldest -> newest) for progression timeline
    const sorted = [...records].sort(
      (a, b) => new Date(a.createdAt || a.updatedAt || 0) - new Date(b.createdAt || b.updatedAt || 0)
    );
    const latest = sorted[sorted.length - 1];

    let totalScore = 0;
    let totalArrows = 0;
    let totalEnds = 0;
    let tensAndXs = 0;
    let xs = 0;
    let nines = 0;
    let misses = 0;
    let bestEndScore = 0;
    let bestSessionScore = 0;
    let bestSessionAvg = 0;
    let competitionSessions = 0;
    let trainingSessions = 0;

    let firstHalfPoints = 0;
    let firstHalfArrows = 0;
    let secondHalfPoints = 0;
    let secondHalfArrows = 0;

    const endAvgsPerArrow = [];
    const distBuckets = { X: 0, '10': 0, '9': 0, '8-7': 0, '6-5': 0, '4-1': 0, M: 0 };
    const disciplineMap = new Map();

    const timeline = [];
    const recentEndsCurve = [];

    for (const rec of sorted) {
      const disc = DISCIPLINES[rec.disciplineId] || DISCIPLINES.recurve_indoor;
      if (rec.mode === 'competition') competitionSessions += 1;
      else trainingSessions += 1;

      totalScore += rec.totalScore || 0;
      totalArrows += rec.arrowsShot || 0;
      totalEnds += rec.endsCompleted || 0;
      tensAndXs += rec.tensAndXs || 0;
      xs += rec.xs || 0;
      nines += rec.nines || 0;
      misses += rec.misses || 0;
      if ((rec.bestEndScore || 0) > bestEndScore) bestEndScore = rec.bestEndScore || 0;
      if ((rec.totalScore || 0) > bestSessionScore) bestSessionScore = rec.totalScore || 0;
      if ((rec.averagePerArrow || 0) > bestSessionAvg) bestSessionAvg = rec.averagePerArrow || 0;

      if (!disciplineMap.has(rec.disciplineId)) {
        disciplineMap.set(rec.disciplineId, {
          disciplineId: rec.disciplineId,
          name: disc.name,
          shortName: disc.shortName,
          distance: disc.distance,
          sessions: 0,
          arrows: 0,
          totalScore: 0,
          tensAndXs: 0,
          xs: 0,
          bestScore: 0,
        });
      }
      const dStat = disciplineMap.get(rec.disciplineId);
      dStat.sessions += 1;
      dStat.arrows += rec.arrowsShot || 0;
      dStat.totalScore += rec.totalScore || 0;
      dStat.tensAndXs += rec.tensAndXs || 0;
      dStat.xs += rec.xs || 0;
      if ((rec.totalScore || 0) > dStat.bestScore) dStat.bestScore = rec.totalScore || 0;

      const ends = Array.isArray(rec.ends) ? rec.ends : [];
      const halfSplit = ends.length >= 2 ? Math.floor(ends.length / 2) : 0;

      ends.forEach((e, idx) => {
        const arrows = Array.isArray(e.arrows) ? e.arrows : [];
        if (arrows.length > 0) {
          const endAvg = (e.endTotal || 0) / arrows.length;
          endAvgsPerArrow.push(endAvg);
          if (halfSplit > 0) {
            if (idx < halfSplit) {
              firstHalfPoints += e.endTotal || 0;
              firstHalfArrows += arrows.length;
            } else {
              secondHalfPoints += e.endTotal || 0;
              secondHalfArrows += arrows.length;
            }
          }
        }
        for (const a of arrows) {
          if (a === 'X') distBuckets.X += 1;
          else if (a === '10') distBuckets['10'] += 1;
          else if (a === '9') distBuckets['9'] += 1;
          else if (a === '8' || a === '7') distBuckets['8-7'] += 1;
          else if (a === '6' || a === '5') distBuckets['6-5'] += 1;
          else if (a === 'M') distBuckets.M += 1;
          else distBuckets['4-1'] += 1;
        }
      });

      const tsRef = rec.updatedAt || rec.createdAt;
      timeline.push({
        id: rec.id,
        sessionTitle: rec.sessionTitle || '',
        dateOnly: formatDateTR(tsRef),
        timeOnly: formatTimeTR(tsRef),
        dateTimeTR: formatDateTimeTR(tsRef),
        createdAtTR: formatDateTimeTR(rec.createdAt),
        mode: rec.mode,
        disciplineId: rec.disciplineId,
        disciplineShort: disc.shortName,
        disciplineName: disc.name,
        status: state.athletes[rec.id] ? 'active' : 'archived',
        totalScore: rec.totalScore || 0,
        arrowsShot: rec.arrowsShot || 0,
        endsCompleted: rec.endsCompleted || 0,
        averagePerArrow: rec.averagePerArrow || 0,
        tensAndXs: rec.tensAndXs || 0,
        xs: rec.xs || 0,
        bestEndScore: rec.bestEndScore || 0,
        firstHalfScore: rec.firstHalfScore || 0,
        secondHalfScore: rec.secondHalfScore || 0,
        ends,
      });
    }

    // Latest session end-by-end rhythm curve (or last 20 ends across sessions)
    const latestWithEnds = [...sorted].reverse().find((r) => Array.isArray(r.ends) && r.ends.length > 0);
    if (latestWithEnds) {
      for (const e of latestWithEnds.ends) {
        const len = Math.max(1, (e.arrows || []).length);
        recentEndsCurve.push({
          endNumber: e.endNumber,
          endTotal: e.endTotal,
          avgPerArrow: Number((e.endTotal / len).toFixed(2)),
          recordedAtTR: formatDateTimeTR(e.recordedAt),
          arrows: e.arrows,
        });
      }
    }

    const averagePerArrow = totalArrows > 0 ? Number((totalScore / totalArrows).toFixed(2)) : 0;
    const goldCount = tensAndXs + nines;
    const goldRate = totalArrows > 0 ? Number(((goldCount / totalArrows) * 100).toFixed(1)) : 0;
    const tenRate = totalArrows > 0 ? Number(((tensAndXs / totalArrows) * 100).toFixed(1)) : 0;
    const xRate = totalArrows > 0 ? Number(((xs / totalArrows) * 100).toFixed(1)) : 0;
    const missRate = totalArrows > 0 ? Number(((misses / totalArrows) * 100).toFixed(1)) : 0;

    // Consistency score from per-end arrow-average standard deviation
    let endStdDev = 0;
    let consistencyScore = 0;
    if (endAvgsPerArrow.length >= 2) {
      const mean = endAvgsPerArrow.reduce((a, b) => a + b, 0) / endAvgsPerArrow.length;
      const variance =
        endAvgsPerArrow.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / endAvgsPerArrow.length;
      endStdDev = Number(Math.sqrt(variance).toFixed(2));
      consistencyScore = Math.max(0, Math.min(100, Math.round(100 - endStdDev * 28)));
    } else if (endAvgsPerArrow.length === 1) {
      consistencyScore = 100;
    }

    // First half vs second half fatigue delta
    const firstHalfAvg = firstHalfArrows > 0 ? Number((firstHalfPoints / firstHalfArrows).toFixed(2)) : 0;
    const secondHalfAvg = secondHalfArrows > 0 ? Number((secondHalfPoints / secondHalfArrows).toFixed(2)) : 0;
    const fatigueDelta = firstHalfArrows > 0 && secondHalfArrows > 0 ? Number((secondHalfAvg - firstHalfAvg).toFixed(2)) : 0;

    // Progression trend (first scored session vs latest scored session)
    const scoredTimeline = timeline.filter((t) => t.arrowsShot > 0);
    const trendDelta =
      scoredTimeline.length >= 2
        ? Number((scoredTimeline[scoredTimeline.length - 1].averagePerArrow - scoredTimeline[0].averagePerArrow).toFixed(2))
        : 0;

    const disciplineBreakdown = Array.from(disciplineMap.values()).map((d) => ({
      ...d,
      averagePerArrow: d.arrows > 0 ? Number((d.totalScore / d.arrows).toFixed(2)) : 0,
    }));

    const hitDistribution = [
      { label: 'X', count: distBuckets.X, color: '#fde047' },
      { label: '10', count: distBuckets['10'], color: '#facc15' },
      { label: '9', count: distBuckets['9'], color: '#eab308' },
      { label: '8 - 7', count: distBuckets['8-7'], color: '#dc2626' },
      { label: '6 - 5', count: distBuckets['6-5'], color: '#2563eb' },
      { label: '4 - 1', count: distBuckets['4-1'], color: '#64748b' },
      { label: 'M (0)', count: distBuckets.M, color: '#475569' },
    ].map((b) => ({
      ...b,
      pct: totalArrows > 0 ? Number(((b.count / totalArrows) * 100).toFixed(1)) : 0,
    }));

    // Sports-Science Coaching Insights 
    const insights = [];
    if (totalArrows === 0) {
      insights.push('Bu sporcu için henüz puanlı seri kaydedilmemiş.');
    } else {
      if (goldRate >= 75) {
        insights.push(`Altın halka hakimiyeti çok yüksek (%${goldRate} oranında 9-10-X). Müsabaka düzeyi isabet istikrarı mevcut.`);
      } else if (goldRate >= 50) {
        insights.push(`Altın halka oranı %${goldRate} seviyesinde; 8-7 halkasındaki okların merkeze toplanmasıyla hızlı skor artışı sağlanabilir.`);
      } else {
        insights.push(`Altın halka oranı %${goldRate}. Temel bırakış (release) ve nişan istikrarı antrenmanlarına odaklanılması önerilir.`);
      }

      if (endAvgsPerArrow.length >= 3) {
        if (consistencyScore >= 82) {
          insights.push(`Seri istikrarı mükemmel (%${consistencyScore}, σ=${endStdDev}). Atış ritmi çok dengeli.`);
        } else if (consistencyScore >= 60) {
          insights.push(`Seri istikrarı orta-iyi düzeyde (%${consistencyScore}, σ=${endStdDev}). Seriler arası dalgalanma azaltılabilir.`);
        } else {
          insights.push(`Seriler arası puan dalgalanması yüksek (%${consistencyScore} istikrar, σ=${endStdDev}). Zihinsel rutin ve nefes kontrolü önerilir.`);
        }
      }

      if (firstHalfArrows > 0 && secondHalfArrows > 0) {
        if (fatigueDelta <= -0.35) {
          insights.push(`İkinci yarıda yorgunluk eğilimi tespit edildi (1. Yarı: ${firstHalfAvg} → 2. Yarı: ${secondHalfAvg} ok ort., ${fatigueDelta}). Dayanıklılık antrenmanı önerilir.`);
        } else if (fatigueDelta >= 0.25) {
          insights.push(`İkinci yarıda ısınarak güçlenen profil (1. Yarı: ${firstHalfAvg} → 2. Yarı: ${secondHalfAvg} ok ort., +${fatigueDelta}). Müsabaka öncesi ısınma süresi artırılabilir.`);
        } else {
          insights.push(`1. ve 2. yarı dengesi çok sağlıklı (${firstHalfAvg} → ${secondHalfAvg} ok ort.). Fiziksel dayanıklılık dengeli.`);
        }
      }

      if (scoredTimeline.length >= 2) {
        if (trendDelta >= 0.2) {
          insights.push(`Oturumlar arası belirgin gelişim trendi (+${trendDelta} ok ort. yükseliş).`);
        } else if (trendDelta <= -0.2) {
          insights.push(`Son oturumlarda ok ortalamasında düşüş eğilimi (${trendDelta}). Ekipman ayarı ve dinlenme kontrolü önerilir.`);
        }
      }

      if (missRate >= 5) {
        insights.push(`Iska (M) oranı %${missRate} (${misses} ok). Hedef mesafesi ve nişangâh sıfırlaması gözden geçirilmeli.`);
      }
    }

    return {
      nameKey: latest.nameKey || normalizeNameKey(latest.name),
      name: latest.name,
      rankTitle: latest.rankTitle || '',
      sessionCount: sorted.length,
      competitionSessions,
      trainingSessions,
      totalScore,
      totalArrows,
      totalEnds,
      averagePerArrow,
      bestEndScore,
      bestSessionScore,
      bestSessionAvg,
      tensAndXs,
      xs,
      nines,
      misses,
      goldRate,
      tenRate,
      xRate,
      missRate,
      endStdDev,
      consistencyScore,
      firstHalfAvg,
      secondHalfAvg,
      fatigueDelta,
      trendDelta,
      firstShotAt: sorted[0].createdAt,
      firstShotAtTR: formatDateTimeTR(sorted[0].createdAt),
      lastShotAt: latest.updatedAt || latest.createdAt,
      lastShotAtTR: formatDateTimeTR(latest.updatedAt || latest.createdAt),
      disciplineBreakdown,
      hitDistribution,
      timeline,
      recentEndsCurve,
      insights,
    };
  }

  app.get('/api/admin/history', requireAdmin, asyncRoute(async (req, res) => {
    const { days = '30', mode = 'all', discipline = 'all', q = '' } = req.query;
    const { records, total, archive } = await filterHistoryRecords({ days, mode, discipline, q });
    const uniqueAthletes = new Set(records.map((r) => r.nameKey || normalizeNameKey(r.name)));
    const totalArrows = records.reduce((acc, r) => acc + (r.arrowsShot || 0), 0);

    const items = records.map((rec) => {
      const disc = DISCIPLINES[rec.disciplineId] || DISCIPLINES.recurve_indoor;
      const tsRef = rec.updatedAt || rec.createdAt;
      return {
        id: rec.id,
        name: rec.name,
        nameKey: rec.nameKey || normalizeNameKey(rec.name),
        rankTitle: rec.rankTitle || '',
        mode: rec.mode,
        disciplineId: rec.disciplineId,
        disciplineShort: disc.shortName,
        disciplineName: disc.name,
        distance: disc.distance,
        sessionTitle: rec.sessionTitle || '',
        status: state.athletes[rec.id] ? 'active' : 'archived',
        totalScore: rec.totalScore || 0,
        firstHalfScore: rec.firstHalfScore || 0,
        secondHalfScore: rec.secondHalfScore || 0,
        tensAndXs: rec.tensAndXs || 0,
        xs: rec.xs || 0,
        arrowsShot: rec.arrowsShot || 0,
        endsCompleted: rec.endsCompleted || 0,
        averagePerArrow: rec.averagePerArrow || 0,
        bestEndScore: rec.bestEndScore || 0,
        createdAt: rec.createdAt,
        updatedAt: tsRef,
        dateOnly: formatDateTR(tsRef),
        timeOnly: formatTimeTR(tsRef),
        dateTimeTR: formatDateTimeTR(tsRef),
        createdAtTR: formatDateTimeTR(rec.createdAt),
        ends: rec.ends || [],
      };
    });

    res.json({
      ok: true,
      archive,
      filter: { days, mode, discipline, q },
      summary: {
        totalRecords: items.length,
        totalVaultRecords: total,
        uniqueAthletes: uniqueAthletes.size,
        totalArrows,
      },
      records: items,
    });
  }));

  app.delete('/api/admin/history/:id', requireAdmin, asyncRoute(async (req, res) => {
    const id = req.params.id;
    const archive = await shotArchive.readAll();
    if (!archive.ok && !state.history[id] && !state.athletes[id]) {
      return res.status(502).json({ ok: false, error: `Drive arşivi okunamadığı için kayıt silinmedi: ${archive.error}` });
    }
    const archivedRec = archive.records.find((rec) => rec.id === id);
    if (archivedRec) {
      try {
        await shotArchive.remove(archivedRec);
      } catch (err) {
        return res.status(502).json({ ok: false, error: `Kayıt Drive arşivinden silinemedi: ${err.message}` });
      }
    }
    const existed = Boolean(archivedRec || state.history?.[id] || state.athletes?.[id]);
    if (!existed) {
      return res.status(404).json({ ok: false, error: 'Geçmiş kaydı bulunamadı.' });
    }
    if (state.history && state.history[id]) delete state.history[id];
    profileStore.forgetSession(id);
    if (state.athletes && state.athletes[id]) {
      delete state.athletes[id];
      io.emit('athlete:removed', { athleteId: id });
    }
    // Also purge from archive snapshots if Admin explicitly deletes it permanently
    for (const arch of state.archives || []) {
      if (arch.athletes && arch.athletes[id]) {
        delete arch.athletes[id];
      }
    }
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();
    scheduleDriveAutoSync('history_deleted');
    res.json({ ok: true, remainingHistory: Object.keys(state.history || {}).length });
  }));

  // One full report per athlete (best average first). Shared by the analytics table and the bulk PDF.
  function buildAthleteReports(records) {
    const grouped = new Map();
    for (const rec of records) {
      const key = rec.nameKey || normalizeNameKey(rec.name);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(rec);
    }
    return Array.from(grouped.values())
      .map(buildIndividualAthleteReport)
      .sort((a, b) => b.averagePerArrow - a.averagePerArrow || b.totalArrows - a.totalArrows);
  }

  app.get('/api/admin/analytics/reports', requireAdmin, asyncRoute(async (req, res) => {
    const { days = '30', mode = 'all', discipline = 'all', q = '' } = req.query;
    const { records, archive } = await filterHistoryRecords({ days, mode, discipline, q });
    const reports = buildAthleteReports(records);
    res.json({ ok: true, archive, filter: { days, mode, discipline, q }, count: reports.length, reports });
  }));

  app.get('/api/admin/analytics/athletes', requireAdmin, asyncRoute(async (req, res) => {
    const { days = '30', mode = 'all', discipline = 'all', q = '' } = req.query;
    const { records, archive } = await filterHistoryRecords({ days, mode, discipline, q });

    const athletes = [];
    for (const rep of buildAthleteReports(records)) {
      athletes.push({
        nameKey: rep.nameKey,
        name: rep.name,
        rankTitle: rep.rankTitle,
        sessionCount: rep.sessionCount,
        competitionSessions: rep.competitionSessions,
        trainingSessions: rep.trainingSessions,
        totalArrows: rep.totalArrows,
        totalEnds: rep.totalEnds,
        totalScore: rep.totalScore,
        averagePerArrow: rep.averagePerArrow,
        bestSessionScore: rep.bestSessionScore,
        bestSessionAvg: rep.bestSessionAvg,
        bestEndScore: rep.bestEndScore,
        tensAndXs: rep.tensAndXs,
        xs: rep.xs,
        goldRate: rep.goldRate,
        tenRate: rep.tenRate,
        consistencyScore: rep.consistencyScore,
        endStdDev: rep.endStdDev,
        fatigueDelta: rep.fatigueDelta,
        trendDelta: rep.trendDelta,
        disciplinesUsed: rep.disciplineBreakdown.map((d) => d.shortName),
        lastShotAt: rep.lastShotAt,
        lastShotAtTR: rep.lastShotAtTR,
      });
    }

    res.json({
      ok: true,
      archive,
      filter: { days, mode, discipline, q },
      count: athletes.length,
      athletes,
    });
  }));

  app.get('/api/admin/analytics/athlete/:nameKey', requireAdmin, asyncRoute(async (req, res) => {
    const { days = 'all', mode = 'all', discipline = 'all' } = req.query;
    const targetKey = normalizeNameKey(decodeURIComponent(req.params.nameKey || ''));
    const { records: allFiltered, archive } = await filterHistoryRecords({ days, mode, discipline });
    const athleteRecs = allFiltered.filter((r) => (r.nameKey || normalizeNameKey(r.name)) === targetKey);

    if (athleteRecs.length === 0) {
      if (!archive.ok) return sendArchiveUnavailable(res, archive);
      return res.status(404).json({ ok: false, error: 'Seçilen sporcu için kayıt bulunamadı.' });
    }

    const report = buildIndividualAthleteReport(athleteRecs);
    res.json({ ok: true, report, archive });
  }));

  app.get('/api/admin/export/history-csv', requireAdmin, asyncRoute(async (req, res) => {
    const { days = '30', mode = 'all', discipline = 'all', q = '' } = req.query;
    const { records, archive } = await filterHistoryRecords({ days, mode, discipline, q });
    if (!archive.ok) return sendArchiveUnavailable(res, archive);

    const headers = [
      'Durum',
      'Oturum',
      'Tarih',
      'Saat',
      'Kayıt Tarihi/Saati',
      'Son Atış Tarihi/Saati',
      'Mod',
      'Kategori',
      'Mesafe',
      'Ad Soyad',
      'Rütbe/Sınıf',
      'Toplam Puan',
      '1. Yarı',
      '2. Yarı',
      '10+X',
      'X',
      'Atılan Ok',
      'Tamamlanan Seri',
      'Ok Ortalaması',
      'En İyi Seri',
      'Seri Detayları (Tarih/Saatli)',
    ];

    const lines = [headers.map(escapeCsv).join(';')];
    for (const r of records) {
      const disc = DISCIPLINES[r.disciplineId] || DISCIPLINES.recurve_indoor;
      const tsRef = r.updatedAt || r.createdAt;
      const endsStr = (r.ends || [])
        .map((e) => `S${e.endNumber}(${e.arrows.join('-')}):${e.endTotal} @${formatDateTimeTR(e.recordedAt)}`)
        .join(' | ');
      lines.push(
        [
          state.athletes[r.id] ? 'Aktif' : 'Arşiv',
          r.sessionTitle || '',
          formatDateTR(tsRef),
          formatTimeTR(tsRef),
          formatDateTimeTR(r.createdAt),
          formatDateTimeTR(tsRef),
          r.mode === 'competition' ? 'Müsabaka' : 'Antrenman',
          disc.name,
          disc.distance,
          r.name,
          r.rankTitle || '',
          r.totalScore || 0,
          r.firstHalfScore || 0,
          r.secondHalfScore || 0,
          r.tensAndXs || 0,
          r.xs || 0,
          r.arrowsShot || 0,
          r.endsCompleted || 0,
          r.averagePerArrow || 0,
          r.bestEndScore || 0,
          endsStr,
        ]
          .map(escapeCsv)
          .join(';')
      );
    }

    const stamp = formatDateTimeTR().replace(/\./g, '-').replace(/\s+/g, '_').replace(/:/g, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="OKZAR_Gecmis_${days}Gun_${stamp}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  }));

  app.get('/api/admin/export/athlete-csv/:nameKey', requireAdmin, asyncRoute(async (req, res) => {
    const { days = 'all' } = req.query;
    const targetKey = normalizeNameKey(decodeURIComponent(req.params.nameKey || ''));
    const { records: allFiltered, archive } = await filterHistoryRecords({ days });
    if (!archive.ok) return sendArchiveUnavailable(res, archive);
    const athleteRecs = allFiltered.filter((r) => (r.nameKey || normalizeNameKey(r.name)) === targetKey);
    if (athleteRecs.length === 0) {
      return res.status(404).json({ ok: false, error: 'Sporcu kaydı bulunamadı.' });
    }
    const rep = buildIndividualAthleteReport(athleteRecs);

    const lines = [
      ['OKZAR — BİREYSEL SPORCU PERFORMANS RAPORU'].map(escapeCsv).join(';'),
      ['Sporcu', rep.name, 'Rütbe/Sınıf', rep.rankTitle || '-', 'Rapor Tarihi', formatDateTimeTR()].map(escapeCsv).join(';'),
      ['Oturum Sayısı', rep.sessionCount, 'Toplam Ok', rep.totalArrows, 'Genel Ok Ort.', rep.averagePerArrow, 'İstikrar (%)', rep.consistencyScore, 'Altın Oranı (%)', rep.goldRate].map(escapeCsv).join(';'),
      ['1. Yarı Ort.', rep.firstHalfAvg, '2. Yarı Ort.', rep.secondHalfAvg, 'Yorgunluk Farkı', rep.fatigueDelta, 'Gelişim Trendi', rep.trendDelta].map(escapeCsv).join(';'),
      '',
      ['Tarih', 'Saat', 'Oturum', 'Mod', 'Kategori', 'Seri #', 'Oklar (WA)', 'Seri Puanı', 'Kümülatif', 'Seri Kayıt Zamanı'].map(escapeCsv).join(';'),
    ];

    for (const s of rep.timeline) {
      if (s.ends.length === 0) {
        lines.push(
          [s.dateOnly, s.timeOnly, s.sessionTitle, s.mode === 'competition' ? 'Müsabaka' : 'Antrenman', s.disciplineName, '-', '-', 0, 0, s.createdAtTR]
            .map(escapeCsv)
            .join(';')
        );
      } else {
        for (const e of s.ends) {
          lines.push(
            [
              formatDateTR(e.recordedAt),
              formatTimeTR(e.recordedAt),
              s.sessionTitle,
              s.mode === 'competition' ? 'Müsabaka' : 'Antrenman',
              s.disciplineName,
              `S${e.endNumber}`,
              e.arrows.join('-'),
              e.endTotal,
              e.runningTotal,
              formatDateTimeTR(e.recordedAt),
            ]
              .map(escapeCsv)
              .join(';')
          );
        }
      }
    }

    const safeName = rep.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || 'Sporcu';
    const stamp = formatDateTR().replace(/\./g, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Analiz_${safeName}_${stamp}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  }));

  app.post('/api/admin/drive/sync', requireOwner, async (req, res) => {
    const result = await syncToGoogleDrive(req.body?.reason || 'manual', { force: true });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Runs the 24-hour archive check now (e.g. right after updating the Apps Script)
  app.post('/api/admin/drive/archive', requireOwner, asyncRoute(async (req, res) => {
    const result = await runDriveArchive();
    res.status(result.ok ? 200 : 400).json(result);
  }));

  app.post('/api/admin/drive/restore', requireOwner, async (req, res) => {
    const result = await restoreFromGoogleDrive({ merge: req.body?.merge === true });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Excel-ready UTF-8 BOM CSV export
  app.get('/api/admin/export/csv', requireAdmin, (req, res) => {
    const modeFilter = req.query.mode || 'all';
    const discFilter = req.query.discipline || 'all';
    const snapshot = buildAllLeaderboards();

    const headers = [
      'Oturum',
      'Tarih',
      'Saat',
      'Kayıt Tarihi/Saati',
      'Son Atış Tarihi/Saati',
      'Mod',
      'Kategori',
      'Mesafe',
      'Sıra',
      'Ad Soyad',
      'Rütbe/Sınıf',
      'Toplam Puan',
      '1. Yarı',
      '2. Yarı',
      '10+X',
      'X',
      'Atılan Ok',
      'Tamamlanan Seri',
      'Ok Ortalaması',
      'En İyi Seri',
      'Seri Detayları (Tarih/Saatli)',
      'Ceza Puanı',
    ];

    const lines = [headers.map(escapeCsv).join(';')];
    const modes = modeFilter === 'all' ? ['competition', 'training'] : [modeFilter];

    for (const mode of modes) {
      if (!snapshot.boards[mode]) continue;
      for (const discId of DISCIPLINE_ORDER) {
        if (discFilter !== 'all' && discFilter !== discId) continue;
        const disc = DISCIPLINES[discId];
        for (const r of snapshot.boards[mode][discId]) {
          const full = state.athletes[r.id];
          const tsRef = r.updatedAt || r.createdAt;
          const endsStr = (full?.ends || [])
            .map((e) => `S${e.endNumber}(${e.arrows.join('-')}):${e.endTotal} @${formatDateTimeTR(e.recordedAt)}`)
            .join(' | ');
          const row = [
            state.settings.sessionTitle,
            formatDateTR(tsRef),
            formatTimeTR(tsRef),
            formatDateTimeTR(r.createdAt),
            formatDateTimeTR(tsRef),
            mode === 'competition' ? 'Müsabaka' : 'Antrenman',
            disc.name,
            disc.distance,
            r.rank ?? 'Cezalı',
            r.name,
            r.rankTitle || '',
            r.totalScore,
            r.firstHalfScore,
            r.secondHalfScore,
            r.tensAndXs,
            r.xs,
            r.arrowsShot,
            r.endsCompleted,
            r.averagePerArrow,
            r.bestEndScore,
            endsStr,
            r.penalty?.deducted ? -r.penalty.deducted : 0,
          ];
          lines.push(row.map(escapeCsv).join(';'));
        }
      }
    }

    const csvContent = '\uFEFF' + lines.join('\r\n');
    const stamp = formatDateTimeTR().replace(/\./g, '-').replace(/\s+/g, '_').replace(/:/g, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="OKZAR_${stamp}.csv"`);
    res.send(csvContent);
  });

  // Full JSON backup export
  app.get('/api/admin/export/json', requireOwner, (req, res) => {
    const payload = buildCloudSnapshot('json_download');
    const safeDate = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="OKZAR_Yedek_${safeDate}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  // Elimination brackets
  app.get('/api/brackets', (req, res) => {
    res.json({ ok: true, brackets: listBrackets() });
  });

  function bracketRoute(handler) {
    return (req, res) => {
      try {
        const bracket = req.params.id ? state.brackets[req.params.id] : null;
        if (req.params.id && !bracket) return res.status(404).json({ ok: false, error: 'Eleme tablosu bulunamadı.' });
        const extra = handler(req, bracket) || {};
        bracketsChanged('bracket_changed');
        return res.json({ ok: true, ...extra });
      } catch (err) {
        if (!err.status) console.error('[BRACKET]', err.message);
        return res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Eleme işlemi tamamlanamadı.' });
      }
    };
  }

  app.post('/api/admin/brackets', requireAdmin, bracketRoute((req) => {
    const { disciplineId, size, firstTarget } = req.body || {};
    const shot = DISCIPLINES[disciplineId]
      ? buildRankedList('competition', disciplineId).filter((r) => r.arrowsShot > 0)
      : [];
    const ranked = shot.filter((r) => r.rank !== null);
    const cut = Number(size);
    const bracket = matchEngine.create({
      disciplineId,
      ranked,
      size: cut,
      firstTarget: Math.max(1, Math.min(200, Math.floor(Number(firstTarget)) || 1)),
      title: state.settings.sessionTitle,
    });
    state.brackets[bracket.id] = bracket;
    return {
      id: bracket.id,
      tieAtCut: ranked.length > cut && ranked[cut - 1].rank === ranked[cut].rank,
      penalized: shot.filter((r) => r.rank === null).map((r) => r.name),
    };
  }));

  app.put('/api/admin/brackets/:id/matches/:matchId', requireAdmin, bracketRoute((req, bracket) => {
    matchEngine.correct(bracket, req.params.matchId, req.body || {});
  }));

  app.post('/api/admin/brackets/:id/matches/:matchId/winner', requireAdmin, bracketRoute((req, bracket) => {
    matchEngine.decide(bracket, req.params.matchId, req.body?.side);
  }));

  app.delete('/api/admin/brackets/:id', requireAdmin, bracketRoute((req) => {
    delete state.brackets[req.params.id];
  }));

  // Penalty points: the athlete shoots the debt off, then only the admin can return them to normal results
  function penaltyRoute(handler) {
    return (req, res) => {
      try {
        const cardIds = handler(req);
        // Records whose card has already left the scoreboard
        for (const rec of Object.values(state.history)) {
          const points = penaltyStore.deductionOf(rec.id);
          if (points) rec.penaltyPoints = points;
          else delete rec.penaltyPoints;
        }
        penaltyChanged(cardIds);
        saveDatabaseNow();
        broadcastLeaderboards();
        scheduleDriveAutoSync('penalty_changed');
        return res.json({ ok: true, penalties: penaltyStore.adminList() });
      } catch (err) {
        if (!err.status) console.error('[PENALTY]', err.message);
        return res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Ceza işlemi tamamlanamadı.' });
      }
    };
  }

  app.get('/api/admin/penalties', requireAdmin, (req, res) => {
    res.json({
      ok: true,
      penalties: penaltyStore.adminList(),
      profiles: Object.values(state.profiles).map((p) => ({ id: p.id, name: p.name })),
    });
  });

  app.post('/api/admin/penalties', requireAdmin, penaltyRoute((req) => penaltyStore.cardIdsOf(penaltyStore.give(req.body || {}))));

  app.post('/api/admin/penalties/:id/approve', requireAdmin, penaltyRoute((req) =>
    penaltyStore.cardIdsOf(penaltyStore.close(req.params.id, 'approved'))
  ));

  // Cancelling gives back the points that had already gone to the debt
  app.post('/api/admin/penalties/:id/cancel', requireAdmin, penaltyRoute((req) => {
    const cardIds = penaltyStore.cardIdsOf(penaltyStore.close(req.params.id, 'cancelled'));
    for (const id of cardIds) penaltyStore.settle(state.athletes[id]); // they may pay another open penalty now
    return cardIds;
  }));

  // For a holder who left the club: the next duel between two registered athletes decides the belt
  app.post('/api/admin/belts/:disciplineId/vacate', requireAdmin, (req, res) => {
    try {
      honors.vacate(req.params.disciplineId);
      saveDatabaseNow();
      broadcastLeaderboards();
      scheduleDriveAutoSync('belt_vacated');
      res.json({ ok: true });
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Kemer işlemi tamamlanamadı.' });
    }
  });

  // JSON backup import
  app.post('/api/admin/import/json', requireOwner, (req, res) => {
    const backup = req.body?.backupState || req.body;
    if (!backup || typeof backup.athletes !== 'object') {
      return res.status(400).json({ ok: false, error: 'Geçersiz yedek JSON formatı.' });
    }
    state.erasures = mergeErasures(state.erasures, backup.erasures);
    profileStore.mergeFrom(backup.profiles);
    state.brackets = mergeBrackets(state.brackets, backup.brackets);
    state.duels = mergeBrackets(state.duels, backup.duels);
    state.ghostDuels = mergeBrackets(state.ghostDuels, backup.ghostDuels);
    state.penalties = mergePenalties(state.penalties, backup.penalties);
    state.honors = mergeHonors(state.honors, upgradeHonors(backup, DISCIPLINES));
    state.announcements = mergeAnnouncements(state.announcements, backup.announcements);
    state.attendance = mergeAttendance(state.attendance, backup.attendance);
    state.reports = mergeReports(state.reports, backup.reports);
    state.blocks = mergeBlocks(state.blocks, backup.blocks);
    broadcastBrackets();
    state.athletes = backup.athletes;
    for (const ath of Object.values(state.athletes)) {
      recomputeAthleteStats(ath);
    }
    if (backup.history && typeof backup.history === 'object') {
      state.history = { ...state.history, ...backup.history };
    }
    if (Array.isArray(backup.archives)) {
      state.archives = backup.archives;
    }
    if (backup.settings?.sessionTitle) {
      state.settings.sessionTitle = renameLegacyTitle(backup.settings.sessionTitle);
    }
    forget(state, state.erasures);
    backfillHistoryFromState();
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();
    scheduleDriveAutoSync('json_import');
    announcements.refresh();
    res.json({
      ok: true,
      count: Object.keys(state.athletes).length,
      historyCount: Object.keys(state.history || {}).length,
    });
  });

  // Registered athlete profiles: sign-up, login, own profile & admin management
  const training = mountTrainingRoutes(app, { store: profileStore, disciplines: DISCIPLINES, requireAdmin, hasCoach: !isSolo });
  mountProfileRoutes(app, {
    store: profileStore,
    requireAdmin,
    refuseJoinCode,
    onChange: () => {
      broadcastLeaderboards();
      broadcastAdminMeta();
    },
    onEditedByAdmin(profile) {
      for (const athlete of Object.values(state.athletes)) {
        if (athlete.profileId === profile.id) io.to(athleteRoom(athlete.id)).emit('profile:edited', { athleteId: athlete.id, name: athlete.name, rankTitle: athlete.rankTitle });
      }
    },
    getTraining: (profile) => ({ ...training.view(profile), ...(isSolo ? { joinedClub: solo.joinedClub(profile) } : {}) }),
    isSolo,
    getFlags: (profile) => training.flags(profile),
    seasonStory,
    eraseAccount: (profile) => eraseEverywhere(profile.id),
    getAdminInfo: () => ({
      driveConnected: Boolean(driveUrl()),
      driveUrlFromEnv: Boolean(clubEnv.GDRIVE_WEBHOOK_URL) || databaseStatus() === 'ok',
      databaseConnected: databaseStatus() === 'ok',
      isCloudHost: Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL),
      ready: isReady(),
    }),
  });

  // Monday summary: computed on request, so a server asleep on Monday morning cannot miss it
  app.get('/api/admin/weekly-summary', requireAdmin, (req, res) => {
    if (!driveBootRestoreDone && !localDbLoaded) return res.status(503).json({ ok: false, notReady: true, error: 'Kayıtlar yükleniyor. Birazdan yeniden dene.' });
    return res.json({ ok: true, summary: buildWeeklySummary(Object.values(state.profiles)) });
  });

  // Profile photos: public as soon as the athlete uploads them; a reported one can be taken down
  const profilePhotos = mountPhotoRoutes(app, {
    store: profileStore,
    getProfiles: () => Object.values(state.profiles),
    requireAdmin,
    onChange: () => {
      broadcastLeaderboards();
      broadcastAdminMeta();
    },
    notify(profileId, message) {
      for (const athlete of Object.values(state.athletes)) {
        if (athlete.profileId === profileId) io.to(athleteRoom(athlete.id)).emit('profile:photo', { message });
      }
    },
  });

  // Notifications for phones with the store app
  const push = createPush({ getState: () => state, clubCode: code, persist: scheduleSave });

  // Reports about other athletes and blocking
  const safety = mountSafety(app, {
    io,
    getState: () => state,
    store: profileStore,
    requireAdmin,
    removePhoto: profilePhotos.takeDown,
    hideName({ ref, profile, cards }) {
      const name = `İsimsiz Sporcu ${1000 + (parseInt(ref.slice(0, 6), 16) % 9000)}`; // analyses group by name, so each one is different
      if (profile) profileStore.update(profile, { name, rankTitle: '', department: '', branch: '' });
      for (const card of cards) {
        if (!card.profileId) card.hiddenNameKey = normalizeNameKey(card.name); // the phone still sends the old name
        Object.assign(card, { name, rankTitle: '', updatedAt: card.ends.length ? card.updatedAt : new Date().toISOString() });
        upsertHistoryFromAthlete(card);
        io.to(athleteRoom(card.id)).emit('profile:edited', { athleteId: card.id, name, rankTitle: '', message: 'Adın uygunsuz bulunduğu için gizlendi. Profilinden gerçek adını yazabilirsin.' });
      }
      broadcastLeaderboards();
    },
    onBlocked: () => duelManager.dropBlocked(),
    onChange: () => broadcastAdminMeta(),
    persist(reason) {
      scheduleSave();
      scheduleDriveAutoSync(reason);
    },
  });

  // Admin announcements to everyone or to chosen athletes
  const announcements = mountAnnouncements(app, {
    push,
    io,
    getState: () => state,
    store: profileStore,
    requireAdmin,
    persist(reason) {
      scheduleSave();
      scheduleDriveAutoSync(reason);
    },
  });

  // Roll call: athletes scan the changing QR code on the coach's screen
  mountAttendance(app, {
    io,
    getState: () => state,
    store: profileStore,
    requireAdmin,
    async makeQr(req, attendanceCode) {
      const query = new URLSearchParams({ k: code, yoklama: attendanceCode });
      if (isJoinCodeRequired()) query.set('code', state.settings.joinCode); // a new athlete signs up from this page
      const url = `${resolveShareEndpoints(req).activeBaseUrl}/?${query}`;
      return { url, qrDataUrl: await QRCode.toDataURL(url, { width: 720, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#06101F', light: '#FFFFFF' } }) };
    },
    persist(reason) {
      scheduleSave();
      scheduleDriveAutoSync(reason);
    },
  });

  // Smartwatch: pairing with a profile, live training card, scores & consented heart rate
  const watch = mountWatchRoutes(app, {
    pairs: watchPairs,
    tokenPrefix: isFirst ? '' : `${code}~`, // server.js routes the watch to its club by this
    clockFor: shotClock.clockFor,
    clockShot: shotClock.clockShot,
    store: profileStore,
    disciplines: DISCIPLINES,
    getAthlete: (id) => state.athletes[id],
    getAthletesOf: (profileId) => Object.values(state.athletes).filter((a) => a.profileId === profileId),
    isPhoneOnline: isAthleteOnline,
    duels: duelManager,
    rivalsOf: (me) =>
      (isSolo ? duelManager.contactsOf(me.id).map((id) => state.athletes[id]).filter(Boolean) : Object.values(state.athletes))
        .filter((a) => a.profileId !== me.profileId && a.disciplineId === me.disciplineId && !safety.isBlockedBetween(a, me) && (isAthleteOnline(a.id) || watch.isActive(a.id)))
        .map((a) => ({ id: a.id, name: a.name, inDuel: duelManager.isDueling(a.id) }))
        .sort((a, b) => a.inDuel - b.inDuel || a.name.localeCompare(b.name, 'tr')),
    shownScore: penaltyStore.shownScore,
    matches: createWatchMatches({
      engine: matchEngine,
      getDuels: () => state.duels,
      getBrackets: () => state.brackets,
      submitDuel: duelManager.submit,
      submitMatch,
    }),
    finalNight,
    isCompetitionLocked: () => state.settings.competitionLocked,
    points: (arrow) => ARROW_SCORE_MAP[arrow] ?? 0,
    submitEnd,
    onSubmitted: (athlete) =>
      io.to(athleteRoom(athlete.id)).emit('athlete:sync', { athlete, rankInfo: getAthleteRankInfo(athlete.id) }),
  });

  /** Saves one end; phone (socket) and watch (HTTP) share it. The caller has already checked ownership. */
  /** The paired watch shows the card its owner last used on a phone. */
  function followOnWatch(athlete) {
    const profile = profileStore.getById(athlete.profileId);
    if (profile) profile.activeCardId = athlete.id;
  }

  function submitEnd(athlete, payload) {
    // The phone resends an end when the reply got lost: never count it twice
    const clientEndId = typeof payload.clientEndId === 'string' ? payload.clientEndId.slice(0, 64) : '';
    const saved = clientEndId && athlete.ends.find((end) => end.clientEndId === clientEndId);
    if (saved) {
      return { ok: true, duplicate: true, athlete, rankInfo: getAthleteRankInfo(athlete.id), lastEnd: saved };
    }

    if (athlete.mode === 'competition' && state.settings.competitionLocked) {
      return { ok: false, error: 'Müsabaka puan girişi antrenör tarafından kilitlendi.' };
    }

    const disc = DISCIPLINES[athlete.disciplineId];
    const rawArrows = Array.isArray(payload.arrows) ? payload.arrows : [];
    if (rawArrows.length !== disc.arrowsPerEnd) {
      return { ok: false, error: `Bu kategori için her seride tam ${disc.arrowsPerEnd} ok girilmelidir.` };
    }

    const normalized = rawArrows.map(normalizeArrow);
    if (normalized.some((a) => !a || !disc.validValues.includes(a))) {
      return { ok: false, error: 'Geçersiz ok puanı tespit edildi.' };
    }

    // Check end limit for competition or fixed training
    if (athlete.mode === 'competition' && athlete.ends.length >= disc.officialEnds) {
      return { ok: false, error: `Resmi müsabaka (${disc.officialEnds} seri) tamamlandı. Önceki serileri düzenleyebilirsiniz.` };
    }
    if (
      athlete.mode === 'training' &&
      athlete.trainingTargetEnds > 0 &&
      athlete.ends.length >= athlete.trainingTargetEnds
    ) {
      return { ok: false, error: `Seçilen antrenman hedefi (${athlete.trainingTargetEnds} seri) tamamlandı.` };
    }

    const prevRank = getAthleteRankInfo(athlete.id)?.rank || null;

    const { arrows, plot } = sortWithPlot(normalized, payload, arrowWeight);
    athlete.ends.push({
      arrows,
      ...plot,
      recordedAt: new Date().toISOString(),
      editedAt: null,
      ...(clientEndId ? { clientEndId } : {}),
    });
    athlete.updatedAt = new Date().toISOString();
    recomputeAthleteStats(athlete);
    settlePenalties(athlete);
    upsertHistoryFromAthlete(athlete, 'active', state.settings.sessionTitle);

    const newRankInfo = getAthleteRankInfo(athlete.id);
    const lastEnd = athlete.ends[athlete.ends.length - 1];
    const isPerfectEnd = lastEnd.endTotal === disc.arrowsPerEnd * 10;

    saveDatabaseNow();
    broadcastLeaderboards();
    io.to('admins').emit('admin:scorePulse', {
      athleteId: athlete.id,
      name: athlete.name,
      mode: athlete.mode,
      disciplineId: athlete.disciplineId,
      disciplineShort: disc.shortName,
      endNumber: lastEnd.endNumber,
      arrows: lastEnd.arrows,
      endTotal: lastEnd.endTotal,
      totalScore: penaltyStore.shownScore(athlete),
      isPerfectEnd,
      at: athlete.updatedAt,
    });
    scheduleDriveAutoSync('end_submitted');

    return {
      ok: true,
      athlete,
      rankInfo: newRankInfo,
      rankImproved: prevRank !== null && newRankInfo.rank !== null && newRankInfo.rank < prevRank,
      lastEnd,
      isPerfectEnd,
    };
  }

  // ============================================================================
  // REAL-TIME SOCKET.IO EVENTS
  // ============================================================================
  io.on('connection', (socket) => {
    // Anyone can send anything: handlers always get an object first
    socket.use((packet, next) => {
      if (typeof packet[1] === 'function') packet.splice(1, 0, {});
      else if (!packet[1] || typeof packet[1] !== 'object') packet[1] = {};
      next();
    });
    let boundAthleteId = null; // set only by a join that proved ownership of the card

    // Athlete ids are public on the leaderboard, so an id alone never authorizes a change
    function editorOf(athlete, payload) {
      if (isValidAdminToken(payload.adminToken)) return 'admin';
      const owns =
        athlete.id === boundAthleteId ||
        (athlete.profileId
          ? profileStore.resolveToken(payload.profileToken).profile?.id === athlete.profileId
          : scoreGuard.holdsCard(athlete, payload.deviceKey));
      return owns ? 'athlete' : null;
    }

    const NOT_OWNER_ERROR = 'Bu skor kartını yalnızca sahibi değiştirebilir. Kart sizinse sayfayı yenileyip tekrar deneyin.';

    socket.emit('app:version', appVersion);

    // Send immediate live snapshot to any new connection
    socket.emit('leaderboards:update', publicBoards());
    socket.emit('brackets:update', listBrackets());
    socket.emit('honors:state', honors.view());

    socket.on('admin:subscribe', ({ token }, ack) => {
      if (!isValidAdminToken(token)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Yetkisiz panel bağlantısı.' });
        return;
      }
      const isSystem = isSystemToken(token);
      const { by, coach } = sessionOfToken(token);
      socket.data.panel = by === 'owner' ? 'owner' : coach?.id || 'shared';
      socket.join(isSystem ? ['admins', 'owners'] : 'admins');
      socket.emit('leaderboards:update', buildAllLeaderboards());
      socket.emit('admin:meta', getAdminMetaPayload(isSystem));
      if (typeof ack === 'function') ack({ ok: true });
    });

    // Athlete joins or resumes
    socket.on('athlete:join', (payload = {}, ack) => {
      try {
        // A profile token ties the scorecard to a registered account; without one the athlete is a guest
        let profile = null;
        if (payload.profileToken) {
          const resolved = profileStore.resolveToken(payload.profileToken);
          if (!resolved.profile) {
            if (typeof ack === 'function') {
              ack(
                resolved.notReady
                  ? { ok: false, notReady: true, error: profileStore.NOT_READY_ERROR }
                  : { ok: false, profileInvalid: true, error: 'Profil oturumunuz sona erdi. Lütfen yeniden giriş yapın.' }
              );
            }
            return;
          }
          profile = resolved.profile;
          if (profileStore.isPending(profile)) {
            if (typeof ack === 'function') ack({ ok: false, approvalPending: true, error: profileStore.PENDING_ERROR });
            return;
          }
        }
        // A card opened now would become a second, empty one when the backup arrives. If Drive
        // cannot be reached, guests may shoot anyway.
        if (!profile && isWaitingForBackup()) {
          if (typeof ack === 'function') ack({ ok: false, notReady: true, error: profileStore.NOT_READY_ERROR });
          return;
        }
        const profileId = profile ? profile.id : null;
        const deviceKey = payload.deviceKey;
        const holdsGuestCard = (a) => !a.profileId && (a.id === boundAthleteId || scoreGuard.holdsCard(a, deviceKey));
        const sameOwnerType = (a) => (a.profileId || null) === profileId;
        const canUse = (a) => sameOwnerType(a) && (Boolean(profile) || holdsGuestCard(a) || !scoreGuard.isClaimed(a));

        const rawName = profile ? profile.name : String(payload.name || '').trim().replace(/\s+/g, ' ');
        const rankTitle = profile ? profile.rankTitle || '' : String(payload.rankTitle || '').trim().slice(0, 40);
        const mode = payload.mode === 'training' ? 'training' : 'competition';
        const disciplineId = DISCIPLINES[payload.disciplineId] ? payload.disciplineId : null;
        const requestedId = typeof payload.athleteId === 'string' ? payload.athleteId.trim() : '';
        const providedJoinCode = String(payload.joinCode || '').trim();
        const trainingTargetEnds =
          mode === 'training'
            ? Math.max(0, Math.min(40, Number(payload.trainingTargetEnds) || 0))
            : 0;

        if (!rawName || rawName.length < 2) {
          if (typeof ack === 'function') {
            ack({ ok: false, error: 'Lütfen geçerli bir Ad Soyad girin (en az 2 karakter).' });
          }
          return;
        }
        if (!disciplineId) {
          if (typeof ack === 'function') {
            ack({ ok: false, error: 'Lütfen bir okçuluk kategorisi seçin.' });
          }
          return;
        }

        // Enforce session join code on new joins (allow existing athleteId resume seamlessly)
        const isResumingExistingId = Boolean(
          requestedId &&
            state.athletes[requestedId] &&
            ((profile && sameOwnerType(state.athletes[requestedId])) || holdsGuestCard(state.athletes[requestedId])) &&
            state.athletes[requestedId].mode === mode &&
            state.athletes[requestedId].disciplineId === disciplineId
        );
        const refused = isResumingExistingId
          ? null
          : refuseJoinCode(providedJoinCode, clientIp(socket), 'Geçerli katılım şifresi gereklidir. Antrenörün paylaştığı QR kodu okutun veya şifreyi girin.');
        if (refused) {
          if (typeof ack === 'function') ack({ ok: false, codeRequired: true, error: refused.error });
          return;
        }

        if (!profile && !isResumingExistingId && [rawName, rankTitle].some(hasBadWords)) {
          if (typeof ack === 'function') ack({ ok: false, error: BAD_WORDS_ERROR });
          return;
        }

        closeEarlierTraining();
        let athlete = null;

        const sameBoard = (a) => a.mode === mode && a.disciplineId === disciplineId;
        const requested = requestedId ? state.athletes[requestedId] : null;

        // 1. Resume by existing athleteId if same mode & discipline
        if (requested && sameBoard(requested) && canUse(requested)) {
          athlete = requested;
          // A hidden name stays hidden until the athlete writes another one
          if (athlete.hiddenNameKey !== normalizeNameKey(rawName)) {
            athlete.name = rawName.slice(0, 60);
            if (rankTitle) athlete.rankTitle = rankTitle;
            delete athlete.hiddenNameKey;
          }
          // With ends on it, this is the time of the last shot: opening the card again must not move it
          if (!athlete.ends.length) athlete.updatedAt = new Date().toISOString();
        }

        // 2. Or match by account (profiles) / same name among guests (case-insensitive TR)
        if (!athlete) {
          const targetKey = normalizeNameKey(rawName);
          const matches = Object.values(state.athletes).filter(
            // Two individual archers may share a name; in a club it is the same person on another phone
            (a) => sameBoard(a) && sameOwnerType(a) && (profile || (isSolo ? holdsGuestCard(a) : normalizeNameKey(a.name) === targetKey))
          );
          athlete = matches.find(canUse) || null;
          if (!athlete && matches.length > 0) {
            if (typeof ack === 'function') {
              ack({
                ok: false,
                cardOwned: true,
                error:
                  'Bu isimle başka bir cihazda açılmış skor kartı var. Kart sizinse antrenörünüzden "Cihaz Değişimine İzin Ver" demesini isteyin; değilse adınıza ayırt edici bir ek yazın.',
              });
            }
            return;
          }
        }

        // Started from the menu on a later day: yesterday's competition card is finished too
        if (athlete && payload.starting === true && isFromEarlierDay(athlete) && !isPlaying(athlete.id)) {
          closeCard(athlete);
          athlete = null;
        }

        // 2b. Signing in mid-session moves this device's guest scorecard into the profile
        if (!athlete && profile && requested && sameBoard(requested) && !requested.profileId) {
          const unclaimedNamesake =
            !scoreGuard.isClaimed(requested) && normalizeNameKey(requested.name) === normalizeNameKey(rawName);
          if (holdsGuestCard(requested) || unclaimedNamesake) {
            athlete = requested;
            athlete.profileId = profile.id;
            scoreGuard.releaseCard(athlete); // from now on the profile login is the proof of ownership
            athlete.name = profile.name;
            athlete.rankTitle = rankTitle;
            athlete.updatedAt = new Date().toISOString();
          }
        }

        // 3. Create new athlete record
        if (!athlete) {
          if (!profile) {
            const ip = clientIp(socket);
            if (guestCardLimiter.blockedFor(ip)) {
              if (typeof ack === 'function') ack({ ok: false, error: 'Bu bağlantıdan çok fazla kart açıldı. Bir saat sonra tekrar deneyin veya üye girişi yapın.' });
              return;
            }
            guestCardLimiter.fail(ip); // her yeni misafir kartı sayılır
          }
          const id = crypto.randomUUID();
          athlete = {
            id,
            name: rawName.slice(0, 60),
            rankTitle,
            mode,
            disciplineId,
            trainingTargetEnds,
            ends: [],
            totalScore: 0,
            firstHalfScore: 0,
            secondHalfScore: 0,
            tensAndXs: 0,
            xs: 0,
            nines: 0,
            misses: 0,
            arrowsShot: 0,
            endsCompleted: 0,
            bestEndScore: 0,
            averagePerArrow: 0,
            averagePerEnd: 0,
            isComplete: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          if (profileId) athlete.profileId = profileId;
          state.athletes[id] = athlete;
        }

        // Started from the menu: the clock screen counts this training from zero, unless a shared one is already running
        const venue = disciplineId.endsWith('_outdoor') ? 'outdoor' : 'indoor';
        if (payload.starting === true && mode === 'training' && shotClock.practiceVenue() !== venue) athlete.trainingSince = Date.now();

        if (!athlete.profileId) scoreGuard.claimCard(athlete, deviceKey);
        if (isSolo) lastSoloBoards.delete(athlete.id); // this phone has nothing yet
        followOnWatch(athlete);

        // Bind socket presence
        if (boundAthleteId && boundAthleteId !== athlete.id) {
          const prevSet = onlineAthletes.get(boundAthleteId);
          socket.leave(athleteRoom(boundAthleteId));
          if (prevSet) {
            prevSet.delete(socket.id);
            if (prevSet.size === 0) onlineAthletes.delete(boundAthleteId);
          }
        }
        boundAthleteId = athlete.id;
        if (!onlineAthletes.has(athlete.id)) onlineAthletes.set(athlete.id, new Set());
        onlineAthletes.get(athlete.id).add(socket.id);
        socket.join(athleteRoom(athlete.id));

        settlePenalties(athlete); // a guest card that just moved into a profile takes its penalty along
        upsertHistoryFromAthlete(athlete, 'active', state.settings.sessionTitle);
        saveDatabaseNow();
        broadcastLeaderboards();
        broadcastAdminMeta();
        scheduleDriveAutoSync('athlete_joined');

        if (typeof ack === 'function') {
          ack({
            ok: true,
            athlete,
            rankInfo: getAthleteRankInfo(athlete.id),
            discipline: DISCIPLINES[athlete.disciplineId],
          });
        }
        sendDuelState([athlete.id, duelManager.opponentOf(athlete.id)]);
        lastGhosts.delete(athlete.id); // this phone has nothing yet
        sendGhosts([athlete.id]);
        sendClocks([athlete.id]);
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Katılım sırasında bir hata oluştu.' });
        }
      }
    });

    // An athlete enters the arrows of their own side in an elimination match
    socket.on('match:submit', (payload = {}, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const bracket = state.brackets[payload.bracketId];
        if (!bracket) return reply({ ok: false, error: 'Eleme tablosu bulunamadı.' });
        const match = matchEngine.findMatch(bracket, payload.matchId);
        const side = ['a', 'b'].find((s) => {
          const athlete = state.athletes[match[s]?.athleteId];
          return athlete && editorOf(athlete, payload) === 'athlete';
        });
        if (!side) return reply({ ok: false, error: 'Bu maça yalnızca maçın sporcuları puan girebilir.' });
        submitMatch(bracket, match.id, side, payload);
        return reply({ ok: true });
      } catch (err) {
        return reply({ ok: false, error: err.status ? err.message : 'Maç puanı kaydedilemedi.' });
      }
    });

    // Duel and shooting clock actions need proof of owning the acting scorecard
    function onAthleteAction(event, action) {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          const data = payload || {};
          const athlete = state.athletes[data.athleteId];
          if (!athlete || editorOf(athlete, data) !== 'athlete') return reply({ ok: false, error: NOT_OWNER_ERROR });
          followOnWatch(athlete);
          action(athlete, data);
          return reply({ ok: true });
        } catch (err) {
          if (!err.status) console.error(`[${event}]`, err.message);
          return reply({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.' });
        }
      });
    }
    onAthleteAction('duel:invite', (me, data) => duelManager.invite(me, data.opponentId, { viaLink: data.viaLink === true }));
    onAthleteAction('duel:respond', (me, data) => duelManager.respond(me, data.inviteId, data.accept === true));
    onAthleteAction('duel:cancelInvite', (me) => duelManager.cancelInvite(me));
    onAthleteAction('duel:submit', (me, data) => duelManager.submit(me, data.duelId, data));
    onAthleteAction('duel:leave', (me, data) => duelManager.leave(me, data.duelId));
    onAthleteAction('ghost:start', (me, data) => ghostRivals.start(me, data.kind));
    onAthleteAction('ghost:submit', (me, data) => ghostRivals.submit(me, data.duelId, data));
    onAthleteAction('ghost:leave', (me, data) => ghostRivals.leave(me, data.duelId));
    onAthleteAction('ghost:consent', (me, data) => ghostRivals.setConsent(me, data.allowed === true));
    onAthleteAction('clock:duel', (me, data) => shotClock.duel(me, data.action, data));
    onAthleteAction('clock:training', (me, data) => shotClock.train(me, data.action, data));

    // Screens measure their distance to the server clock so every light changes at the same moment
    socket.on('clock:now', (_, ack) => typeof ack === 'function' && ack(Date.now()));

    socket.on('clock:watch', () => {
      socket.join(CLOCK_SCREENS);
      socket.emit('clock:public', shotClock.publicView());
      if (!isSolo) socket.emit('clock:board', rangeBoard.view());
    });

    socket.on('final:watch', (payload) => isValidAdminToken(payload?.token) && finalNight.watch(socket));
    socket.on('final:unwatch', () => finalNight.unwatch(socket));

    socket.on('clock:admin', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const data = payload || {};
      if (!isValidAdminToken(data.token)) return reply({ ok: false, unauthorized: true, error: 'Yetkisiz panel bağlantısı.' });
      try {
        const isSetting = ['perArrow', 'collect', 'breakOn'].includes(data.action);
        if (data.action === 'perArrow') state.settings.clockPerArrowSec = data.seconds === 40 ? 40 : 30;
        if (data.action === 'collect') {
          state.settings.clockCollectSec = collectSeconds(data.seconds);
          shotClock.collectChanged();
        }
        if (data.action === 'breakOn') state.settings.clockBreak = data.on === true;
        if (isSetting) {
          saveDatabaseNow();
          scheduleDriveAutoSync('settings_changed');
          sendClocks(onlineAthletes.keys());
          sendClockScreens();
        } else shotClock.admin(data.action, data);
        return reply({ ok: true });
      } catch (err) {
        if (!err.status) console.error('[CLOCK]', err.message);
        return reply({ ok: false, error: err.status ? err.message : 'Süre işlemi tamamlanamadı.' });
      }
    });

    // Submit a new end (series)
    socket.on('score:submitEnd', (payload = {}, ack) => {
      try {
        const athleteId = payload.athleteId || boundAthleteId;
        const athlete = state.athletes[athleteId];
        if (!athlete) {
          if (typeof ack === 'function') {
            ack(
              isLoadingBackup()
                ? { ok: false, notReady: true, error: profileStore.NOT_READY_ERROR }
                : { ok: false, error: 'Sporcu oturumu bulunamadı. Lütfen yeniden katılın.' }
            );
          }
          return;
        }
        const editor = editorOf(athlete, payload);
        if (!editor) {
          if (typeof ack === 'function') ack({ ok: false, error: NOT_OWNER_ERROR });
          return;
        }

        followOnWatch(athlete);
        const result = submitEnd(athlete, payload);
        if (editor === 'admin' && result.ok) activity.add(sessionOfToken(payload.adminToken), 'Sporcunun yerine seri girdi', athlete.name);
        if (typeof ack === 'function') ack(result);
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Seri kaydedilirken hata oluştu.' });
      }
    });

    // Update an existing end (typo correction)
    socket.on('score:updateEnd', (payload = {}, ack) => {
      try {
        const athleteId = payload.athleteId || boundAthleteId;
        const endNumber = Number(payload.endNumber);
        const athlete = state.athletes[athleteId];

        if (!athlete) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Sporcu bulunamadı.' });
          return;
        }
        const editor = editorOf(athlete, payload);
        if (!editor) {
          if (typeof ack === 'function') ack({ ok: false, error: NOT_OWNER_ERROR });
          return;
        }
        if (athlete.mode === 'competition' && state.settings.competitionLocked && editor !== 'admin') {
          if (typeof ack === 'function') ack({ ok: false, error: 'Müsabaka kilitli olduğu için düzenleme yapılamaz.' });
          return;
        }

        const idx = endNumber - 1;
        if (idx < 0 || idx >= athlete.ends.length) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Düzenlenecek seri bulunamadı.' });
          return;
        }

        const disc = DISCIPLINES[athlete.disciplineId];
        const rawArrows = Array.isArray(payload.arrows) ? payload.arrows : [];
        if (rawArrows.length !== disc.arrowsPerEnd) {
          if (typeof ack === 'function') {
            ack({ ok: false, error: `Her seride tam ${disc.arrowsPerEnd} ok bulunmalıdır.` });
          }
          return;
        }
        const normalized = rawArrows.map(normalizeArrow);
        if (normalized.some((a) => !a || !disc.validValues.includes(a))) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Geçersiz ok puanı.' });
          return;
        }

        const before = athlete.ends[idx].arrows;
        const { arrows: after, plot } = sortWithPlot(normalized, payload, arrowWeight);
        const isChanged = before.join() !== after.join();
        if (isChanged) {
          scoreGuard.recordCorrection(athlete, { action: 'edit', endNumber, before, after, by: editor });
          if (editor === 'admin') activity.add(sessionOfToken(payload.adminToken), `${endNumber}. seriyi düzeltti: ${before.join(' ')} → ${after.join(' ')}`, athlete.name);
        }
        // Puan yersiz düzeltildiyse eski yerler artık o oklara ait değildir
        const { hits, nums, wind, ...rest } = athlete.ends[idx];
        const old = { ...(hits ? { hits } : {}), ...(nums ? { nums } : {}) };
        athlete.ends[idx] = {
          ...rest,
          arrows: after,
          ...(isChanged ? {} : old),
          ...(wind ? { wind } : {}),
          ...plot,
          editedAt: new Date().toISOString(),
        };
        athlete.updatedAt = new Date().toISOString();
        recomputeAthleteStats(athlete);
        settlePenalties(athlete);
        upsertHistoryFromAthlete(athlete, 'active', state.settings.sessionTitle);

        saveDatabaseNow();
        broadcastLeaderboards();
        scheduleDriveAutoSync('end_updated');

        if (typeof ack === 'function') {
          ack({
            ok: true,
            athlete,
            rankInfo: getAthleteRankInfo(athlete.id),
          });
        }
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Seri güncellenirken hata oluştu.' });
      }
    });

    // Delete last end (quick undo)
    socket.on('score:deleteLastEnd', (payload = {}, ack) => {
      try {
        const athleteId = payload.athleteId || boundAthleteId;
        const athlete = state.athletes[athleteId];
        if (!athlete) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Sporcu bulunamadı.' });
          return;
        }
        const editor = editorOf(athlete, payload);
        if (!editor) {
          if (typeof ack === 'function') ack({ ok: false, error: NOT_OWNER_ERROR });
          return;
        }
        if (athlete.mode === 'competition' && state.settings.competitionLocked) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Müsabaka kilitli.' });
          return;
        }
        if (athlete.ends.length === 0) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Silinecek seri yok.' });
          return;
        }
        const endNumber = athlete.ends.length;
        const removed = athlete.ends.pop();
        scoreGuard.recordCorrection(athlete, { action: 'delete', endNumber, before: removed.arrows, after: null, by: editor });
        if (editor === 'admin') activity.add(sessionOfToken(payload.adminToken), `${endNumber}. seriyi sildi: ${removed.arrows.join(' ')}`, athlete.name);
        athlete.updatedAt = new Date().toISOString();
        recomputeAthleteStats(athlete);
        settlePenalties(athlete);
        upsertHistoryFromAthlete(athlete, 'active', state.settings.sessionTitle);
        saveDatabaseNow();
        broadcastLeaderboards();
        scheduleDriveAutoSync('end_deleted');

        if (typeof ack === 'function') {
          ack({ ok: true, athlete, rankInfo: getAthleteRankInfo(athlete.id) });
        }
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Seri silinemedi.' });
      }
    });

    socket.on('disconnect', () => {
      finalNight.unwatch(socket);
      if (boundAthleteId) {
        const set = onlineAthletes.get(boundAthleteId);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            onlineAthletes.delete(boundAthleteId);
            lastGhosts.delete(boundAthleteId);
            lastSoloBoards.delete(boundAthleteId);
          }
        }
        sendDuelState([duelManager.opponentOf(boundAthleteId)]);
        broadcastLeaderboards();
      }
    });
  });

  // Graceful shutdown flush (ensures Render spin-down never loses pending shots!)
  async function shutdown() {
    shuttingDown = true;
    if (driveSyncDebounce) {
      clearTimeout(driveSyncDebounce);
      driveSyncDebounce = null;
      driveSyncPending = true;
    }
    saveDatabaseNow();
    const inDatabase = await flushDatabase();
    // The backup being sent right now was built before the newest ends: let it finish, then send those too
    const wasSending = driveSyncInFlight;
    while (driveSyncInFlight) await new Promise((r) => setTimeout(r, 50));
    const isUnsaved = driveSyncPending || driveRetryCount > 0 || !wasSending;
    if (driveUrl() && state.settings.driveAutoSync && driveBootRestoreDone && isUnsaved) {
      // The database already holds everything; a server that falls asleep many times a day must not send a copy each time
      if (!inDatabase || driveBackupWait() === 0) await syncToGoogleDrive('shutdown_flush', { force: true }).catch(() => {});
    }
  }

  loadDatabase();
  if (isNew && vault) localDbLoaded = true;

  return {
    code,
    isFirst,
    router: app,
    boot,
    shutdown,
    verifyAdminPin,
    isReady,
    view: clubView,
    driveUrl,
    getSite: () => state.site,
    /** Kulüp listesi değişti: yerel dosyaya ve Drive'a hemen yaz */
    async saveSite() {
      saveDatabaseNow();
      const inDatabase = await flushDatabase();
      const drive = driveUrl() ? syncToGoogleDrive('clubs_changed', { force: true }) : { ok: true };
      return inDatabase ? { ok: true } : drive;
    },
    rename(name) {
      setClubName(name);
      saveDatabaseNow();
      broadcastAdminMeta();
      scheduleDriveAutoSync('settings_changed');
    },
    signIn,
    activity: activity.list,
    announce: (body) => announcements.send(body),
    /** Şifre değişmeden bütün antrenör oturumlarını kapatır. */
    signOutCoaches() {
      coachStore.signOutAll();
      state.settings.tokenSecret = crypto.randomBytes(24).toString('hex');
      saveDatabaseNow();
      io.in('admins').disconnectSockets();
      scheduleDriveAutoSync('coaches_signed_out');
    },
    /** Yetkiler değişti: açık paneller yeniden bağlanıp yeni yetkileriyle açılır */
    dropPanels: () => io.in('admins').disconnectSockets(),
    athletes: () => profileStore.listForSite(),
    isSolo,
    isWaitingForBackup,
    isBackupRead,
    hasReadFailed: () => driveReadFailed,
    databaseStatus,
    flushDatabase,
    scheduleBackup: scheduleDriveAutoSync,
    profileOf: (token) => profileStore.resolveToken(token),
    profileById: profileStore.getById,
    cardsOf: (id) => cardsOf(state, id),
    orderErasure,
    cancelErasure,
    applyErasure,
    isPending: profileStore.isPending,
    issueToken: profileStore.issueToken,
    /** Bireysel sporcuyu kulübe, onay bekleyen kulüp sporcusunu bireysel alana ekler. */
    adopt(source) {
      const profile = profileStore.adopt(source);
      broadcastAdminMeta();
      return profile;
    },
    setJoinedClub(profile, clubCode) {
      profile.joinedClub = clubCode;
      profileStore.touch(profile);
    },
    /** Başka kulübe başvuran sporcunun buradaki bekleyen kaydı kalkar. */
    withdraw(id) {
      const profile = profileStore.getById(id);
      if (!profile || !profileStore.isPending(profile)) return;
      profileStore.remove(id);
      broadcastAdminMeta();
    },
    refuseJoinCode,
    /** Bireysel alanın yedeği ilk kulübün Drive yedeğinde durur. */
    soloBackup() {
      duelManager.prune();
      ghostRivals.prune();
      const { profiles, athletes, duels, ghostDuels, announcements: notices, reports, blocks } = state;
      const erasures = mergeErasures(state.erasures, pendingErasures);
      return { databaseStamp: vault?.isSaved() ? vault.stamp() : null, profiles, athletes, duels, ghostDuels, announcements: notices, reports, blocks, erasures };
    },
    mergeSoloBackup(backup) {
      if (!backup || typeof backup !== 'object') return;
      state.erasures = mergeErasures(state.erasures, backup.erasures);
      if (backup.databaseStamp && databaseOpenedAt >= backup.databaseStamp) { // already opened from the database
        if (forget(state, state.erasures)) saveDatabaseNow();
        return;
      }
      profileStore.mergeFrom(backup.profiles, { skipDeleted: true });
      state.duels = mergeBrackets(state.duels, backup.duels);
      state.ghostDuels = mergeBrackets(state.ghostDuels, backup.ghostDuels);
      state.announcements = mergeAnnouncements(state.announcements, backup.announcements);
      state.reports = mergeReports(state.reports, backup.reports);
      state.blocks = mergeBlocks(state.blocks, backup.blocks);
      for (const id of profileStore.deletedProfiles()) forgetPerson(state, id);
      mergeOverlapCards(backup);
      forget(state, state.erasures);
      saveDatabaseNow();
      broadcastAdminMeta();
    },
    /** Yönetici unutulan kulüp şifresini yeniler; açık antrenör oturumları düşer. */
    /** @returns {Promise<{ token: string }|{ error: Error }>} */
    async athleteSignIn({ username, password }, ip) {
      try {
        return { token: profileStore.issueToken(await profileStore.login({ username, password, client: ip })) };
      } catch (error) {
        return { error };
      }
    },
    cleanCoachUsername: coachStore.cleanUsername,
    isSharedLoginOpen,
    coachForgot(username) {
      coachStore.askReset(username);
      coachesChanged();
    },
    /** @returns {Error|null} */
    athleteForgot(username, ip) {
      try {
        profileStore.askReset({ username, client: ip });
        broadcastAdminMeta();
        return null;
      } catch (error) {
        return error;
      }
    },
    resetAdminPin(pin) {
      applyAdminPin(pin);
      if (!isSharedLoginOpen()) setSharedLogin(true); // the manager's way back in when every account is lost
      saveDatabaseNow();
      io.in('admins').disconnectSockets();
      scheduleDriveAutoSync('pin_changed');
    },
    summary: () => ({
      ...clubView(),
      ready: isReady(),
      profiles: Object.keys(state.profiles).length,
      athletes: Object.keys(state.athletes).length,
      online: onlineAthletes.size,
      coaches: coachStore.count(),
      sharedLogin: isSharedLoginOpen(),
      coachResets: coachStore.resetNames(),
      pending: profileStore.pendingCount() + profilePhotos.pendingCount(),
      reports: safety.openCount(),
      ...profileStore.totals(),
      lastDriveSyncAt: state.settings.lastDriveSyncAt,
      lastDriveSyncStatus: state.settings.lastDriveSyncStatus,
      database: databaseStatus(),
    }),
    describeAccess: () => ({
      publicUrl: net.publicUrl || state.settings.publicUrl,
      pin: state.settings.adminPinSource === 'panel' ? 'panelden değiştirildi' : clubEnv.ADMIN_PIN ? 'ADMIN_PIN ortam değişkeni' : '2026 (varsayılan)',
      joinCode: isJoinCodeRequired() ? state.settings.joinCode : '',
    }),
  };
}

module.exports = { createClub, createAdminPin, matchesAdminPin, cleanClubName, isUsablePin, normalizePublicUrl, getLocalLanIPs };
