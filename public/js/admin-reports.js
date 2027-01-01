/* ==========================================================================
   Antrenör: sporcuların gönderdiği şikâyetler
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = { opts: null, reports: [] };
  const KINDS = {
    photo: 'Uygunsuz fotoğraf',
    name: 'Uygunsuz ad veya metin',
    behavior: 'Rahatsız edici davranış',
    impersonation: 'Başkasının yerine geçiyor',
  };
  const dateOf = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  async function call(path, method = 'GET', body) {
    const data = await (
      await S.opts.adminFetch(`/api/admin/reports${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
    ).json();
    if (!data.ok) throw new Error(data.error);
    return data;
  }

  function itemHtml(r) {
    const { escapeHtml } = window.UI;
    const id = escapeHtml(r.id);
    return `
      <li>
        ${r.photo ? `<img src="${escapeHtml(window.Club.api(r.photo))}" alt="Şu an yayında olan" width="112" height="112">` : ''}
        <div>
          <strong translate="no">${escapeHtml(r.name)}</strong>
          <small translate="no">${escapeHtml([r.rankTitle, r.username && `@${r.username}`].filter(Boolean).join(' • '))}</small>
          <small><b>${KINDS[r.kind]}</b></small>
          ${r.reportedName !== r.name ? `<small>Şikâyet edildiğindeki adı: <span translate="no">${escapeHtml(r.reportedName)}</span></small>` : ''}
          ${r.photoChanged ? '<small>Şikâyet edilen fotoğraf artık yayında değil.</small>' : ''}
          ${r.reporters
            .map((x) => `<small>Şikâyet eden: <span translate="no">${escapeHtml(x.name || '?')}</span>, <span>${dateOf(x.at)}</span></small>${x.note ? `<blockquote translate="no">${escapeHtml(x.note)}</blockquote>` : ''}`)
            .join('')}
          <div class="photo-actions">
            ${r.photo ? `<button type="button" class="btn-primary" data-report="remove-photo" data-id="${id}">Fotoğrafı Kaldır</button>` : ''}
            <button type="button" class="btn-secondary" data-report="hide-name" data-id="${id}">Adı Gizle</button>
            <button type="button" class="btn-secondary" data-report="close" data-id="${id}">Şikâyeti Kapat</button>
          </div>
        </div>
      </li>`;
  }

  async function load() {
    try {
      S.reports = (await call('')).reports;
      $('report-queue').classList.toggle('hidden', S.reports.length === 0);
      $('report-queue').innerHTML = `
        <h3>Şikâyetler (${S.reports.length})</h3>
        <small>Şikâyet edenin adını şikâyet edilene söyleme. Uygunsuz davranan sporcunun profilini aşağıdaki listeden silebilirsin.</small>
        <ul>${S.reports.map(itemHtml).join('')}</ul>`;
    } catch (err) {
      S.opts.showToast(err.message || 'Şikâyetler yüklenemedi.', 'error');
    }
  }

  const ACTIONS = {
    'remove-photo': { ask: (r) => `${r.name} adlı sporcunun fotoğrafı yayından kaldırılsın mı? Sonraki fotoğrafı senin onayını bekler.`, done: 'Fotoğraf yayından kaldırıldı.', body: (r) => ({ photoId: r.photo.split('/').pop() }) },
    'hide-name': { ask: (r) => `${r.name} adı ve sınıf bilgisi gizlensin mi? Sporcu sonra gerçek adını yazabilir.`, done: 'Sporcunun adı gizlendi.' },
    close: { done: 'Şikâyet kapatıldı.' },
  };

  function init(opts) {
    S.opts = opts;
    $('report-queue').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-report]');
      if (!btn) return;
      const action = ACTIONS[btn.dataset.report];
      const report = S.reports.find((r) => r.id === btn.dataset.id);
      if (action.ask && !window.confirm(action.ask(report))) return;
      btn.disabled = true;
      try {
        await call(`/${report.id}/${btn.dataset.report}`, 'POST', action.body?.(report) || {});
        S.opts.showToast(action.done, 'success');
      } catch (err) {
        S.opts.showToast(err.message || 'İşlem tamamlanamadı.', 'error');
      }
      S.opts.reload();
    });
  }

  window.AdminReports = { init, load };
})();
