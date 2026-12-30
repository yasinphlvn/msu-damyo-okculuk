/* Test yardımcısı: `node -r` ile yüklenir; 5 saniye ve üstü beklemeleri 50 kat kısaltır. */
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 5000 ? ms / 50 : ms, ...args);
