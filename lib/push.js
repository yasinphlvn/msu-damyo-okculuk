'use strict';

/* ==========================================================================
   Telefon bildirimi
   Mağaza uygulaması kapalıyken de duyuru ve düello daveti gelsin diye bildirim
   Firebase Cloud Messaging ile gönderilir. FIREBASE_SERVICE_ACCOUNT ortam
   değişkeni (Firebase'in verdiği JSON) yoksa hiçbir şey gönderilmez.

   Alıcı anahtarı duyurulardakiyle aynıdır: p:<profil> ya da d:<cihaz özeti>.
   ========================================================================== */

const crypto = require('crypto');

const MAX_TOKEN = 4096;
const MAX_DEVICES = 2000;
const KEEP_MS = 60 * 24 * 60 * 60 * 1000; // bu kadar süre açılmayan uygulamaya gönderilmez
const TOUCH_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 240;
const TIMEOUT_MS = 15000;
const PARALLEL = 20;
const DEFAULT_TTL_SEC = 24 * 60 * 60;
const CHANNEL = 'okzar'; // mobile/src/native.js aynı adla açar
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

const base64url = (value) => Buffer.from(value).toString('base64url');

function readAccount(raw) {
  if (!raw) return null;
  try {
    const account = JSON.parse(raw);
    if (account.project_id && account.client_email && account.private_key) return account;
  } catch {
    // aşağıda bildirilir
  }
  console.error('[PUSH] FIREBASE_SERVICE_ACCOUNT okunamadı, bildirim gönderilmeyecek.');
  return null;
}

/** Google'a gönderen; bütün kulüpler aynı erişim anahtarını kullanır. */
function createSender(account, endpoint = 'https://fcm.googleapis.com') {
  let access = null; // { token, until }

  async function accessToken() {
    if (access && access.until > Date.now()) return access.token;
    const now = Math.floor(Date.now() / 1000);
    const uri = account.token_uri || 'https://oauth2.googleapis.com/token';
    const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(
      JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: uri, iat: now, exp: now + 3600 })
    )}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), account.private_key).toString('base64url');
    const resp = await fetch(uri, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`erişim anahtarı alınamadı (${resp.status})`);
    const data = await resp.json();
    access = { token: data.access_token, until: Date.now() + (data.expires_in - 300) * 1000 };
    return access.token;
  }

  /** @returns {Promise<boolean>} false: bu telefonda uygulama artık yok */
  return async function deliver(token, { title, body, data, ttlSec }) {
    const resp = await fetch(`${endpoint}/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data,
          android: { priority: 'HIGH', ttl: `${ttlSec}s`, notification: { channel_id: CHANNEL } },
          apns: { headers: { 'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSec) }, payload: { aps: { sound: 'default' } } },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (resp.ok) return true;
    const error = (await resp.json().catch(() => ({}))).error || {};
    if (resp.status === 404 || error.details?.some((d) => d.errorCode === 'UNREGISTERED')) return false;
    throw new Error(`${resp.status} ${error.status || ''}`.trim());
  };
}

const account = readAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
const deliver = account && createSender(account, process.env.FCM_ENDPOINT);

/**
 * @param {object} deps
 * @param {() => object} deps.getState
 * @param {string} deps.clubCode
 * @param {() => void} deps.persist
 */
function createPush({ getState, clubCode, persist }) {
  function devices() {
    const state = getState();
    if (!state.pushDevices || typeof state.pushDevices !== 'object') state.pushDevices = {};
    return state.pushDevices;
  }

  /** Silinen profilin ve uzun süredir açılmayan uygulamanın adresi tutulmaz. */
  function prune() {
    const { profiles = {} } = getState();
    for (const [token, d] of Object.entries(devices())) {
      const gone = d.key.startsWith('p:') && !Object.hasOwn(profiles, d.key.slice(2));
      if (gone || Date.now() - new Date(d.at).getTime() > KEEP_MS) delete devices()[token];
    }
  }

  /** Uygulama her açılışta adresini bildirir. Çıkış yapan telefonun adresi silinir. */
  function remember({ token, lang } = {}, key) {
    if (!deliver) return; // gönderilemeyecekse adres de tutulmaz
    if (typeof token !== 'string' || !/^[\w:.-]{20,}$/.test(token) || token.length > MAX_TOKEN) return;
    const known = Object.hasOwn(devices(), token) ? devices()[token] : null;
    if (!key) {
      if (!known) return;
      delete devices()[token];
      persist();
      return;
    }
    const language = lang === 'en' ? 'en' : 'tr';
    if (known?.key === key && known.lang === language && Date.now() - new Date(known.at).getTime() < TOUCH_MS) return;
    prune();
    if (!known && Object.keys(devices()).length >= MAX_DEVICES) return;
    devices()[token] = { key, lang: language, at: new Date().toISOString() };
    persist();
  }

  /** Arka planda gönderir; bildirim sorunu duyuruyu ya da daveti durdurmaz. */
  async function send(wants, { title, titleEn = title, text, textEn = text, ttlSec = DEFAULT_TTL_SEC }) {
    if (!deliver) return;
    prune();
    const queue = Object.entries(devices()).filter(([, d]) => wants(d.key));
    const short = (value) => (value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT - 1)}…` : value);
    let failed = null;
    const worker = async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const [token, { lang }] = next;
        const message = { title: lang === 'en' ? titleEn : title, body: short(lang === 'en' ? textEn : text), data: { k: clubCode }, ttlSec };
        try {
          if (!(await deliver(token, message))) {
            delete devices()[token];
            persist();
          }
        } catch (err) {
          failed = err;
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (failed) console.error('[PUSH] Bildirim gönderilemedi:', failed.message);
  }

  function toAthlete(athlete, message) {
    const key = athlete.profileId ? `p:${athlete.profileId}` : `d:${athlete.ownerKeyHash}`;
    return send((k) => k === key, message);
  }

  return { remember, send, toAthlete };
}

module.exports = { createPush };
