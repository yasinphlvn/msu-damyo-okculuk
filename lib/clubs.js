'use strict';

/* ==========================================================================
   Kulüpler: hangi kulüplerin olduğu, yöneticinin (site sahibi) şifresi, antrenör
   başvuruları ve gelen isteğin doğru kulübe ulaşması.
   - Kulüp ayrımından önceki bütün kayıtlar ilk kulübündür; dosyası, Drive yedeği
     ve adresleri değişmez. Yeni kulüpler /k/KOD altında, kendi klasörlerinde durur.
   - Kulüp listesi ilk kulübün yedeğiyle birlikte Drive'a gider, çünkü Render
     yeniden başlayınca diski siler.
   ========================================================================== */

const crypto = require('crypto');
const path = require('path');
const { createClub, createAdminPin, matchesAdminPin, cleanClubName, isUsablePin } = require('./club');
const { mountStoreApp } = require('./store-app');
const { createAttemptLimiter } = require('./score-guard');
const { createTokenIssuer } = require('./signed-token');
const { createOwnerRecovery } = require('./owner-recovery');

const SOLO_CODE = 'BIREYSEL'; // kulübü olmayan okçuların ortak alanı; antrenörü yoktur, başka kulüp bu kodu alamaz
const CODE_PATTERN = /^[A-Z0-9]{3,12}$/;
const MIN_PASSWORD = 8;
const MIN_CLUB_PASSWORD = 6;
const MAX_WAITING_APPLICATIONS = 100;
const MAX_OPENED_PER_DAY = 30; // fazlası yöneticinin onayına düşer
const DECIDED_KEEP_MS = 30 * 24 * 60 * 60 * 1000; // başvuran sonucu bu süre içinde görür
const PUBLIC_DEFAULT_PIN = '2026'; // README'de yazar
const DRIVE_TIMEOUT_MS = 30000;
const ERASE_FAILED = 'Yedeğe şu an ulaşılamadığı için hesabın silinmedi. Birkaç dakika sonra tekrar dene.';
const NOT_READY = { ok: false, notReady: true, error: 'Sunucu yeni uyandı, kayıtlar yükleniyor. Birkaç saniye sonra tekrar deneyin.' };
const CLOSED = { ok: false, clubClosed: true, error: 'Bu kulüp şu an kapalı. Antrenörünüze sorun.' };
const UNKNOWN = { ok: false, clubUnknown: true, error: 'Bu kodla bir kulüp bulunamadı.' };

const normalizeCode = (raw) => String(raw || '').trim().toUpperCase().replace(/İ/g, 'I'); // Türkçe klavye
const scrypt = (text, salt) => crypto.scryptSync(text, salt, 32).toString('hex');

const cleanText = (raw, max) => String(raw || '').trim().replace(/\s+/g, ' ').slice(0, max);

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/** @param {{ firstCode: string, dataDir: string, io: import('socket.io').Server, appVersion: string, port: number, net: { publicUrl: string } }} deps */
function createClubs({ firstCode, dataDir, io, appVersion, port, net, database = null }) {
  const clubs = new Map(); // kod -> kulüp
  const watchPairs = new Map();
  const driveKnowsClubs = new Map(); // Drive adresi -> süren veya bitmiş denetim
  const setupLimiter = createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 8, maxTotal: 30 });
  const lookupLimiter = createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 60, maxTotal: 1000 });
  const applyLimiter = createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 5, maxTotal: 60 });
  const forgotLimiter = createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 10, maxTotal: 200 });
  const applicantLimiter = createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 8, maxTotal: 60 });
  const common = { appVersion, port, net, watchPairs, database, isOwnerToken: (token) => hasOwner() && ownerTokens.isValid(token), hasOwner: () => hasOwner(), eraseEverywhere };

  // ---- Drive ----------------------------------------------------------------
  async function checkDriveKnowsClubs(sharedUrl, code) {
    const url = new URL(sharedUrl);
    url.searchParams.set('action', 'club_info');
    url.searchParams.set('club', code);
    const resp = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS) });
    const info = await resp.json();
    if (info.clubVersion && info.club === code) return;
    throw httpError(409, "Google Drive'daki Apps Script kodu eski. Kulüpleri ayrı saklamak için güncel kodu yapıştırıp yeni sürüm olarak dağıtın.");
  }

  /** Başarılı sonuç saklanır, hatalı olan bir sonraki istekte yeniden denenir. */
  function requireDriveClubs(code) {
    const url = first.driveUrl();
    if (!driveKnowsClubs.has(url)) {
      const check = checkDriveKnowsClubs(url, code);
      driveKnowsClubs.set(url, check);
      check.catch(() => driveKnowsClubs.delete(url));
    }
    return driveKnowsClubs.get(url);
  }

  // ---- Kulüp listesi --------------------------------------------------------
  const first = createClub({
    ...common,
    code: firstCode,
    isFirst: true,
    dataDir,
    nsp: io.of('/'),
    getSoloProfile,
    site: {
      backup: () => ({ ...first.getSite(), solo: solo.soloBackup() }),
      merge: mergeSite,
      mergeSolo: (backup) => solo.mergeSoloBackup(backup),
      flushSolo: () => solo.flushDatabase(),
      driveChanged: () => others().forEach((club) => club.boot().catch(() => {})),
    },
  });
  clubs.set(firstCode, first);

  // ---- Bireysel Okçu alanı ----------------------------------------------------
  const solo = createClub({
    ...common,
    code: SOLO_CODE,
    isFirst: false,
    dataDir: path.join(dataDir, 'clubs', SOLO_CODE),
    nsp: io.of(`/k/${SOLO_CODE}`),
    initial: { name: 'Bireysel Okçu', adminPin: createAdminPin(crypto.randomBytes(24).toString('hex')) }, // şifresi yok, yalnızca yönetici girer
    solo: {
      isReady: () => first.isReady(),
      isWaitingForBackup: () => first.isWaitingForBackup(),
      isBackupRead: () => first.isBackupRead(),
      hasReadFailed: () => first.hasReadFailed(),
      backup: (reason) => first.scheduleBackup(reason),
      joinedClub,
    },
  });
  clubs.set(SOLO_CODE, solo);

  function getSoloProfile(id) {
    if (!first.isReady()) throw httpError(503, NOT_READY.error);
    return solo.profileById(id);
  }

  /** Bireysel sporcunun katılmak istediği kulüp ve antrenörün kararı */
  function joinedClub({ id, joinedClub: code }) {
    const club = clubs.get(code);
    if (!club) return null;
    const { name } = club.view();
    const there = club.profileById(id);
    const status = recordOf(code)?.closed ? 'closed' : !club.isReady() ? 'loading' : !there ? 'refused' : club.isPending(there) ? 'pending' : 'member';
    return { code, name: name || code, status, username: there?.username || '' };
  }

  /** @returns {object} jetonun sahibi olan profil */
  function profileIn(club, req) {
    const { profile, notReady } = club.profileOf(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (notReady) throw httpError(503, NOT_READY.error);
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  }

  function joinClub(req) {
    const me = profileIn(solo, req);
    const code = normalizeCode(req.body?.code);
    if (lookupLimiter.blockedFor(req.ip)) throw httpError(429, 'Çok fazla hatalı kod girildi. Birazdan tekrar deneyin.');
    const { club, status, body } = code === SOLO_CODE ? { status: 404, body: UNKNOWN } : find(code);
    if (status === 404) lookupLimiter.fail(req.ip);
    if (!club) throw httpError(status, body.error);
    if (!club.isReady()) throw httpError(503, NOT_READY.error);
    if (!club.profileById(me.id)) {
      const refused = club.refuseJoinCode(req.body?.joinCode, req.ip, 'Bu kulüp katılım şifresi istiyor. Antrenöründen al.');
      if (refused) throw Object.assign(httpError(refused.status, refused.error), { codeRequired: true });
      club.adopt(me);
    }
    if (me.joinedClub && me.joinedClub !== code) clubs.get(me.joinedClub)?.withdraw(me.id);
    solo.setJoinedClub(me, code);
    return { joinedClub: joinedClub(me) };
  }

  function cancelJoin(req) {
    const me = profileIn(solo, req);
    clubs.get(me.joinedClub)?.withdraw(me.id);
    solo.setJoinedClub(me, undefined);
    return { joinedClub: null };
  }

  /** Onaylanan sporcunun kulüp oturumu */
  function enterClub(req) {
    const me = profileIn(solo, req);
    const { status } = joinedClub(me) || {};
    if (status !== 'member') throw httpError(409, 'Kulüp kaydın henüz onaylanmadı.');
    const club = clubs.get(me.joinedClub);
    return { code: club.code, token: club.issueToken(club.profileById(me.id)) };
  }

  /** Antrenörünün onayını bekleyen kulüp sporcusu bu arada bireysel atış yapar; onaylanınca atışları kulübe geçer. */
  function shootWhileWaiting(req) {
    const { club, status, body } = find(req.body?.code);
    if (!club) throw httpError(status, body.error);
    const me = profileIn(club, req);
    if (club.isSolo || !club.isPending(me)) throw httpError(409, 'Kaydın zaten onaylı.');
    const mine = solo.adopt(me);
    solo.setJoinedClub(mine, club.code);
    return { code: SOLO_CODE, token: solo.issueToken(mine), username: mine.username };
  }

  /** Aynı kişi hem bireysel alanda hem kulüpte kayıtlı olabilir; hesabı hepsinden birlikte silinir. */
  async function eraseEverywhere(id) {
    if ([...clubs.values()].some((club) => !club.isReady())) throw httpError(503, ERASE_FAILED);
    const holders = [...clubs.values()].filter((club) => club.profileById(id));
    // Bireysel alanın yedeği ve eski kopyaları ilk kulübün Drive klasöründedir
    const targets = holders.includes(solo) ? [solo, ...new Set([first, ...holders.filter((club) => club !== solo)])] : holders;
    const order = { at: new Date().toISOString(), cards: [...new Set(targets.flatMap((club) => club.cardsOf(id)))], doneAt: null };
    const saved = await Promise.all(targets.map((club) => club.orderErasure(id, order)));
    if (saved.includes(false)) {
      targets.forEach((club) => club.cancelErasure(id));
      throw httpError(503, ERASE_FAILED);
    }
    targets.forEach((club) => club.applyErasure(id, order));
  }

  const siteData = () => first.getSite();
  const ownerRecovery = createOwnerRecovery({ getDriveUrl: first.driveUrl });
  const others = () => [...clubs.values()].filter((club) => !club.isFirst && !club.isSolo);
  const recordOf = (code) => siteData().clubs?.[code];

  /** @returns kulübün kendisi; ilk kez görülüyorsa kurup verisini Drive'dan yükler */
  function openClub(record, isNew = false) {
    const nsp = io.of(`/k/${record.code}`);
    nsp.use((socket, next) => next(recordOf(record.code)?.closed ? new Error('club_closed') : undefined));
    const club = createClub({
      ...common,
      code: record.code,
      isFirst: false,
      dataDir: path.join(dataDir, 'clubs', record.code),
      nsp,
      getSharedDriveUrl: first.driveUrl,
      requireDriveClubs,
      getSoloProfile,
      initial: { name: record.name, adminPin: record.adminPin },
      isNew,
    });
    clubs.set(record.code, club);
    club.boot().catch((err) => console.error(`[CLUB ${record.code}] Açılış geri yükleme hatası:`, err.message));
    return club;
  }

  const application = (code) => siteData().applications?.[code];
  const waiting = () => Object.values(siteData().applications || {}).filter((a) => a.status === 'waiting');

  function openMissingClubs() {
    for (const record of Object.values(siteData().clubs || {})) if (!clubs.has(record.code)) openClub(record);
  }

  /** Drive yedeğindeki listeyi alır; aynı kayıtta sonra değişen kazanır. */
  function mergeSite(cloud) {
    if (!cloud || typeof cloud !== 'object') return;
    const local = siteData();
    const isNewer = (theirs, ours) => !ours || new Date(theirs.updatedAt) > new Date(ours.updatedAt);
    if (cloud.owner && isNewer(cloud.owner, local.owner)) local.owner = cloud.owner;
    if (cloud.contact && isNewer(cloud.contact, local.contact)) local.contact = cloud.contact;
    local.clubs = local.clubs || {};
    for (const record of Object.values(cloud.clubs || {})) {
      if (!CODE_PATTERN.test(record.code) || [firstCode, SOLO_CODE].includes(record.code)) continue;
      if (isNewer(record, local.clubs[record.code])) local.clubs[record.code] = record;
    }
    local.applications = local.applications || {};
    for (const item of Object.values(cloud.applications || {})) {
      const isOld = item.status !== 'waiting' && Date.now() - new Date(item.updatedAt) > DECIDED_KEEP_MS;
      if (CODE_PATTERN.test(item.code) && !isOld && isNewer(item, local.applications[item.code])) local.applications[item.code] = item;
    }
    local.resets = local.resets || {};
    for (const item of Object.values(cloud.resets || {})) {
      if (CODE_PATTERN.test(item.code) && isNewer(item, local.resets[item.code])) local.resets[item.code] = item;
    }
    solo.mergeSoloBackup(cloud.solo);
    openMissingClubs();
  }

  // ---- Herkese açık iletişim adresi -----------------------------------------
  const contact = () => siteData().contact?.email || '';

  /** KVKK metninde veri sorumlusu olarak yazan ad */
  const controller = () => siteData().contact?.controller || '';

  async function setContact({ email: raw, controller: name = controller() }) {
    const email = String(raw || '').trim();
    if (email && !/^[^\s@<>"]{1,64}@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(email)) throw httpError(400, 'Geçerli bir e-posta adresi yazın.');
    siteData().contact = { email: email.slice(0, 120), controller: cleanText(name, 120), updatedAt: new Date().toISOString() };
    return { contact: contact(), controller: controller(), backedUp: (await first.saveSite()).ok };
  }

  function saveApplication(item) {
    const site = siteData();
    site.applications = { ...site.applications, [item.code]: { ...item, updatedAt: new Date().toISOString() } };
    return first.saveSite();
  }

  // ---- Kulüp şifresini unutan antrenör ---------------------------------------
  const resetOf = (code) => (siteData().resets?.[code]?.open ? siteData().resets[code] : null);

  function markReset(code, open) {
    const site = siteData();
    site.resets = { ...site.resets, [code]: { code, open, updatedAt: new Date().toISOString() } };
  }

  /** Yöneticiye haber verir. Şifre burada değişmez: isteği yapanın antrenör olduğu bilinmez. */
  async function coachForgot({ code: rawCode, username }, ip) {
    if (forgotLimiter.blockedFor(ip)) throw httpError(429, 'Çok fazla istek gönderildi. Bir saat sonra tekrar deneyin.');
    forgotLimiter.fail(ip); // her istek sayılır
    const code = normalizeCode(rawCode);
    if (!clubs.has(code) && application(code)?.status === 'waiting') {
      throw httpError(409, 'Bu kulübün başvurusu henüz onaylanmadı. Şifreni onaydan sonra yönetici yeniler.');
    }
    const { club, status, body } = findCoached(code);
    if (!club) throw httpError(status, body.error);
    if (!club.isReady()) throw httpError(503, NOT_READY.error);
    if (club.cleanCoachUsername(username)) {
      club.coachForgot(username);
      return {};
    }
    if (!club.isSharedLoginOpen()) throw httpError(400, 'Bu kulüpte ortak şifreyle giriş kapalı. Kendi kullanıcı adını yaz.');
    if (resetOf(code)) return {};
    markReset(code, true);
    await first.saveSite();
    return {};
  }

  async function dismissReset(code) {
    if (!resetOf(code)) return { backedUp: true };
    markReset(code, false);
    return { backedUp: (await first.saveSite()).ok };
  }

  async function saveRecord(record) {
    const site = siteData();
    site.clubs = { ...site.clubs, [record.code]: { ...record, updatedAt: new Date().toISOString() } };
    return first.saveSite();
  }

  function checkPassword(raw) {
    const password = String(raw || '').trim();
    if (!isUsablePin(password) || password.length < MIN_CLUB_PASSWORD) {
      throw httpError(400, 'Kulüp şifresi 6-16 karakter olmalı ve boşluk içermemelidir.');
    }
    return password;
  }

  function checkNewClub({ code: rawCode, name: rawName }) {
    const code = normalizeCode(rawCode);
    const name = cleanClubName(rawName);
    if (!CODE_PATTERN.test(code)) throw httpError(400, 'Kulüp kodu 3-12 karakter olmalı; yalnızca İngilizce harf ve rakam kullanın.');
    if (clubs.has(code)) throw httpError(409, 'Bu kod kullanılıyor. Başka bir kod seçin.');
    if (name.length < 2) throw httpError(400, 'Kulüp adını yazın.');
    return { code, name };
  }

  /** @param {{ code: string, name: string, adminPin: object, coach?: { name: string, contact: string } }} club Denetlenmiş bilgiler */
  async function openNewClub({ code, name, adminPin, coach }) {
    if (first.databaseStatus() === 'ok') {
      // Kayıtlar veritabanında durur: Drive'daki eski Apps Script kulübün açılmasını engellemez
    } else if (first.driveUrl()) {
      try {
        await requireDriveClubs(code);
      } catch (err) {
        throw err.status ? Object.assign(err, { noBackup: true }) : Object.assign(httpError(502, "Google Drive'a ulaşılamadı. Kulüp açılmadı, birazdan tekrar deneyin."), { noBackup: true });
      }
    } else if (process.env.RENDER && !database) {
      throw Object.assign(httpError(409, "Önce Google Drive'ı bağlayın. Yedek olmadan sunucu yeniden başlayınca kulübün kayıtları silinir."), { noBackup: true });
    }
    if (clubs.has(code)) throw httpError(409, 'Bu kod kullanılıyor. Başka bir kod seçin.');
    const record = { code, name, adminPin, ...(coach ? { coach } : {}), closed: false, createdAt: new Date().toISOString() };
    const saved = saveRecord(record);
    openClub(record, true);
    return { club: view(clubs.get(code)), backedUp: (await saved).ok };
  }

  async function create(body) {
    const club = checkNewClub(body);
    if (application(club.code)?.status === 'waiting') throw httpError(409, 'Bu kodla bekleyen bir başvuru var. Önce onu onaylayın veya reddedin.');
    return openNewClub({ ...club, adminPin: createAdminPin(checkPassword(body.pin)) });
  }

  // ---- Antrenör başvurusu ---------------------------------------------------
  async function apply(body, ip) {
    if (applyLimiter.blockedFor(ip)) throw httpError(429, 'Çok fazla başvuru yapıldı. Bir saat sonra tekrar deneyin.');
    const club = checkNewClub(body);
    if (application(club.code)?.status === 'waiting') throw httpError(409, 'Bu kod kullanılıyor. Başka bir kod seçin.');
    const coach = { name: cleanText(body.coachName, 60), contact: cleanText(body.contact, 80) };
    if (coach.name.length < 3) throw httpError(400, 'Adınızı ve soyadınızı yazın.');
    if (coach.contact.length < 5) throw httpError(400, 'Yöneticinin size ulaşabileceği bir telefon veya e-posta yazın.');
    const adminPin = createAdminPin(checkPassword(body.password));
    if (waiting().length >= MAX_WAITING_APPLICATIONS) throw httpError(503, 'Bekleyen başvuru çok fazla. Daha sonra tekrar deneyin.');
    applyLimiter.fail(ip); // her başvuru sayılır
    const isToday = (record) => Date.now() - new Date(record.createdAt) < 24 * 60 * 60 * 1000;
    if (Object.values(siteData().clubs || {}).filter((record) => record.coach && isToday(record)).length < MAX_OPENED_PER_DAY) {
      try {
        await openNewClub({ ...club, adminPin, coach });
        return { code: club.code, opened: true };
      } catch (err) {
        if (!err.noBackup) throw err;
        console.error('[CLUB] Kulüp kendiliğinden açılamadı, başvuru yöneticiye düştü:', err.message);
      }
    }
    // Kayıtları yedeklenemeyen kulüp açılmaz: yönetici sorunu giderip onaylar
    await saveApplication({ ...club, coach, adminPin, status: 'waiting', createdAt: new Date().toISOString() });
    return { code: club.code, opened: false };
  }

  /** Kişisel bilgiler karardan sonra başvuruda kalmaz. */
  const decided = ({ code, name, adminPin, createdAt }, status) => ({ code, name, createdAt, status, ...(status === 'rejected' ? { adminPin } : {}) });

  async function decide(rawCode, approve) {
    const code = normalizeCode(rawCode);
    const item = application(code);
    if (item?.status !== 'waiting') throw httpError(404, 'Bu başvuru artık beklemiyor.');
    if (!approve) return { backedUp: (await saveApplication(decided(item, 'rejected'))).ok };
    const opened = await openNewClub(item);
    const saved = await saveApplication(decided(item, 'approved'));
    return { club: opened.club, backedUp: saved.ok };
  }

  /** Antrenör girişi: kulüp kodu ile kendi hesabı ya da ortak kulüp şifresi. Henüz açılmamış kulüpte başvurunun durumunu söyler. */
  function coachSignIn({ code: rawCode, username, password }, ip) {
    const code = normalizeCode(rawCode);
    const item = clubs.has(code) ? null : application(code);
    if (item && item.status !== 'approved') {
      if (applicantLimiter.blockedFor(ip)) throw httpError(429, 'Çok fazla hatalı deneme yapıldı. 15 dakika sonra tekrar deneyin.');
      if (!matchesAdminPin(password, item.adminPin)) {
        applicantLimiter.fail(ip);
        throw httpError(401, 'Kulüp şifresi hatalı.');
      }
      throw item.status === 'waiting'
        ? httpError(403, `${item.name} başvurusu yöneticinin onayını bekliyor. Onaylanınca aynı kod ve şifreyle girersin.`)
        : httpError(403, `${item.name} başvurusu onaylanmadı.`);
    }
    const { club, status, body } = findCoached(code);
    if (!club) return { status, body };
    const result = club.signIn(password, ip, username);
    if (result.body.ok && !club.cleanCoachUsername(username)) dismissReset(code).catch((err) => console.error('[COACH]', err.message)); // şifresini hatırlamış
    return { status: result.status, body: { ...result.body, code } };
  }

  async function change(code, { name, closed, pin }) {
    const club = clubs.get(code);
    if (!club) throw httpError(404, 'Kulüp bulunamadı.');
    if (club.isSolo) throw httpError(400, 'Bireysel Okçu alanı bir kulüp değildir, ayarları değişmez.');
    if (club.isFirst && typeof closed === 'boolean') throw httpError(400, 'İlk kulüp kapatılamaz.');
    if (!club.isReady()) throw httpError(503, 'Kulübün kayıtları yükleniyor. Birazdan tekrar deneyin.');
    const record = { ...recordOf(code) };
    if (typeof name === 'string') {
      if (cleanClubName(name).length < 2) throw httpError(400, 'Kulüp adını yazın.');
      record.name = cleanClubName(name);
      club.rename(record.name);
    }
    if (typeof pin === 'string') {
      record.adminPin = createAdminPin(checkPassword(pin));
      club.resetAdminPin(record.adminPin);
      if (resetOf(code)) markReset(code, false);
    }
    if (typeof closed === 'boolean') record.closed = closed;
    const saved = club.isFirst ? first.saveSite() : saveRecord(record);
    if (record.closed) io.of(`/k/${code}`).disconnectSockets(true);
    return { club: view(club), backedUp: (await saved).ok };
  }

  const view = (club) => ({ ...club.summary(), closed: Boolean(recordOf(club.code)?.closed), createdAt: recordOf(club.code)?.createdAt || null, coach: recordOf(club.code)?.coach || null, resetAskedAt: resetOf(club.code)?.updatedAt || null });

  // ---- Yönetici (site sahibi) ----------------------------------------------------------
  const envPassword = () => String(process.env.OWNER_PASSWORD || '');
  const ownerTokens = createTokenIssuer({
    getKey: () => `owner:${siteData().owner?.tokenSecret || ''}:${siteData().owner?.hash || ''}:${envPassword()}`,
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  });
  const hasOwner = () => Boolean(siteData().owner || envPassword());

  function verifyOwner(password) {
    const { owner } = siteData();
    const digest = (text) => crypto.createHash('sha256').update(text).digest();
    if (envPassword() && crypto.timingSafeEqual(digest(password), digest(envPassword()))) return true;
    return Boolean(owner) && crypto.timingSafeEqual(Buffer.from(scrypt(password, owner.salt)), Buffer.from(owner.hash));
  }

  /** @param {() => void} [onAccepted] Şifre kurala uyunca, kaydedilmeden önce çağrılır */
  async function setOwnerPassword(password, onAccepted = () => {}) {
    if (password.length < MIN_PASSWORD) throw httpError(400, `Şifre en az ${MIN_PASSWORD} karakter olmalı.`);
    onAccepted();
    const salt = crypto.randomBytes(16).toString('hex');
    siteData().owner = { salt, hash: scrypt(password, salt), tokenSecret: crypto.randomBytes(24).toString('hex'), updatedAt: new Date().toISOString() };
    first.dropPanels(); // ilk kulübün şifresi artık yalnızca antrenör yetkisi verir
    await first.saveSite();
  }

  function mountOwnerRoutes(app) {
    const handle = (fn) => async (req, res) => {
      if (!first.isReady()) return res.status(503).json(NOT_READY);
      try {
        return res.json({ ok: true, ...(await fn(req)) });
      } catch (err) {
        if (!err.status) console.error('[OWNER]', err.message);
        return res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.', ...(err.codeRequired ? { codeRequired: true } : {}) });
      }
    };
    const guarded = (fn) => handle((req) => {
      const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (!hasOwner() || !ownerTokens.isValid(token)) throw httpError(401, 'Oturum süresi doldu. Yeniden giriş yapın.');
      return fn(req);
    });
    const limited = (check, message) => (req) => {
      const wait = setupLimiter.blockedFor(req.ip);
      if (wait) throw httpError(429, `Çok fazla hatalı deneme yapıldı. ${Math.ceil(wait / 60)} dakika sonra tekrar deneyin.`);
      if (!check(req.body || {})) {
        setupLimiter.fail(req.ip);
        throw httpError(401, message);
      }
      setupLimiter.succeed(req.ip);
    };
    const checkAdminPin = limited((body) => first.verifyAdminPin(body.adminPin), 'Kulüp şifresi hatalı.');
    const checkOwnerPassword = limited((body) => verifyOwner(String(body.password || '')), 'Şifre hatalı.');

    app.get('/api/owner/status', handle(() => ({ hasOwner: hasOwner(), firstCode })));

    // İlk kurulum: mevcut yönetici PIN'ini bilen kişi site sahibi şifresini bir kez belirler
    app.post('/api/owner/setup', handle(async (req) => {
      if (hasOwner()) throw httpError(409, 'Yönetici şifresi zaten belirlenmiş.');
      checkAdminPin(req);
      if (first.verifyAdminPin(PUBLIC_DEFAULT_PIN)) throw httpError(409, 'Önce antrenör panelinden varsayılan kulüp şifresini değiştirin. Varsayılan şifreyi herkes bilebilir.');
      await setOwnerPassword(String(req.body.password || ''));
      return { token: ownerTokens.issue() };
    }));

    app.post('/api/owner/login', handle((req) => {
      checkOwnerPassword(req);
      return { token: ownerTokens.issue() };
    }));

    app.post('/api/owner/forgot', handle(async (req) => {
      if (!hasOwner()) throw httpError(409, 'Yönetici şifresi henüz belirlenmemiş.');
      await ownerRecovery.send(req.ip);
      return {};
    }));
    app.post('/api/owner/recover', handle(async (req) => {
      const { code, newPassword } = req.body || {};
      ownerRecovery.check(code, req.ip);
      await setOwnerPassword(String(newPassword || ''), () => ownerRecovery.finish());
      return { token: ownerTokens.issue() };
    }));

    app.get('/api/owner/clubs', guarded(() => ({ clubs: [...clubs.values()].map(view), contact: contact(), controller: controller(),
      applications: waiting().map(({ adminPin, ...item }) => item).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    })));
    app.get('/api/owner/athletes', guarded(() => ({
      athletes: [...clubs.values()].flatMap((club) => club.athletes().map((a) => ({ ...a, code: club.code }))),
    })));
    const existing = (req) => {
      const club = clubs.get(normalizeCode(req.params.code));
      if (!club) throw httpError(404, 'Kulüp bulunamadı.');
      if (!club.isReady()) throw httpError(503, 'Kulübün kayıtları yükleniyor. Birazdan tekrar deneyin.');
      return club;
    };
    app.get('/api/owner/clubs/:code/activity', guarded((req) => ({ activity: existing(req).activity() })));
    app.post('/api/owner/clubs/:code/signout', guarded((req) => existing(req).signOutCoaches()));
    app.post('/api/owner/clubs/:code/dismiss-reset', guarded((req) => dismissReset(existing(req).code)));
    app.post('/api/owner/announcements', guarded((req) => {
      const { title, text, days } = req.body || {};
      const open = [...clubs.values()].filter((club) => !recordOf(club.code)?.closed);
      if (!open.every((club) => club.isReady())) throw httpError(503, 'Kulüplerin kayıtları yükleniyor. Birazdan tekrar deneyin.');
      for (const club of open) club.announce({ title, text, days, to: 'all' });
      return { count: open.filter((club) => !club.isSolo).length };
    }));
    app.put('/api/owner/contact', guarded((req) => setContact(req.body || {})));
    app.put('/api/owner/password', guarded(async (req) => {
      checkOwnerPassword(req);
      await setOwnerPassword(String(req.body.newPassword || ''));
      return { token: ownerTokens.issue() };
    }));
    app.post('/api/owner/applications/:code/approve', guarded((req) => decide(req.params.code, true)));
    app.post('/api/owner/applications/:code/reject', guarded((req) => decide(req.params.code, false)));
    app.post('/api/owner/clubs', guarded((req) => create(req.body || {})));
    app.put('/api/owner/clubs/:code', guarded((req) => change(normalizeCode(req.params.code), req.body || {})));

    app.post('/api/athlete/join-club', handle(joinClub));
    app.delete('/api/athlete/join-club', handle(cancelJoin));
    app.post('/api/athlete/enter-club', handle(enterClub));
    app.post('/api/athlete/solo', handle(shootWhileWaiting));
    app.post('/api/athlete/find-club', handle((req) => athleteSignIn(req.body || {}, req.ip)));
    app.post('/api/athlete/forgot', handle((req) => athleteForgot(req.body || {}, req.ip)));
    app.post('/api/coach/forgot', handle((req) => coachForgot(req.body || {}, req.ip)));
    app.post('/api/coach/apply', handle((req) => apply(req.body || {}, req.ip)));
    app.post('/api/coach/login', (req, res) => {
      try {
        const { status, body } = coachSignIn(req.body || {}, req.ip);
        return res.status(status).json(body);
      } catch (err) {
        if (!err.status) console.error('[COACH]', err.message);
        return res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.' });
      }
    });
  }

  /** Kulüp kodunu bilmeyen kayıtlı sporcu: kulübü kullanıcı adı ve şifresinden bulunur. */
  async function athleteSignIn(body, ip) {
    const tried = await Promise.all(
      [...clubs.values()].filter((club) => !recordOf(club.code)?.closed).map(async (club) => ({ ...club.view(), ...(await club.athleteSignIn(body, ip)) }))
    );
    // Bireyselden kulübe geçen sporcu iki yerde de kayıtlıdır: onaylandıysa kulübü, bekliyorsa bireysel alanı açılır
    const idOf = (x) => x.token.split('.')[0];
    const signed = tried.filter((x) => x.token);
    const isPendingIn = (x) => clubs.get(x.code).isPending(clubs.get(x.code).profileById(idOf(x)));
    const isSpare = (x) => signed.some((y) => x.isSolo !== y.isSolo && idOf(x) === idOf(y) && (x.isSolo ? !isPendingIn(y) : isPendingIn(x)));
    const found = signed.filter((x) => !isSpare(x)).map(({ code, name, token }) => ({ code, name: name || code, token }));
    if (found.length) return { clubs: found };
    const errors = tried.map((x) => x.error);
    const reason = errors.find((e) => !e.extra?.unknownUser);
    if (reason) throw reason;
    throw httpError(401, 'Bu kullanıcı adıyla kayıtlı sporcu yok. Yazımını kontrol et ya da kulüp kodunla girip kayıt ol.');
  }

  /** Kulübünü bilmeyen sporcu: adın kayıtlı olduğu her kulübün antrenörü isteği görür. */
  function athleteForgot({ username }, ip) {
    const errors = [...clubs.values()].filter((club) => !recordOf(club.code)?.closed).map((club) => club.athleteForgot(username, ip));
    if (errors.includes(null)) return {};
    throw errors.find((e) => !e.extra?.unknownUser) || httpError(404, 'Bu kullanıcı adıyla kayıtlı sporcu yok. Yazımını kontrol et.');
  }

  // ---- İsteği kulübüne ulaştırma --------------------------------------------
  /** @returns {{ club: object }|{ status: number, body: object }} */
  function find(rawCode) {
    const code = normalizeCode(rawCode);
    const club = clubs.get(code);
    if (club) return recordOf(code)?.closed ? { status: 403, body: CLOSED } : { club };
    return first.isReady() ? { status: 404, body: UNKNOWN } : { status: 503, body: NOT_READY };
  }

  /** Bireysel alanın antrenörü yoktur: şifreyle girilmez. */
  const findCoached = (code) => (normalizeCode(code) === SOLO_CODE ? { status: 404, body: UNKNOWN } : find(code));

  function forward(code, req, res, next) {
    const { club, status, body } = find(code);
    return club ? club.router(req, res, next) : res.status(status).json(body);
  }

  function mountPublicRoutes(app) {
    // Sayfalar açılırken hangi kulüpte olduklarını buna göre seçer
    const siteInfo = () => ({ firstCode, soloCode: SOLO_CODE, contact: contact(), controller: controller() });
    mountStoreApp(app, siteInfo);
    app.get('/js/site.js', (req, res) => {
      const site = siteInfo();
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript').send(`window.OKZAR_SITE = ${JSON.stringify(site)};`);
    });

    // Kulüpler listelenmez; yalnızca kodunu bilen adını görür
    app.get('/api/clubs/:code', (req, res) => {
      if (lookupLimiter.blockedFor(req.ip)) {
        return res.status(429).json({ ok: false, error: 'Çok fazla hatalı kod girildi. Birazdan tekrar deneyin.' });
      }
      const { club, status, body } = find(req.params.code);
      if (status === 404) lookupLimiter.fail(req.ip);
      return club ? res.json({ ok: true, club: club.view() }) : res.status(status).json(body);
    });
  }

  function mountClubRoutes(app) {
    // Kısa paylaşım adresleri: /k/KOD ve /k/KOD/antrenor
    app.get('/k/:code/:page(admin|antrenor|sure)?', (req, res) => {
      const page = req.params.page === 'admin' ? 'antrenor' : req.params.page || '';
      res.redirect(`/${page}?k=${encodeURIComponent(normalizeCode(req.params.code))}`);
    });
    app.use('/k/:code', (req, res, next) => forward(req.params.code, req, res, next));

    // Saat uygulaması tek adresi bilir; kulübü anahtarının başındaki "KOD~" söyler
    app.use('/api/watch', (req, res, next) => {
      const match = /^Bearer ([A-Z0-9]+)~(.+)$/.exec(req.headers.authorization || '');
      if (!match) return next();
      req.headers.authorization = `Bearer ${match[2]}`;
      req.url = req.originalUrl;
      return forward(match[1], req, res, next);
    });

    app.use(first.router);
  }

  return {
    first,
    mountOwnerRoutes,
    mountPublicRoutes,
    mountClubRoutes,
    boot() {
      openMissingClubs();
      solo.boot().catch((err) => console.error('[SOLO]', err.message));
      return first.boot();
    },
    shutdown: () => Promise.all([...clubs.values()].map((club) => club.shutdown())),
    count: () => clubs.size,
  };
}

module.exports = { createClubs, CODE_PATTERN, SOLO_CODE };
