/* ==========================================================================
   Antrenman yükü, haftalık plan ve müsabaka hazırlığı kuralları.
   Sunucu, tarayıcı ve testler aynı dosyayı kullanır.

   Kaynaklar:
   - worldarchery.sport, 10 training exercises (iç içe seri, 7:14, yön değiştirme,
     yakın hedef, yay yakalama, kart destesi)
   - usarchery.org, Developing Strength and Endurance with SPTs (tutuş, yay kaldırma, klikır)
   - Yük sınırı 1,3: genç tenisçilerde omuz yakınmasıyla ilişkili haftalık artış oranı
     (Johansson ve ark., 301 sporcu). Okçulukta doğrulanmış bir sınır değildir, uyarı eşiğidir.
   - archery360.com, Can You Practice Too Much? (kademeli, yaklaşık %10 artış; dinlenme günü)
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrainingRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const TR_OFFSET_MS = 3 * 60 * 60 * 1000; // Türkiye yıl boyu UTC+3
  const SPIKE = 1.3;
  const MIN_USUAL = 50; // Haftada bundan az okla oran anlamsız büyür
  const PLAN_DAYS = 7;

  /** Türkiye saatiyle gün: 2026-12-28 */
  const dayOf = (ms) => new Date(ms + TR_OFFSET_MS).toISOString().slice(0, 10);
  const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
  const sum = (list) => list.reduce((a, b) => a + b, 0);

  // ---- Günlük ok sayısı -------------------------------------------------------
  /** Oturumlardaki, elle eklenen (kayıtsız) ve Baskı Antrenmanı'ndaki oklar: { '2026-12-28': 72 } */
  function dailyArrows(sessions, diary = {}) {
    const days = {};
    const add = (day, n) => {
      days[day] = (days[day] || 0) + n;
    };
    for (const s of sessions) {
      if (s.days) for (const [day, n] of Object.entries(s.days)) add(day, n);
      else if (s.arrowsShot) add(dayOf(Date.parse(s.updatedAt)), s.arrowsShot);
    }
    for (const [day, entry] of Object.entries(diary)) {
      const arrows = (entry.extra || 0) + (entry.pressure || 0);
      if (arrows) add(day, arrows);
    }
    return days;
  }

  function loadStatus(days, now) {
    const today = dayNumber(dayOf(now));
    const on = (ago) => days[new Date((today - ago) * DAY_MS).toISOString().slice(0, 10)] || 0;
    const range = (from, length) => sum(Array.from({ length }, (_, i) => on(from + i)));
    const week = range(0, 7);
    const earlier = [0, 1, 2, 3].map((w) => range(7 + w * 7, 7));
    const shotWeeks = earlier.filter((n) => n > 0).length;
    const usual = Math.round(sum(earlier) / 4);
    let streak = 0;
    while (streak < 60 && on(streak + (on(0) ? 0 : 1)) > 0) streak += 1;

    const known = shotWeeks >= 3 && usual >= MIN_USUAL;
    const ratio = known ? week / usual : null;
    let status;
    if (known && ratio > SPIKE) {
      status = {
        kind: 'spike',
        title: 'Ok sayın birden arttı',
        body: `Son 7 günde ${week} ok attın; önceki dört haftanın ortalaması ${usual}. Önümüzdeki günleri hafif geçir. Artışı haftada yaklaşık %10 ile sınırlamak daha güvenli.`,
      };
    } else if (streak >= 7) {
      status = { kind: 'rest', title: 'Bir gün dinlen', body: `${streak} gündür aralıksız ok atıyorsun. Dinlenme günü de antrenmanın parçasıdır.` };
    } else if (!known) {
      status = { kind: 'learning', title: 'Alıştığın yük öğreniliyor', body: 'Karşılaştırma için önceki dört haftanın en az üçünde kayıtlı ok gerekir. Uygulamaya girmediğin okları aşağıdan ekle.' };
    } else {
      status = { kind: 'steady', title: 'Yükün dengeli', body: `Son 7 günde ${week} ok attın, alıştığın haftalık sayı ${usual}. Artıracaksan bu hafta ${Math.round(usual * 1.1)} oku geçme.` };
    }
    return {
      ...status,
      week,
      usual,
      ratio,
      limit: known ? Math.round(usual * 1.1) : null,
      streak,
      chart: Array.from({ length: 28 }, (_, i) => ({ day: new Date((today - 27 + i) * DAY_MS).toISOString().slice(0, 10), arrows: on(27 - i) })),
    };
  }

  const SHOULDER = ['İyi', 'Yorgun', 'Ağrıyor', 'Ağrı atışımı bozuyor'];
  function shoulderAdvice(level) {
    if (level === 3) return 'Bugün ok atma ve antrenörüne söyle. Ağrı birkaç günde geçmezse veya artarsa bir hekime ya da fizyoterapiste görün.';
    if (level === 2) return 'Ok sayısını belirgin azalt veya bugün dinlen. Ağrı sürerse antrenörüne ve bir sağlık uzmanına danış.';
    if (level === 1) return 'Hafif bir gün geçir, ağır çekiş ve tutuş çalışması yapma.';
    return '';
  }

  // ---- Çalışmalar ---------------------------------------------------------------
  // strength: yalnızca antrenör onayından sonra yapılır
  const DRILLS = {
    closeTarget: { title: 'Yakın hedef, nişansız atış', target: 2, detail: '5 metreden, hedefe nişan almadan 30 ok at. Yalnızca atış sırasını ve bırakışı hisset.' },
    clicker: { title: 'Klikırdan sonra genişleme', target: 2, bow: 'recurve', strength: true, detail: '5 metrede oku tak, klikırdan sonra bırakmadan genişlemeye en çok 10 saniye devam et, sonra yayı indir. 1 dakika dinlen, 8 tekrar yap.' },
    backWall: { title: 'Aynı duvar, aynı basınç', target: 2, bow: 'compound', detail: '10 metreden 24 ok at. Her okta peep, yüz ve duvar basıncını aynı sırayla kontrol et, sonra tetiğe geç.' },
    bowHand: { title: 'Gevşek yay eli', target: 2, detail: '10 metreden 24 ok at, yay sapanı takılı olsun. Bırakıştan sonra parmakların gevşek kaldığını ve yayı yakalamadığını kontrol et.' },
    release: { title: 'Temiz bırakış', target: 2, bow: 'recurve', detail: '5 metreden 30 ok at. Bırakıştan sonra çekiş elinin çene boyunca geriye gittiğini kontrol et; mümkünse videoya çektir.' },
    trigger: { title: 'Tetiğe vurmadan bırakış', target: 2, bow: 'compound', detail: '5 metreden, gözün hedefte ama nişana takılmadan 24 ok at. Tetik, sırt gerginliğiyle kendiliğinden düşsün.' },
    groupFirst: { title: 'Kısa mesafede grup', target: 3, detail: 'Mesafeyi yarıya indir, 10 seri at. Puana değil, okların birbirine yakınlığına bak. Hedefte işaretle ve değerlendir.' },
    pyramid: { title: 'Piramit seri', target: 1, detail: 'Sırayla 6, 9, 12, 9 ve 6 ok at. Uzun serilerde de aynı atış sırasını koru.' },
    bowRaise: { title: 'Yay kaldırma', target: 2, strength: true, detail: 'Oksuz ve kirişe dokunmadan yayı atış yüksekliğine kaldır, en çok 30 saniye tut. 1-2 dakika dinlen, 3 tekrar yap.' },
    rhythm: { title: '7:14 ritmi', target: 1, detail: 'Oku yaklaşık 7 saniyede at, 14 saniye bekle, yeniden kaldır. 15 ok at. Finaldeki sıralı atışa hazırlar.' },
    offCenter: { title: 'Merkez dışına nişan', target: 1, detail: 'Bir seri boyunca hedefte seçtiğin başka bir noktaya nişan al ve grubu orada topla. Rüzgârda nişan kaydırmaya hazırlar.' },
    deck: { title: 'Kart destesine karşı maç', target: 1, detail: 'Desteden her set 3 kart aç, puanların rakibin olsun. As ve resimli kart 10 sayılır. 5 set oyna.' },
    simulation: { title: 'Tam müsabaka provası', target: 1, detail: 'Resmî seri sayısını, resmî süreyle ve yarışma ekipmanınla baştan sona at.' },
    lightWeek: { title: 'Hafif gün', target: 2, detail: 'Alıştığın ok sayısının yarısını at. Yalnızca temiz atış yap, güç çalışması ekleme.' },
  };

  const FOR_FINDING = {
    vertical: { recurve: 'clicker', compound: 'backWall' },
    horizontal: { recurve: 'release', compound: 'trigger' },
    fatigue: { recurve: 'pyramid', compound: 'pyramid' },
    'score-fade': { recurve: 'pyramid', compound: 'pyramid' },
    drop: { recurve: 'bowRaise', compound: 'bowRaise' },
  };
  const FINDING_NAME = { vertical: 'Grup dikey uzuyor', horizontal: 'Grup yatay uzuyor', fatigue: 'Son serilerde grup açılıyor', 'score-fade': 'Puan sona doğru düşüyor', drop: 'Grup sona doğru iniyor' };

  /**
   * Değerlendirme, yük ve müsabakaya göre bir haftalık taslak.
   * @param {{ type: string, review: object|null, steps?: object[], load: object, event: object|null, light: boolean }} input
   * @returns {{ drill: string, title: string, detail: string, target: number, why: string }[]}
   */
  function draftPlan({ type, review, steps = [], load, event, light }) {
    const picked = new Map();
    const add = (id, why) => {
      const drill = DRILLS[id];
      if (picked.has(id) || (drill.bow && drill.bow !== type)) return;
      if (light && drill.strength) return;
      picked.set(id, { drill: id, title: drill.title, detail: drill.detail, target: drill.target, why });
    };
    const days = event ? event.daysLeft : null;
    const easy = light || load.kind === 'spike';
    if (easy) add('lightWeek', 'Bu hafta yükü düşük tut.');
    if (review?.action.kind === 'repeat-first') add('groupFirst', 'Oklar geniş alana dağılıyor.');
    for (const f of review?.findings || []) if (FOR_FINDING[f.kind]) add(FOR_FINDING[f.kind][type], FINDING_NAME[f.kind]);
    if (review?.findings.some((f) => f.kind === 'horizontal')) add('bowHand', FINDING_NAME.horizontal);
    // Birden çok oturumdan çıkan öncelikler; son hafta ve hafif haftada tam prova verilmez
    for (const s of steps) if (s.drill && !(s.drill === 'simulation' && (easy || (days !== null && days <= 7)))) add(s.drill, `Gelişim analizi: ${s.title}.`);
    if (days !== null && days >= 0 && days <= 28) {
      if (days > 7 && !easy) add('simulation', `Müsabakaya ${days} gün var.`);
      add('rhythm', `Müsabakaya ${days} gün var.`);
    }
    add('closeTarget', 'Temel tekniği korumak için.');
    if (picked.size < 4) add('offCenter', 'Nişan kontrolünü geliştirmek için.');
    if (picked.size < 4 && !easy) add('deck', 'Maç baskısına alışmak için.');
    return [...picked.values()].slice(0, 5);
  }

  const planExpired = (plan, now) => !plan || now - Date.parse(plan.startedAt) >= PLAN_DAYS * DAY_MS;

  // ---- Müsabaka hazırlığı ----------------------------------------------------------
  // Tek yanlı %90 t değerleri (serbestlik derecesi 2'den başlar): aralık yaklaşık %80 kapsar
  const T90 = [1.886, 1.638, 1.533, 1.476, 1.44, 1.415, 1.397, 1.383, 1.372];
  const MIN_SESSION_ARROWS = 30;

  /** Son 60 günün oturumlarından tam tur puanı aralığı */
  function forecast(sessions, discipline, now) {
    const used = sessions
      .filter((s) => s.disciplineId === discipline.id && s.arrowsShot >= MIN_SESSION_ARROWS && now - Date.parse(s.updatedAt) <= 60 * DAY_MS)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, 12);
    if (used.length < 3) return { sessions: used.length, needed: 3, minArrows: MIN_SESSION_ARROWS };
    const scores = used.map((s) => (s.totalScore / s.arrowsShot) * discipline.maxArrows);
    const mean = sum(scores) / scores.length;
    const n = scores.length;
    const sd = Math.sqrt(sum(scores.map((v) => (v - mean) ** 2)) / (n - 1));
    const half = (T90[n - 3] || 1.372) * sd * Math.sqrt(1 + 1 / n);
    const clamp = (v) => Math.round(Math.max(0, Math.min(discipline.maxScore, v)));
    return { sessions: n, low: clamp(mean - half), high: clamp(mean + half), middle: clamp(mean) };
  }

  const daysUntil = (day, now) => dayNumber(day) - dayNumber(dayOf(now));

  function rehearsals(sessions, discipline, now) {
    return sessions.filter((s) => s.disciplineId === discipline.id && s.arrowsShot >= discipline.maxArrows && now - Date.parse(s.updatedAt) <= 30 * DAY_MS).length;
  }

  function eventPhase(daysLeft) {
    if (daysLeft < 0) return { title: 'Müsabaka geçti', tips: ['Sonucunu değerlendir, bir iki gün dinlen ve yeni tarihi gir.'] };
    if (daysLeft === 0) return { title: 'Müsabaka günü', tips: ['Ekipmanda hiçbir şeyi değiştirme.', 'Yay Kartım\'daki nişangâh değerini kontrol et, deneme oklarıyla doğrula.', 'Yalnızca atış sırana odaklan, puanı seri bitince düşün.'] };
    if (daysLeft <= 7) return { title: 'Son hafta: hafiflet', tips: ['Ok sayısını kademeli azalt, kaliteyi koru.', 'Yeni ayar, yeni ok veya yeni teknik deneme.', 'Yedek kiriş, ok, parmaklık veya tetiğini hazırla. Yedek kirişi önceden atarak dene.'] };
    if (daysLeft <= 14) return { title: 'Prova haftası', tips: ['En az bir tam turu resmî süreyle at.', 'Büyük ayar değişikliklerini bu hafta bitir, sonra dokunma.', 'Yarışma saatinde ve yarışma kıyafetinle çalış.'] };
    if (daysLeft <= 28) return { title: 'Müsabakaya özel çalışma', tips: ['Yarışma mesafesinde çalış, haftada bir tam tur at.', 'Yay ayarını bitir ve değerleri Yay Kartım\'a yaz.', 'Sıralı atış ve eleme maçı çalış.'] };
    return { title: 'Hazırlık dönemi', tips: ['Teknik ve ok sayısını kademeli geliştir.', 'Ayar testlerini şimdi yap; yarışmaya yakın bırakma.'] };
  }

  return { DRILLS, SHOULDER, dayOf, daysUntil, dailyArrows, loadStatus, shoulderAdvice, draftPlan, planExpired, forecast, rehearsals, eventPhase };
});
