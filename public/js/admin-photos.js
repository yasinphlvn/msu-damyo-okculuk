/* ==========================================================================
   Yönetici: onay bekleyen profil fotoğrafları ve yayındaki fotoğrafı kaldırma
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = { opts: null, count: null };

  async function call(path, method = 'GET') {
    const data = await (await S.opts.adminFetch(path, { method })).json();
    if (!data.ok) throw new Error(data.error);
    return data;
  }

  async function load() {
    const { escapeHtml, avatarHtml } = window.UI;
    try {
      const { photos } = await call('/api/admin/photos');
      $('photo-queue').classList.toggle('hidden', photos.length === 0);
      $('photo-queue').innerHTML = `
        <h3>Onay bekleyen fotoğraflar (${photos.length})</h3>
        <ul>${photos
          .map(
            (p) => `
          <li>
            <img src="${p.image}" alt="${escapeHtml(p.name)}, onay bekleyen fotoğraf" width="112" height="112">
            <div>
              <strong>${escapeHtml(p.name)}</strong>
              <small>${escapeHtml([p.rankTitle, `@${p.username}`].filter(Boolean).join(' • '))}</small>
              ${p.current ? `<small class="photo-current"><span class="photo-mini">${avatarHtml(p.name, p.current)}</span> Şu an yayında olan</small>` : ''}
              <div class="photo-actions">
                <button type="button" class="btn-primary" data-photo-approve="${p.id}">Onayla</button>
                <button type="button" class="btn-secondary" data-photo-reject="${p.id}">Reddet</button>
              </div>
            </div>
          </li>`
          )
          .join('')}</ul>`;
    } catch (err) {
      S.opts.showToast(err.message || 'Fotoğraflar yüklenemedi.', 'error');
    }
  }

  async function act(btn, path, method, message) {
    btn.disabled = true;
    try {
      await call(path, method);
      S.opts.showToast(message, 'success');
    } catch (err) {
      S.opts.showToast(err.message || 'İşlem tamamlanamadı.', 'error');
    }
    S.opts.reload();
  }

  /** Canlı yönetici bilgisiyle gelen bekleyen sayısı */
  function setCount(count) {
    const before = S.count;
    S.count = count;
    $('photo-count').textContent = count;
    $('photo-count').classList.toggle('hidden', !count);
    if (before === null || before === count) return;
    if (count > before) S.opts.showToast('Yeni bir profil fotoğrafı onayını bekliyor.');
    if (!$('adm-pane-profiles').classList.contains('hidden')) load();
  }

  function init(opts) {
    S.opts = opts;
    $('adm-pane-profiles').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-photo-approve], [data-photo-reject], [data-photo-remove]');
      if (!btn) return;
      const { photoApprove, photoReject, photoRemove, name } = btn.dataset;
      if (photoApprove) act(btn, `/api/admin/photos/${photoApprove}/approve`, 'POST', 'Fotoğraf yayına alındı.');
      if (photoReject) act(btn, `/api/admin/photos/${photoReject}/reject`, 'POST', 'Fotoğraf reddedildi.');
      if (photoRemove && confirm(`${name} adlı sporcunun fotoğrafı yayından kaldırılsın mı?`)) {
        act(btn, `/api/admin/profiles/${encodeURIComponent(photoRemove)}/photo`, 'DELETE', 'Fotoğraf yayından kaldırıldı.');
      }
    });
  }

  window.AdminPhotos = { init, load, setCount };
})();
