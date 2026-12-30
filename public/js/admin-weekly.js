/* ==========================================================================
   Antrenör paneli: pazartesi özeti. Hesabı sunucu yapar (lib/weekly-summary.js).
   Yeni haftanın özeti bu cihazda açılana kadar panelin üstünde duyurulur.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, rowPhotoHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEK_MS = 7 * DAY_MS;
  const CHECK_MS = 10 * 60 * 1000;
  const SEEN_KEY = 'weekly_seen';
  const S = { opts: null, data: null, error: '', loading: false, live: false };

  const isVisible = () => !$('adm-pane-weekly').classList.contains('hidden');
  const day = (ms) => new Date(ms).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'Europe/Istanbul' });
  const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
  const category = (a) => S.opts.getDiscipline(a.score.disciplineId)?.shortName || '';

  function groups() {
    const scored = S.data.athletes.filter((a) => a.score);
    return {
      up: scored.filter((a) => a.score.clear && a.score.change > 0).sort((a, b) => b.score.change - a.score.change),
      down: scored.filter((a) => a.score.clear && a.score.change < 0).sort((a, b) => a.score.change - b.score.change),
      load: S.data.athletes.filter((a) => a.overload || a.streak).sort((a, b) => (b.ratio || 0) - (a.ratio || 0)),
    };
  }

  // ---- Bildirim ----------------------------------------------------------------
  function renderNotice() {
    const isNew = Boolean(S.data?.athletes.some((a) => a.arrows)) && localStorage.getItem(window.Club.key(SEEN_KEY)) !== String(S.data.start);
    $('weekly-banner').classList.toggle('hidden', !isNew);
    $('weekly-new').classList.toggle('hidden', !isNew);
    if (!isNew) return;
    const { up, down, load } = groups();
    $('weekly-banner-text').textContent = `Gelişen: ${up.length}, düşen: ${down.length}, yükü yüksek: ${load.length}`;
  }

  function markSeen() {
    if (S.data) localStorage.setItem(window.Club.key(SEEN_KEY), String(S.data.start));
    renderNotice();
  }

  // ---- Sekme ---------------------------------------------------------------------
  const rowHtml = (a, details, value) => `
    <li><button type="button" class="row weekly-row" data-weekly-open="${escapeHtml(a.id)}">
      <span class="row-main"><strong translate="no">${rowPhotoHtml(a)}${escapeHtml(a.name)}</strong><small>${details.map((d) => `<span>${escapeHtml(d)}</span>`).join('')}</small></span>
      <span class="row-score">${value}</span>
    </button></li>`;

  const scoreRow = (a) => rowHtml(a, [`Ok ortalaması ${a.score.before.toFixed(2)} → ${a.score.average.toFixed(2)}`, category(a)], signed(a.score.change));

  function loadRow(a) {
    const details = [];
    if (a.overload) details.push(`Haftalık alışkanlığı ${a.usual} ok, artış %${Math.round((a.ratio - 1) * 100)}`);
    if (a.streak) details.push(`${a.streak} gündür dinlenmeden atıyor`);
    return rowHtml(a, details, `${a.arrows} <small>ok</small>`);
  }

  const section = (kind, title, rows, empty) => `
    <section class="weekly-group is-${kind}">
      <h3>${title} <b>${rows.length}</b></h3>
      ${rows.length ? `<ul class="rows">${rows.join('')}</ul>` : `<p class="weekly-none">${empty}</p>`}
    </section>`;

  function tableHtml(athletes) {
    const cell = (a) => {
      if (!a.arrows) return 'O hafta atmadı';
      return a.score ? `${signed(a.score.change)} <small>${escapeHtml(category(a))}</small>` : 'Kayıt az';
    };
    return `
      <h3>Bütün sporcular</h3>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>Sporcu</th><th>Ortalama farkı</th><th>Attığı ok</th><th>Alıştığı ok</th></tr></thead>
        <tbody>${athletes
          .map((a) => `<tr><td translate="no"><strong>${escapeHtml(a.name)}</strong></td><td>${cell(a)}</td><td class="mono">${a.arrows}</td><td class="mono">${a.ratio === null ? '—' : a.usual}</td></tr>`)
          .join('')}</tbody>
      </table></div>`;
  }

  function render() {
    const pane = $('adm-pane-weekly');
    if (!S.data) {
      pane.innerHTML = `<h2>Pazartesi Özeti</h2><div class="empty-state">${escapeHtml(S.error || 'Özet yükleniyor.')}</div>`;
      return;
    }
    const { start, end, athletes } = S.data;
    const { up, down, load } = groups();
    pane.innerHTML = `
      <h2>Pazartesi Özeti</h2>
      <p class="weekly-dates">${day(start)} - ${day(end - DAY_MS)}</p>
      ${
        athletes.length
          ? `<div class="weekly-groups">
              ${section('up', 'Gelişen', up.map(scoreRow), 'Belirgin gelişme yok.')}
              ${section('down', 'Düşen', down.map(scoreRow), 'Belirgin düşüş yok.')}
              ${section('load', 'Aşırı ok atan', load.map(loadRow), 'Yükü birden artan sporcu yok.')}
            </div>
            ${tableHtml(athletes)}`
          : '<div class="empty-state">Son beş haftada kayıtlı sporcuların atışı yok.</div>'
      }
      <details class="honors-rules"><summary>Nasıl hesaplanır?</summary><ul>
        <li>Haftanın ok ortalaması, aynı kategoride önceki dört haftayla karşılaştırılır. İki dönemde de en az 30 ok, önceki dönemde en az 3 oturum gerekir.</li>
        <li>Fark, sporcunun oturumdan oturuma olağan dalgalanmasını açıkça aşmıyorsa gelişen veya düşen sayılmaz. Küçük farklar yalnızca tabloda görünür.</li>
        <li>Aşırı ok: haftalık sayı, önceki dört haftanın ortalamasını %30'dan çok aşmıştır veya sporcu 7 gündür dinlenmeden atıyordur. Bu sınır tenis araştırmasından alındı, okçulukta doğrulanmadı.</li>
        <li>Yalnızca kayıtlı sporcular sayılır. Omuz durumu bu özete girmez.</li>
      </ul></details>`;
  }

  // ---- Yükleme --------------------------------------------------------------------
  async function load() {
    if (S.loading) return;
    S.loading = true;
    try {
      const data = await (await S.opts.adminFetch('/api/admin/weekly-summary')).json();
      if (!data.ok) throw new Error(data.error);
      S.data = data.summary;
      S.error = '';
    } catch (err) {
      S.error = err.message || 'Özet yüklenemedi.';
    } finally {
      S.loading = false;
    }
    if (isVisible()) {
      render();
      markSeen();
    } else {
      renderNotice();
    }
  }

  /** Özet henüz gelmediyse veya yeni bir hafta bittiyse yenile */
  const refresh = () => {
    if (S.live && (!S.data || Date.now() >= S.data.end + WEEK_MS)) load();
  };

  function show() {
    render();
    load();
  }

  function init(opts) {
    S.opts = opts;
    $('weekly-banner').addEventListener('click', opts.openTab);
    $('adm-pane-weekly').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-weekly-open]');
      if (btn) window.CoachView.open(btn.dataset.weeklyOpen);
    });
    setInterval(refresh, CHECK_MS);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
  }

  /** Panele giriş yapıldı. Yeni başlayan sunucu kayıtları yükleyince admin:meta gönderir. */
  function listen(socket) {
    S.live = true;
    S.data = null;
    load();
    socket.on('admin:meta', refresh);
  }

  window.AdminWeekly = { init, listen, show };
})();
