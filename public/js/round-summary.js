/* ==========================================================================
   Tur sonu ekranı: toplam, seri grafiği, sıra ve paylaşılabilir görsel
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, countTo } = window.UI;
  const $ = (id) => document.getElementById(id);
  let shown = null;

  /** @param {{ athlete, discipline, rankInfo, justFinished: boolean }} data */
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
        <div id="rs-moment"></div>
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
    if (athlete.isComplete && athlete.profileId) window.StoryShare.offer({ session: athlete.id }, $('rs-moment'), { openNow: data.justFinished });
  }

  const close = () => $('round-summary').classList.add('hidden');

  /** 1080x1350 sonuç görseli */
  async function drawPoster({ athlete, discipline, rankInfo }) {
    const { g, text, finish } = await window.Poster.create();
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
    return finish();
  }

  function init({ showToast }) {
    $('round-summary').addEventListener('click', (e) => {
      const button = e.target.closest('[data-rs]');
      if (button?.dataset.rs === 'close') close();
      if (button?.dataset.rs === 'advice') window.BowLab.open('review');
      if (button?.dataset.rs === 'share') window.Poster.share(button, () => drawPoster(shown), 'okzar-sonucum.jpg', showToast);
    });
  }

  window.RoundSummary = { init, open, close };
})();
