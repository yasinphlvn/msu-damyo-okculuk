'use strict';

/* ==========================================================================
   Karekodla yoklama
   Antrenör günün yoklamasını açar; ekranındaki karekod 30 saniyede bir değişir.
   Sporcu kendi profiliyle okutunca geldi sayılır. Kodun fotoğrafı birkaç dakika
   sonra işe yaramaz. Telefonu olmayanı antrenör elle işaretler.
   ========================================================================== */

const crypto = require('crypto');
const { createAttemptLimiter } = require('./score-guard');

const SLOT_MS = 30 * 1000;
const VALID_SLOTS = 6; // okutan sporcu giriş yapacaksa yetişsin: kod en çok 3 dakika geçerli
const DAY_MS = 24 * 60 * 60 * 1000;
const EDIT_DAYS = 30; // antrenör bu kadar geriye yoklama açıp düzeltebilir
const RATE_DAYS = 30;
const KEEP_DAYS = 400;
const STATUSES = ['came', 'excused', 'absent'];

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
const dayOf = (time) => dayFormat.format(new Date(time));
const dayBefore = (days) => dayOf(Date.now() - days * DAY_MS);
const isDay = (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) === day;

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });
const latest = (a, b) => ((a || '') > (b || '') ? a : b) || '';

/** İki kopyadaki yoklamayı birleştirir: her sporcuda son işaret, her günde son açma veya silme geçerlidir. */
function mergeAttendance(local, incoming) {
  const merged = { ...(local || {}) };
  for (const [day, theirs] of Object.entries(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!isDay(day) || !theirs?.openedAt) continue;
    const mine = has(merged, day) ? merged[day] : { marks: {} };
    const openedAt = latest(mine.openedAt, theirs.openedAt);
    const removedAt = latest(mine.removedAt, theirs.removedAt);
    const marks = { ...mine.marks };
    for (const [id, mark] of Object.entries(theirs.marks || {})) {
      if (STATUSES.includes(mark?.status) && mark.at > (marks[id]?.at || '')) marks[id] = mark;
    }
    merged[day] = { openedAt, ...(removedAt ? { removedAt } : {}), marks: Object.fromEntries(Object.entries(marks).filter(([, m]) => m.at > removedAt)) };
  }
  return merged;
}

/**
 * @param {import('express').Express} app
 * @param {object} deps
 * @param {import('socket.io').Namespace} deps.io
 * @param {() => object} deps.getState
 * @param {object} deps.store                  Profil deposu
 * @param {Function} deps.requireAdmin
 * @param {(req: object, code: string) => Promise<{ url: string, qrDataUrl: string }>} deps.makeQr
 * @param {(reason: string) => void} deps.persist
 */
function mountAttendance(app, { io, getState, store, requireAdmin, makeQr, persist }) {
  // Kod 6 haneli olduğu için deneyerek bulunmasın
  const limiter = createAttemptLimiter({ windowMs: 15 * 60 * 1000, maxPerClient: 10, maxTotal: 500 });

  function all() {
    const state = getState();
    if (!state.attendance || typeof state.attendance !== 'object') state.attendance = {};
    return state.attendance;
  }

  /** Açık (silinmemiş) gün kaydı */
  function find(day) {
    const entry = has(all(), day) ? all()[day] : null;
    return entry && entry.openedAt > (entry.removedAt || '') ? entry : null;
  }

  function open(day) {
    if (find(day)) return;
    const removedAt = has(all(), day) ? all()[day].removedAt : '';
    all()[day] = { openedAt: new Date().toISOString(), ...(removedAt ? { removedAt } : {}), marks: {} };
    const oldest = dayBefore(KEEP_DAYS);
    for (const old of Object.keys(all())) if (old < oldest) delete all()[old];
  }

  // ---- Değişen kod -------------------------------------------------------------
  function codeAt(slot) {
    const hash = crypto.createHmac('sha256', String(getState().settings.tokenSecret)).update(`attendance:${dayOf(slot * SLOT_MS)}:${slot}`).digest();
    return String(hash.readUInt32BE(0) % 1000000).padStart(6, '0');
  }

  function isCurrentCode(code) {
    const now = Math.floor(Date.now() / SLOT_MS);
    return Array.from({ length: VALID_SLOTS }, (_, i) => codeAt(now - i)).includes(code);
  }

  // ---- Görünümler --------------------------------------------------------------
  const members = () => Object.values(getState().profiles || {}).filter((p) => !store.isPending(p));
  const expectedOn = (profile, day, entry) => has(entry.marks, profile.id) || dayOf(profile.createdAt) <= day;

  /** Son 30 günde kaç yoklamanın kaçına geldi; izinli günler ve henüz işaretlenmediği bugün sayılmaz. */
  function rateOf(profile) {
    const today = dayOf(Date.now());
    const oldest = dayBefore(RATE_DAYS);
    let came = 0;
    let held = 0;
    for (const day of Object.keys(all())) {
      const entry = find(day);
      if (!entry || day <= oldest || !expectedOn(profile, day, entry)) continue;
      const status = has(entry.marks, profile.id) ? entry.marks[profile.id].status : day === today ? 'excused' : 'absent';
      if (status === 'excused') continue;
      held += 1;
      if (status === 'came') came += 1;
    }
    return { came, held };
  }

  function dayView(day) {
    const entry = find(day);
    return {
      today: dayOf(Date.now()),
      oldest: dayBefore(EDIT_DAYS),
      day,
      opened: Boolean(entry),
      days: Object.keys(all()).filter(find).sort().reverse(),
      athletes: entry
        ? members()
            .filter((p) => expectedOn(p, day, entry))
            .map((p) => {
              const { id, name, username, photo } = store.publicProfile(p);
              const mark = has(entry.marks, id) ? entry.marks[id] : null;
              return { id, name, username, photo, status: mark?.status || 'absent', marked: Boolean(mark), scannedAt: mark?.scannedAt || null, ...rateOf(p) };
            })
            .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
        : [],
    };
  }

  function ownView(profile) {
    const entry = find(dayOf(Date.now()));
    const mark = entry && has(entry.marks, profile.id) ? entry.marks[profile.id] : null;
    return { open: Boolean(entry), status: mark?.status || null, scannedAt: mark?.scannedAt || null, ...rateOf(profile) };
  }

  // ---- İşlemler ----------------------------------------------------------------
  function requireProfile(req) {
    const { profile, notReady } = store.resolveToken(String(req.headers.authorization || '').replace(/^Bearer /, '').trim());
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  }

  function editableDay(day) {
    if (!isDay(day) || day > dayOf(Date.now()) || day < dayBefore(EDIT_DAYS)) throw httpError(400, `Yoklama yalnızca son ${EDIT_DAYS} gün için açılıp düzeltilebilir.`);
    return day;
  }

  function changed(reason, daysChanged = false) {
    persist(reason);
    io.to('admins').emit('attendance:changed');
    if (daysChanged) io.emit('attendance:day'); // menüdeki yoklama satırı görünsün ya da kalksın
  }

  function scan(profile, rawCode) {
    if (store.isPending(profile)) throw httpError(403, 'Antrenörün kaydını onaylayınca yoklamaya girebilirsin.');
    const wait = limiter.blockedFor(profile.id);
    if (wait) throw httpError(429, `Çok fazla hatalı kod girildi. ${Math.ceil(wait / 60)} dakika sonra tekrar dene.`);
    const entry = find(dayOf(Date.now()));
    if (!entry) throw httpError(409, 'Antrenörün bugün henüz yoklama açmadı.');
    if (!isCurrentCode(String(rawCode ?? '').replace(/\s/g, ''))) {
      limiter.fail(profile.id);
      throw httpError(400, 'Bu kod geçerli değil ya da süresi doldu. Antrenörünün ekranındaki yeni karekodu okut.', { expired: true });
    }
    limiter.succeed(profile.id);
    const mark = has(entry.marks, profile.id) ? entry.marks[profile.id] : null;
    if (mark?.status === 'came') return; // ilk geliş saati korunur
    const at = new Date().toISOString();
    entry.marks[profile.id] = { status: 'came', at, scannedAt: at };
    changed('attendance_scan');
  }

  function setMark(profileId, { day, status }) {
    const entry = find(editableDay(day));
    if (!entry) throw httpError(409, 'Bu günün yoklaması açık değil. Ekranı yenile.');
    const profile = store.getById(profileId);
    if (!profile || store.isPending(profile)) throw httpError(404, 'Sporcu bulunamadı.');
    if (!STATUSES.includes(status)) throw httpError(400, 'Geldi, izinli veya gelmedi seç.');
    const scannedAt = status === 'came' && has(entry.marks, profileId) ? entry.marks[profileId].scannedAt : null;
    entry.marks[profileId] = { status, at: new Date().toISOString(), ...(scannedAt ? { scannedAt } : {}) };
    changed('attendance_mark');
  }

  function removeDay(day) {
    if (!find(editableDay(day))) throw httpError(404, 'Bu gün için yoklama yok.');
    all()[day] = { openedAt: all()[day].openedAt, removedAt: new Date().toISOString(), marks: {} };
    changed('attendance_deleted', true);
  }

  const handle = (fn) => async (req, res) => {
    try {
      res.json({ ok: true, ...(await fn(req)) });
    } catch (err) {
      if (!err.status) console.error('[ATTENDANCE]', err.message);
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Yoklama işlemi tamamlanamadı.', ...err.extra });
    }
  };

  app.get('/api/profile/attendance', handle((req) => ({ attendance: ownView(requireProfile(req)) })));
  app.post('/api/profile/attendance', handle((req) => {
    const profile = requireProfile(req);
    scan(profile, req.body?.code);
    return { attendance: ownView(profile) };
  }));

  app.get('/api/admin/attendance', requireAdmin, handle((req) => dayView(isDay(req.query.day) ? req.query.day : dayOf(Date.now()))));
  app.post('/api/admin/attendance/open', requireAdmin, handle((req) => {
    const day = editableDay(req.body?.day || dayOf(Date.now()));
    open(day);
    changed('attendance_opened', true);
    return dayView(day);
  }));
  app.put('/api/admin/attendance/marks/:id', requireAdmin, handle((req) => {
    setMark(req.params.id, req.body || {});
    return dayView(req.body.day);
  }));
  app.delete('/api/admin/attendance/days/:day', requireAdmin, handle((req) => {
    removeDay(req.params.day);
    return dayView(req.params.day);
  }));
  app.get('/api/admin/attendance/code', requireAdmin, handle(async (req) => {
    const today = dayOf(Date.now());
    if (!find(today)) throw httpError(409, 'Önce bugünün yoklamasını aç.', { closed: true });
    const slot = Math.floor(Date.now() / SLOT_MS);
    const code = codeAt(slot);
    return { day: today, code, ...(await makeQr(req, code)), refreshMs: (slot + 1) * SLOT_MS - Date.now() };
  }));
}

module.exports = { mountAttendance, mergeAttendance };
