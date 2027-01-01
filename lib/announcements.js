'use strict';

/* ==========================================================================
   Duyurular
   Yönetici herkese ya da seçtiği sporculara duyuru gönderir. Duyuruyu yalnızca
   alıcısı görür: profilli sporcu profil girişiyle, misafir cihaz anahtarıyla
   tanınır. Okuyanlar duyurunun içinde tutulur.
   ========================================================================== */

const crypto = require('crypto');
const { hashKey, isUsableKey } = require('./score-guard');

const DAY_MS = 24 * 60 * 60 * 1000;
const DURATIONS = [1, 7, 30]; // gün
const KEEP_MS = 90 * DAY_MS; // yönetici listesinde kalma süresi
const MAX_ANNOUNCEMENTS = 200;
const MAX_TITLE = 80;
const MAX_TEXT = 1000;
const FEED = 'announcement-feeds';

const timeOf = (iso) => new Date(iso || 0).getTime() || 0;
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const httpError = (status, message) => Object.assign(new Error(message), { status });

const profileKey = (id) => `p:${id}`;
const guestKey = (ownerKeyHash) => `d:${ownerKeyHash}`;

/** Yerel ve yedekteki duyuruları birleştirir; iki tarafın okuma bilgisi de korunur. */
function mergeAnnouncements(local, incoming) {
  const merged = { ...(local || {}) };
  for (const a of Object.values(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!a?.id || !a.text || !a.createdAt || !(a.targets === null || Array.isArray(a.targets))) continue;
    const mine = has(merged, a.id) ? merged[a.id] : null;
    merged[a.id] = { ...a, seen: { ...a.seen, ...mine?.seen } };
  }
  return merged;
}

/**
 * @param {import('express').Express} app
 * @param {object} deps
 * @param {import('socket.io').Server} deps.io
 * @param {() => object} deps.getState
 * @param {object} deps.store             Profil deposu
 * @param {Function} deps.requireAdmin
 * @param {(reason: string) => void} deps.persist
 * @param {object} deps.push              Telefon bildirimi (lib/push.js)
 */
function mountAnnouncements(app, { io, getState, store, requireAdmin, persist, push }) {
  function all() {
    const state = getState();
    if (!state.announcements || typeof state.announcements !== 'object') state.announcements = {};
    return state.announcements;
  }

  const newestFirst = () => Object.values(all()).sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt));
  const isActive = (a) => timeOf(a.expiresAt) > Date.now();

  function prune() {
    newestFirst().forEach((a, i) => {
      if (i >= MAX_ANNOUNCEMENTS || (!isActive(a) && timeOf(a.createdAt) < Date.now() - KEEP_MS)) delete all()[a.id];
    });
  }

  // ---- Alıcılar -------------------------------------------------------------
  /** Kayıtlı profiller ve açık kartı olan misafirler. Aynı cihazdaki misafir kartları tek kişidir. */
  function people() {
    const list = new Map();
    for (const p of Object.values(getState().profiles || {})) {
      list.set(profileKey(p.id), { id: profileKey(p.id), name: p.name, sub: `@${p.username}` });
    }
    for (const card of Object.values(getState().athletes)) {
      if (card.profileId || !card.ownerKeyHash) continue;
      const key = guestKey(card.ownerKeyHash);
      // Cihaz anahtarının özeti dışarı çıkmaz; yönetici misafiri kart kimliğiyle seçer
      if (!list.has(key)) list.set(key, { id: `c:${card.id}`, name: card.name, sub: 'Misafir' });
    }
    return list;
  }

  /** @returns {{ key: string, name: string, member: boolean }|null} member: herkese gönderilenleri de görür */
  function identify({ profileToken, deviceKey } = {}) {
    if (profileToken) {
      const { profile } = store.resolveToken(profileToken);
      return profile ? { key: profileKey(profile.id), name: profile.name, member: true } : null;
    }
    if (!isUsableKey(deviceKey)) return null;
    const hash = hashKey(deviceKey);
    const card = Object.values(getState().athletes).find((a) => !a.profileId && a.ownerKeyHash === hash);
    return { key: guestKey(hash), name: card?.name || '', member: Boolean(card) };
  }

  /** Herkese gönderilen duyuru: kayıtlı profiller ve açık kartı olan misafirler */
  const isMember = (key) => people().has(key);
  const reaches = (a, viewer) => (a.targets ? a.targets.some((t) => t.key === viewer.key) : viewer.member);

  function feedOf(viewer) {
    if (!viewer) return [];
    return newestFirst()
      .filter((a) => isActive(a) && reaches(a, viewer))
      .map((a) => ({
        id: a.id,
        title: a.title,
        text: a.text,
        createdAt: a.createdAt,
        personal: Boolean(a.targets),
        seen: has(a.seen, viewer.key),
      }));
  }

  // ---- Canlı yayın ------------------------------------------------------------
  // Giriş her gönderimde yeniden doğrulanır: şifresi sıfırlanan cihaz artık duyuru almaz
  const sendFeed = (socket) => socket.emit('announcements:mine', feedOf(identify(socket.data.announcementProof)));

  function refresh() {
    for (const id of io.adapter.rooms.get(FEED) || []) {
      const socket = io.sockets.get(id);
      if (socket) sendFeed(socket);
    }
    io.to('admins').emit('announcements:changed');
  }

  io.on('connection', (socket) => {
    socket.on('announcements:subscribe', (payload) => {
      const { profileToken, deviceKey, push: device } = payload || {};
      socket.data.announcementProof = { profileToken, deviceKey };
      if (device) push.remember(device, identify(socket.data.announcementProof)?.key);
      socket.join(FEED);
      sendFeed(socket);
    });

    socket.on('announcements:seen', (ids) => {
      const viewer = identify(socket.data.announcementProof);
      if (!viewer || !Array.isArray(ids)) return;
      let changed = false;
      for (const id of ids.slice(0, MAX_ANNOUNCEMENTS)) {
        const a = has(all(), id) ? all()[id] : null;
        if (!a || !isActive(a) || !reaches(a, viewer) || has(a.seen, viewer.key)) continue;
        const name = viewer.name || a.targets?.find((t) => t.key === viewer.key)?.name || 'Misafir';
        a.seen[viewer.key] = { name, at: new Date().toISOString() };
        changed = true;
      }
      if (!changed) return;
      persist('announcement_seen');
      sendFeed(socket);
      io.to('admins').emit('announcements:changed');
    });
  });

  // ---- Yönetici ---------------------------------------------------------------
  function adminView(a, current) {
    const recipients = a.targets || [...current].map(([key, { name }]) => ({ key, name }));
    const readers = Object.values(a.seen).sort((x, y) => timeOf(x.at) - timeOf(y.at));
    return {
      id: a.id,
      title: a.title,
      text: a.text,
      createdAt: a.createdAt,
      expiresAt: a.expiresAt,
      active: isActive(a),
      targets: a.targets && a.targets.map((t) => t.name),
      readers,
      unread: recipients.filter((r) => !has(a.seen, r.key)).map((r) => r.name),
    };
  }

  function create({ title, text, days, to }) {
    const cleanTitle = String(title || '').trim().replace(/\s+/g, ' ');
    const cleanText = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!cleanTitle) throw httpError(400, 'Duyurunun başlığını yaz.');
    if (cleanTitle.length > MAX_TITLE) throw httpError(400, `Başlık en fazla ${MAX_TITLE} karakter olabilir.`);
    if (!cleanText) throw httpError(400, 'Duyuru metnini yaz.');
    if (cleanText.length > MAX_TEXT) throw httpError(400, `Duyuru en fazla ${MAX_TEXT} karakter olabilir.`);
    if (!DURATIONS.includes(days)) throw httpError(400, 'Duyurunun kaç gün görüneceğini seç.');

    let targets = null;
    if (to !== 'all') {
      if (!Array.isArray(to) || to.length === 0) throw httpError(400, 'En az bir sporcu seç.');
      const wanted = new Set(to);
      targets = [...people()].filter(([, p]) => wanted.has(p.id)).map(([key, { name }]) => ({ key, name }));
      // Eksik alıcıyla sessizce göndermek yerine listeyi yeniletir
      if (targets.length !== wanted.size) throw httpError(409, 'Seçtiğin sporculardan biri artık listede yok. Listeyi kontrol edip yeniden gönder.');
    }

    const now = Date.now();
    const id = crypto.randomUUID();
    all()[id] = {
      id,
      title: cleanTitle,
      text: cleanText,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + days * DAY_MS).toISOString(),
      targets, // null: herkes
      seen: {}, // alıcı -> { name, at }
    };
    prune();
    push.send(targets ? (key) => targets.some((t) => t.key === key) : isMember, { title: cleanTitle, text: cleanText });
  }

  function sendList(res) {
    const current = people();
    res.json({
      ok: true,
      announcements: newestFirst().map((a) => adminView(a, current)),
      people: [...current.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    });
  }

  app.get('/api/admin/announcements', requireAdmin, (req, res) => sendList(res));

  function send(body) {
    create(body);
    persist('announcement_sent');
    refresh();
  }

  app.post('/api/admin/announcements', requireAdmin, (req, res) => {
    try {
      send(req.body || {});
    } catch (err) {
      if (!err.status) throw err;
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    return sendList(res);
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, (req, res) => {
    if (!has(all(), req.params.id)) return res.status(404).json({ ok: false, error: 'Duyuru bulunamadı.' });
    delete all()[req.params.id];
    persist('announcement_deleted');
    refresh();
    return sendList(res);
  });

  return { refresh, send };
}

module.exports = { mountAnnouncements, mergeAnnouncements };
