/* ==========================================================================
   Ortak arayüz parçaları: ikonlar, sayaçlar, ekran geçişi, oyuncu kartı
   ========================================================================== */

(function () {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const escapeHtml = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const icon = (name) => `<svg class="ico" aria-hidden="true"><use href="/img/icons.svg#${name}"/></svg>`;

  /** Ad ve soyadın ilk harfleri */
  function initials(name) {
    const words = String(name || '').split(' ').filter(Boolean);
    return [words[0], words.length > 1 ? words[words.length - 1] : '']
      .map((w) => (w || '').slice(0, 1))
      .join('')
      .toLocaleUpperCase('tr-TR');
  }

  /** Fotoğraf varsa fotoğraf, yoksa baş harfler */
  const avatarHtml = (name, photo) => (photo ? `<img class="avatar-img" src="${escapeHtml(window.Club.api(photo))}" alt="">` : escapeHtml(initials(name)));

  /** Sıralama satırında adın önündeki küçük fotoğraf */
  const rowPhotoHtml = (r) => (r.photo ? `<span class="row-photo">${avatarHtml(r.name, r.photo)}</span>` : '');

  /** Sayıyı eski değerinden yenisine sayarak getirir. */
  function countTo(el, value) {
    const from = Number(el.dataset.value ?? value);
    el.dataset.value = value;
    cancelAnimationFrame(el.countFrame);
    if (from === value || reducedMotion.matches || document.hidden) {
      el.textContent = value;
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / 650);
      el.textContent = Math.round(from + (value - from) * (1 - (1 - t) ** 3));
      if (t < 1) el.countFrame = requestAnimationFrame(step);
    };
    el.countFrame = requestAnimationFrame(step);
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  /** Ekranı kaplayan geçiş; içerik ekran kapalıyken değişir. */
  function wipe(change, title = '', sub = '') {
    const el = document.getElementById('stinger');
    if (reducedMotion.matches || document.hidden) {
      change();
      return;
    }
    el.querySelector('b').innerHTML = title
      ? `<strong>${escapeHtml(title)}</strong><small>${escapeHtml(sub)}</small>`
      : '<img src="/img/okzar-logo.svg" alt="" width="548" height="108">';
    el.classList.toggle('titled', Boolean(title));
    el.classList.remove('run');
    void el.offsetWidth;
    el.classList.add('run');
    window.ArcherySound.playWhoosh();
    setTimeout(change, 380);
    setTimeout(() => el.classList.remove('run'), title ? 1900 : 1000);
  }

  /** Listeyi yeniden çizer; yeri değişen satırlar yeni yerlerine kayar. */
  function renderRows(list, html) {
    const tops = new Map([...list.children].map((row) => [row.dataset.id, row.getBoundingClientRect().top]));
    list.innerHTML = html;
    if (reducedMotion.matches) return;
    for (const row of list.children) {
      const before = tops.get(row.dataset.id);
      const moved = before === undefined ? 0 : before - row.getBoundingClientRect().top;
      if (Math.abs(moved) < 2) continue;
      row.classList.toggle('row-up', moved > 0);
      row.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' });
    }
  }

  const TIERS = [
    [9.5, 'elite', 'Elit'],
    [9, 'gold', 'Altın'],
    [8, 'silver', 'Gümüş'],
    [0, 'bronze', 'Bronz'],
  ];

  /** @param {{ name: string, photo?: string, sub: string, arrows: number, average: number, stats: [string, string|number][] }} p */
  function playerCardHtml({ name, photo, sub, arrows, average, stats }) {
    const [, tier, tierName] = arrows ? TIERS.find(([min]) => average >= min) : [0, 'rookie', 'Yeni'];
    return `
      <article class="player-card tier-${tier}">
        <div class="pc-rating"><strong>${arrows ? Math.round(average * 10) : '—'}</strong><small>${tierName}</small></div>
        <div class="pc-portrait${photo ? ' has-photo' : ''}" aria-hidden="true">${avatarHtml(name, photo)}</div>
        <h3>${escapeHtml(name)}</h3>
        <p>${escapeHtml(sub)}</p>
        <dl>${stats.map(([label, value]) => `<div><dd>${value}</dd><dt>${label}</dt></div>`).join('')}</dl>
      </article>
      <p class="pc-note">Kart puanı ok ortalamasının 10 katıdır. 80 gümüş, 90 altın, 95 elit.</p>`;
  }

  window.UI = { escapeHtml, icon, initials, avatarHtml, rowPhotoHtml, countTo, wipe, renderRows, playerCardHtml };
})();
