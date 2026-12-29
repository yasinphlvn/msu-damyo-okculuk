/* Yönetici panelinde kulüp kimliği: ad, logo ve yalnızca ilk kulübe ait bölümler */
(function () {
  'use strict';

  const SIZE = 256;
  const MAX_BYTES = 30 * 1024;
  const $ = (id) => document.getElementById(id);
  let opts = null;

  function setLogo(img, logo) {
    img.classList.toggle('hidden', !logo);
    if (logo) img.src = window.Club.api(logo);
  }

  /** @param {{ code: string, isFirst: boolean, name: string, logo: string }} club */
  function render(club) {
    $('admin-club-name').textContent = club.name || (window.Club.hasChoice ? club.code : 'Yönetici Komuta Paneli');
    if (document.activeElement !== $('club-name')) $('club-name').value = club.name;
    setLogo($('club-form-logo'), club.logo);
    setLogo($('proj-club-logo'), club.logo);
    $('club-logo-remove').classList.toggle('hidden', !club.logo);
    for (const el of document.querySelectorAll('[data-first-club]')) el.classList.toggle('hidden', !club.isFirst);
    $('drive-shared-note').classList.toggle('hidden', club.isFirst);
  }

  /** Logoyu kırpmadan beyaz zemine sığdırır. */
  async function toLogo(file) {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    try {
      await img.decode();
    } catch {
      throw new Error('Bu resim açılamadı. Lütfen başka bir resim seçin.');
    } finally {
      URL.revokeObjectURL(img.src);
    }
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const natural = { w: img.naturalWidth || SIZE, h: img.naturalHeight || SIZE };
    const scale = SIZE / Math.max(natural.w, natural.h);
    const [w, h] = [natural.w * scale, natural.h * scale];
    ctx.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    for (const quality of [0.9, 0.75, 0.6, 0.45, 0.3]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if ((url.length - url.indexOf(',')) * 0.75 < MAX_BYTES) return url;
    }
    throw new Error('Bu resim çok ayrıntılı. Lütfen daha sade bir logo seçin.');
  }

  async function save(makeBody, message) {
    try {
      await opts.save(await makeBody());
      opts.showToast(message, 'success');
    } catch (err) {
      opts.showToast(err.message, 'error');
    }
  }

  /** @param {{ save: (body: object) => Promise<void>, showToast: (message: string, type: string) => void }} o */
  function init(o) {
    opts = o;
    $('club-form').addEventListener('submit', (e) => {
      e.preventDefault();
      save(() => ({ clubName: $('club-name').value }), 'Kulüp adı kaydedildi.');
    });
    $('club-logo-file').addEventListener('change', (e) => {
      const [file] = e.target.files;
      e.target.value = ''; // aynı dosya yeniden seçilebilsin
      if (file) save(async () => ({ clubLogo: await toLogo(file) }), 'Kulüp logosu kaydedildi.');
    });
    $('club-logo-remove').addEventListener('click', () => save(() => ({ clubLogo: '' }), 'Kulüp logosu kaldırıldı.'));
  }

  window.AdminClub = { init, render };
})();
