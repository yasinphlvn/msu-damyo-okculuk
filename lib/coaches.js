'use strict';

/* ==========================================================================
   Antrenör hesapları: her antrenör kulüpte kendi kullanıcı adı ve şifresiyle
   girer, böylece işlem geçmişinde adı görünür. Ortak kulüp şifresi, baş antrenör
   veya yönetici kapatana kadar çalışmaya devam eder.
   Baş antrenör hesap açar, kapatır ve şifre yeniler. Hesaplar silinmez, kapatılır;
   yoksa eski bir Drive yedeği silinen hesabı geri getirirdi.
   ========================================================================== */

const crypto = require('crypto');
const { normalizeUsername } = require('./profiles');

const USERNAME_PATTERN = /^[a-z0-9._-]{3,24}$/;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 64;
const MAX_COACHES = 50;

const httpError = (status, message) => Object.assign(new Error(message), { status });
const hashOf = (password, salt) => crypto.scryptSync(password, salt, 32);
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');

/** Aynı hesapta sonra değişen kazanır. */
function mergeCoaches(local, incoming) {
  const merged = { ...local };
  for (const coach of Object.values(incoming || {})) {
    if (!coach?.id || !coach.username || !coach.salt || !coach.hash || !coach.secret) continue;
    const mine = merged[coach.id];
    if (!mine || new Date(coach.updatedAt) > new Date(mine.updatedAt)) merged[coach.id] = coach;
  }
  return merged;
}

/**
 * @param {object} deps
 * @param {() => Record<string, object>} deps.getCoaches
 * @param {string} deps.clubCode
 */
function createCoachStore({ getCoaches, clubCode }) {
  const all = () => Object.values(getCoaches());
  const active = () => all().filter((c) => !c.closed);
  const touch = (coach) => {
    coach.updatedAt = new Date().toISOString();
    return coach;
  };

  /** @returns {object|null} yalnızca açık hesap */
  function get(id) {
    const coach = Object.prototype.hasOwnProperty.call(getCoaches(), id) ? getCoaches()[id] : null;
    return coach && !coach.closed ? coach : null;
  }

  function existing(id) {
    if (!Object.prototype.hasOwnProperty.call(getCoaches(), id)) throw httpError(404, 'Antrenör hesabı bulunamadı.');
    return getCoaches()[id];
  }

  /** Kulüp kodu kullanıcı adı sayılmaz: tarayıcılar eski girişten kalan kodu bu alana kendiliğinden yazabilir. */
  function cleanUsername(raw) {
    const username = normalizeUsername(raw);
    return username === normalizeUsername(clubCode) ? '' : username;
  }

  function setPassword(coach, raw) {
    const password = typeof raw === 'string' ? raw : '';
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw httpError(400, `Şifre ${PASSWORD_MIN}-${PASSWORD_MAX} karakter olmalıdır.`);
    coach.salt = crypto.randomBytes(16).toString('hex');
    coach.hash = hashOf(password, coach.salt).toString('hex');
    coach.secret = crypto.randomBytes(24).toString('hex'); // eski oturumlar düşer
    coach.resetAskedAt = null;
    return touch(coach);
  }

  function matches(coach, password) {
    // Hesap yoksa da aynı süre harcanır; yanıt süresinden kullanıcı adı anlaşılmaz
    const actual = hashOf(String(password || ''), coach?.salt || DUMMY_SALT);
    return Boolean(coach) && crypto.timingSafeEqual(actual, Buffer.from(coach.hash, 'hex'));
  }

  function create({ name: rawName, username: rawUsername, password }) {
    const name = String(rawName || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const username = cleanUsername(rawUsername);
    if (name.length < 3) throw httpError(400, 'Adınızı ve soyadınızı yazın.');
    if (!USERNAME_PATTERN.test(username)) throw httpError(400, 'Kullanıcı adı 3-24 karakter olmalı, kulüp koduyla aynı olmamalı; harf, rakam, nokta, tire kullanılabilir.');
    if (all().some((c) => c.username === username)) throw httpError(409, 'Bu kullanıcı adı alınmış. Başka bir ad seçin.');
    if (all().length >= MAX_COACHES) throw httpError(409, `Bir kulüpte en fazla ${MAX_COACHES} antrenör hesabı açılabilir.`);
    const coach = { id: crypto.randomUUID(), name, username, isLead: !active().some((c) => c.isLead), closed: false, createdAt: new Date().toISOString(), lastLoginAt: null };
    setPassword(coach, password);
    getCoaches()[coach.id] = coach;
    return coach;
  }

  const temporaryPassword = () => String(crypto.randomInt(10000000, 100000000));

  return {
    get,
    existing,
    cleanUsername,
    count: () => active().length,
    resetCount: () => active().filter((c) => c.resetAskedAt).length,
    resetNames: () => active().filter((c) => c.resetAskedAt).map((c) => c.name),
    hasProvenLead: () => active().some((c) => c.isLead && c.lastLoginAt),

    /** @returns {object|null} */
    verify(username, password) {
      const coach = active().find((c) => c.username === cleanUsername(username)) || null;
      return matches(coach, password) ? coach : null;
    },
    matches,
    signedIn(coach) {
      coach.lastLoginAt = new Date().toISOString();
      if (coach.resetAskedAt) {
        coach.resetAskedAt = null; // şifresini hatırlamış
        touch(coach);
      }
    },

    /** Antrenör kendi hesabını açar. */
    register(body) {
      const coach = create(body);
      coach.lastLoginAt = coach.createdAt;
      return coach;
    },
    /** Baş antrenör veya yönetici başkasına hesap açar; şifre bir kez gösterilir. */
    add({ name, username }) {
      const password = temporaryPassword();
      const coach = create({ name, username, password });
      coach.mustChange = true;
      return { coach, temporaryPassword: password };
    },
    resetPassword(id) {
      const coach = existing(id);
      if (coach.closed) throw httpError(409, 'Bu hesap kapalı. Önce hesabı açın.');
      const password = temporaryPassword();
      setPassword(coach, password).mustChange = true;
      return { coach, temporaryPassword: password };
    },
    changePassword(coach, password) {
      setPassword(coach, password).mustChange = false;
    },
    setLead(id, isLead) {
      const coach = existing(id);
      if (coach.closed) throw httpError(409, 'Bu hesap kapalı. Önce hesabı açın.');
      coach.isLead = isLead;
      return touch(coach);
    },
    setClosed(id, closed) {
      const coach = existing(id);
      coach.closed = closed;
      coach.secret = crypto.randomBytes(24).toString('hex'); // yeniden açılınca eski oturum geri gelmesin
      if (closed) Object.assign(coach, { isLead: false, resetAskedAt: null });
      return touch(coach);
    },
    askReset(rawUsername) {
      const coach = active().find((c) => c.username === cleanUsername(rawUsername));
      if (!coach) throw httpError(404, 'Bu kulüpte bu kullanıcı adıyla antrenör hesabı yok. Yazımını kontrol et.');
      if (!coach.resetAskedAt) {
        coach.resetAskedAt = new Date().toISOString();
        touch(coach);
      }
    },
    dismissReset(id) {
      const coach = existing(id);
      coach.resetAskedAt = null;
      return touch(coach);
    },
    signOutAll() {
      for (const coach of all()) {
        coach.secret = crypto.randomBytes(24).toString('hex');
        touch(coach);
      }
    },

    /** @param {boolean} isFull Kullanıcı adları ve istekler yalnızca hesapları yönetene gider */
    list(isFull) {
      return (isFull ? all() : active())
        .sort((a, b) => Number(a.closed) - Number(b.closed) || Number(b.isLead) - Number(a.isLead) || a.name.localeCompare(b.name, 'tr'))
        .map((c) => ({
          id: c.id, name: c.name, isLead: c.isLead, closed: c.closed,
          ...(isFull ? { username: c.username, lastLoginAt: c.lastLoginAt, resetAsked: Boolean(c.resetAskedAt), mustChange: Boolean(c.mustChange) } : {}),
        }));
    },
  };
}

/**
 * @param {import('express').Router} app
 * @param {object} deps
 * @param {ReturnType<typeof createCoachStore>} deps.store
 * @param {(req: object) => { by: 'owner'|'coach', coach: object|null }} deps.sessionOf
 * @param {(req: object, action: string, subject?: string) => void} deps.log
 * @param {(coach?: object) => string} deps.issueToken
 * @param {object} deps.limiter               Hatalı şifre denemeleri
 * @param {{ isOpen: () => boolean, set: (open: boolean) => void }} deps.sharedLogin
 * @param {(keep: (session: string) => boolean) => void} deps.dropSessions
 */
function mountCoachRoutes(app, { store, requireAdmin, isReady, sessionOf, log, listActivity, issueToken, limiter, sharedLogin, hasOwner, dropSessions, changed }) {
  const handle = (fn) => [requireAdmin, (req, res) => {
    if (!isReady()) return res.status(503).json({ ok: false, notReady: true, error: 'Sunucu yeni uyandı, kayıtlar yükleniyor. Birkaç saniye sonra tekrar deneyin.' });
    try {
      return res.json({ ok: true, ...fn(req, sessionOf(req)) });
    } catch (err) {
      if (!err.status) console.error('[COACHES]', err.message);
      return res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.' });
    }
  }];
  const canManage = ({ by, coach }) => by === 'owner' || Boolean(coach?.isLead);
  const managed = (fn) => handle((req, session) => {
    if (!canManage(session)) throw httpError(403, 'Antrenör hesaplarını yalnızca baş antrenör veya yönetici değiştirebilir.');
    return fn(req, session);
  });
  const dropCoach = (id) => dropSessions((session) => session !== id);

  app.get('/api/admin/coaches', handle((req, session) => {
    const isManager = canManage(session);
    const { by, coach } = session;
    return {
      me: { by, isShared: by === 'coach' && !coach, ...(coach ? { id: coach.id, name: coach.name, mustChange: Boolean(coach.mustChange) } : {}) },
      canManage: isManager,
      sharedLogin: sharedLogin.isOpen(),
      coaches: store.list(isManager),
      ...(isManager ? { activity: listActivity() } : {}),
    };
  }));

  app.post('/api/admin/coaches/me', handle((req, { by, coach }) => {
    if (by === 'owner' || coach) throw httpError(409, 'Zaten kendi hesabınla giriş yaptın.');
    const created = store.register(req.body || {});
    log({ by: 'coach', coach: created }, 'Kendi hesabını açtı');
    changed();
    return { token: issueToken(created), isLead: created.isLead };
  }));

  app.put('/api/admin/coaches/me', handle((req, { coach }) => {
    if (!coach) throw httpError(409, 'Önce kendi hesabını aç.');
    const wait = limiter.blockedFor(coach.id);
    if (wait) throw httpError(429, `Çok fazla hatalı deneme yapıldı. ${Math.ceil(wait / 60)} dakika sonra tekrar deneyin.`);
    if (!store.matches(coach, req.body?.currentPassword)) {
      limiter.fail(coach.id);
      throw httpError(400, 'Mevcut şifre hatalı.');
    }
    limiter.succeed(coach.id);
    store.changePassword(coach, req.body?.newPassword);
    log({ by: 'coach', coach }, 'Kendi şifresini değiştirdi');
    changed();
    return { token: issueToken(coach) };
  }));

  app.post('/api/admin/coaches', managed((req, session) => {
    const { coach, temporaryPassword } = store.add(req.body || {});
    log(session, 'Antrenör hesabı açtı', coach.name);
    changed();
    return { username: coach.username, temporaryPassword };
  }));

  app.post('/api/admin/coaches/:id/reset-password', managed((req, session) => {
    if (session.coach?.id === req.params.id) throw httpError(400, 'Kendi şifreni "Şifremi Değiştir" bölümünden değiştir.');
    const { coach, temporaryPassword } = store.resetPassword(req.params.id);
    log(session, 'Antrenörün şifresini yeniledi', coach.name);
    dropCoach(coach.id);
    changed();
    return { username: coach.username, temporaryPassword };
  }));

  app.delete('/api/admin/coaches/:id/reset-request', managed((req, session) => {
    log(session, 'Şifre isteğini kapattı', store.dismissReset(req.params.id).name);
    changed();
    return {};
  }));

  app.put('/api/admin/coaches/:id', managed((req, session) => {
    const { id } = req.params;
    const { isLead, closed } = req.body || {};
    if (session.coach?.id === id) throw httpError(400, 'Kendi yetkini değiştiremez veya kendi hesabını kapatamazsın.');
    if (typeof isLead === 'boolean') {
      const { name } = store.setLead(id, isLead);
      log(session, isLead ? 'Baş antrenör yaptı' : 'Baş antrenörlüğü aldı', name);
    }
    if (typeof closed === 'boolean') {
      const target = store.existing(id);
      if (closed && !sharedLogin.isOpen() && !target.closed && store.count() === 1) throw httpError(409, 'Bu, kulübün açık olan son hesabı. Önce ortak şifreyle girişi açın.');
      store.setClosed(id, closed);
      log(session, closed ? 'Antrenör hesabını kapattı' : 'Antrenör hesabını yeniden açtı', target.name);
      if (closed) dropCoach(id);
    }
    changed();
    return {};
  }));

  app.put('/api/admin/shared-login', managed((req, session) => {
    const open = req.body?.open === true;
    if (!open && !hasOwner()) throw httpError(409, 'Önce yönetici şifresini belirleyin. Yoksa şifresini unutan kimse kulübe giremez.');
    if (!open && !store.hasProvenLead()) throw httpError(409, 'Önce bir baş antrenör kendi hesabıyla giriş yapmalı.');
    sharedLogin.set(open);
    log(session, open ? 'Ortak şifreyle girişi açtı' : 'Ortak şifreyle girişi kapattı');
    if (!open) dropSessions((id) => id !== 'shared');
    changed();
    return {};
  }));
}

module.exports = { createCoachStore, mountCoachRoutes, mergeCoaches };
