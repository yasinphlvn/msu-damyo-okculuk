'use strict';

/* ==========================================================================
   İşlem geçmişi: panelde kim (adıyla antrenör veya yönetici) neyi değiştirdi?
   Yönetici ve baş antrenör görür. Şifre gibi girilen değerler yazılmaz.
   ========================================================================== */

const crypto = require('crypto');

const MAX_ENTRIES = 500;

// [yöntem, adres, yapılan iş]; :id yazan yer sporcunun veya kartın kimliğidir
const ACTIONS = [
  ['PUT', '/settings', (body) => (body.newPin ? 'Kulüp şifresini değiştirdi' : 'Kulüp ayarlarını kaydetti')],
  ['DELETE', '/athletes/:id', 'Skor kartını kaldırdı'],
  ['POST', '/athletes/:id/release-device', 'Cihaz değişimine izin verdi'],
  ['POST', '/archive-and-reset', 'Oturumu arşivleyip sıfırladı'],
  ['DELETE', '/history/:id', 'Atış kaydını sildi'],
  ['POST', '/brackets', 'Eleme tablosu kurdu'],
  ['PUT', '/brackets/:id/matches/:id', 'Maç puanını düzeltti'],
  ['POST', '/brackets/:id/matches/:id/winner', 'Hakem kararı verdi'],
  ['DELETE', '/brackets/:id', 'Eleme tablosunu sildi'],
  ['POST', '/penalties', 'Ceza verdi'],
  ['POST', '/penalties/:id/approve', 'Ceza sonucunu onayladı'],
  ['POST', '/penalties/:id/cancel', 'Cezayı iptal etti'],
  ['POST', '/belts/:id/vacate', 'Altın Kemeri boşa çıkardı'],
  ['POST', '/photos/:id/approve', 'Fotoğrafı onayladı'],
  ['POST', '/photos/:id/reject', 'Fotoğrafı reddetti'],
  ['DELETE', '/profiles/:id/photo', 'Fotoğrafı yayından kaldırdı'],
  ['POST', '/reports/:id/remove-photo', 'Şikâyet edilen fotoğrafı kaldırdı'],
  ['POST', '/reports/:id/hide-name', 'Şikâyet edilen adı gizledi'],
  ['POST', '/reports/:id/close', 'Şikâyeti kapattı'],
  ['POST', '/profiles/:id/approve', 'Sporcuyu onayladı'],
  ['POST', '/profiles/:id/reset-password', 'Sporcunun şifresini sıfırladı'],
  ['DELETE', '/profiles/:id/reset-request', 'Şifre isteğini kapattı'],
  ['DELETE', '/profiles/:id', 'Sporcu profilini sildi'],
  ['PUT', '/profiles/:id', 'Sporcunun bilgilerini düzeltti'],
  ['PUT', '/profiles/:id/coach', 'Hedef veya not yazdı'],
  ['PUT', '/profiles/:id/plan', 'Haftalık planı kaydetti'],
  ['PUT', '/profiles/:id/advice', 'Sporcuya öneri yazdı'],
  ['POST', '/announcements', 'Duyuru gönderdi'],
  ['DELETE', '/announcements/:id', 'Duyuruyu sildi'],
  ['POST', '/attendance/open', 'Yoklama açtı'],
  ['PUT', '/attendance/marks/:id', 'Yoklamayı düzeltti'],
  ['DELETE', '/attendance/days/:id', 'Yoklama gününü sildi'],
  ['POST', '/drive/restore', "Drive'dan geri yükledi"],
  ['POST', '/import/json', 'Yedek dosyası yükledi'],
].map(([method, path, action]) => [method, new RegExp(`^/api/admin${path.replace(/:id/g, '([^/]+)')}$`), action]);

function mergeActivity(mine, theirs) {
  const byId = new Map([...(Array.isArray(theirs) ? theirs : []), ...(mine || [])].map((e) => [e.id, e]));
  return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ENTRIES);
}

/**
 * @param {object} deps
 * @param {() => object} deps.getState
 * @param {(req: object) => { by: 'owner'|'coach', coach: object|null }} deps.sessionOf coach yoksa ortak şifreyle girilmiştir
 * @param {() => void} deps.save
 */
function createActivityLog({ getState, sessionOf, save }) {
  function add({ by, coach }, action, subject = '') {
    const state = getState();
    state.activity = mergeActivity([{ id: crypto.randomUUID(), at: new Date().toISOString(), by, ...(coach ? { coachId: coach.id, name: coach.name } : {}), action, subject }], state.activity);
    save();
  }

  /** Sporcunun adı silme işleminden önce okunur. */
  function subjectOf(req, id) {
    const { athletes, profiles, history, reports } = getState();
    const key = decodeURIComponent(id || req.body?.athleteId || '');
    for (const list of [profiles, athletes, history, reports]) if (Object.prototype.hasOwnProperty.call(list || {}, key)) return list[key].name;
    return Object.values(profiles || {}).find((p) => p.photoPending?.id === key)?.name || '';
  }

  function middleware(req, res, next) {
    for (const [method, pattern, action] of ACTIONS) {
      const match = req.method === method && pattern.exec(req.path);
      if (!match) continue;
      const session = sessionOf(req);
      const subject = subjectOf(req, match[1]);
      const text = typeof action === 'function' ? action(req.body || {}) : action;
      res.on('finish', () => res.statusCode < 400 && add(session, text, subject));
      break;
    }
    next();
  }

  return { add, middleware, list: () => getState().activity || [] };
}

module.exports = { createActivityLog, mergeActivity };
