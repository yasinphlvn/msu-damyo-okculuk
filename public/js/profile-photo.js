/* ==========================================================================
   Profilim > Profil fotoğrafı: seçme, kırpma ve yayınlama.
   Fotoğraf telefonda 256x256 JPEG'e çevrilir; konum gibi gizli bilgiler
   dosyayla birlikte gitmez.
   ========================================================================== */

(function () {
  'use strict';

  const SIZE = 256;
  const MAX_BYTES = 30 * 1024; // lib/profile-photos.js ile aynı
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, img: null, zoom: 1, x: 0, y: 0, drag: null };

  // ---- Profil ekranındaki kutu --------------------------------------------
  function render({ profile, photoStatus }) {
    const { pending, rejected, review } = photoStatus;
    const { isSolo } = window.Club;
    const text = pending
      ? isSolo
        ? 'Fotoğrafın inceleniyor. Onaylanana kadar yalnızca sen görürsün.'
        : 'Antrenör onayı bekleniyor. Onaylanana kadar bu fotoğrafı yalnızca sen görürsün.'
      : rejected
        ? 'Son gönderdiğin fotoğraf onaylanmadı. Başka bir fotoğraf gönderebilirsin.'
        : profile.photo
          ? 'Fotoğrafın yayında.'
          : review
            ? isSolo
              ? 'Önceki fotoğrafın kaldırıldı. Yeni fotoğrafın incelendikten sonra görünür.'
              : 'Önceki fotoğrafın kaldırıldı. Yeni fotoğrafın antrenörün onaylayınca görünür.'
            : isSolo
              ? 'Düello yaptığın kişilere hemen görünür. Uygunsuz fotoğraf kaldırılır.'
              : 'Sıralamada, düelloda ve projeksiyonda hemen görünür. Uygunsuz fotoğraf kaldırılır.';
    $('profile-photo').innerHTML = `
      <span class="photo-thumb${pending ? ' waiting' : ''}">${window.UI.avatarHtml(profile.name, pending || profile.photo)}</span>
      <div class="photo-text">
        <strong>Profil fotoğrafım</strong>
        <p role="status">${text}</p>
        <div class="photo-actions">
          <button type="button" class="btn-secondary" data-photo="pick">${pending || profile.photo ? 'Fotoğrafı Değiştir' : 'Fotoğraf Ekle'}</button>
          <button type="button" class="btn-secondary app-only" data-photo="camera">Fotoğraf Çek</button>
          ${pending ? '<button type="button" class="btn-secondary" data-photo="withdraw">Geri Çek</button>' : ''}
          ${profile.photo ? '<button type="button" class="btn-secondary" data-photo="remove">Yayından Kaldır</button>' : ''}
        </div>
      </div>`;
  }

  // ---- Kırpma --------------------------------------------------------------
  function draw(canvas) {
    const { img } = S;
    const size = canvas.width;
    const scale = (size / Math.min(img.naturalWidth, img.naturalHeight)) * S.zoom;
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    // x ve y, çerçeve genişliğine oranla kaydırmadır; kenarda boşluk kalmaz
    const limit = (length) => (length / size - 1) / 2;
    S.x = Math.max(-limit(w), Math.min(limit(w), S.x));
    S.y = Math.max(-limit(h), Math.min(limit(h), S.y));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff'; // saydam PNG siyah çıkmasın
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (size - w) / 2 + S.x * size, (size - h) / 2 + S.y * size, w, h);
  }

  function toJpeg() {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    draw(canvas);
    let image = '';
    for (let quality = 0.86; quality > 0.2; quality -= 0.1) {
      image = canvas.toDataURL('image/jpeg', quality);
      if (image.length * 0.75 <= MAX_BYTES) break;
    }
    return image;
  }

  function closeCrop() {
    $('photo-crop').classList.add('hidden');
    S.img = null;
    $('profile-photo').querySelector('[data-photo="pick"]')?.focus();
  }

  function openCrop(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      Object.assign(S, { img, zoom: 1, x: 0, y: 0, drag: null });
      $('photo-zoom').value = 1;
      $('photo-crop').classList.remove('hidden');
      draw($('photo-canvas'));
      $('photo-send').focus();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      S.opts.showToast('Bu dosya açılamadı. JPEG veya PNG bir fotoğraf seç.', 'error');
    };
    img.src = url;
  }

  // ---- İşlemler ------------------------------------------------------------
  async function run(btn, method, path, body, message) {
    btn.disabled = true;
    try {
      const saved = await S.opts.save(method, path, body);
      S.opts.showToast(typeof message === 'function' ? message(saved) : message, 'success');
      return true;
    } catch (err) {
      S.opts.showToast(err.message, 'error');
      return false;
    } finally {
      btn.disabled = false;
    }
  }

  function init(opts) {
    S.opts = opts;
    const canvas = $('photo-canvas');

    $('profile-photo').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-photo]');
      if (!btn) return;
      const action = btn.dataset.photo;
      if (action === 'pick' || action === 'camera') {
        $('photo-file').toggleAttribute('capture', action === 'camera'); // mağaza uygulaması: doğrudan kamera
        $('photo-file').click();
      }
      if (action === 'withdraw') run(btn, 'DELETE', 'photo/pending', undefined, 'Fotoğraf geri çekildi.');
      if (action === 'remove' && window.confirm('Fotoğrafın yayından kaldırılsın mı?')) {
        run(btn, 'DELETE', 'photo', undefined, 'Fotoğrafın yayından kaldırıldı.');
      }
    });
    $('photo-file').addEventListener('change', (e) => {
      const [file] = e.target.files;
      e.target.value = ''; // aynı dosya yeniden seçilebilsin
      if (file) openCrop(file);
    });

    $('photo-zoom').addEventListener('input', (e) => {
      S.zoom = Number(e.target.value);
      draw(canvas);
    });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      S.drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x: S.x, y: S.y };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (S.drag?.id !== e.pointerId) return;
      S.x = S.drag.x + (e.clientX - S.drag.px) / canvas.clientWidth;
      S.y = S.drag.y + (e.clientY - S.drag.py) / canvas.clientHeight;
      draw(canvas);
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { S.drag = null; });

    $('photo-cancel').addEventListener('click', closeCrop);
    $('photo-send').addEventListener('click', async () => {
      if (await run($('photo-send'), 'PUT', 'photo', { image: toJpeg() }, (saved) => (saved.photoStatus.pending ? (window.Club.isSolo ? 'Fotoğrafın incelemeye gönderildi.' : 'Fotoğrafın antrenör onayına gönderildi.') : 'Fotoğrafın yayında.'))) closeCrop();
    });
    // Esc önce kırpmayı kapatsın, altındaki profil penceresini değil
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || $('photo-crop').classList.contains('hidden')) return;
      e.stopImmediatePropagation();
      closeCrop();
    }, true);
  }

  window.ProfilePhoto = { init, render };
})();
