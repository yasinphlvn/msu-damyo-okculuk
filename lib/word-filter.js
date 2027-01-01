'use strict';

/* ==========================================================================
   Uygunsuz sözcük filtresi: herkesin gördüğü ad ve metinlerde küfür, hakaret ve
   nefret sözlerini yakalar (Türkçe ve İngilizce).
   Gerçek adları reddetmemek için kısa sözcükler yalnızca tek başına aranır:
   "Amina", "Sıkı", "Götürk", "Ishita" gibi yazılar geçer. Kaçan olursa şikâyet
   edilir (lib/safety.js).
   ========================================================================== */

const MESSAGE = 'Bu metinde uygunsuz bir sözcük var. Lütfen değiştir.';

// Tek başına geçerse
const WORDS = `
  amk aq amq amcık amcik amına amını sik sikik sikis sikiş sikim sikimi siktim sikko göt götü götün götveren gotveren götlek
  piç pic piçler pezevenk pezeveng gavat kahpe ibne ibneler puşt pust yarak yarrak yarrağım taşak tassak taşşak daşşak
  orospu orosbu oruspu orospular fahişe fahise kaltak sürtük yavşak yavsak şerefsiz serefsiz dangalak gerizekalı gerizekali
  salak aptal bok boktan
  shit bullshit bitch bitches cunt whore slut asshole bastard wanker twat rapist porn porno xxx
  nigger niggers nigga faggot fag retard kike hitler
`.trim().split(/\s+/);

// Sözcüğün başında geçerse
const STARTS = ['siktir', 'sikey', 'sikeri', 'sikece', 'sikici', 'sokuk', 'orospu', 'pezeven', 'yarra', 'amcı', 'fuck', 'nigger', 'motherf', 'cocksuck', 'pornh'];

// Birden çok sözcük
const PHRASES = ['geri zekalı', 'geri zekali', 'ananı sik', 'anani sik', 'amına koy', 'amina koy', 'amına ko', 'piç kurusu', 'heil hitler', 'kill yourself', 'kendini öldür'];

const LOOKALIKES = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

/** Küçük harf, rakamla yazılmış harfler (s1k) ve uzatılmış harfler (siiik) sadeleşir. */
function simplify(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('tr-TR')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/\S*\p{L}\S*/gu, (word) => word.replace(/[013457@$](?=\S*)/g, (c) => LOOKALIKES[c]));
}
const squeeze = (s) => s.replace(/(\p{L})\1+/gu, '$1');

const wordSet = new Set(WORDS);
const squeezedSet = new Set(WORDS.filter((w) => w.length > 3).map(squeeze));

function isBadWord(word) {
  return wordSet.has(word) || squeezedSet.has(squeeze(word)) || (/(\p{L})\1\1/u.test(word) && wordSet.has(squeeze(word))) || STARTS.some((s) => word.startsWith(s));
}

/** @returns {boolean} metinde uygunsuz sözcük var mı */
function hasBadWords(raw) {
  const text = simplify(raw);
  const words = text.split(/[^\p{L}]+/u).filter(Boolean);
  if (words.some(isBadWord)) return true;
  const plain = ` ${words.join(' ')}`;
  if (PHRASES.some((p) => plain.includes(` ${p}`))) return true;
  // "s i k t i r", "o.r.o.s.p.u": tek harflerle ayrılmış yazım
  return (plain.match(/(?: \p{L}(?= |$)){3,}/gu) || []).some((run) => isBadWord(run.replace(/ /g, '')));
}

/** Uygunsuz sözcük varsa 400 hatası fırlatır. */
function refuseBadWords(...texts) {
  if (texts.some((t) => typeof t === 'string' && hasBadWords(t))) throw Object.assign(new Error(MESSAGE), { status: 400, extra: { badWords: true } });
}

// Başkalarının gördüğü alanlar. Şifre gibi alanlar burada olmadığı için hiç incelenmez.
const FIELDS = ['name', 'rankTitle', 'department', 'branch', 'title', 'text', 'note', 'reason', 'clubName', 'coachName', 'sessionTitle'];

/** Kaydedilecek metinleri tek yerden denetler. */
function wordFilter(req, res, next) {
  const body = req.body;
  if (!['POST', 'PUT'].includes(req.method) || !body || typeof body !== 'object') return next();
  if (FIELDS.some((f) => typeof body[f] === 'string' && hasBadWords(body[f]))) return res.status(400).json({ ok: false, badWords: true, error: MESSAGE });
  return next();
}

module.exports = { hasBadWords, refuseBadWords, wordFilter, MESSAGE };
