// ============================================================================
// GOOGLE DRIVE KALICI ATIŞ ARŞİVİ (Apps Script köprüsü istemcisi)
// Kayıtlar Drive'da ay bazlı "Atis_Arsivi_YYYY-MM.json" dosyalarında tutulur.
// ============================================================================
const REQUEST_TIMEOUT_MS = 60000;
const INDEX_TTL_MS = 60000;
const MONTH_FETCH_CONCURRENCY = 4;
const STORE_BATCH_SIZE = 150;

const monthFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
});

// A record always lives in the month it was created in, so re-archiving it updates the same file.
function archiveMonthOf(rec) {
  const parts = monthFormatter.formatToParts(new Date(rec.createdAt));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}`;
}

function recordTime(rec) {
  return new Date(rec?.updatedAt || rec?.createdAt || 0).getTime() || 0;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// The Drive copy is safe to rely on if it is identical to ours, or a newer version of the same record.
function isSafelyStored(sent, stored) {
  if (!stored) return false;
  return recordTime(stored) > recordTime(sent) || canonicalJson(stored) === canonicalJson(sent);
}

class ScriptOutdatedError extends Error {
  constructor() {
    super('Google Apps Script kodu eski. Arşivleme için güncel kodu yapıştırıp yeni sürüm olarak dağıtın.');
    this.code = 'SCRIPT_OUTDATED';
  }
}

/** @param {{ getUrl: () => string, fetch: typeof fetch }} deps */
function createDriveArchive({ getUrl, fetch }) {
  let cacheUrl = '';
  let monthCache = new Map(); // month -> { stamp, records }
  let index = null; // { at, result?, error? }
  let loadInFlight = null;

  function currentUrl() {
    const url = String(getUrl() || '').trim();
    if (url !== cacheUrl) {
      cacheUrl = url;
      monthCache = new Map();
      index = null;
      loadInFlight = null;
    }
    return url;
  }

  async function request(params, body) {
    const url = new URL(currentUrl());
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    const options = { redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    if (body) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    let resp;
    try {
      resp = await fetch(url, options);
    } catch (err) {
      throw new Error(err.name === 'TimeoutError' ? 'Google Drive zaman aşımına uğradı.' : `Google Drive'a ulaşılamadı: ${err.message}`);
    }
    let data;
    try {
      data = JSON.parse(await resp.text());
    } catch {
      throw new Error(`Google Drive beklenmeyen bir yanıt verdi (HTTP ${resp.status}).`);
    }
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    return data;
  }

  // Must precede every POST: a script without archive support would treat the
  // request as a normal sync and overwrite the live backup with it.
  async function requireSupport() {
    const info = await request({ action: 'archive_info' });
    if (!info.archiveVersion) throw new ScriptOutdatedError();
    return info;
  }

  async function fetchMonth(month) {
    const data = await request({ action: 'archive_month', month });
    if (!data.records || typeof data.records !== 'object') throw new Error(`${month} arşivi okunamadı.`);
    return data.records;
  }

  async function loadAll() {
    let info;
    try {
      info = await requireSupport();
    } catch (err) {
      // An outdated script has never archived anything, so there is nothing missing.
      if (err.code === 'SCRIPT_OUTDATED') return { ok: true, supported: false, records: [] };
      throw err;
    }
    const fresh = new Map();
    const pending = [...info.months];
    const worker = async () => {
      for (let m = pending.shift(); m; m = pending.shift()) {
        const cached = monthCache.get(m.month);
        fresh.set(
          m.month,
          cached && cached.stamp === m.updatedAt ? cached : { stamp: m.updatedAt, records: await fetchMonth(m.month) }
        );
      }
    };
    await Promise.all(Array.from({ length: MONTH_FETCH_CONCURRENCY }, worker));
    monthCache = fresh;
    return {
      ok: true,
      supported: true,
      records: [...fresh.values()].flatMap((entry) => Object.values(entry.records)),
    };
  }

  // Never throws: { ok:false, error } means the archive could not be read and the list is incomplete.
  async function readAll() {
    if (!currentUrl()) return { ok: true, supported: false, records: [] };
    if (index && Date.now() - index.at < INDEX_TTL_MS) return index.result;
    if (!loadInFlight) {
      const load = loadAll()
        .catch((err) => ({ ok: false, supported: true, error: err.message, records: [] }))
        .then((result) => {
          if (loadInFlight === load) {
            index = { at: Date.now(), result };
            loadInFlight = null;
          }
          return result;
        });
      loadInFlight = load;
    }
    return loadInFlight;
  }

  function invalidate() {
    index = null;
    loadInFlight = null;
  }

  /**
   * Writes records to Drive, reads them back, and calls onVerified(ids) after each
   * batch with only the ids whose Drive copy was confirmed.
   * @param {Array<{record: object, row: object}>} items
   */
  async function store(items, onVerified) {
    await requireSupport();
    const byMonth = new Map();
    for (const item of items) {
      const month = archiveMonthOf(item.record);
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push(item);
    }
    let unverified = 0;
    try {
      for (const [month, monthItems] of byMonth) {
        for (let i = 0; i < monthItems.length; i += STORE_BATCH_SIZE) {
          const batch = monthItems.slice(i, i + STORE_BATCH_SIZE);
          await request(null, {
            action: 'archive_records',
            month,
            records: batch.map((b) => b.record),
            rows: batch.map((b) => b.row),
          });
          monthCache.delete(month);
          const stored = await fetchMonth(month);
          const ids = batch.filter((b) => isSafelyStored(b.record, stored[b.record.id])).map((b) => b.record.id);
          unverified += batch.length - ids.length;
          onVerified(ids);
        }
      }
    } finally {
      invalidate();
    }
    if (unverified > 0) throw new Error(`${unverified} kaydın Drive kopyası doğrulanamadı; bu kayıtlar silinmedi.`);
  }

  async function remove(record) {
    await requireSupport();
    const month = archiveMonthOf(record);
    try {
      await request(null, { action: 'archive_delete', month, id: record.id });
      monthCache.delete(month);
    } finally {
      invalidate();
    }
  }

  // ---- Uygulamanın okumadığı eski tam yedek kopyaları (yalnızca hesap silerken) ----
  /** @returns {Promise<string[]|null>} dosya adları; Apps Script bunu bilmiyorsa null */
  async function listCopies() {
    const info = await request({ action: 'archive_info' });
    return info.copiesVersion ? info.copies : null;
  }
  const readCopy = async (name) => (await request({ action: 'copy_read', name })).copy;
  const saveCopy = (name, copy) => request(null, { action: 'copy_save', name, copy });

  return { readAll, store, remove, listCopies, readCopy, saveCopy };
}

module.exports = { createDriveArchive, canonicalJson, recordTime };
