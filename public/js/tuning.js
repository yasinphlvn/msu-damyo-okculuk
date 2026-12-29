/* ==========================================================================
   Atış değerlendirmesi ve yay ayarı kuralları. Sunucu, tarayıcı ve testler
   aynı dosyayı kullanır; ekrana ait hiçbir şey içermez.

   Ok yeri: [x, y], hedef merkezine göre. 1 = tam hedef yüzünün yarıçapı
   (1 halkasının dış kenarı), x sağa, y yukarı artar. Her halka 0.1 genişliktedir.

   Ayar yönlerinin kaynakları:
   - Easton Arrow Tuning and Maintenance Guide (tüysüz ok, kâğıt testi, "önce dikey")
   - archery360.com, Tuning Your Olympic Recurve (uzaklaşarak atış, buton, solak farkı)
   - lancasterarchery.com Paper Tuning 101; exomtngear.com, bowbuilds.com,
     archeryinsider.com (makaralı yayda ok yatağı yönleri)
   - bow-international.com, Shift Your Sights (grup merkezi, kötü oku ayırma)
   - archerysuccess.com, Arrow Tagging and Analysis (numaralı okun grup kayması ve yayılması)
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Tuning = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_ARROWS = 9;
  const MIN_ENDS = 3;
  const OFFSET_MIN = 0.05; // Yarım halkadan küçük kayma için nişangâha dokunulmaz
  const OFFSET_ERRORS = 3; // Kayma, ortalamanın rastlantı payının bu katını aşmalı
  const SAME_SIDE = 0.75; // Serilerin en az bu kadarı aynı yana kaymış olmalı
  const WIDE_GROUP = 0.35; // Oklar grup merkezinden ortalama 3,5 halka uzaksa önce tekrar gerekir
  const CLEAR_Z = 2; // Yayılma farkında rastlantı sınırı
  const MIN_COMPARE = 18;
  const DEFAULT_EYE_TO_SIGHT_CM = 85;

  const bowTypeOf = (disciplineId) => (String(disciplineId).startsWith('compound') ? 'compound' : 'recurve');
  const trNumber = (n, digits = 1) => String(Number(Number(n).toFixed(digits))).replace('.', globalThis.I18n?.decimal || ',');

  // ---- Puan ---------------------------------------------------------------
  /** Okun merkezinin düştüğü halka. Çizgiye değen ok üst puandır; kararı atıcı verir. */
  function scoreAt([x, y], discipline) {
    const r = Math.hypot(x, y);
    if (r <= 0.05) return discipline.compoundInnerTen ? '10' : 'X';
    if (r <= 0.1) return discipline.compoundInnerTen ? '9' : '10';
    const ring = 11 - Math.ceil(r * 10 - 1e-9);
    return ring >= (discipline.faceMinRing || 1) ? String(ring) : 'M';
  }

  // ---- İstatistik ---------------------------------------------------------
  const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
  const median = (list) => {
    const s = [...list].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const hitsOf = (end) => (end.hits || []).filter(Boolean);
  const centerOf = (points) => [mean(points.map((p) => p[0])), mean(points.map((p) => p[1]))];
  const squares = (points, axis, center) => points.reduce((sum, p) => sum + (p[axis] - center) ** 2, 0);

  /** Belirgin kötü atışlar grubun merkezini çekmesin diye ayrılır. */
  function withoutFliers(points) {
    const c = [median(points.map((p) => p[0])), median(points.map((p) => p[1]))];
    const distances = points.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
    const limit = Math.max(0.1, 3 * median(distances));
    return points.filter((_, i) => distances[i] <= limit);
  }

  /** Aynı atıcının iki yayılması gerçekten farklı mı? Pozitifse b daha geniş. */
  function spreadZ(a, dofA, b, dofB) {
    return Math.log(b / a) / Math.sqrt(1 / (2 * dofA) + 1 / (2 * dofB));
  }

  /** Grupların kendi merkezlerine göre ortak yayılması (günler arası kayma karışmaz) */
  function pooledSpread(groups) {
    let total = 0;
    let dof = 0;
    let arrows = 0;
    for (const raw of groups) {
      if (raw.length < 3) continue;
      const points = withoutFliers(raw);
      const c = centerOf(points);
      total += squares(points, 0, c[0]) + squares(points, 1, c[1]);
      dof += 2 * (points.length - 1);
      arrows += points.length;
    }
    return dof > 0 ? { sd: Math.max(0.005, Math.sqrt(total / dof)), dof, arrows } : null;
  }

  function measure(ends) {
    const plotted = ends.filter((e) => hitsOf(e).length > 0);
    const all = plotted.flatMap(hitsOf);
    if (all.length < 3) return { arrows: all.length, ends: plotted.length };
    const points = withoutFliers(all);
    const center = centerOf(points);
    const n = points.length;
    const sd = [0, 1].map((axis) => Math.max(0.005, Math.sqrt(squares(points, axis, center[axis]) / (n - 1))));
    const endCenters = plotted.map((e) => centerOf(hitsOf(e)));
    const steady = [0, 1].map((axis) => {
      const same = endCenters.filter((c) => Math.sign(c[axis]) === Math.sign(center[axis])).length;
      return (
        Math.abs(center[axis]) >= OFFSET_MIN &&
        Math.abs(center[axis]) > (OFFSET_ERRORS * sd[axis]) / Math.sqrt(n) &&
        same / endCenters.length >= SAME_SIDE
      );
    });
    return {
      arrows: all.length,
      used: n,
      fliers: all.length - n,
      ends: plotted.length,
      center,
      sd,
      radius: mean(points.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1]))),
      steady,
    };
  }

  // ---- Değerlendirme --------------------------------------------------------
  const SIDE = [
    { neg: 'sol', pos: 'sağ' },
    { neg: 'aşağı', pos: 'yukarı' },
  ];
  const sideWord = (axis, value) => (value < 0 ? SIDE[axis].neg : SIDE[axis].pos);
  const TO = { sol: 'sola', sağ: 'sağa', aşağı: 'aşağı', yukarı: 'yukarı' };

  function sightAction(m, discipline, bow) {
    const axes = [1, 0].filter((axis) => m.steady[axis]);
    const eye = Number(bow?.values?.eyeToSight) || DEFAULT_EYE_TO_SIGHT_CM;
    const parts = axes.map((axis) => {
      const cm = Math.abs(m.center[axis]) * discipline.faceRadiusCm;
      return { side: sideWord(axis, m.center[axis]), cm, mm: (cm * 10 * eye) / (discipline.distanceM * 100) };
    });
    const directions = parts.map((p) => TO[p.side]).join(' ve ');
    return {
      kind: 'sight',
      title: `Nişangâhı ${directions} al`,
      body: `${parts.map((p) => `Grubun merkezi ${trNumber(p.cm)} cm ${TO[p.side]} kaymış; nişangâhı ${TO[p.side]} yaklaşık ${trNumber(Math.max(0.1, p.mm))} mm al.`).join(' ')} Ayarı tek seferde yap, sonra 3 seri daha atıp yeniden değerlendir.`,
      why: `Nişangâh, okların gittiği yöne alınır. Kayma ${m.ends} seride, ${m.used} okta aynı yönde. Milimetre, ${bow?.values?.eyeToSight ? `yay kartındaki ${trNumber(eye)} cm` : `varsayılan ${eye} cm`} göz-nişangâh uzaklığıyla hesaplanan bir tahmindir.`,
      parts,
    };
  }

  // Rüzgârın oku ittiği yön: [eksen, işaret]. Karşıdan esen rüzgâr oku düşürür.
  const WIND_PUSH = { left: [0, 1], right: [0, -1], front: [1, -1], back: [1, 1] };

  /** Sürekli kayma, serilerin en az yarısında işaretlenen rüzgârın ittiği yönde mi? */
  function windAxesOf(ends, m) {
    const plotted = ends.filter((e) => hitsOf(e).length > 0);
    return [0, 1].map((axis) => {
      if (!m.steady[axis]) return false;
      const pushing = plotted.filter((e) => {
        const push = e.wind && WIND_PUSH[e.wind.from];
        // Hafif karşı veya arka rüzgârın yüksekliğe etkisi küçüktür
        return push && push[0] === axis && push[1] === Math.sign(m.center[axis]) && (axis === 0 || e.wind.level >= 2);
      });
      return pushing.length >= plotted.length / 2;
    });
  }

  const SHAPE_TIPS = {
    recurve: {
      vertical: 'Bakılacak yerler: çekiş boyunun (klikır) ve çene altındaki referansın her okta aynı olması, yay eline basınç, bırakıştan sonra yay kolunun düşmesi. Ekipmanda gez noktasını ve gezlerin kirişe eşit oturduğunu kontrol et.',
      horizontal: 'Bakılacak yerler: bırakışta kirişi yana çekme, yayı elle sıkma veya çevirme, kirişin nişangâha göre hizası, yayın eğik tutulması. Açık havada önce rüzgârı düşün.',
    },
    compound: {
      vertical: 'Bakılacak yerler: duvara her okta aynı basınçla dayanma, peep ve yüz referansının aynı olması, kabzaya basınç, yay kolunun düşmesi. Ekipmanda makara eş zamanını ve gez noktasını kontrol ettir.',
      horizontal: 'Bakılacak yerler: yay elinin kabzayı sıkıp çevirmesi (tork), tetiğe vurma, su terazisinin ortada olması, kirişin yüze veya kıyafete değmesi, fazla uzun çekiş boyu. Açık havada önce rüzgârı düşün.',
    },
  };

  function endAverages(ends, points) {
    return ends.map((e) => mean((e.arrows || []).map(points))).filter((v) => Number.isFinite(v));
  }

  const arrowPoints = (a) => (a === 'X' ? 10 : a === 'M' ? 0 : Number(a));

  /** Yer bilgisi olmasa da çalışır: seri ortalamaları ilk ve son yarıda karşılaştırılır. */
  function scoreFade(ends) {
    const averages = endAverages(ends, arrowPoints);
    if (averages.length < 8) return null;
    const half = averages.length >> 1;
    const first = averages.slice(0, half);
    const last = averages.slice(-half);
    const variance = (list) => list.reduce((s, v) => s + (v - mean(list)) ** 2, 0) / (list.length - 1);
    const gap = mean(first) - mean(last);
    const error = Math.sqrt(variance(first) / half + variance(last) / half);
    return gap >= 0.3 && gap > 2.5 * error ? { first: mean(first), last: mean(last) } : null;
  }

  /**
   * @param {object} input
   * @param {object[]} input.ends       Seriler: { arrows, hits, recordedAt }
   * @param {object} input.discipline   Kategori (faceRadiusCm, distanceM, faceMinRing)
   * @param {object} [input.bow]        Yay kartı
   * @param {object[][]} [input.previous] Aynı kategorideki önceki oturumların serileri, yeniden eskiye
   */
  function evaluate({ ends, discipline, bow = null, previous = [] }) {
    const type = bowTypeOf(discipline.id);
    const findings = [];
    const whole = measure(ends);
    const fade = scoreFade(ends);

    // Nişangâh bu oturumda değiştiyse eski oklar yeni ayarı anlatmaz
    const sightKey = `sight:${discipline.distanceM}`;
    const changed = (bow?.log || []).filter((entry) => entry.key.startsWith(`${sightKey}:`)).map((entry) => Date.parse(entry.at));
    const lastChange = Math.max(0, ...changed);
    const current = ends.filter((e) => Date.parse(e.recordedAt) > lastChange || !e.recordedAt);
    const changedMidway = lastChange > 0 && current.length < ends.length;
    const m = changedMidway ? measure(current) : whole;
    const enough = m.arrows >= MIN_ARROWS && m.ends >= MIN_ENDS;
    const windAxes = enough ? windAxesOf(current, m) : [false, false];

    let action;
    if (whole.arrows === 0) {
      action = {
        kind: 'need-plot',
        title: 'Ok yerlerini işaretle',
        body: 'Yalnızca puandan nişangâh önerisi verilemez; 8 puan sağda da solda da olabilir. Atış ekranında "Hedefte işaretle"yi açıp en az 3 seri gir.',
      };
    } else if (!enough) {
      action = {
        kind: 'need-more',
        title: 'Biraz daha ok gerekiyor',
        body: `${changedMidway ? 'Nişangâhı değiştirdikten sonra' : 'Şu ana kadar'} ${m.arrows} ok işaretli. Güvenilir öneri için en az ${MIN_ENDS} seride ${MIN_ARROWS} ok gerekir. O zamana kadar ayara dokunma.`,
      };
    } else if (m.radius > WIDE_GROUP) {
      action = {
        kind: 'repeat-first',
        title: 'Nişangâha dokunma, önce grubu topla',
        body: 'Oklar geniş bir alana dağılıyor. Bu durumda nişangâh değiştirmek grubu yalnızca başka yere taşır. Daha kısa mesafede, aynı atış sırasını tekrarlayarak grubu küçült.',
        why: `Oklar grup merkezinden ortalama ${trNumber(m.radius * 10)} halka uzakta.`,
      };
    } else if (windAxes[0] || windAxes[1]) {
      const rest = m.steady.map((steady, axis) => steady && !windAxes[axis]);
      const wind = {
        kind: 'wind',
        title: 'Kayma rüzgârla aynı yönde',
        body: 'Yay kartındaki nişangâh değerini değiştirme. Rüzgâr sabitse nişangâhı yalnızca bugün için al ve sonra eski değere dön; esip duruyorsa nişangâha dokunma, nişanını rüzgârın geldiği yana kaydır.',
        why: 'Serilerin çoğunda işaretlediğin rüzgâr okları bu yöne iter. Kalıcı ayar için sakin havada en az 3 seri at.',
      };
      if (rest[0] || rest[1]) {
        action = sightAction({ ...m, steady: rest }, discipline, bow);
        findings.push(wind);
      } else action = wind;
    } else if (m.steady[0] || m.steady[1]) {
      action = sightAction(m, discipline, bow);
      const repeats = previous
        .map(measure)
        .filter((p) => p.arrows >= MIN_ARROWS && [0, 1].some((axis) => m.steady[axis] && p.steady[axis] && Math.sign(p.center[axis]) === Math.sign(m.center[axis]))).length;
      if (repeats > 0) {
        findings.push({
          kind: 'repeat',
          title: 'Bu kayma önceki atışlarında da var',
          body: `Aynı yöndeki kayma önceki ${repeats} oturumunda da görülüyor. Nişangâhı düzelttikten sonra yeni değeri Yay Kartım'a yaz.`,
        });
      }
    } else {
      action = {
        kind: 'keep',
        title: 'Ayarın yerinde, dokunma',
        body: 'Grubun merkezinde düzeltme gerektirecek kadar belirgin ve sürekli bir kayma yok. Tek tek oklara bakıp nişangâh değiştirme.',
        why: `${m.ends} seri ve ${m.used} ok incelendi.`,
      };
    }

    if (whole.arrows >= MIN_COMPARE && whole.radius <= WIDE_GROUP) {
      const z = spreadZ(whole.sd[0], whole.used - 1, whole.sd[1], whole.used - 1);
      const ratio = whole.sd[1] / whole.sd[0];
      if (z > CLEAR_Z && ratio >= 1.4) findings.push({ kind: 'vertical', title: 'Grup dikey uzuyor', body: SHAPE_TIPS[type].vertical });
      if (z < -CLEAR_Z && ratio <= 1 / 1.4) findings.push({ kind: 'horizontal', title: 'Grup yatay uzuyor', body: SHAPE_TIPS[type].horizontal });
    }

    const plotted = ends.filter((e) => hitsOf(e).length > 0);
    const half = plotted.length >> 1;
    let tired = false;
    if (half >= 4 && !changedMidway) {
      const first = plotted.slice(0, half).flatMap(hitsOf);
      const last = plotted.slice(-half).flatMap(hitsOf);
      const a = pooledSpread([first]);
      const b = pooledSpread([last]);
      if (a && b && spreadZ(a.sd, a.dof, b.sd, b.dof) > CLEAR_Z && b.sd / a.sd >= 1.25) {
        tired = true;
        findings.push({
          kind: 'fatigue',
          title: 'Son serilerde grup açılıyor',
          body: `İkinci yarıda yayılma %${Math.round((b.sd / a.sd - 1) * 100)} arttı. Yorgunluk veya dikkat kaybı olabilir. Seri aralarında dinlen, son serilerde ok sayısını artırmak yerine aynı atış sırasını koru.`,
        });
      }
      const ma = measure(plotted.slice(0, half));
      const mb = measure(plotted.slice(-half));
      const drop = mb.center[1] - ma.center[1];
      const error = Math.sqrt(ma.sd[1] ** 2 / ma.used + mb.sd[1] ** 2 / mb.used);
      if (drop < -OFFSET_MIN && -drop > OFFSET_ERRORS * error) {
        findings.push({
          kind: 'drop',
          title: 'Grup sona doğru aşağı iniyor',
          body: 'Yay kolunun yorulması veya çekişin kısalması olabilir. Bunu nişangâhla düzeltmeye çalışma; dinlenince ayarın yanlış kalır.',
        });
        // Yorgunluktan inen gruba dikey nişangâh önerisi verilmez
        if (action.kind === 'sight' && m.steady[1] && m.center[1] < 0) {
          action = m.steady[0]
            ? sightAction({ ...m, steady: [true, false] }, discipline, bow)
            : { kind: 'keep', title: 'Nişangâha şimdi dokunma', body: 'Oklar ilk yarıda yerindeydi, sonra aşağı indi. Dinlenip 3 seri daha at, sonra yeniden değerlendir.' };
        }
      }
    }
    if (fade && !tired) {
      findings.push({
        kind: 'score-fade',
        title: 'Puanın sona doğru düşüyor',
        body: `Ok ortalaman ilk yarıda ${trNumber(fade.first, 2)}, ikinci yarıda ${trNumber(fade.last, 2)}. Yorgunluk veya dikkat kaybı olabilir; seri aralarındaki dinlenmeyi uzat.`,
      });
    }
    if (whole.fliers > 0) {
      findings.push({
        kind: 'fliers',
        title: `${whole.fliers} ok grubun dışında`,
        body: 'Bu oklar hesaba katılmadı. Hep aynı ok dışarı gidiyorsa oklarını numaralandır: gezi, tüyü veya gövdesi hasarlı olabilir.',
      });
    }
    return { action, findings, stats: whole, current: m };
  }

  // ---- Numaralı oklar --------------------------------------------------------
  const ARROW_MIN_SHOTS = 8;
  const ARROW_ERRORS = 3.2; // 12 ok ve iki eksen birlikte sınandığı için nişangâhtan sıkı

  /**
   * Hangi ok gruptan sürekli ayrılıyor? Günler arası kayma karışmasın diye her
   * oturum kendi merkezine göre okunur.
   * @param {object[][]} sessions Oturumların serileri: { hits, nums }
   */
  function arrowReport(sessions) {
    const byNumber = new Map();
    for (const ends of sessions) {
      const all = ends.flatMap(hitsOf);
      if (all.length < MIN_ARROWS) continue;
      const c = centerOf(withoutFliers(all));
      for (const end of ends) {
        (end.hits || []).forEach((hit, i) => {
          const num = end.nums?.[i];
          if (!hit || !num) return;
          if (!byNumber.has(num)) byNumber.set(num, []);
          byNumber.get(num).push([hit[0] - c[0], hit[1] - c[1]]);
        });
      }
    }
    const energy = (points) => points.reduce((sum, p) => sum + p[0] ** 2 + p[1] ** 2, 0);
    return [...byNumber]
      .sort(([a], [b]) => a - b)
      .map(([num, points]) => {
        const others = [...byNumber].filter(([n]) => n !== num).flatMap(([, p]) => p);
        const center = centerOf(points);
        const row = { num, shots: points.length, center };
        if (points.length < ARROW_MIN_SHOTS || others.length < 2 * ARROW_MIN_SHOTS) return { ...row, verdict: 'waiting' };
        const sd = Math.max(0.005, Math.sqrt(energy(others) / (2 * others.length)));
        const own = Math.max(0.005, Math.sqrt((squares(points, 0, center[0]) + squares(points, 1, center[1])) / (2 * points.length - 2)));
        // Dağınık okun ortalaması da oynar; kendi yayılması büyükse o kullanılır
        const limit = Math.max(OFFSET_MIN, (ARROW_ERRORS * Math.max(sd, own)) / Math.sqrt(points.length));
        const side = [0, 1].filter((axis) => Math.abs(center[axis]) > limit).map((axis) => TO[sideWord(axis, center[axis])]);
        if (side.length) return { ...row, verdict: 'off', side };
        if (own / sd >= 1.5 && spreadZ(sd, 2 * others.length, own, 2 * points.length - 2) > ARROW_ERRORS) return { ...row, verdict: 'wide' };
        return { ...row, verdict: 'fine' };
      });
  }

  // ---- Yay kartı ------------------------------------------------------------
  const field = (key, label, unit, min, max, step, hint = '') => ({ key, label, unit, min, max, step, hint });
  const EYE = field('eyeToSight', 'Göz-nişangâh uzaklığı', 'cm', 40, 130, 0.5, 'Tam çekişte gözünden nişangâha. Nişangâh önerisinin milimetresi bununla hesaplanır.');
  const BOW_FIELDS = {
    recurve: [
      field('nockHeight', 'Gez noktası yüksekliği', 'mm', -10, 40, 0.5, 'Gönyeye göre, butonun üstünden.'),
      field('plungerTension', 'Buton yay sertliği', 'tur', 0, 30, 0.125, 'Tam gevşekten itibaren kaç tur sıkılı.'),
      field('plungerOut', 'Buton konumu', 'mm', -10, 40, 0.1, 'Okun merkezden dışarı duruşu.'),
      field('braceHeight', 'Yay yüksekliği', 'mm', 150, 300, 1, 'Kirişten butona. Önce üreticinin aralığına uy.'),
      field('tillerTop', 'Üst tiller', 'mm', 100, 300, 0.5),
      field('tillerBottom', 'Alt tiller', 'mm', 100, 300, 0.5, 'Yaygın başlangıç: üst, alttan yaklaşık 3 mm fazla.'),
      field('bowLength', 'Yay boyu', 'inç', 48, 76, 1),
      field('drawWeight', 'Parmaktaki çekiş', 'lb', 5, 70, 0.5),
      EYE,
    ],
    compound: [
      field('restSide', 'Ok yatağı, yanal', 'mm', -20, 60, 0.1, 'Kabzadan okun ortasına veya yatağın kendi cetveli.'),
      field('restHeight', 'Ok yatağı, yükseklik', 'mm', -30, 60, 0.1),
      field('nockHeight', 'Gez noktası (D-loop)', 'mm', -20, 40, 0.5, 'Gönyeye göre.'),
      field('peepHeight', 'Peep yüksekliği', 'mm', 50, 250, 0.5, 'Gez noktasından peep ortasına.'),
      field('drawLength', 'Çekiş boyu', 'inç', 18, 34, 0.125),
      field('drawWeight', 'En yüksek çekiş', 'lb', 10, 80, 0.5),
      EYE,
    ],
  };

  function fieldOf(type, key) {
    const [, distance, axis] = /^sight:(\d+):([vh])$/.exec(key) || [];
    if (distance) return { key, label: `${distance} m nişangâh, ${axis === 'v' ? 'yükseklik' : 'yan'}`, unit: '' };
    if (key === 'arrow') return { key, label: 'Ok', unit: '' };
    return BOW_FIELDS[type].find((f) => f.key === key);
  }

  /** Yay boyuna göre yaygın başlangıç aralığı (Archery Australia, Recurve Bow Setup) */
  const BRACE = { 62: [197, 210], 64: [203, 216], 66: [210, 223], 68: [216, 229], 70: [223, 242] };
  const braceRange = (bowLength) => BRACE[Number(bowLength)] || null;

  /** Aynı anda kaydedilen değişiklikler tek adımdır; yeniden eskiye. */
  function changeSteps(log = []) {
    const steps = new Map();
    for (const entry of log) steps.set(entry.at, [...(steps.get(entry.at) || []), entry]);
    return [...steps].map(([at, entries]) => ({ at, entries })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  /**
   * Bir ayar değişikliğinden önceki ve sonraki gruplar. Her taraf yalnızca
   * komşu değişikliğe kadar olan okları sayar.
   * @param {{ disciplineId: string, ends: object[] }[]} sessions
   */
  function compareStep(steps, index, sessions, disciplines) {
    const at = Date.parse(steps[index].at);
    const from = index + 1 < steps.length ? Date.parse(steps[index + 1].at) : 0;
    const to = index > 0 ? Date.parse(steps[index - 1].at) : Infinity;
    const between = (lo, hi, id) =>
      sessions
        .filter((s) => s.disciplineId === id)
        .map((s) => s.ends.filter((e) => Date.parse(e.recordedAt) > lo && Date.parse(e.recordedAt) <= hi).flatMap(hitsOf));
    let best = null;
    for (const id of new Set(sessions.map((s) => s.disciplineId))) {
      const before = pooledSpread(between(from, at, id));
      const after = pooledSpread(between(at, to, id));
      if (!before || !after) continue;
      const weight = Math.min(before.arrows, after.arrows);
      if (!best || weight > best.weight) best = { id, before, after, weight };
    }
    if (!best || best.weight < MIN_COMPARE) {
      return { verdict: 'waiting', text: `Karşılaştırma için değişiklikten önce ve sonra en az ${MIN_COMPARE} işaretli ok gerekir.` };
    }
    const { before, after, id } = best;
    const z = spreadZ(before.sd, before.dof, after.sd, after.dof);
    const cm = (s) => trNumber(s.sd * disciplines[id].faceRadiusCm);
    const numbers = `Yayılma ${cm(before)} cm'den ${cm(after)} cm'ye geldi (${before.arrows} ve ${after.arrows} ok).`;
    if (z < -CLEAR_Z) return { verdict: 'better', text: `Grup daraldı. ${numbers} Ayarı koru.` };
    if (z > CLEAR_Z) return { verdict: 'worse', text: `Grup açıldı. ${numbers} Eski değere dönmeyi düşün.` };
    return { verdict: 'same', text: `Belirgin fark yok. ${numbers}` };
  }

  // ---- Ayar testleri ----------------------------------------------------------
  const choice = (id, label, options) => ({ id, label, options });
  const REPEAT = choice('repeated', 'Aynı sonucu kaç turda gördün?', [['no', '1 tur'], ['yes', '2 veya daha çok']]);
  const VERTICAL = choice('vertical', 'Tüysüz oklar, tüylü gruba göre yukarıda mı aşağıda mı?', [['up', 'Yukarıda'], ['same', 'Aynı yükseklikte'], ['down', 'Aşağıda']]);
  const HORIZONTAL = choice('horizontal', 'Solda mı sağda mı?', [['left', 'Solda'], ['same', 'Aynı hizada'], ['right', 'Sağda']]);
  const GAP = choice('gap', 'Aradaki en büyük fark ne kadar?', [['small', '2 cm veya az'], ['mid', '2 - 15 cm'], ['large', '15 cm üstü']]);

  const TESTS = {
    recurve: [
      {
        id: 'bareshaft',
        title: 'Tüysüz ok testi',
        goal: 'Gez noktası ve buton sertliği',
        steps: [
          '18 metrede, rüzgârsız yerde ve büyük bir hedefte yap.',
          'Aynı noktaya 3 tüylü, ardından 2 tüysüz ok at. Tüysüz ok, tüyleri sökülmüş aynı oktur; tüy yerine aynı ağırlıkta bant sar.',
          'Tüysüz okların yerini nişan noktasına göre değil, tüylü grubun ortasına göre oku.',
          'Turu tekrarla. Yalnızca tekrar eden sonuca göre ayar yap.',
        ],
        questions: [VERTICAL, HORIZONTAL, GAP, REPEAT],
      },
      {
        id: 'walkback',
        title: 'Uzaklaşarak atış testi',
        goal: 'Buton konumu ve sertliği',
        steps: [
          'Hedefin üst kısmına bir nişan noktası koy. Nişangâhı 30 metre ayarında bırak.',
          '30 metreden bir ok at, üç adım geri git ve aynı noktaya yeniden nişan al.',
          'Oklar hedefin altına yaklaşınca dur; hedefi kaçıracak kadar uzaklaşma.',
          'Yayı dik tut. Eğik yay da aynı çapraz izi bırakır.',
        ],
        questions: [
          choice('pattern', 'Oklar yukarıdan aşağı nasıl dizildi?', [['straight', 'Düz iniyor'], ['left', 'Çapraz sola kayıyor'], ['right', 'Çapraz sağa kayıyor'], ['bulgeLeft', 'Ortası sola şişiyor'], ['bulgeRight', 'Ortası sağa şişiyor']]),
          REPEAT,
        ],
      },
    ],
    compound: [
      {
        id: 'paper',
        title: 'Kâğıt testi',
        goal: 'Gez noktası ve ok yatağı, ilk ayar',
        steps: [
          'Gergin bir kâğıdı hedefin 1,5 - 2 metre önüne koy, arkasında güvenli bir ok tutucu olsun.',
          'Kâğıda yaklaşık 1,5 metreden, omuz yüksekliğinde tüylü ok at.',
          'Yırtıkta ucun yuvarlak deliğini bul. Tüylerin yırttığı taraf, okun arkasının gittiği taraftır.',
          'Her ayardan sonra 3 ok at.',
        ],
        questions: [
          choice('vertical', 'Tüy yırtığı, uç deliğine göre yukarıda mı aşağıda mı?', [['up', 'Yukarıda'], ['same', 'Aynı yükseklikte'], ['down', 'Aşağıda']]),
          choice('horizontal', 'Solda mı sağda mı?', [['left', 'Solda'], ['same', 'Aynı hizada'], ['right', 'Sağda']]),
          REPEAT,
        ],
      },
      {
        id: 'bareshaft',
        title: 'Tüysüz ok testi',
        goal: 'Ok yatağının ince ayarı',
        steps: [
          'Önce kâğıt testini temiz bitir ve makara eş zamanını kontrol ettir.',
          '18 metrede 3 tüylü, ardından 2 tüysüz ok at. Tüy yerine aynı ağırlıkta bant sar.',
          'Tüysüz okların yerini tüylü grubun ortasına göre oku.',
          'Turu tekrarla. Yalnızca tekrar eden sonuca göre ayar yap.',
        ],
        questions: [VERTICAL, HORIZONTAL, GAP, REPEAT],
      },
      {
        id: 'walkback',
        title: 'Uzaklaşarak atış testi',
        goal: 'Ok yatağının merkez hizası',
        steps: [
          'Hedefe çekülle dik bir çizgi çiz, üstüne nişan noktası koy.',
          '18 metreden başlayıp adım adım 40 metreye uzaklaş. Nişangâhı değiştirmeden hep aynı noktaya nişan al.',
          'Su terazisini her okta ortala.',
        ],
        questions: [
          choice('pattern', 'Uzaklaştıkça oklar çizgiye göre nereye gitti?', [['straight', 'Çizgide kaldı'], ['left', 'Giderek sola'], ['right', 'Giderek sağa']]),
          REPEAT,
        ],
      },
    ],
  };

  const KEEP = { title: 'Ayara dokunma', body: 'Sonuç iyi görünüyor. Şimdiki değerleri Yay Kartım\'a yaz.', done: true };
  const again = 'Tek değişiklik yap, testi baştan tekrarla. Fark büyürse eski değere dön.';

  function resolveTest(type, testId, answers, hand) {
    if (answers.repeated === 'no') {
      return { title: 'Önce turu tekrarla', body: 'Tek turdaki fark atış hatası olabilir. Aynı sonucu en az iki turda görmeden ayar değiştirme.' };
    }
    const mirrored = hand === 'left';
    // Sertlik okuması elle değişir: sağ elde sol = sert, sol elde sağ = sert
    const isStiff = (side) => (side === 'left') !== mirrored;

    if (testId === 'walkback') {
      const p = answers.pattern;
      if (p === 'straight') return KEEP;
      if (type === 'compound') {
        const to = p === 'left' ? 'sağa' : 'sola';
        return { title: `Ok yatağını çok az ${to} al`, body: `Yaklaşık 0,5 mm yeterli. ${again}`, why: 'Uzaklaştıkça bir yana açılan oklar, ok yatağının merkez hizasında olmadığını gösterir; yatak kaymanın tersine alınır.', key: 'restSide' };
      }
      if (p === 'bulgeLeft' || p === 'bulgeRight') {
        const to = p === 'bulgeLeft' ? 'sağa' : 'sola';
        return { title: `Butonu çok az ${to} al`, body: `Yay sertliğine dokunma, yalnızca butonun konumunu değiştir. ${again}`, why: 'Ortası şişen dizilim butonun konumuyla ilgilidir. Yön sağ ve sol elini kullananda aynıdır.', key: 'plungerOut' };
      }
      const stiff = isStiff(p);
      return {
        title: stiff ? 'Buton yayını gevşet' : 'Buton yayını sertleştir',
        body: `Önce yayı dik tuttuğundan emin ol. Sonra yarım tur ${stiff ? 'gevşet' : 'sık'}. ${again}`,
        why: `${mirrored ? 'Sol' : 'Sağ'} elini kullanan okçuda ${p === 'left' ? 'sola' : 'sağa'} çapraz kayma, buton yayının fazla ${stiff ? 'sert' : 'yumuşak'} olduğunu gösterir.`,
        key: 'plungerTension',
      };
    }

    const { vertical, horizontal, gap } = answers;
    if ((vertical === 'same' && horizontal === 'same') || gap === 'small') return KEEP;
    const next = horizontal !== 'same' ? ' Yatay farka, dikey düzeldikten sonra bak.' : '';

    if (testId === 'paper') {
      if (vertical !== 'same') {
        const up = vertical === 'up';
        return { title: up ? 'Gez noktasını aşağı al' : 'Gez noktasını yukarı al', body: `Yaklaşık 1,5 mm ile başla; istersen bunun yerine ok yatağını ${up ? 'yukarı' : 'aşağı'} al, ikisini birden yapma. ${again}${next}`, why: 'Önce dikey yırtık düzeltilir. Yırtık değişmiyorsa makara eş zamanını ve ok temasını kontrol ettir.', key: 'nockHeight' };
      }
      const to = horizontal === 'left' ? 'sağa' : 'sola';
      return { title: `Ok yatağını ${to} al`, body: `Yaklaşık 0,8 mm ile başla. ${again}`, why: 'Yanal yırtıkta ok yatağı, yırtığın tersine alınır. Önce yay elinin gevşek olduğundan ve okun kablolara değmediğinden emin ol. Düzelmezse ok sertliği yaya uymuyor olabilir.', key: 'restSide' };
    }

    if (vertical !== 'same') {
      const up = vertical === 'up';
      if (type === 'recurve') {
        return { title: `Gez noktasını ${up ? 'yukarı' : 'aşağı'} al`, body: `Yaklaşık 1 mm ile başla. ${again}${next}`, why: `Tüysüz okun ${up ? 'yukarı' : 'aşağı'} gitmesi gez noktasının ${up ? 'alçak' : 'yüksek'} olduğunu gösterir. Dikey ayar her zaman yataydan önce yapılır.`, key: 'nockHeight' };
      }
      return { title: `Ok yatağını ${up ? 'aşağı' : 'yukarı'} al`, body: `Yaklaşık 0,8 mm ile başla. ${again}${next}`, why: `Tüysüz ok ${up ? 'yukarıdaysa yatak iner' : 'aşağıdaysa yatak çıkar'}. Önce makara eş zamanının doğru olduğundan emin ol. Dikey ayar yataydan önce yapılır.`, key: 'restHeight' };
    }
    const stiff = isStiff(horizontal);
    const spine = stiff ? 'sert' : 'yumuşak';
    if (gap === 'large') {
      return { title: 'Ok ile yay uyuşmuyor olabilir', body: `Fark ince ayarla kapanmayacak kadar büyük. Ok bu yaya göre ${spine} davranıyor. Ok boyu, uç ağırlığı ve sertliğini antrenörünle veya bir okçuluk mağazasıyla kontrol et.`, why: 'Easton kılavuzu, 18 metrede 15 cm üstü farkta ekipman değişikliği önerir.' };
    }
    if (type === 'recurve') {
      return { title: stiff ? 'Buton yayını gevşet' : 'Buton yayını sertleştir', body: `Yarım tur ${stiff ? 'gevşet' : 'sık'}. ${again}`, why: `${mirrored ? 'Sol' : 'Sağ'} elini kullanan okçuda tüysüz okun ${horizontal === 'left' ? 'sola' : 'sağa'} gitmesi okun ${spine} davrandığını gösterir.`, key: 'plungerTension' };
    }
    const to = horizontal === 'left' ? 'sola' : 'sağa';
    return { title: `Ok yatağını ${to} al`, body: `Tüysüz okun olduğu yöne, yaklaşık 0,8 mm. ${again}`, why: `Ok bu ayarda ${spine} davranıyor. Birkaç adımda kapanmazsa makara eğimini ve ok sertliğini uzmana kontrol ettir.`, key: 'restSide' };
  }

  return { ARROW_MIN_SHOTS, MIN_ARROWS, scoreAt, measure, evaluate, arrowReport, compareStep, changeSteps, resolveTest, bowTypeOf, fieldOf, braceRange, BOW_FIELDS, TESTS, trNumber };
});
