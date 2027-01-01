'use strict';

/* ==========================================================================
   Kalıcı veritabanı (PostgreSQL). DATABASE_URL tanımlıysa asıl kayıt yeri burasıdır;
   bellekteki veri buradan açılır, Drive ikinci yedek olarak kalır.
   - Her kayıt ayrı satırdır ve yalnızca değişen satırlar yazılır. Değişiklik yokken
     hiç sorgu gitmez: ücretsiz veritabanı boşta uyur, saat kotası harcanmaz.
   - Yayın geçişinde eski ve yeni sunucu birlikte yazar. `writer` sütunu, yeni sunucunun
     eskisinden gelen satırları bulup birleştirmesini sağlar.
   - Sütun jsonb değil json: anahtar sırası korunur, aynı kayıt değişmiş görünmez.
   ========================================================================== */

const crypto = require('crypto');
const { Pool } = require('pg');

// Kaydı kendi satırında duran alanlar. state'in diğer bütün alanları tek satırda yazılır: listeye
// eklenmesi unutulan yeni bir alan da kaybolmaz, yalnızca her değişiklikte bütün olarak yazılır.
const COLLECTIONS = ['athletes', 'history', 'brackets', 'duels', 'ghostDuels', 'penalties', 'profiles', 'announcements', 'coaches', 'attendance', 'reports', 'blocks', 'erasures'];
const SERVER_ONLY = ['version', 'syncLogs', 'awaitingDriveRestore'];
const ARCHIVE = 'shot_archive'; // 24 saatte uygulamadan çıkan atışlar; açılışta belleğe alınmaz
const STAMP = 'stamp'; // son yazmanın zamanı; Drive yedeğinin buradakinden yeni olup olmadığını gösterir
const OUTSIDE_STATE = [ARCHIVE, STAMP];
const NOT_STORED = ['adminPin', 'lastDriveSyncStatus']; // settings içinde yalnızca bu sunucuyu ilgilendirenler

const TIMEOUT_MS = 8000;
const QUERY_TIMEOUT_MS = 20000;
const SAVE_DELAY_MS = 200;
const SAVE_DUTY = 15; // kayıt büyüdükçe yazma seyrekleşir: bir yazmanın hazırlığı kaç katı süre beklenir
const MAX_SAVE_DELAY_MS = 10000;
const PAGE_ROWS = 300; // açılışta ve yazarken bellekte aynı anda duran satır sayısı
const RETRY_DELAYS_MS = [2000, 10000, 60000, 600000];
const CLOCK_MARGIN = '10 seconds';
const ARCHIVE_BATCH = 200;

const SCHEMA = `CREATE TABLE IF NOT EXISTS okzar_records (
  club text NOT NULL,
  kind text NOT NULL,
  id text NOT NULL,
  data json NOT NULL,
  writer text NOT NULL,
  seq bigserial NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (club, kind, id)
)`;
const UPSERT = `INSERT INTO okzar_records (club, kind, id, data, writer)
  SELECT $1, t.kind, t.id, t.data::json, $2 FROM unnest($3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS t(kind, id, data, n) ORDER BY t.n
  ON CONFLICT (club, kind, id) DO UPDATE SET data = excluded.data, writer = excluded.writer, updated_at = clock_timestamp()`;

const digest = (text) => crypto.createHash('sha1').update(text).digest('base64');
const keyOf = (kind, id) => `${kind}/${id}`;

/** Satırları tek tek verir: bütün verinin metni aynı anda belleğe alınmaz. @returns {Iterable<{ kind: string, id: string, text: string }>} */
function* rowsOf(state) {
  const row = (kind, id, value) => ({ kind, id, text: JSON.stringify(value) });
  for (const kind of COLLECTIONS) for (const [id, value] of Object.entries(state[kind] || {})) yield row(kind, id, value);
  for (const kind of Object.keys(state)) {
    if (COLLECTIONS.includes(kind) || SERVER_ONLY.includes(kind) || state[kind] === undefined) continue;
    if (kind !== 'settings') yield row(kind, '', state[kind]);
    else yield row(kind, '', Object.fromEntries(Object.entries(state.settings).filter(([name]) => !NOT_STORED.includes(name))));
  }
}

function stateOf(rows, state = {}) {
  for (const { kind, id, text } of rows) {
    if (COLLECTIONS.includes(kind)) (state[kind] = state[kind] || {})[id] = JSON.parse(text);
    else state[kind] = JSON.parse(text);
  }
  return state;
}

/** @param {string} url DATABASE_URL */
function createDatabase(url) {
  const pool = new Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  pool.on('error', (err) => console.error('[PG] Boştaki bağlantı koptu:', err.message));
  const writer = crypto.randomUUID();
  let schemaReady = null;

  function prepare() {
    schemaReady = schemaReady || pool.query(SCHEMA).catch((err) => {
      schemaReady = null;
      throw err;
    });
    return schemaReady;
  }

  async function transaction(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
      client.release();
    } catch (err) {
      client.release(err); // bağlantı kapanır, yarım işlem geri alınır
      throw err;
    }
  }

  /**
   * @param {string} club
   * @param {object} deps
   * @param {() => object} deps.getState
   * @param {() => Promise<void>} deps.beforeSave   Her yazmadan önce (yayın geçişinde eski sunucunun satırlarını alır)
   * @param {() => void} deps.onStatus              Durum değişti
   * @param {() => void} deps.onSaved               Bellekteki her şey veritabanında
   */
  function forClub(club, { getState, beforeSave, onStatus, onSaved }) {
    const stored = new Map(); // satır -> veritabanındaki hâlinin özeti
    const seenLate = new Map();
    let loadedAt = null; // null: veritabanı daha okunmadı, üzerine yazılamaz
    let stamp = '';
    let error = null;
    let dirty = false;
    let timer = null;
    let running = null;
    let failures = 0;
    let saveDelay = SAVE_DELAY_MS;

    function setError(message) {
      if (message === error) return;
      error = message;
      if (message) console.error(`[PG ${club}] ${message}`);
      onStatus();
    }

    /** @returns {Promise<object|null>} kayıtlı veri; bu kulüp için hiç kayıt yoksa null */
    async function load() {
      try {
        await prepare();
        const { rows: [{ now }] } = await pool.query('SELECT clock_timestamp()::text AS now');
        // Damga önce okunur: okuma sürerken başka sunucu yazarsa elimizdeki eski sayılır, yeni değil
        const { rows: [last] } = await pool.query('SELECT data FROM okzar_records WHERE club = $1 AND kind = $2', [club, STAMP]);
        let saved = null;
        stored.clear();
        for (let after = '0'; ; ) {
          const { rows } = await pool.query(
            `SELECT seq::text AS seq, kind, id, data::text AS text FROM okzar_records WHERE club = $1 AND kind <> ALL($2::text[]) AND seq > $3::bigint ORDER BY seq LIMIT ${PAGE_ROWS}`,
            [club, OUTSIDE_STATE, after]
          );
          if (!rows.length) break;
          saved = stateOf(rows, saved || {});
          for (const row of rows) stored.set(keyOf(row.kind, row.id), digest(row.text));
          if (rows.length < PAGE_ROWS) break;
          after = rows[rows.length - 1].seq;
        }
        loadedAt = now;
        stamp = last?.data || '';
        setError(null);
        return saved;
      } catch (err) {
        setError(err.message);
        throw err;
      }
    }

    /** @returns {Promise<object|null>} biz açıldıktan sonra başka bir sunucunun yazdıkları */
    async function readLate() {
      if (!loadedAt) return null;
      const { rows } = await pool.query(
        `SELECT kind, id, data::text AS text FROM okzar_records
         WHERE club = $1 AND kind <> ALL($2::text[]) AND writer <> $3 AND updated_at >= $4::timestamptz - interval '${CLOCK_MARGIN}' ORDER BY seq`,
        [club, OUTSIDE_STATE, writer, loadedAt]
      );
      const fresh = rows.filter((row) => {
        const key = keyOf(row.kind, row.id);
        const hash = digest(row.text);
        const isNew = seenLate.get(key) !== hash && stored.get(key) !== hash;
        seenLate.set(key, hash);
        if (isNew) stored.set(key, hash);
        return isNew;
      });
      return fresh.length ? stateOf(fresh) : null;
    }

    async function write() {
      await beforeSave();
      dirty = false;
      const startedAt = performance.now();
      const present = new Set();
      const changed = [];
      for (const row of rowsOf(getState())) {
        const key = keyOf(row.kind, row.id);
        present.add(key);
        row.hash = digest(row.text);
        if (stored.get(key) !== row.hash) changed.push([key, row]);
      }
      const removed = [...stored.keys()].filter((key) => !present.has(key));
      saveDelay = Math.min(MAX_SAVE_DELAY_MS, Math.max(SAVE_DELAY_MS, (performance.now() - startedAt) * SAVE_DUTY));
      if (!changed.length && !removed.length) return;
      const nextStamp = new Date().toISOString();
      await transaction(async (client) => {
        for (let i = 0; i < changed.length; i += PAGE_ROWS) {
          const column = (name) => changed.slice(i, i + PAGE_ROWS).map(([, row]) => row[name]);
          await client.query(UPSERT, [club, writer, column('kind'), column('id'), column('text')]);
        }
        if (removed.length) await client.query("DELETE FROM okzar_records WHERE club = $1 AND kind || '/' || id = ANY($2::text[])", [club, removed]);
        await client.query(UPSERT, [club, writer, [STAMP], [''], [JSON.stringify(nextStamp)]]);
      });
      stamp = nextStamp;
      for (const [key, row] of changed) stored.set(key, row.hash);
      for (const key of removed) stored.delete(key);
    }

    /** Bekleyen her şeyi yazar. @returns {Promise<boolean>} şu ana kadarki her değişiklik veritabanında mı */
    async function flush() {
      clearTimeout(timer);
      timer = null;
      if (!loadedAt) return false;
      while (running) await running;
      if (!dirty) return true;
      running = write().then(
        () => {
          failures = 0;
          setError(null);
          if (!dirty) onSaved();
          return true;
        },
        (err) => {
          dirty = true;
          setError(err.message);
          schedule(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]);
          failures += 1;
          return false;
        }
      ).finally(() => {
        running = null;
      });
      return running;
    }

    function schedule(delay) {
      if (timer || !loadedAt) return;
      timer = setTimeout(flush, delay);
      timer.unref();
    }

    return {
      load,
      readLate,
      flush,
      /** Bellekteki veri değişti */
      changed() {
        dirty = true;
        schedule(saveDelay);
      },
      stamp: () => stamp,
      isSaved: () => Boolean(loadedAt) && !dirty && !running,
      isLoaded: () => Boolean(loadedAt),
      status: () => (error ? 'error' : loadedAt ? 'ok' : 'loading'),

      // ---- Atış arşivinin kopyası ----
      async archiveIds() {
        const { rows } = await pool.query('SELECT id FROM okzar_records WHERE club = $1 AND kind = $2', [club, ARCHIVE]);
        return new Set(rows.map((row) => row.id));
      },
      async readArchive() {
        const { rows } = await pool.query('SELECT data FROM okzar_records WHERE club = $1 AND kind = $2 ORDER BY seq', [club, ARCHIVE]);
        return rows.map((row) => row.data);
      },
      async putArchive(records) {
        for (let i = 0; i < records.length; i += ARCHIVE_BATCH) {
          const batch = records.slice(i, i + ARCHIVE_BATCH);
          await pool.query(UPSERT, [club, writer, batch.map(() => ARCHIVE), batch.map((rec) => rec.id), batch.map((rec) => JSON.stringify(rec))]);
        }
      },
      async removeArchive(id) {
        await pool.query('DELETE FROM okzar_records WHERE club = $1 AND kind = $2 AND id = $3', [club, ARCHIVE, id]);
      },
      /** Hesabını silen kişilerin arşivdeki kayıtlarını siler. @returns {Promise<boolean>} silinen kayıt var mı */
      async eraseFromArchive(profileIds, cardIds) {
        await prepare();
        const { rowCount } = await pool.query(
          "DELETE FROM okzar_records WHERE club = $1 AND kind = $2 AND (id = ANY($3::text[]) OR data->>'profileId' = ANY($4::text[]))",
          [club, ARCHIVE, cardIds, profileIds]
        );
        return rowCount > 0;
      },
    };
  }

  return { forClub, close: () => pool.end() };
}

module.exports = { createDatabase, RETRY_DELAYS_MS };
