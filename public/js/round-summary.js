/* ==========================================================================
   Tur sonu ekranı: toplam, seri grafiği, sıra ve paylaşılabilir görsel
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, countTo } = window.UI;
  const $ = (id) => document.getElementById(id);
  let shown = null;

  /** @param {{ athlete, discipline, rankInfo }} data */
  function open(data) {
    shown = data;
    const { athlete, discipline, rankInfo } = data;
    const penalty = rankInfo?.penalty;
    const held = window.Penalty.isHeld(penalty);
    const perEnd = discipline.arrowsPerEnd * 10;
    const best = athlete.bestEndScore;
    const bars = athlete.ends
      .map(
        (e) => `
        <li class="${e.endTotal === best ? 'best' : ''}" style="--h:${Math.max(0.04, e.endTotal / perEnd).toFixed(3)}; --i:${e.endNumber}">
          <b>${e.endTotal}</b><i></i><span>${e.endNumber}</span>
        </li>`
      )
      .join('');
    const box = $('round-summary');
    box.innerHTML = `
      <div class="rs-body">
        <p class="rs-kicker">${athlete.isComplete ? 'Tur tamamlandı' : 'Şu ana kadar'}${window.Penalty.badge(penalty)}</p>
        <h2>${escapeHtml(athlete.name)}</h2>
        <p class="rs-sub">${athlete.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}, ${escapeHtml(discipline.name)}</p>
        <div class="rs-score">
          <strong id="rs-total" data-value="0">0</strong><span>${held ? (penalty.status === 'active' ? 'kalan ceza' : 'onay bekliyor') : `/ ${athlete.ends.length * perEnd}`}</span>
          ${rankInfo?.rank ? `<div class="rs-rank"><b>${rankInfo.rank}.</b><small>${rankInfo.totalInDiscipline} sporcu içinde</small></div>` : ''}
        </div>
        <h3>Seri seri puanın</h3>
        <ol class="rs-chart ${athlete.ends.length > 12 ? 'dense' : ''}">${bars}</ol>
        <dl class="rs-stats">
          <div><dd>${athlete.averagePerArrow.toFixed(2)}</dd><dt>Ok ort.</dt></div>
          <div><dd>${best}</dd><dt>En iyi seri</dt></div>
          <div><dd>${athlete.tensAndXs}</dd><dt>10+X</dt></div>
          <div><dd>${athlete.xs}</dd><dt>X</dt></div>
        </dl>
        <div class="rs-actions">
          ${held ? '<p class="pen-note">Sonucun, ceza bitip antrenörün onaylayınca sıralamaya girer ve paylaşılabilir.</p>' : `<button type="button" class="btn-primary btn-hero" data-rs="share">${icon('share')} Paylaş</button>`}
          <button type="button" class="btn-secondary" data-rs="advice">${icon('target')} Atışlarımı Değerlendir</button>
          <button type="button" class="btn-secondary" data-rs="close">Kapat</button>
        </div>
      </div>`;
    box.classList.remove('hidden');
    box.scrollTop = 0;
    countTo($('rs-total'), window.Penalty.shownScore(athlete, penalty));
    box.querySelector('[data-rs]').focus({ preventScroll: true });
  }

  const close = () => $('round-summary').classList.add('hidden');

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  /** 1080x1350 sonuç görseli */
  async function drawPoster({ athlete, discipline, rankInfo }) {
    const font = (style, size) => `${style} ${size}px "Barlow Condensed"`;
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
    const shade = g.createLinearGradient(0, 200, 0, 900);
    shade.addColorStop(0, 'rgba(5,9,20,0)');
    shade.addColorStop(1, 'rgba(5,9,20,0.97)');
    g.fillStyle = shade;
    g.fillRect(0, 0, 1080, 1350);

    const text = (value, x, y, style, size, color, { align = 'left', max } = {}) => {
      let px = size;
      g.font = font(style, px);
      while (max && px > 30 && g.measureText(value).width > max) g.font = font(style, (px -= 4));
      g.textAlign = align;
      g.fillStyle = color;
      g.fillText(value, x, y);
      return g.measureText(value).width;
    };
    text(athlete.name.toLocaleUpperCase('tr-TR'), 64, 660, 'italic 800', 118, '#fff', { max: 952 });
    text(`${athlete.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}, ${discipline.name}`, 66, 716, '600', 42, '#c4d0e4', { max: 940 });
    const width = text(String(window.Penalty.shownScore(athlete, rankInfo?.penalty)), 60, 940, 'italic 800', 260, '#ffc928');
    text(`/ ${athlete.ends.length * discipline.arrowsPerEnd * 10}`, 84 + width, 940, '700', 72, '#c4d0e4');
    if (rankInfo?.penalty?.deducted) text(`Ceza −${rankInfo.penalty.deducted}`, 1016, 780, '700', 42, '#ff7b8c', { align: 'right' });
    if (rankInfo?.rank) {
      text(`${rankInfo.rank}.`, 1016, 890, 'italic 800', 150, '#fff', { align: 'right' });
      text(`${rankInfo.totalInDiscipline} sporcu içinde`, 1016, 940, '600', 38, '#c4d0e4', { align: 'right' });
    }
    const slot = 952 / athlete.ends.length;
    const bar = Math.min(slot - 6, 90);
    athlete.ends.forEach((e, i) => {
      const h = Math.max(6, (e.endTotal / (discipline.arrowsPerEnd * 10)) * 150);
      g.fillStyle = e.endTotal === athlete.bestEndScore ? '#ffc928' : '#2f5fae';
      g.fillRect(64 + i * slot, 1150 - h, bar, h);
    });
    [['Ok ort.', athlete.averagePerArrow.toFixed(2)], ['En iyi seri', athlete.bestEndScore], ['10+X', athlete.tensAndXs], ['X', athlete.xs]].forEach(([label, value], i) => {
      text(String(value), 64 + i * 238, 1236, '700', 74, '#fff');
      text(label, 64 + i * 238, 1274, '600', 34, '#c4d0e4');
    });
    g.drawImage(logo, 60, 1290, 223, 44);
    text('Aim. Release. Rule.', 1016, 1324, '600', 34, '#c4d0e4', { align: 'right' });
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Görsel oluşturulamadı'))), 'image/jpeg', 0.92));
  }

  async function share(button, showToast) {
    button.disabled = true;
    try {
      const file = new File([await drawPoster(shown)], 'okzar-sonucum.jpg', { type: 'image/jpeg' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      showToast('Sonuç görseli indirildi.', 'success');
    } catch (err) {
      if (err.name !== 'AbortError') showToast('Görsel hazırlanamadı. Tekrar dene.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  function init({ showToast }) {
    $('round-summary').addEventListener('click', (e) => {
      const button = e.target.closest('[data-rs]');
      if (button?.dataset.rs === 'close') close();
      if (button?.dataset.rs === 'advice') window.BowLab.open('review');
      if (button?.dataset.rs === 'share') share(button, showToast);
    });
  }

  window.RoundSummary = { init, open, close };
})();
