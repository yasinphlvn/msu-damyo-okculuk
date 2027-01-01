'use strict';

/* ==========================================================================
   Şikâyet ve engelleme
   - Her sporcu başka bir sporcunun fotoğrafını, adını veya davranışını şikâyet
     edebilir. Antrenör (ve yönetici) inceler: fotoğrafı kaldırır, adı gizler ya
     da sorun yok der. Şikâyet edilene kimin şikâyet ettiği söylenmez.
   - Engellenen kişiyle iki yönde de düello daveti gönderilemez; engelleyen onun
     adını ve fotoğrafını görmez. Engellenen kişiye bilgi verilmez.
   - Kişiler dışarıya "ref" ile tanıtılır: profil kimliği ve cihaz anahtarının
     özeti hiçbir zaman gönderilmez.
   ========================================================================== */

const crypto = require('crypto');
const { hashKey, isUsableKey, createAttemptLimiter } = require('./score-guard');

const KINDS = ['photo', 'name', 'behavior', 'impersonation'];
const MAX_NOTE = 300;
const KEEP_CLOSED_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_BLOCKS = 200;
const ROOM = 'safety-viewers';

const timeOf = (iso) => new Date(iso || 0).getTime() || 0;
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

const profileKey = (id) => `p:${id}`;
/** Aynı telefondaki misafir kartları tek kişidir. */
const keyOf = (card) => (card.profileId ? profileKey(card.profileId) : card.ownerKeyHash ? `d:${card.ownerKeyHash}` : `c:${card.id}`);
const refOf = (key) => crypto.createHash('sha256').update(`okzar-ref:${key}`).digest('hex').slice(0, 20);
const profileRef = (id) => refOf(profileKey(id));
const cardRef = (card) => refOf(keyOf(card));

const isOldClosed = (r) => r.status !== 'open' && timeOf(r.updatedAt) < Date.now() - KEEP_CLOSED_MS;

/** Yedekle birleştirir: aynı kayıtta sonra değişen kazanır, iki taraftaki şikâyetçiler korunur. */
function mergeReports(local, incoming) {
  const merged = {};
  const all = [...Object.values(local || {}), ...Object.values(incoming && typeof incoming === 'object' ? incoming : {})];
  for (const r of all) {
    if (!r?.id || !r.target || !Array.isArray(r.reporters) || isOldClosed(r)) continue;
    const other = merged[r.id];
    if (!other) {
      merged[r.id] = r;
      continue;
    }
    const [newer, older] = timeOf(r.updatedAt) > timeOf(other.updatedAt) ? [r, other] : [other, r];
    const known = new Set(newer.reporters.map((x) => x.key));
    merged[r.id] = { ...newer, reporters: [...newer.reporters, ...older.reporters.filter((x) => x.key && !known.has(x.key))] };
  }
  return merged;
}

function mergeBlocks(local, incoming) {
  const merged = { ...(local || {}) };
  for (const [id, b] of Object.entries(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!b?.from || !b.to) continue;
    if (!merged[id] || timeOf(b.updatedAt) > timeOf(merged[id].updatedAt)) merged[id] = b;
  }
  return merged;
}

/** Hesabı silinen kişinin şikâyet ve engel kayıtlarını temizler. */
function forgetPerson(state, profileId) {
  const key = profileKey(profileId);
  for (const [id, r] of Object.entries(state.reports || {})) {
    if (r.target === key) delete state.reports[id];
    else r.reporters = r.reporters.map((x) => (x.key === key ? { ...x, key: '', name: '' } : x));
  }
  for (const [id, b] of Object.entries(state.blocks || {})) if (b.from === key || b.to === key) delete state.blocks[id];
}

/**
 * @param {import('express').Express} app
 * @param {object} deps
 * @param {import('socket.io').Server} deps.io
 * @param {() => object} deps.getState
 * @param {object} deps.store                     Profil deposu
 * @param {Function} deps.requireAdmin
 * @param {(profile: object) => void} deps.removePhoto  Fotoğrafı yayından kaldırır, sporcuya haber verir
 * @param {(person: { ref: string, profile: object|null, cards: object[] }) => void} deps.hideName
 * @param {(fromKey: string, toKey: string) => void} deps.onBlocked  Bekleyen davetleri düşürür
 * @param {() => void} deps.onChange              Panel sayılarını tazeler
 * @param {(reason: string) => void} deps.persist
 */
function mountSafety(app, { io, getState, store, requireAdmin, removePhoto, hideName, onBlocked, onChange, persist }) {
  const limiter = createAttemptLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 10, maxTotal: 300 });

  const reports = () => (getState().reports ||= {});
  const blocks = () => (getState().blocks ||= {});

  // ---- Kişiler --------------------------------------------------------------
  function personOf(key) {
    const cards = Object.values(getState().athletes).filter((a) => keyOf(a) === key);
    const profile = key.startsWith('p:') ? store.getById(key.slice(2)) : null;
    return profile || cards.length ? { key, ref: refOf(key), profile, cards, name: (profile || cards[0]).name } : null;
  }

  function findByRef(ref) {
    const { profiles, athletes } = getState();
    const key = [...Object.keys(profiles || {}).map(profileKey), ...Object.values(athletes).map(keyOf)].find((k) => refOf(k) === ref);
    return (key && personOf(key)) || fail(404, 'Bu sporcu artık listede yok.');
  }

  /** @returns {{ key: string, name: string }|null} isteği yapan: profil girişi veya cihaz anahtarı */
  function identify({ profileToken, deviceKey } = {}) {
    if (profileToken) {
      const { profile, notReady } = store.resolveToken(profileToken);
      if (notReady) fail(503, store.NOT_READY_ERROR);
      return profile ? { key: profileKey(profile.id), name: profile.name } : null;
    }
    if (!isUsableKey(deviceKey)) return null;
    const key = `d:${hashKey(deviceKey)}`;
    return { key, name: personOf(key)?.name || '' };
  }

  // ---- Engelleme ------------------------------------------------------------
  const blocksBy = (key) => Object.values(blocks()).filter((b) => b.from === key && !b.removed);
  const hasBlocked = (from, to) => Boolean(blocks()[`${from}>${to}`] && !blocks()[`${from}>${to}`].removed);
  const isBlockedBetween = (a, b) => hasBlocked(keyOf(a), keyOf(b)) || hasBlocked(keyOf(b), keyOf(a));

  function viewOf(viewer) {
    if (!viewer) return { blocked: [] };
    return {
      me: refOf(viewer.key),
      blocked: blocksBy(viewer.key)
        .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
        .map((b) => ({ ref: refOf(b.to), name: b.name })),
    };
  }

  function sendViews(key) {
    for (const id of io.adapter.rooms.get(ROOM) || []) {
      const socket = io.sockets.get(id);
      if (socket?.data.safetyKey === key) socket.emit('safety:mine', viewOf({ key }));
    }
  }

  function setBlock(viewer, to, name, removed) {
    blocks()[`${viewer.key}>${to}`] = { from: viewer.key, to, name, removed, updatedAt: new Date().toISOString() };
    persist('block_changed');
    sendViews(viewer.key);
  }

  function block(viewer, { ref }) {
    const person = findByRef(ref);
    if (person.key === viewer.key) fail(400, 'Kendini engelleyemezsin.');
    if (blocksBy(viewer.key).length >= MAX_BLOCKS) fail(400, 'Engel listen dolu. Önce birinin engelini kaldır.');
    setBlock(viewer, person.key, person.name, false);
    onBlocked(viewer.key, person.key);
  }

  function unblock(viewer, { ref }) {
    const found = blocksBy(viewer.key).find((b) => refOf(b.to) === ref);
    if (found) setBlock(viewer, found.to, '', true); // kaldırılan engelde ad tutulmaz
  }

  // ---- Şikâyet --------------------------------------------------------------
  function report(viewer, { ref, kind, note, block: alsoBlock }) {
    const person = findByRef(ref);
    if (person.key === viewer.key) fail(400, 'Kendini şikâyet edemezsin.');
    if (!KINDS.includes(kind)) fail(400, 'Şikâyet nedenini seç.');
    if (kind === 'photo' && !person.profile?.photo) fail(409, 'Bu sporcunun yayında fotoğrafı yok. Kaldırılmış olabilir.');
    if (limiter.blockedFor(viewer.key)) fail(429, 'Çok fazla şikâyet gönderdin. Bir saat sonra tekrar dene.');
    limiter.fail(viewer.key); // her şikâyet sayılır
    const now = new Date().toISOString();
    const entry = { key: viewer.key, name: viewer.name, note: String(note || '').trim().slice(0, MAX_NOTE), at: now };
    // Aynı konudaki şikâyetler tek satırda toplanır; fotoğraf değiştiyse yeni konudur
    const photoId = kind === 'photo' ? person.profile.photo.id : null;
    const open = Object.values(reports()).find((r) => r.status === 'open' && r.target === person.key && r.kind === kind && r.photoId === photoId);
    if (open) {
      open.reporters = [...open.reporters.filter((x) => x.key !== viewer.key), entry];
      open.updatedAt = now;
    } else {
      const id = crypto.randomUUID();
      reports()[id] = { id, status: 'open', target: person.key, name: person.name, kind, photoId, reporters: [entry], createdAt: now, updatedAt: now };
    }
    persist('report_sent');
    onChange();
    if (alsoBlock === true) block(viewer, { ref });
  }

  // ---- Sporcunun bağlantısı -------------------------------------------------
  io.on('connection', (socket) => {
    const on = (event, action) =>
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          const viewer = identify(payload || {});
          if (!viewer) fail(401, 'Önce giriş yap ya da bir skor kartı aç.');
          action(viewer, payload);
          reply({ ok: true });
        } catch (err) {
          if (!err.status) console.error(`[${event}]`, err.message);
          reply({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.' });
        }
      });
    on('safety:report', report);
    on('safety:block', block);
    on('safety:unblock', unblock);

    socket.on('safety:subscribe', (payload) => {
      let viewer = null;
      try {
        viewer = identify(payload || {});
      } catch {
        // profiller henüz yüklenmedi; bağlantı yenilenince yeniden sorulur
      }
      socket.data.safetyKey = viewer?.key;
      socket.join(ROOM);
      socket.emit('safety:mine', viewOf(viewer));
    });
  });

  // ---- Antrenör -------------------------------------------------------------
  const openReports = () => Object.values(reports()).filter((r) => r.status === 'open' && personOf(r.target));

  function adminView(r) {
    const { profile, cards, name } = personOf(r.target);
    return {
      id: r.id,
      kind: r.kind,
      createdAt: r.createdAt,
      reportedName: r.name,
      name,
      username: profile?.username || '',
      rankTitle: (profile || cards[0]).rankTitle || '',
      photo: profile?.photo ? `/api/photos/${profile.photo.id}` : null,
      photoChanged: r.kind === 'photo' && profile?.photo?.id !== r.photoId,
      reporters: r.reporters.map(({ name: by, note, at }) => ({ name: by, note, at })),
    };
  }

  const handle = (fn) => (req, res) => {
    try {
      res.json({ ok: true, ...fn(req) });
    } catch (err) {
      if (!err.status) console.error('[SAFETY]', err.message);
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'İşlem tamamlanamadı.' });
    }
  };

  function requireOpen(req) {
    const r = openReports().find((x) => x.id === req.params.id);
    return r || fail(409, 'Bu şikâyet artık beklemiyor.');
  }

  function close(list, status) {
    for (const r of list) Object.assign(r, { status, updatedAt: new Date().toISOString() });
    persist('report_closed');
    onChange();
  }

  app.get('/api/admin/reports', requireAdmin, handle(() => ({
    reports: openReports().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(adminView),
  })));

  app.post('/api/admin/reports/:id/remove-photo', requireAdmin, handle((req) => {
    const r = requireOpen(req);
    const { profile } = personOf(r.target);
    // Antrenör bakarken değiştirilen fotoğraf görülmeden kaldırılmaz
    if (!profile?.photo || profile.photo.id !== req.body?.photoId) fail(409, 'Fotoğraf bu arada değişti. Listeyi yenileyip yeniden bak.');
    removePhoto(profile);
    close(openReports().filter((x) => x.target === r.target && (x.kind === 'photo' || x.id === r.id)), 'removed');
  }));

  app.post('/api/admin/reports/:id/hide-name', requireAdmin, handle((req) => {
    const r = requireOpen(req);
    hideName(personOf(r.target));
    close(openReports().filter((x) => x.target === r.target && (x.kind === 'name' || x.id === r.id)), 'removed');
  }));

  app.post('/api/admin/reports/:id/close', requireAdmin, handle((req) => close([requireOpen(req)], 'closed')));

  return { openCount: () => openReports().length, isBlockedBetween };
}

module.exports = { mountSafety, mergeReports, mergeBlocks, forgetPerson, profileRef, cardRef, keyOf };
