'use strict';

/* ==========================================================================
   Mağaza uygulaması (mobile/) için iki adres
   - /api/app: sitenin güncel bilgileri (iletişim adresi) ve çalışabilen en
     eski uygulama sürümü. Arayüz uygulamanın içinde
     durduğu için sunucuyla uyuşmayan eski sürüm böyle güncellemeye yönlenir.
   - /.well-known/assetlinks.json: okzar bağlantıları ve karekodları doğrudan
     uygulamada açılsın diye Android'in aradığı dosya. Parmak izi Play
     Console'da "Uygulama imzalama" sayfasında yazar; virgülle birden çok olabilir.
   ========================================================================== */

const PACKAGE = 'app.okzar';
const MIN_BUILD = 1;

function mountStoreApp(app, siteInfo) {
  const fingerprints = String(process.env.ANDROID_CERT_SHA256 || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

  app.get('/api/app', (req, res) => res.json({ ok: true, minBuild: MIN_BUILD, site: siteInfo() }));

  app.get('/.well-known/assetlinks.json', (req, res) => {
    if (!fingerprints.length) return res.status(404).json([]);
    return res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: PACKAGE, sha256_cert_fingerprints: fingerprints },
      },
    ]);
  });
}

module.exports = { mountStoreApp };
