/* ==========================================================================
   Paylaşılan görseller: 1080x1350 zemin, sığan yazı ve paylaş/indir düğmesi
   ========================================================================== */

(function () {
  'use strict';

  const font = (style, size) => `${style} ${size}px "Barlow Condensed"`;

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (/^https?:/.test(src)) img.crossOrigin = 'anonymous'; // yoksa görsel tuvalden dışarı alınamaz
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  /** @returns {Promise<{ g: CanvasRenderingContext2D, text: Function, finish: () => Promise<Blob> }>} */
  async function create({ shadeFrom = 200, shadeTo = 900 } = {}) {
    const [art, logo] = await Promise.all([
      loadImage('/img/keyart-portrait.webp'),
      loadImage('/img/okzar-logo.svg'),
      ...['italic 800', '700', '600'].map((s) => document.fonts.load(font(s, 40), 'ĞÜŞİÖÇğüşıöç')),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const g = canvas.getContext('2d');
    g.drawImage(art, 0, 0, 1080, 1350);
    const shade = g.createLinearGradient(0, shadeFrom, 0, shadeTo);
    shade.addColorStop(0, 'rgba(5,9,20,0)');
    shade.addColorStop(1, 'rgba(5,9,20,0.97)');
    g.fillStyle = shade;
    g.fillRect(0, 0, 1080, 1350);

    /** max verilirse yazı o genişliğe sığana kadar küçülür. @returns {number} yazının genişliği */
    const text = (value, x, y, style, size, color, { align = 'left', max } = {}) => {
      let px = size;
      g.font = font(style, px);
      while (max && px > 30 && g.measureText(value).width > max) g.font = font(style, (px -= 4));
      g.textAlign = align;
      g.fillStyle = color;
      g.fillText(value, x, y);
      return g.measureText(value).width;
    };

    function finish() {
      g.drawImage(logo, 60, 1290, 223, 44);
      text('Aim. Release. Rule.', 1016, 1324, '600', 34, '#c4d0e4', { align: 'right' });
      return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Görsel oluşturulamadı'))), 'image/jpeg', 0.92));
    }
    return { g, text, finish };
  }

  /** Telefonda paylaşım penceresini açar; desteklenmiyorsa dosyayı indirir. */
  async function share(button, draw, filename, showToast) {
    button.disabled = true;
    try {
      const blob = await draw();
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      showToast(blob.type.startsWith('video') ? 'Video indirildi.' : 'Sonuç görseli indirildi.', 'success');
    } catch (err) {
      if (err.name !== 'AbortError') showToast('Paylaşılamadı. Tekrar dene.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  window.Poster = { create, share, loadImage };
})();
