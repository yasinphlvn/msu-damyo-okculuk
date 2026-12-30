/* ==========================================================================
   Baskı Antrenmanı kuralları: final anlarını kurar, sonucu ve baskı altındaki
   başarıyı hesaplar. Sunucu, tarayıcı ve testler aynı dosyayı kullanır.

   Beklenen başarı, sporcunun aynı kategorideki normal atışlarının puan
   dağılımından gelir: "9 lazım" anının beklenen başarısı, normalde 9 ve üstü
   attığı okların oranıdır. Fark, tur bazında %1 yanılma düzeyini geçmeden
   bulgu diye gösterilmez (insights.js ile aynı ilke).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PressureRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const BASE_DAYS = 120;
  const MIN_BASE_ARROWS = 60;
  const MIN_ROUNDS = 5;
  const X_NEED = 11; // Altın okta rakip 10 attıysa X lazım
  const PREPARE_MS = 10000;
  // İki yanlı %1 t değerleri, serbestlik derecesi 4'ten başlar
  const T99 = [4.6, 4.03, 3.71, 3.5, 3.36, 3.25, 3.17, 3.11, 3.05, 3.01, 2.98, 2.95];

  // Süreler: tek ok sıralı atıştaki 20 sn, son seri ok başına 30 sn
  const KINDS = {
    last: { name: 'Son ok', arrows: 1, ms: 20000, needs: [6, 7, 8, 9, 10] },
    end: { name: 'Son 3 ok', arrows: 3, ms: 90000, needs: Array.from({ length: 13 }, (_, i) => 18 + i) },
    shootoff: { name: 'Altın ok', arrows: 1, ms: 20000, needs: [7, 8, 9, 10, X_NEED] },
  };
  // Tur ilerledikçe gereken puan zorlaşır; sayı, normal atışa göre hedeflenen başarı oranıdır
  const STAGES = [
    { name: 'Son 64', goal: 0.75 },
    { name: 'Son 32', goal: 0.65 },
    { name: 'Son 16', goal: 0.55 },
    { name: 'Çeyrek final', goal: 0.5 },
    { name: 'Yarı final', goal: 0.42 },
    { name: 'Final', goal: 0.35 },
  ];

  // Yeterli atışı olmayan sporcu için başlangıç zorluğu; karşılaştırmada kullanılmaz
  const STARTER = {
    recurve: { X: 5, 10: 15, 9: 28, 8: 24, 7: 14, 6: 7, 5: 4, 4: 1, M: 2 },
    compound: { X: 20, 10: 30, 9: 34, 8: 11, 7: 3, 6: 1, M: 1 },
  };

  const VALUES = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'];
  const points = (a) => (a === 'X' ? 10 : a === 'M' ? 0 : Number(a));
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const starterFor = (disciplineId) => STARTER[String(disciplineId).startsWith('compound') ? 'compound' : 'recurve'];

  function isWon(need, arrows) {
    return need === X_NEED ? arrows[0] === 'X' : sum(arrows.map(points)) >= need;
  }

  /** Aynı kategorideki son oturumların ok dağılımı */
  function baseline(sessions, disciplineId, now) {
    const hits = {};
    let arrows = 0;
    for (const s of sessions) {
      if (s.disciplineId !== disciplineId || now - Date.parse(s.updatedAt) > BASE_DAYS * DAY_MS) continue;
      for (const [value, n] of Object.entries(s.hits || {})) {
        if (!VALUES.includes(value)) continue;
        hits[value] = (hits[value] || 0) + n;
        arrows += n;
      }
    }
    return { hits, arrows, known: arrows >= MIN_BASE_ARROWS };
  }

  /** Bu dağılımla atan sporcunun gereken puana ulaşma olasılığı */
  function chance(kind, need, hits) {
    const total = sum(Object.values(hits));
    if (need === X_NEED) return (hits.X || 0) / total;
    let dist = new Map([[0, 1]]);
    for (let i = 0; i < KINDS[kind].arrows; i += 1) {
      const next = new Map();
      for (const [score, p] of dist) {
        for (const [value, n] of Object.entries(hits)) next.set(score + points(value), (next.get(score + points(value)) || 0) + (p * n) / total);
      }
      dist = next;
    }
    return Math.min(1, sum([...dist].filter(([score]) => score >= need).map(([, p]) => p)));
  }

  /** Skor tabelası: gereken puanı doğuran inandırıcı bir maç durumu */
  function board(kind, need, hits, compound, random) {
    const average = sum(Object.entries(hits).map(([v, n]) => points(v) * n)) / sum(Object.values(hits));
    const about = (arrows, spread) => Math.max(0, Math.min(arrows * 10, Math.round(arrows * average) + Math.floor(random() * (2 * spread + 1)) - spread));
    if (kind === 'shootoff') {
      const level = compound ? about(15, 2) : 5;
      return { me: level, foe: level, foeArrow: need === X_NEED ? 10 : need - 1 };
    }
    // Klasikte 4-4'teki son set, makaralıda 15 okluk toplam
    const shot = (compound ? 15 : 3) - KINDS[kind].arrows;
    const me = shot ? about(shot, 1) : 0;
    return { me, foe: me + need - 1, sets: compound ? null : 4 };
  }

  function shuffle(list, random) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /** Altı anlık bir tur: her durumdan iki tane, giderek zorlaşır. */
  function buildRound({ sessions, disciplineId, now, random = Math.random }) {
    const base = baseline(sessions, disciplineId, now);
    const hits = base.known ? base.hits : starterFor(disciplineId);
    const compound = String(disciplineId).startsWith('compound');
    const kinds = shuffle(['last', 'last', 'end', 'end', 'shootoff', 'shootoff'], random);
    return STAGES.map((stage, i) => {
      const kind = kinds[i];
      const need = KINDS[kind].needs.reduce((best, n) => (Math.abs(chance(kind, n, hits) - stage.goal) < Math.abs(chance(kind, best, hits) - stage.goal) ? n : best));
      return { stage: stage.name, kind, need, ...board(kind, need, hits, compound, random) };
    });
  }

  // ---- Baskı altındaki başarı ------------------------------------------------------
  /**
   * @param {{ round: string, d: string, kind: string, won: boolean, p: number|null, base: number }[]} moments eskiden yeniye
   */
  function analyze(moments, disciplineId) {
    const own = moments.filter((m) => m.d === disciplineId);
    const wins = own.filter((m) => m.won).length;
    const kinds = Object.keys(KINDS).map((kind) => {
      const list = own.filter((m) => m.kind === kind);
      return { kind, name: KINDS[kind].name, total: list.length, wins: list.filter((m) => m.won).length };
    });
    const byRound = new Map();
    for (const m of own) byRound.set(m.round, [...(byRound.get(m.round) || []), m]);
    const rounds = [...byRound.values()];
    const recent = rounds.slice(-8).map((list) => ({ wins: list.filter((m) => m.won).length, total: list.length }));
    return { total: own.length, wins, kinds, recent, compared: compare(rounds.map((list) => list.filter((m) => m.p !== null)).filter((list) => list.length > 0)) };
  }

  /** Gerçek ve beklenen başarı farkı şansla açıklanamayacak kadar büyük mü? */
  function compare(rounds) {
    const all = rounds.flat();
    if (rounds.length < MIN_ROUNDS) return { kind: 'waiting', rounds: rounds.length, needed: MIN_ROUNDS - rounds.length };
    const n = rounds.length;
    const diffs = rounds.map((list) => sum(list.map((m) => Number(m.won) - m.p)));
    const mean = sum(diffs) / n;
    const seen = sum(diffs.map((d) => (d - mean) ** 2)) / (n - 1);
    const byLuck = sum(all.map((m) => m.p * (1 - m.p))) / n;
    // Normal atıştan gelen beklenti de sınırlı sayıda oka dayanır
    const baseError = sum(all.map((m) => Math.sqrt((m.p * (1 - m.p) * KINDS[m.kind].arrows) / m.base))) / n;
    const error = Math.sqrt(Math.max(seen, byLuck) / n + baseError ** 2);
    const limit = T99[n - 5] || (n < 30 ? 2.95 : 2.75);
    const clear = Math.abs(mean) > limit * error;
    return {
      kind: !clear ? 'steady' : mean > 0 ? 'better' : 'worse',
      rounds: n,
      actual: Math.round((100 * all.filter((m) => m.won).length) / all.length),
      expected: Math.round((100 * sum(all.map((m) => m.p))) / all.length),
    };
  }

  /** Sporcu ve antrenör ekranında aynı cümle */
  function verdict({ kind, needed, actual, expected }) {
    if (kind === 'waiting') return { title: 'Baskı karnen oluşuyor', body: `Normal atışınla karşılaştırmak için ${needed} tur daha gerekiyor.`, note: `Bunun için kategoride son 120 günde en az ${MIN_BASE_ARROWS} okun kayıtlı olmalı.` };
    const facts = `Kazanılan anlar %${actual}, normal atışa göre beklenen %${expected}.`;
    if (kind === 'better') return { title: 'Baskı altında daha iyi', body: facts, note: '' };
    if (kind === 'worse') return { title: 'Baskı altında puan düşüyor', body: facts, note: 'Son okta da her zamanki atış sırasını koru, puanı ok çıkınca düşün.' };
    return { title: 'Baskı altında normal atış korunuyor', body: facts, note: 'Aradaki fark şansla açıklanabilir.' };
  }

  const needText = (need) => (need === X_NEED ? 'X' : String(need));

  return { KINDS, STAGES, VALUES, X_NEED, PREPARE_MS, MIN_BASE_ARROWS, points, isWon, baseline, chance, buildRound, analyze, verdict, needText };
});
