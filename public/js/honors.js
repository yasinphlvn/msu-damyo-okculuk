/* ==========================================================================
   Altın Kemer ve Haftanın Okçusu: klasik ve makaralı yay ayrı gösterilir.
   Sporcu ekranı, antrenör paneli ve projeksiyon bu dosyayı ortak kullanır.
   Kuralları ve hesabı sunucu yürütür (lib/honors.js).
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, avatarHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const SEEN_KEY = 'honors_seen';
  const BOWS = { R: 'Klasik Yay', C: 'Makaralı Yay' };
  const KINDS = {
    bestEnd: {
      title: 'En iyi seri',
      value: (r) => r.total,
      detail: (r) => `${r.arrows} okta ${r.total} puan${r.xs ? `, ${r.xs} X` : ''}`,
      category: true,
    },
    improved: {
      title: 'En çok gelişen',
      value: (r) => `+${r.gain.toFixed(2)}`,
      detail: (r) => `Ok ortalaması ${r.before.toFixed(2)} → ${r.average.toFixed(2)}`,
      category: true,
    },
    duels: {
      title: 'En çok düello kazanan',
      value: (r) => r.wins,
      detail: (r) => `${r.wins} galibiyet, ${r.losses} mağlubiyet`,
    },
  };

  const S = { opts: null, data: null, bow: 'R', returnFocus: null };

  const disciplineName = (id) => S.opts.getDisciplines()[id]?.shortName || '';
  const detailOf = (kind, r) => [KINDS[kind].detail(r), KINDS[kind].category ? disciplineName(r.disciplineId) : ''].filter(Boolean);
  const hasWinners = (week, bow) => Boolean(week) && Object.keys(KINDS).some((kind) => week[bow][kind].length);
  const isOpen = () => Boolean($('honors-view')) && !$('honors-view').classList.contains('hidden');

  const shortDate = (ms) => new Date(ms).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'Europe/Istanbul' });
  const weekLabel = (week) => `${shortDate(week.start)} - ${shortDate(week.closesAt)}`;

  function heldFor(from, to = Date.now()) {
    const days = Math.floor((new Date(to) - new Date(from)) / DAY_MS);
    return days > 0 ? `${days} gün` : '1 günden az';
  }

  // ==========================================================================
  // KEMER
  // ==========================================================================
  const beltSvg = (bow) => `
    <svg class="belt-art bow-${bow}" viewBox="0 0 320 112" aria-hidden="true">
      <path class="belt-strap" d="M4 40Q80 26 160 26T316 40V76Q240 90 160 90T4 76Z"/>
      <path class="belt-stitch" d="M8 46Q82 32 160 32T312 46M8 70Q82 84 160 84T312 70"/>
      <path class="belt-gold" d="M44 38 82 30V86L44 78ZM276 38 238 30V86L276 78Z"/>
      <path class="belt-dark" d="M52 44 74 39V77L52 72ZM268 44 246 39V77L268 72Z"/>
      <path class="belt-gold" d="M160 2 188 12 216 14 222 44 216 78 190 96 160 110 130 96 104 78 98 44 104 14 132 12Z"/>
      <circle class="belt-dark" cx="160" cy="55" r="38"/>
      <circle cx="160" cy="55" r="32" fill="#2563eb"/><circle cx="160" cy="55" r="24" fill="#dc2626"/><circle cx="160" cy="55" r="15" fill="#facc15"/><circle cx="160" cy="55" r="4" fill="#0f172a"/>
    </svg>`;

  function beltHtml(bow, { canVacate = false } = {}) {
    const { holder, past } = S.data.belts[bow];
    const history = past.map((h) => `<li><span translate="no">${escapeHtml(h.name)}</span> <small>${heldFor(h.wonAt, h.lostAt)}</small></li>`).join('');
    return `
      <section class="belt-card bow-${bow}">
        ${beltSvg(bow)}
        <p class="belt-kicker">Altın Kemer</p>
        ${
          holder
            ? `<div class="belt-holder"><span class="belt-avatar" aria-hidden="true">${avatarHtml(holder.name, holder.photo)}</span><h3 translate="no">${escapeHtml(holder.name)}</h3></div>
               <dl class="belt-stats"><div><dd>${heldFor(holder.wonAt)}</dd><dt>elinde</dt></div><div><dd>${holder.defences}</dd><dt>savunma</dt></div></dl>`
            : '<h3>Kemer sahibini bekliyor</h3><p>İki kayıtlı sporcunun oynadığı ilk düelloyu kazanan alır.</p>'
        }
        ${history ? `<div class="belt-past"><b>Önceki sahipleri</b><ul>${history}</ul></div>` : ''}
        ${canVacate && holder ? `<button type="button" class="btn-secondary" data-honors="vacate" data-bow="${bow}">Kemeri Boşa Çıkar</button>` : ''}
      </section>`;
  }

  // ==========================================================================
  // HAFTANIN OKÇUSU
  // ==========================================================================
  const winnerHtml = (kind, r) => `
    <li class="week-winner">
      <span class="week-avatar" aria-hidden="true">${avatarHtml(r.name, r.photo)}</span>
      <span class="week-main"><small>${KINDS[kind].title}</small><strong translate="no">${escapeHtml(r.name)}</strong><span class="week-detail">${detailOf(kind, r).map((d) => `<span>${escapeHtml(d)}</span>`).join('')}</span></span>
      <b class="week-value">${KINDS[kind].value(r)}</b>
    </li>`;

  function closedWeekHtml(bow, { canShare = true } = {}) {
    const week = S.data.awards;
    if (!hasWinners(week, bow)) return '<h3>Haftanın Okçuları</h3><div class="empty-state">Geçen hafta bu yayda sonuç çıkmadı. Yeni sonuçlar pazar 20.00\'de açıklanır.</div>';
    const winners = Object.keys(KINDS).filter((kind) => week[bow][kind].length);
    return `
      <h3>Haftanın Okçuları</h3>
      <p class="week-dates">${weekLabel(week)}</p>
      <ul class="week-winners">${winners.map((kind) => winnerHtml(kind, week[bow][kind][0])).join('')}</ul>
      ${canShare ? `<button type="button" class="btn-primary" data-honors="share" data-bow="${bow}">${icon('share')} Kartı Paylaş</button>` : ''}`;
  }

  function liveWeekHtml(bow) {
    const week = S.data.week[bow];
    const table = (kind) => `
      <div class="week-live">
        <h4>${KINDS[kind].title}</h4>
        ${
          week[kind].length
            ? `<ol class="rows">${week[kind]
                .map(
                  (r, i) => `
              <li class="row"><span class="row-rank">${i + 1}</span>
                <span class="row-main"><strong translate="no">${escapeHtml(r.name)}</strong><small>${detailOf(kind, r).map((d) => `<span>${escapeHtml(d)}</span>`).join('')}</small></span>
                <span class="row-score">${KINDS[kind].value(r)}</span></li>`
                )
                .join('')}</ol>`
            : '<div class="empty-state">Bu hafta henüz kimse yok.</div>'
        }
      </div>`;
    return `<h3>Bu Hafta</h3><p class="week-dates">Pazar 20.00'de kapanır, birinciler açıklanır.</p>${Object.keys(KINDS).map(table).join('')}`;
  }

  const RULES = `
    <details class="honors-rules"><summary>Nasıl kazanılır?</summary><ul>
      <li>Klasik ve makaralı yay ayrı yarışır. Her yayın kendi kemeri ve kendi birincileri vardır.</li>
      <li>Kemeri almak için sahibini düelloda yenmen gerekir. Kemer sahibi düellodan çekilirse kemeri kaybeder.</li>
      <li>En iyi seride ok başına puana bakılır. Eşitlikte uzun seri, sonra X sayısı öne geçer.</li>
      <li>Gelişim, bu haftaki ok ortalamanın önceki dört haftayla farkıdır. İki dönemde de aynı kategoride en az 30 ok gerekir.</li>
      <li>Aynı rakibe karşı haftada en çok 3 galibiyet sayılır. Çekilmeyle biten düello sayılmaz.</li>
      <li>Yalnızca kayıtlı sporcular yarışır. Süren cezası olan sporcu listeye giremez.</li>
    </ul></details>`;

  // ==========================================================================
  // EKRANLAR
  // ==========================================================================
  /** Sıralama sekmesindeki iki kısa kutu */
  function renderStrip(bow) {
    if (!S.data) return;
    const { holder } = S.data.belts[bow];
    const best = S.data.awards?.[bow].bestEnd[0];
    const tile = (cls, ico, title, main) => `
      <button type="button" class="honor-tile ${cls}" data-honors="open" data-bow="${bow}">${ico}<span><small>${title}</small>${main}</span></button>`;
    const name = (n) => `<strong translate="no">${escapeHtml(n)}</strong>`;
    $('lb-honors').innerHTML =
      tile('is-belt', icon('belt'), 'Altın Kemer', holder ? name(holder.name) : '<strong>Sahibini bekliyor</strong>') +
      tile('is-week', icon('trophy'), 'Haftanın okçusu', best ? name(best.name) : '<strong>Pazar 20.00\'de</strong>');
  }

  function renderMenu() {
    const button = $('menu-honors');
    if (!button || !S.data) return;
    const isNew = Object.keys(BOWS).some((bow) => hasWinners(S.data.awards, bow)) && readSeen() !== String(S.data.awards.start);
    button.innerHTML = `${icon('belt')}<span><strong>Altın Kemer ve Haftanın Okçusu</strong></span>${isNew ? '<b>Yeni</b>' : icon('next')}`;
    button.classList.remove('hidden');
  }

  function readSeen() {
    try {
      return localStorage.getItem(window.Club.key(SEEN_KEY));
    } catch {
      return null;
    }
  }

  function markSeen() {
    try {
      if (S.data.awards) localStorage.setItem(window.Club.key(SEEN_KEY), String(S.data.awards.start));
    } catch {
      // gizli sekmede depolama kapalı olabilir
    }
    renderMenu();
  }

  function renderView() {
    const isRulesOpen = Boolean($('honors-body').querySelector('.honors-rules[open]'));
    $('honors-body').innerHTML = `
      <div class="mode-switch-bar">${Object.entries(BOWS)
        .map(([bow, name]) => `<button type="button" class="mode-switch-btn ${bow === S.bow ? 'active' : ''}" aria-pressed="${bow === S.bow}" data-honors="bow" data-bow="${bow}">${name}</button>`)
        .join('')}</div>
      ${beltHtml(S.bow)}${closedWeekHtml(S.bow)}${liveWeekHtml(S.bow)}${RULES}`;
    $('honors-body').querySelector('.honors-rules').open = isRulesOpen;
  }

  function open(bow) {
    if (!S.data) return;
    S.bow = BOWS[bow] ? bow : S.bow;
    S.returnFocus = document.activeElement;
    renderView();
    $('honors-view').classList.remove('hidden');
    $('honors-view').scrollTop = 0;
    $('honors-close').focus({ preventScroll: true });
    markSeen();
  }

  function close() {
    $('honors-view').classList.add('hidden');
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  /** Antrenör paneli (yan yana iki yay) ve projeksiyon */
  function boardHtml({ admin = false } = {}) {
    if (!S.data) return '';
    return `<div class="honors-board">${Object.entries(BOWS)
      .map(([bow, name]) => `<section><h2>${name}</h2>${beltHtml(bow, { canVacate: admin })}${closedWeekHtml(bow, { canShare: admin })}${admin ? liveWeekHtml(bow) : ''}</section>`)
      .join('')}</div>${admin ? RULES : ''}`;
  }

  // ==========================================================================
  // PAYLAŞIM KARTI
  // ==========================================================================
  async function drawPoster(bow) {
    const week = S.data.awards;
    const { g, text, finish } = await window.Poster.create({ shadeFrom: 0, shadeTo: 520 });
    text('HAFTANIN OKÇULARI', 64, 330, 'italic 800', 128, '#fff', { max: 952 });
    text(BOWS[bow], 66, 398, '700', 58, '#ffc928');
    text(weekLabel(week), 1016, 398, '600', 42, '#c4d0e4', { align: 'right' });
    const winners = Object.keys(KINDS).filter((kind) => week[bow][kind].length);
    for (const [i, kind] of winners.entries()) {
      const r = week[bow][kind][0];
      const y = 450 + i * 272;
      g.fillStyle = 'rgba(30,47,77,0.92)';
      g.fillRect(64, y, 952, 248);
      g.fillStyle = '#ffc928';
      g.fillRect(64, y, 10, 248);
      const photo = r.photo && (await window.Poster.loadImage(window.Club.api(r.photo)).catch(() => null));
      if (photo) g.drawImage(photo, 98, y + 39, 170, 170);
      else {
        g.fillRect(98, y + 39, 170, 170);
        text(window.UI.initials(r.name), 183, y + 158, 'italic 800', 96, '#0b0f18', { align: 'center' });
      }
      const width = text(String(KINDS[kind].value(r)), 986, y + 160, 'italic 800', 130, '#ffc928', { align: 'right' });
      const max = 986 - width - 30 - 300;
      text(KINDS[kind].title, 300, y + 58, '700', 40, '#ffdf7a', { max });
      text(r.name.toLocaleUpperCase('tr-TR'), 300, y + 144, 'italic 800', 78, '#fff', { max });
      text(detailOf(kind, r).join(', '), 300, y + 206, '600', 38, '#c4d0e4', { max: 686 });
    }
    return finish();
  }

  // ==========================================================================
  // OLAYLAR
  // ==========================================================================
  function receive(data) {
    const isFresh = S.data && data.awards && data.awards.start !== S.data.awards?.start && Object.keys(BOWS).some((bow) => hasWinners(data.awards, bow));
    S.data = data;
    renderMenu();
    if (isOpen()) renderView();
    S.opts.onChange();
    if (isFresh) S.opts.showToast('🏆 Haftanın okçuları açıklandı!', 'success');
  }

  const ACTIONS = {
    open: (btn) => open(btn.dataset.bow || S.opts.getBow()),
    close,
    bow: (btn) => {
      S.bow = btn.dataset.bow;
      renderView();
      $('honors-body').querySelector(`[data-honors="bow"][data-bow="${S.bow}"]`).focus({ preventScroll: true });
    },
    share: (btn) => window.Poster.share(btn, () => drawPoster(btn.dataset.bow), 'okzar-haftanin-okculari.jpg', S.opts.showToast),
    vacate: (btn) => S.opts.vacate(btn.dataset.bow, BOWS[btn.dataset.bow]),
  };

  /**
   * @param {object} opts
   * @param {() => Record<string, object>} opts.getDisciplines
   * @param {() => void} opts.onChange          yeni veri gelince çağrılır
   * @param {() => string} [opts.getBow]        sporcunun yayı (R veya C)
   * @param {(bow: string, name: string) => void} [opts.vacate]  yalnızca panelde
   */
  function init(opts) {
    S.opts = opts;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-honors]');
      if (!btn) return;
      window.ArcherySound.playClick();
      ACTIONS[btn.dataset.honors](btn);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close();
    });
  }

  window.Honors = {
    init,
    listen: (socket) => socket.on('honors:update', receive),
    renderStrip,
    boardHtml,
    beltArt: beltSvg,
    beltHtml: (bow) => (S.data ? beltHtml(bow) : ''),
    /** Kemer sahibinin adının yanındaki simge */
    badge: (r) => (r.belt ? `<span class="belt-badge" role="img" aria-label="Altın Kemer sahibi" title="Altın Kemer sahibi">${icon('belt')}</span>` : ''),
  };
})();
