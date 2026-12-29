/* ==========================================================================
   Antrenörün onayını bekleyen yeni sporcular ve profil fotoğrafları
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = { opts: null, counts: null };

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

  /** @param {{ id: string, name: string, username: string, rankTitle: string, createdAt: string }[]} waiting */
  function renderAthletes(waiting) {
    const { escapeHtml } = window.UI;
    $('athlete-queue').classList.toggle('hidden', waiting.length === 0);
    $('athlete-queue').innerHTML = `
      <h3>Onay bekleyen sporcular (${waiting.length})</h3>
      <ul>${waiting
        .map(
          (p) => `
        <li>
          <div>
            <strong>${escapeHtml(p.name)}</strong>
            <small>${escapeHtml([p.rankTitle, `@${p.username}`].filter(Boolean).join(' • '))}</small>
            <div class="photo-actions">
              <button type="button" class="btn-primary" data-athlete-approve="${escapeHtml(p.id)}">Onayla</button>
              <button type="button" class="btn-secondary" data-athlete-reject="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}">Reddet</button>
            </div>
          </div>
        </li>`
        )
        .join('')}</ul>`;
  }

  /** Canlı panel bilgisiyle gelen bekleyen sayıları */
  function setCount(photos, athletes) {
    const before = S.counts;
    S.counts = { photos, athletes };
    const count = photos + athletes;
    $('adm-kpi-waiting').textContent = count;
    $('photo-count').textContent = count;
    $('photo-count').classList.toggle('hidden', !count);
    if (!before || (before.photos === photos && before.athletes === athletes)) return;
    if (athletes > before.athletes) S.opts.showToast('Yeni bir sporcu onayını bekliyor.');
    if (photos > before.photos) S.opts.showToast('Yeni bir profil fotoğrafı onayını bekliyor.');
    if (!$('adm-pane-profiles').classList.contains('hidden')) S.opts.reload();
  }

  function init(opts) {
    S.opts = opts;
    $('adm-pane-profiles').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-photo-approve], [data-photo-reject], [data-photo-remove], [data-athlete-approve], [data-athlete-reject]');
      if (!btn) return;
      const { photoApprove, photoReject, photoRemove, athleteApprove, athleteReject, name } = btn.dataset;
      if (athleteApprove) act(btn, `/api/admin/profiles/${encodeURIComponent(athleteApprove)}/approve`, 'POST', 'Sporcu onaylandı.');
      if (athleteReject && confirm(`${name} reddedilsin mi? Kaydı silinir, isterse yeniden kaydolabilir.`)) {
        act(btn, `/api/admin/profiles/${encodeURIComponent(athleteReject)}`, 'DELETE', 'Sporcu kaydı reddedildi.');
      }
      if (photoApprove) act(btn, `/api/admin/photos/${photoApprove}/approve`, 'POST', 'Fotoğraf yayına alındı.');
      if (photoReject) act(btn, `/api/admin/photos/${photoReject}/reject`, 'POST', 'Fotoğraf reddedildi.');
      if (photoRemove && confirm(`${name} adlı sporcunun fotoğrafı yayından kaldırılsın mı?`)) {
        act(btn, `/api/admin/profiles/${encodeURIComponent(photoRemove)}/photo`, 'DELETE', 'Fotoğraf yayından kaldırıldı.');
      }
    });
  }

  window.AdminPhotos = { init, load, setCount, renderAthletes };
})();
