'use strict';

/* ==========================================================================
   Antrenman: yük günlüğü, haftalık plan, müsabaka tarihi ve antrenör ekranı.
   Omuz durumu sağlık verisidir: yalnızca açık izinle saklanır ve antrenöre
   ancak sporcu ayrıca izin verirse gösterilir.
   ========================================================================== */

const crypto = require('crypto');
const Tuning = require('../public/js/tuning');
const Rules = require('../public/js/training-rules');
const Insights = require('../public/js/insights');
const Gear = require('../public/js/gear-rules');
const { saveMoments } = require('./pressure');

const MAX_TASKS = 8;
const MAX_CARE_AGE_DAYS = 3650;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

const text = (raw, max) => String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

function whole(raw, label, min, max) {
  const n = Number(raw);
  if (raw === '' || raw === null || raw === undefined || !Number.isInteger(n) || n < min || n > max) {
    throw httpError(400, `${label} ${min} ile ${max} arasında bir tam sayı olmalı.`);
  }
  return n;
}

const isRealDay = (day) => DAY_RE.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);

/**
 * @param {object} deps
 * @param {object} deps.store        Profil deposu
 * @param {object} deps.disciplines
 * @param {Function} deps.requireAdmin
 */
function mountTrainingRoutes(app, { store, disciplines, requireAdmin, hasCoach = true }) {
  const handle = (fn) => (req, res) => {
    try {
      res.json({ ok: true, ...fn(req) });
    } catch (err) {
      if (!err.status) console.error('[TRAINING]', err.message);
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.', ...err.extra });
    }
  };

  function requireProfile(req) {
    const header = String(req.headers.authorization || '');
    const { profile, notReady } = store.resolveToken(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  }

  function profileById(id) {
    const profile = store.getById(id);
    if (!profile) throw httpError(404, 'Profil bulunamadı.');
    return profile;
  }

  /** Sporcunun kendi görünümü; omuz kaydı yalnızca buradan ve izin verilen antrenöre çıkar. */
  function view(profile) {
    const { diary = {}, shoulderConsentAt, shareShoulder = false } = profile.load || {};
    return {
      training: {
        diary,
        shoulderConsent: Boolean(shoulderConsentAt),
        shareShoulder,
        plan: profile.plan || null,
        event: profile.event || null,
        advice: profile.advice || null,
        pressure: profile.pressure || [],
        care: profile.care || {},
      },
    };
  }

  // ---- Yük günlüğü -----------------------------------------------------------
  function saveDay(profile, body) {
    const day = String(body.day || '');
    const now = Date.now();
    if (!isRealDay(day) || Rules.daysUntil(day, now) > 0 || Rules.daysUntil(day, now) < -14) {
      throw httpError(400, 'Yalnızca son 14 günün kaydı girilebilir.');
    }
    const load = profile.load || {};
    const entry = { ...load.diary?.[day] };
    if (body.extra !== undefined) {
      const extra = whole(body.extra === '' ? 0 : body.extra, 'Ok sayısı', 0, 1000);
      if (extra) entry.extra = extra;
      else delete entry.extra;
    }
    if (body.shoulder !== undefined) {
      if (!load.shoulderConsentAt) throw httpError(403, 'Omuz kaydı için önce izin vermelisin.');
      entry.shoulder = whole(body.shoulder, 'Omuz durumu', 0, 3);
    }
    const diary = { ...load.diary, [day]: entry };
    if (Object.keys(entry).length === 0) delete diary[day];
    profile.load = { ...load, diary: Rules.trimDiary(diary) };
  }

  function setShoulderConsent(profile, body) {
    const load = { ...profile.load };
    if (body.allowed === true) {
      load.shoulderConsentAt = load.shoulderConsentAt || new Date().toISOString();
      load.shareShoulder = body.share === true;
    } else {
      // İzin geri alınınca eski omuz kayıtları da silinir
      delete load.shoulderConsentAt;
      delete load.shareShoulder;
      load.diary = Object.fromEntries(
        Object.entries(load.diary || {})
          .map(([day, { shoulder, ...rest }]) => [day, rest])
          .filter(([, entry]) => Object.keys(entry).length > 0)
      );
    }
    profile.load = load;
    store.noteConsent(profile, 'shoulder', body.allowed === true);
  }

  // ---- Malzeme bakımı ----------------------------------------------------------
  /** Boş tarih kaydı siler. */
  function saveCare(profile, type, body) {
    const item = String(body.item || '');
    if (!Gear.isItem(type, item)) throw httpError(404, 'Bakım kaydı bulunamadı.');
    const date = String(body.date || '');
    const care = { ...profile.care?.[type] };
    if (date) {
      const left = isRealDay(date) ? Rules.daysUntil(date, Date.now()) : 1;
      if (left > 0 || left < -MAX_CARE_AGE_DAYS) throw httpError(400, 'Bugün veya geçmiş bir tarih seç.');
      care[item] = date;
    } else delete care[item];
    profile.care = { ...profile.care, [type]: care };
  }

  // ---- Değerlendirme ve plan ----------------------------------------------------
  const sessionsOf = (profile) => Object.values(profile.sessions || {}).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const loadOf = (profile, now) => Rules.loadStatus(Rules.dailyArrows(sessionsOf(profile), profile.load?.diary), now);

  function latestReview(profile) {
    const latest = sessionsOf(profile).find((s) => s.plot);
    if (!latest) return null;
    const type = Tuning.bowTypeOf(latest.disciplineId);
    return { type, session: latest, review: Tuning.evaluate({ ends: latest.plot, discipline: disciplines[latest.disciplineId], bow: profile.bows?.[type] }) };
  }

  function draftPlan(profile, now) {
    const latest = latestReview(profile);
    const newest = sessionsOf(profile)[0];
    const type = Tuning.bowTypeOf(newest?.disciplineId || 'recurve');
    const daysLeft = profile.event ? Rules.daysUntil(profile.event.date, now) : null;
    const discipline = disciplines[newest?.disciplineId];
    const steps = discipline ? Insights.analyze({ sessions: sessionsOf(profile), discipline, bow: profile.bows?.[type], now }).steps : [];
    const recent = Object.entries(profile.load?.diary || {}).filter(([day]) => Rules.daysUntil(day, now) > -3);
    const tasks = Rules.draftPlan({
      type,
      review: latest?.review || null,
      steps,
      load: loadOf(profile, now),
      event: daysLeft === null ? null : { daysLeft },
      // Antrenör planı görür; paylaşılmayan omuz bilgisi plandan anlaşılmasın
      light: Boolean(profile.load?.shareShoulder) && recent.some(([, entry]) => entry.shoulder >= 1),
    });
    return {
      status: hasCoach ? 'draft' : 'approved', // bireysel okçunun planını onaylayacak antrenör yoktur
      startedAt: new Date(now).toISOString(),
      tasks: tasks.map((t) => ({ ...t, id: crypto.randomBytes(4).toString('hex'), done: 0, strength: Boolean(Rules.DRILLS[t.drill].strength) })),
      note: '',
    };
  }

  function requestPlan(profile) {
    const now = Date.now();
    if (hasCoach && profile.plan?.status === 'approved' && !Rules.planExpired(profile.plan, now)) {
      throw httpError(409, 'Bu haftanın planını antrenörün onayladı. Yeni plan hafta bitince hazırlanır.');
    }
    profile.plan = draftPlan(profile, now);
  }

  function setTaskDone(profile, taskId, body) {
    const task = profile.plan?.tasks.find((t) => t.id === taskId);
    if (!task) throw httpError(404, 'Bu çalışma planda yok. Ekranı yenile.');
    if (task.strength && profile.plan.status !== 'approved') throw httpError(403, 'Güç çalışması antrenör onayından sonra yapılır.');
    task.done = whole(body.done, 'Tekrar', 0, task.target);
  }

  /** Antrenör taslağı düzenler ve onaylar; yapılan tekrarlar korunur. */
  function approvePlan(profile, body) {
    const rows = Array.isArray(body.tasks) ? body.tasks : [];
    if (rows.length === 0 || rows.length > MAX_TASKS) throw httpError(400, `Planda 1 ile ${MAX_TASKS} arasında çalışma olmalı.`);
    const old = new Map((profile.plan?.tasks || []).map((t) => [t.id, t]));
    const tasks = rows.map((row) => {
      const title = text(row?.title, 80);
      if (!title) throw httpError(400, 'Her çalışmanın bir adı olmalı.');
      const target = whole(row.target, 'Haftalık tekrar', 1, 14);
      const before = old.get(row.id);
      const drill = Object.prototype.hasOwnProperty.call(Rules.DRILLS, row.drill) ? row.drill : null;
      return {
        id: before?.id || crypto.randomBytes(4).toString('hex'),
        drill,
        title,
        detail: text(row.detail, 400),
        target,
        why: before?.why || '',
        done: Math.min(before?.done || 0, target),
        strength: Boolean(drill && Rules.DRILLS[drill].strength),
      };
    });
    const now = Date.now();
    profile.plan = {
      status: 'approved',
      startedAt: Rules.planExpired(profile.plan, now) ? new Date(now).toISOString() : profile.plan.startedAt,
      approvedAt: new Date(now).toISOString(),
      tasks,
      note: text(body.note, 300),
    };
  }

  // ---- Müsabaka -------------------------------------------------------------------
  function saveEvent(profile, body) {
    const name = text(body.name, 80);
    const date = String(body.date || '');
    const discipline = Object.prototype.hasOwnProperty.call(disciplines, body.disciplineId) ? disciplines[body.disciplineId] : null;
    if (!name) throw httpError(400, 'Müsabakanın adını yaz.');
    if (!discipline) throw httpError(400, 'Kategori seç.');
    const left = isRealDay(date) ? Rules.daysUntil(date, Date.now()) : -1;
    if (left < 0 || left > 730) throw httpError(400, 'Bugün veya ileri bir tarih seç.');
    const target = body.target === '' || body.target === undefined || body.target === null ? null : whole(body.target, 'Hedef puan', 1, discipline.maxScore);
    profile.event = { name, date, disciplineId: discipline.id, target };
  }

  // ---- Antrenör ekranı ---------------------------------------------------------------
  function coachView(profile) {
    const { diary = {}, shareShoulder, shoulderConsentAt } = profile.load || {};
    const showShoulder = Boolean(shoulderConsentAt && shareShoulder);
    return {
      athlete: {
        ...store.publicProfile(profile),
        sessions: sessionsOf(profile).map(({ pulse, ...s }) => s), // nabız yalnızca sporcunundur
        bows: profile.bows || {},
        diary: showShoulder ? diary : Object.fromEntries(Object.entries(diary).map(([day, { shoulder, ...rest }]) => [day, rest])),
        showShoulder,
        plan: profile.plan || null,
        event: profile.event || null,
        advice: profile.advice || null,
        pressure: profile.pressure || [],
        care: profile.care || {},
      },
      planDraft: draftPlan(profile, Date.now()).tasks,
    };
  }

  /** Yönetici listesindeki uyarılar */
  function flags(profile) {
    const now = Date.now();
    const list = [];
    if (profile.plan?.status === 'draft' && !Rules.planExpired(profile.plan, now)) list.push('Plan onay bekliyor');
    if (loadOf(profile, now).kind === 'spike') list.push('Ok sayısı birden arttı');
    if (profile.event) {
      const left = Rules.daysUntil(profile.event.date, now);
      if (left >= 0 && left <= 28) list.push(`Müsabakaya ${left} gün`);
    }
    list.push(...Gear.coachFlags({ care: profile.care, sessions: sessionsOf(profile), diary: profile.load?.diary, now }));
    return list;
  }

  function saveAdvice(profile, body) {
    const session = profile.sessions?.[body.sessionId];
    if (!session?.plot) throw httpError(404, 'Değerlendirilen atış artık kayıtlı değil. Ekranı yenile.');
    const status = body.status === 'approved' ? 'approved' : 'note';
    const note = String(body.note ?? '').trim().slice(0, 500);
    if (status === 'note' && !note) throw httpError(400, 'Not yaz veya öneriyi onayla.');
    profile.advice = { sessionId: session.id, title: text(body.title, 120), status, note, at: new Date().toISOString() };
  }

  const own = (change) => handle((req) => {
    const profile = requireProfile(req);
    if (change) {
      change(profile, req.body || {}, req);
      store.touch(profile);
    }
    return view(profile);
  });
  const coach = (change) => handle((req) => {
    const profile = profileById(req.params.id);
    if (change) {
      change(profile, req.body || {});
      store.touch(profile);
    }
    return coachView(profile);
  });

  app.put('/api/profile/diary', own(saveDay));
  app.put('/api/profile/shoulder-consent', own(setShoulderConsent));
  app.put('/api/profile/care/:type', own((profile, body, req) => saveCare(profile, req.params.type, body)));
  app.post('/api/profile/plan', own(requestPlan));
  app.put('/api/profile/plan/tasks/:taskId', own((profile, body, req) => setTaskDone(profile, req.params.taskId, body)));
  app.put('/api/profile/event', own(saveEvent));
  app.delete('/api/profile/event', own((profile) => {
    delete profile.event;
  }));
  app.post('/api/profile/pressure', own((profile, body) => saveMoments(profile, body, disciplines)));
  app.get('/api/admin/profiles/:id/training', requireAdmin, coach());
  app.put('/api/admin/profiles/:id/plan', requireAdmin, coach(approvePlan));
  app.put('/api/admin/profiles/:id/advice', requireAdmin, coach(saveAdvice));

  return { view, flags };
}

module.exports = { mountTrainingRoutes };
