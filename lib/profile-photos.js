'use strict';

/* ==========================================================================
   Profil fotoğrafı: sporcu yükler, hemen herkese görünür. Uygunsuzsa şikâyet
   edilir (lib/safety.js) ve antrenör kaldırır. Fotoğrafı bir kez kaldırılan
   sporcunun sonraki fotoğrafı (photoReview) yeniden onay bekler.
   Fotoğraflar profilin içinde durur; böylece Drive yedeğine girer ve
   Render diski silinse de geri gelir. Yedek küçük kalsın diye telefon
   fotoğrafı 256x256 JPEG'e çevirip gönderir.
   ========================================================================== */

const crypto = require('crypto');

const SIZE = 256;
const MAX_BYTES = 30 * 1024;
const DATA_PREFIX = 'data:image/jpeg;base64,';

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

/** @returns {{ width: number, height: number }|null} JPEG değilse null */
function jpegSize(buf) {
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 <= buf.length && buf[at] === 0xff) {
    const marker = buf[at + 1];
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return { height: buf.readUInt16BE(at + 5), width: buf.readUInt16BE(at + 7) };
    at += 2 + buf.readUInt16BE(at + 2);
  }
  return null;
}

/** @returns {string} base64 JPEG */
function readImage(raw) {
  const invalid = httpError(400, 'Fotoğraf okunamadı. Lütfen başka bir fotoğraf seçin.');
  if (typeof raw !== 'string' || !raw.startsWith(DATA_PREFIX)) throw invalid;
  const buf = Buffer.from(raw.slice(DATA_PREFIX.length), 'base64');
  if (buf.length > MAX_BYTES) throw httpError(400, 'Fotoğraf çok büyük. Lütfen başka bir fotoğraf seçin.');
  const size = jpegSize(buf);
  if (size?.width !== SIZE || size.height !== SIZE) throw invalid;
  return buf.toString('base64');
}

/** Onay kalkmadan önce gönderilip bekleyen fotoğrafı yayına alır. */
function publishWaiting(profile) {
  if (!profile.photoPending || profile.photoReview) return;
  profile.photo = profile.photoPending;
  delete profile.photoPending;
}

/** Yayındaki fotoğrafın adresi; onay bekleyen fotoğraf burada asla görünmez. */
const photoUrl = (profile) => (profile?.photo ? `/api/photos/${profile.photo.id}` : undefined);

/** Sporcunun kendi göreceği durum */
const photoStatus = (profile) => ({
  pending: profile.photoPending ? DATA_PREFIX + profile.photoPending.data : null,
  rejected: Boolean(profile.photoRejectedAt),
  review: Boolean(profile.photoReview),
});

/**
 * @param {object} deps
 * @param {() => object[]} deps.getProfiles
 * @param {() => void} deps.onChange                              Sıralama ve yönetici ekranlarını tazeler
 * @param {(profileId: string, message: string) => void} deps.notify  Sporcunun açık ekranına haber verir
 */
function mountPhotoRoutes(app, { store, getProfiles, requireAdmin, onChange, notify }) {
  const handle = (fn) => (req, res) => {
    try {
      res.json({ ok: true, ...fn(req) });
    } catch (err) {
      if (!err.status) console.error('[PHOTO]', err.message);
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Fotoğraf işlemi tamamlanamadı.', ...err.extra });
    }
  };

  function requireProfile(req) {
    const header = String(req.headers.authorization || '');
    const { profile, notReady } = store.resolveToken(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
    if (notReady) throw httpError(503, store.NOT_READY_ERROR, { notReady: true });
    if (!profile) throw httpError(401, 'Profil oturumu geçersiz. Lütfen yeniden giriş yapın.');
    return profile;
  }

  function save(profile) {
    store.touch(profile);
    onChange();
  }

  function takeDown(profile) {
    delete profile.photo;
    profile.photoReview = true;
    save(profile);
    notify(profile.id, 'Profil fotoğrafın kaldırıldı. Yeni göndereceğin fotoğraf önce incelenecek.');
  }

  const waiting = () =>
    getProfiles()
      .filter((p) => p.photoPending)
      .sort((a, b) => a.photoPending.at.localeCompare(b.photoPending.at));

  // Onay fotoğrafın kimliğiyle verilir: yönetici bakarken değiştirilen fotoğraf görülmeden yayına girmez
  function requireWaiting(photoId) {
    const profile = waiting().find((p) => p.photoPending.id === photoId);
    if (!profile) throw httpError(409, 'Bu fotoğraf artık onay beklemiyor. Sporcu değiştirmiş veya geri çekmiş olabilir.');
    return profile;
  }

  const ownView = (profile) => ({ photo: photoUrl(profile) || null, photoStatus: photoStatus(profile) });

  app.put('/api/profile/photo', handle((req) => {
    const profile = requireProfile(req);
    profile.photoPending = { id: crypto.randomUUID(), data: readImage(req.body?.image), at: new Date().toISOString() };
    delete profile.photoRejectedAt;
    publishWaiting(profile);
    save(profile);
    return ownView(profile);
  }));

  app.delete('/api/profile/photo/pending', handle((req) => {
    const profile = requireProfile(req);
    delete profile.photoPending;
    save(profile);
    return ownView(profile);
  }));

  app.delete('/api/profile/photo', handle((req) => {
    const profile = requireProfile(req);
    delete profile.photo;
    save(profile);
    return ownView(profile);
  }));

  app.get('/api/photos/:photoId', (req, res) => {
    const profile = getProfiles().find((p) => p.photo?.id === req.params.photoId);
    if (!profile) return res.sendStatus(404);
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.type('image/jpeg').send(Buffer.from(profile.photo.data, 'base64'));
  });

  app.get('/api/admin/photos', requireAdmin, handle(() => ({
    photos: waiting().map((p) => ({
      id: p.photoPending.id,
      image: DATA_PREFIX + p.photoPending.data,
      sentAt: p.photoPending.at,
      name: p.name,
      username: p.username,
      rankTitle: p.rankTitle || '',
      current: photoUrl(p) || null,
    })),
  })));

  app.post('/api/admin/photos/:photoId/approve', requireAdmin, handle((req) => {
    const profile = requireWaiting(req.params.photoId);
    delete profile.photoReview;
    publishWaiting(profile);
    save(profile);
    notify(profile.id, 'Profil fotoğrafın onaylandı, artık yayında.');
  }));

  app.post('/api/admin/photos/:photoId/reject', requireAdmin, handle((req) => {
    const profile = requireWaiting(req.params.photoId);
    delete profile.photoPending;
    profile.photoRejectedAt = new Date().toISOString();
    save(profile);
    notify(profile.id, 'Profil fotoğrafın onaylanmadı. Başka bir fotoğraf gönderebilirsin.');
  }));

  app.delete('/api/admin/profiles/:id/photo', requireAdmin, handle((req) => {
    const profile = store.getById(req.params.id);
    if (!profile?.photo) throw httpError(404, 'Yayında fotoğraf yok.');
    takeDown(profile);
  }));

  return { takeDown, pendingCount: () => waiting().length };
}

module.exports = { mountPhotoRoutes, publishWaiting, photoUrl, photoStatus, readImage };
