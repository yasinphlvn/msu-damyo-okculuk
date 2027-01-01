/* ==========================================================================
   Malzeme bakımı ekranı: Yay ve Atış içindeki Bakım sekmesi, atış öncesi
   hatırlatma ve antrenör ekranındaki özet. Kurallar gear-rules.js içindedir.
   ========================================================================== */

(function () {
  'use strict';

  const G = window.GearRules;
  const R = window.TrainingRules;
  const { escapeHtml } = window.UI;
  const STATES = { due: 'Zamanı geldi', soon: 'Yaklaşıyor', ok: 'Tamam', unknown: 'Tarihi yok', today: 'Bugün bekliyor' };
  const DONE = { string: 'Bugün değiştirdim', wax: 'Bugün mumladım', service: 'Bugün yapıldı' };
  const DATE_LABEL = { string: 'Son değişim tarihi', wax: 'Son mumlama tarihi', service: 'Son servis tarihi' };
  const RULE = {
    recurve: {
      string: 'Hoyt, klasik yay kirişini yıpranma görülünce veya en geç 2 yılda değiştirmeyi önerir. Ok sayısı için bir sınır yazmaz; çok atıyorsan kiriş daha erken yıpranır.',
      wax: 'Hoyt, yoğun kullanımda iki haftada bir ince kat kiriş mumu önerir.',
    },
    compound: {
      string: 'Hoyt, makaralı yayda kiriş ve kabloları 2.000 atışta veya 2 yılda değiştirmeyi önerir, hangisi önce dolarsa. Değişim yay presi ister, uzmana bırak.',
      wax: 'Hoyt, yoğun kullanımda iki haftada bir ince kat kiriş mumu önerir.',
      service: 'Hoyt, makaralı yayı yılda en az bir kez yetkili servise götürmeyi önerir.',
    },
  };
  const CHECKS = {
    recurve: [
      'Kiriş: tel atması, kopuk sargı veya gevşek gez noktası var mı?',
      'Kollar ve gövde: çatlak, soyulma veya gevşek vida var mı?',
      'Oklar: her oku parmaklarının arasında çevir; çentik, çatlak ve ezik ara.',
      'Karbon ok: iki ucundan tutup kendinden uzağa doğru hafifçe esnet, çıtırtı dinle. Biraz çevirip 4-6 kez tekrarla.',
      'Gezler: çatlak veya gevşek gezi değiştir.',
    ],
    compound: [
      'Kiriş ve kablolar: tel atması veya kopuk sargı var mı?',
      'Kollar, makaralar ve gövde: çatlak, soyulma veya gevşek vida var mı?',
      'Oklar: her oku parmaklarının arasında çevir; çentik, çatlak ve ezik ara.',
      'Karbon ok: iki ucundan tutup kendinden uzağa doğru hafifçe esnet, çıtırtı dinle. Biraz çevirip 4-6 kez tekrarla.',
      'Gezler: çatlak veya gevşek gezi değiştir.',
    ],
  };

  const dayText = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });

  /** Son bakımdan beri geçen ok ve kalan süre */
  function progressText(type, item) {
    if (item.state === 'unknown') return 'Hatırlatma için son tarihi yaz.';
    if (item.id === 'wax') return `${dayText(item.day)} tarihinden beri ${item.arrows} ok attın.`;
    const limit = G.ITEMS[type][item.id];
    const arrows = limit.arrows ? `${item.arrows} / ${limit.arrows} ok.` : `${item.arrows} ok attın.`;
    const left = item.daysLeft > 0 ? `Süre dolmasına ${item.daysLeft} gün var.` : 'Süre doldu.';
    // Ayrı parçalar ayrı çevrilir
    return item.id === 'service' ? left : `<span>${arrows}</span> <span>${left}</span>`;
  }

  function checkHtml(type, item) {
    const done = item.state === 'ok';
    return `
      <section class="lab-action is-${done ? 'keep' : 'sight'}">
        <h3>${done ? 'Bugünkü kontrol tamam' : 'Atıştan önce kontrol et'}</h3>
        <ul class="phase-tips">${CHECKS[type].map((c) => `<li>${c}</li>`).join('')}</ul>
        <p class="lab-why">Hasarlı oku veya yıpranmış kirişi hiç kullanma. Yaydan şüphelenirsen atma, antrenörüne göster.</p>
        ${done ? '' : '<button type="button" class="btn-primary" data-care="check">Kontrol ettim</button>'}
      </section>`;
  }

  function itemHtml(type, item) {
    const today = R.dayOf(Date.now());
    return `
      <li class="care-item is-${item.state}">
        <div class="care-head"><strong>${item.title}</strong><b>${STATES[item.state]}</b></div>
        <p>${progressText(type, item)}</p>
        <small>${RULE[type][item.id]}</small>
        <form class="care-form" data-care-item="${item.id}">
          <label>${DATE_LABEL[item.id]}<input class="input-field" type="date" name="date" max="${today}" value="${item.day || ''}"></label>
          <button type="submit" class="btn-secondary">Tarihi kaydet</button>
          <button type="button" class="btn-secondary" data-care="${item.id}">${DONE[item.id]}</button>
        </form>
      </li>`;
  }

  /** @param {{ type: string, care: object, sessions: object[], diary: object }} input */
  function paneHtml(input) {
    const [check, ...items] = G.assess({ ...input, now: Date.now() });
    return `
      ${checkHtml(input.type, check)}
      <ul class="lab-findings">${items.map((i) => itemHtml(input.type, i)).join('')}</ul>
      <p class="profile-hint">Süreler Hoyt kılavuzlarından, ok kontrolü Easton'ın uyarılarından alındı. Kendi yayının kılavuzu başka bir süre yazıyorsa ona uy.</p>
      <p class="profile-hint">Kayıtlı oturumların, Baskı Antrenmanı ve Yüküm ekranına eklediğin oklar sayılır. Düello ve eleme maçı oklarını Yüküm ekranından ekle.</p>`;
  }

  /** Atış hazırlığı ekranındaki tek satırlık hatırlatma; iş yoksa boş döner. */
  function reminder(input) {
    const items = G.assess({ ...input, now: Date.now() });
    const due = items.find((i) => i.state === 'due');
    if (due) return { title: G.dueText(input.type, due.id), body: 'Bakım ekranını aç.', due: true };
    if (items[0].state === 'today') return { title: 'Atıştan önce kontrol et', body: 'Kiriş, kollar ve oklar sağlam mı?', due: false };
    return null;
  }

  function coachHtml({ care, sessions, diary }) {
    const rows = Object.keys(G.ITEMS)
      .filter((type) => care[type])
      .flatMap((type) => {
        const [check, ...items] = G.assess({ type, care: care[type], sessions, diary, now: Date.now() });
        const name = type === 'compound' ? 'Makaralı' : 'Klasik';
        return [
          `<li><strong>${name}</strong><p>${check.day ? `Son kontrol: ${dayText(check.day)}` : 'Atış öncesi kontrol hiç işaretlenmedi.'}</p></li>`,
          ...items.map((i) => `<li class="care-item is-${i.state}"><div class="care-head"><strong>${i.title}</strong><b>${STATES[i.state]}</b></div><p>${i.day ? `Son tarih: ${dayText(i.day)}, o günden beri ${i.arrows} ok.` : 'Sporcu tarih yazmadı.'}</p></li>`),
        ];
      });
    return rows.length ? `<ul class="lab-findings">${rows.join('')}</ul>` : '<p class="lab-lead">Sporcu henüz bakım kaydı girmedi.</p>';
  }

  window.GearCare = { paneHtml, reminder, coachHtml };
})();
