/* ==========================================================================
   Açık kalan sayfayı yeni sürüme geçirir. Sunucu her bağlantıda arayüz
   sürümünü bildirir; sayfa açıkken sürüm değişirse yenilenir.
   ========================================================================== */

(function () {
  'use strict';

  const JUST_OPENED_MS = 15000;

  /** @param {{ autoReload: () => boolean }} opts autoReload: sormadan yenilemek güvenli mi */
  function watch(socket, { autoReload }) {
    let current = null;
    let outdated = false;
    let visibleSince = Date.now();
    const reload = () => window.location.reload();

    function showBanner() {
      if (document.getElementById('update-banner')) return;
      const banner = document.createElement('div');
      banner.id = 'update-banner';
      banner.className = 'update-banner';
      banner.setAttribute('role', 'status');
      banner.innerHTML = '<span>Yeni sürüm hazır.</span><button type="button" class="btn-primary">Yenile</button>';
      banner.querySelector('button').addEventListener('click', reload);
      document.body.appendChild(banner);
    }

    socket.on('app:version', (version) => {
      current = current || version;
      if (version === current) return;
      outdated = true;
      // Uygulamaya yeni dönen kişi henüz bir şeye başlamamıştır
      const idle = document.hidden || Date.now() - visibleSince < JUST_OPENED_MS;
      if (idle && autoReload()) reload();
      else showBanner();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) visibleSince = Date.now();
      else if (outdated && autoReload()) reload();
    });
  }

  window.AppUpdate = { watch };
})();
