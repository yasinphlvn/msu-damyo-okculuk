/* ==========================================================================
   Malzeme bakımı kuralları: kiriş, mum, yay servisi ve atış öncesi kontrol.
   Sunucu, tarayıcı ve testler aynı dosyayı kullanır.

   Kaynaklar (sınırı kaynakta olmayan işe süre yazılmaz):
   - Hoyt 2015 Compound Manual: kiriş ve kablolar 2.000 atış veya 2 yıl, hangisi önce
     dolarsa; yılda en az bir kez yetkili serviste bakım ve kontrol.
   - Hoyt 2015 Target Recurve Manual: kiriş yıpranınca veya en geç 2 yılda; ok sayısı
     sınırı yazmaz. Yay, kiriş ve oklar her atıştan önce kontrol edilir.
   - hoyt.com/support/faq: yoğun kullanımda iki haftada bir ince kat kiriş mumu.
   - eastonarchery.com/warning-use: her atıştan önce ok kontrolü, karbon okta esnetme ve
     burma; hasarlı ok atılmaz.
   "Yaklaşıyor" uyarısının payı (son 30 gün, son 200 ok) bizim tercihimizdir.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./training-rules'), require('./tuning'));
  else root.GearRules = factory(root.TrainingRules, root.Tuning);
})(typeof self !== 'undefined' ? self : this, function (Rules, Tuning) {
  'use strict';

  const SOON_DAYS = 30;
  const SOON_ARROWS = 200;
  const WAX_DAYS = 14;

  const ITEMS = {
    recurve: {
      check: { title: 'Atış öncesi kontrol' },
      string: { title: 'Kiriş', days: 730 },
      wax: { title: 'Kiriş mumu' },
    },
    compound: {
      check: { title: 'Atış öncesi kontrol' },
      string: { title: 'Kiriş ve kablolar', days: 730, arrows: 2000 },
      wax: { title: 'Kiriş ve kablo mumu' },
      service: { title: 'Yetkili servis bakımı', days: 365 },
    },
  };

  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const isItem = (type, item) => has(ITEMS, type) && has(ITEMS[type], item);

  /**
   * Bu yayla atılan okların günlere dağılımı. Elle eklenen ve Baskı Antrenmanı okları
   * hangi yayla atıldığı bilinmediği için iki yaya da sayılır; uyarı geç değil erken gelir.
   */
  const arrowDays = (type, sessions, diary) => Rules.dailyArrows(sessions.filter((s) => Tuning.bowTypeOf(s.disciplineId) === type), diary);

  /** @returns {{ id: string, title: string, day: string|null, state: string, arrows: number, daysLeft?: number }[]} */
  function assess({ type, care = {}, sessions, diary, now }) {
    const days = arrowDays(type, sessions, diary);
    const since = (day) => Object.entries(days).reduce((sum, [d, n]) => (d >= day ? sum + n : sum), 0);
    return Object.entries(ITEMS[type]).map(([id, limit]) => {
      const day = care[id] || null;
      const item = { id, title: limit.title, day, state: 'unknown', arrows: 0 };
      if (id === 'check') return { ...item, state: day === Rules.dayOf(now) ? 'ok' : 'today' };
      if (!day) return item;
      item.arrows = since(day);
      const age = -Rules.daysUntil(day, now);
      if (id === 'wax') {
        // Ara verildiyse hatırlatma yeniden atış başlayınca gelir
        const active = since(Rules.dayOf(now - (WAX_DAYS - 1) * 24 * 60 * 60 * 1000)) > 0;
        return { ...item, state: age >= WAX_DAYS && active ? 'due' : 'ok' };
      }
      item.daysLeft = limit.days - age;
      const arrowsLeft = limit.arrows ? limit.arrows - item.arrows : Infinity;
      if (item.daysLeft <= 0 || arrowsLeft <= 0) item.state = 'due';
      else if (item.daysLeft <= SOON_DAYS || arrowsLeft <= SOON_ARROWS) item.state = 'soon';
      else item.state = 'ok';
      return item;
    });
  }

  const DUE = {
    string: { recurve: 'Kirişin değişim zamanı geldi', compound: 'Kiriş ve kabloların değişim zamanı geldi' },
    wax: { recurve: 'Kirişi mumlama zamanı geldi', compound: 'Kiriş ve kabloları mumlama zamanı geldi' },
    service: { compound: 'Yayın yıllık servis zamanı geldi' },
  };
  const dueText = (type, id) => DUE[id][type];

  /** Antrenöre yalnızca güvenliği ilgilendirenler gider, mum sporcunun kendi işidir. */
  function coachFlags({ care = {}, sessions, diary, now }) {
    return Object.keys(ITEMS)
      .filter((type) => care[type])
      .flatMap((type) =>
        assess({ type, care: care[type], sessions, diary, now })
          .filter((i) => i.state === 'due' && i.id !== 'wax')
          .map((i) => dueText(type, i.id))
      );
  }

  return { ITEMS, WAX_DAYS, isItem, assess, dueText, coachFlags };
});
