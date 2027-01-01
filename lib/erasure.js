'use strict';

/* ==========================================================================
   Hesap silme
   Sporcu hesabını silince profili, kartları ve adının geçtiği her kayıt silinir.
   Geriye yalnızca rastgele kimlikler kalır (state.erasures): eski bir yedek geri
   yüklenirse silinen hesap bu işaret sayesinde yeniden ayıklanır.
   Başkalarının sonuçları bozulmaz: rakibin galibiyeti ve eleme tablosu kalır,
   silinen kişinin adı ve kimliği çıkar.
   Yeni bir kayıt türü profil kimliği, kart kimliği veya ad taşıyorsa forget() içine eklenmeli.
   ========================================================================== */

const { forgetPerson } = require('./safety');

const GONE_NAME = 'Silinen sporcu';
const GONE_ID = 'silindi';

const values = (obj) => Object.values(obj && typeof obj === 'object' ? obj : {});

/** İşaretler hiç silinmez; iki kopyadaki kart listeleri birleşir. */
function mergeErasures(local, incoming) {
  const merged = { ...(local || {}) };
  for (const [id, theirs] of Object.entries(incoming && typeof incoming === 'object' ? incoming : {})) {
    if (!theirs?.at) continue;
    const mine = merged[id];
    merged[id] = mine
      ? { at: mine.at < theirs.at ? mine.at : theirs.at, cards: [...new Set([...mine.cards, ...(theirs.cards || [])])], doneAt: mine.doneAt || theirs.doneAt || null }
      : { at: theirs.at, cards: theirs.cards || [], doneAt: theirs.doneAt || null };
  }
  return merged;
}

/** Profilin bütün kartları: açık, geçmiş ve oturum özetindekiler */
function cardsOf(state, profileId) {
  const ids = new Set(Object.keys(state.profiles?.[profileId]?.sessions || {}));
  for (const list of [state.athletes, state.history, ...(state.archives || []).map((a) => a.athletes)]) {
    for (const rec of values(list)) if (rec.profileId === profileId) ids.add(rec.id);
  }
  return [...ids];
}

/**
 * Silinen kişileri verinin her yerinden çıkarır. Yeniden çalıştırmak zararsızdır.
 * @param {object} state      Canlı veri veya bir yedeğin backupState'i
 * @param {Record<string, { cards: string[] }>} erasures
 * @returns {boolean} bir şey silindi mi
 */
function forget(state, erasures) {
  const ids = new Set(Object.keys(erasures || {}));
  if (!ids.size) return false;
  const cards = new Set(values(erasures).flatMap((e) => e.cards || []));
  const names = new Set();
  let changed = state.site?.solo ? forget(state.site.solo, erasures) : false; // Bireysel Okçu alanı ilk kulübün yedeğinde durur
  const now = new Date().toISOString();

  for (const id of ids) {
    for (const card of cardsOf(state, id)) cards.add(card);
    if (!state.profiles?.[id]) continue;
    names.add(state.profiles[id].name);
    delete state.profiles[id];
    changed = true;
  }

  const drop = (list, isTheirs) => {
    for (const [key, item] of Object.entries(list || {})) {
      if (!isTheirs(item, key)) continue;
      if (item.name) names.add(item.name);
      delete list[key];
      changed = true;
    }
  };
  const isTheirCard = (rec, key) => ids.has(rec.profileId) || cards.has(key);
  drop(state.athletes, isTheirCard);
  drop(state.history, isTheirCard);
  for (const archive of state.archives || []) drop(archive.athletes, isTheirCard);
  if (state.archives) state.archives = state.archives.filter((a) => Object.keys(a.athletes || {}).length > 0);

  drop(state.penalties, (p) => ids.has(p.profileId) || cards.has(p.athleteId));
  const isPlayedByThem = (duel) => duel.matches.some((m) => cards.has(m.a?.athleteId) || cards.has(m.b?.athleteId));
  drop(state.duels, isPlayedByThem);
  drop(state.ghostDuels, (d) => isPlayedByThem(d) || ids.has(d.ghost?.profileId));

  for (const bracket of values(state.brackets)) {
    let touched = false;
    for (const side of bracket.matches.flatMap((m) => [m.a, m.b])) {
      if (!side || !cards.has(side.athleteId) || side.name === GONE_NAME) continue;
      side.name = GONE_NAME;
      touched = true;
    }
    if (touched) {
      bracket.updatedAt = now;
      changed = true;
    }
  }

  const { belts, duels, awards } = state.honors || {};
  for (const belt of values(belts)) {
    const past = (belt.past || []).filter((h) => !ids.has(h.profileId));
    const isHolder = ids.has(belt.profileId);
    if (!isHolder && past.length === (belt.past || []).length) continue;
    Object.assign(belt, { past, updatedAt: now }, isHolder ? { profileId: null, wonAt: null, defences: 0 } : {});
    changed = true;
  }
  const unlink = (row, key) => {
    if (!row || !ids.has(row[key])) return;
    row[key] = GONE_ID;
    changed = true;
  };
  for (const d of values(duels)) {
    unlink(d, 'winner');
    unlink(d, 'loser');
  }
  for (const award of values(awards)) {
    for (const board of values(award)) for (const rows of values(board)) if (Array.isArray(rows)) for (const row of rows) unlink(row, 'profileId');
  }

  const safetyOf = () => JSON.stringify([state.reports, state.blocks]);
  const before = safetyOf();
  for (const id of ids) forgetPerson(state, id); // onun hakkındaki şikâyetler ve engeller
  if (safetyOf() !== before) changed = true;

  drop(state.pushDevices, (d) => d.key.startsWith('p:') && ids.has(d.key.slice(2))); // telefon bildirimi adresi
  for (const day of values(state.attendance)) drop(day.marks, (_, id) => ids.has(id));
  for (const [key, a] of Object.entries(state.announcements || {})) {
    for (const id of ids) {
      const viewer = `p:${id}`;
      if (a.seen?.[viewer]) {
        delete a.seen[viewer];
        changed = true;
      }
      if (!a.targets?.some((t) => t.key === viewer)) continue;
      a.targets = a.targets.filter((t) => t.key !== viewer);
      changed = true;
    }
    if (a.targets?.length === 0) delete state.announcements[key]; // yalnızca ona yazılmıştı
  }

  for (const entry of state.activity || []) {
    if (!names.has(entry.subject)) continue;
    entry.subject = GONE_NAME;
    changed = true;
  }
  return changed;
}

const isErasedRecord = (erasures, rec) => {
  if (rec.profileId && Object.prototype.hasOwnProperty.call(erasures, rec.profileId)) return true;
  return values(erasures).some((e) => e.cards.includes(rec.id));
};

/**
 * Drive'da duran eski tam yedek kopyası. E-tablo satırları kimlik taşımaz ve
 * geçmişten üretilir; bu yüzden değişen kopyada bütünüyle çıkarılır.
 * @returns {object|null} temizlenmiş kopya; silinecek bir şey yoksa null
 */
function scrubCopy(copy, erasures) {
  if (copy?.records && !copy.backupState) {
    const kept = Object.entries(copy.records).filter(([, rec]) => !isErasedRecord(erasures, rec)); // atış arşivinin kopyası
    return kept.length < Object.keys(copy.records).length ? { ...copy, records: Object.fromEntries(kept) } : null;
  }
  const state = copy?.backupState;
  if (!state || !forget(state, erasures)) return null;
  return { ...copy, rows: [], backupState: { ...state, erasures: mergeErasures(state.erasures, erasures) } };
}

module.exports = { mergeErasures, cardsOf, forget, isErasedRecord, scrubCopy, GONE_NAME };
