/* ==========================================================================
   Hedefte işaretleme: ok, hedef yüzüne dokunularak girilir; puan yerinden çıkar.
   Kısa dokunuş oku olduğu yere koyar. Basılı tutunca hedef yakınlaşır ve
   işaret parmağın üstüne çıkar, böylece ok kaydırılarak yerleştirilir.
   ========================================================================== */

(function () {
  'use strict';

  const HOLD_MS = 130;
  const MOVE_PX = 6;
  const ZOOM = 0.36;
  const FINGER_GAP_PX = 58;
  const FILLS = { 1: '#eef1f6', 2: '#eef1f6', 3: '#1b2130', 4: '#1b2130', 5: '#1769d2', 6: '#1769d2', 7: '#dd1f33', 8: '#dd1f33', 9: '#ffc928', 10: '#ffc928' };
  const $ = (id) => document.getElementById(id);

  const WINDS = { left: 'Soldan', right: 'Sağdan', front: 'Karşıdan', back: 'Arkadan' };
  const LEVELS = { 1: 'Hafif', 2: 'Orta', 3: 'Sert' };
  const ARROW_COUNT = 12;

  let handlers = {};
  let panel = ''; // açık seçim: 'wind' | 'number'
  let view = null; // son render verisi
  let aim = null; // süren dokunuş

  const fullSize = (discipline) => (11 - (discipline.faceMinRing || 1)) / 10 * 2.3;
  const dot = ([x, y], cls, r) => `<circle class="${cls}" cx="${x}" cy="${-y}" r="${r}"/>`;

  /** Hedef yüzü; birimler tuning.js ile aynı, SVG'de y aşağı baktığı için ters çevrilir. */
  function faceSvg(discipline) {
    const rings = [];
    for (let ring = discipline.faceMinRing || 1; ring <= 10; ring += 1) {
      rings.push(`<circle r="${(11 - ring) / 10}" fill="${FILLS[ring]}" stroke="${ring === 3 || ring === 4 ? '#8a93a5' : '#10141d'}" stroke-width="0.005"/>`);
    }
    return `${rings.join('')}<circle r="0.05" fill="none" stroke="#10141d" stroke-width="0.005"/><path d="M-.015 0h.03M0-.015v.03" stroke="#10141d" stroke-width="0.005"/>`;
  }

  function setViewBox(x, y, size) {
    $('plot-svg').setAttribute('viewBox', `${x} ${y} ${size} ${size}`);
  }

  function showFull() {
    const size = fullSize(view.discipline);
    setViewBox(-size / 2, -size / 2, size);
  }

  function render(next) {
    view = next;
    const { discipline, hits, earlier, enabled } = view;
    if ($('plot-pad').dataset.face !== discipline.id) {
      $('plot-pad').dataset.face = discipline.id;
      $('plot-face').innerHTML = faceSvg(discipline);
    }
    const unit = fullSize(discipline) / 100;
    $('plot-earlier').innerHTML = earlier.map((h) => dot(h, 'plot-old', unit * 0.8)).join('');
    $('plot-now').innerHTML = hits
      .map((h, i) => {
        if (!h) return '';
        const num = view.nums[i];
        return num
          ? `${dot(h, 'plot-hit', unit * 2.6)}<text class="plot-num" x="${h[0]}" y="${-h[1] + unit * 1.3}" font-size="${unit * 3.8}">${num}</text>`
          : dot(h, 'plot-hit', unit * 1.5);
      })
      .join('');
    renderTools();
    $('plot-pad').classList.toggle('is-off', !enabled);
    $('plot-miss').disabled = !enabled;
    const indoor = discipline.arrowsPerEnd === 3;
    $('plot-note').textContent = `Dokun ya da basılı tutup kaydır.${indoor ? ' Üçlü hedefte üç gözü üst üste düşün.' : ''}`;
    if (!aim) showFull();
  }

  // ---- Rüzgâr ve ok numarası ----------------------------------------------------
  /** view.wind undefined ise (salon, düzeltme) rüzgâr sorulmaz; view.nextNumber null ise numara kapalıdır. */
  function renderTools() {
    const { wind, nextNumber, nums, enabled } = view;
    const asksWind = wind !== undefined;
    if (!enabled || (panel === 'wind' && !asksWind)) panel = '';
    $('plot-wind').classList.toggle('hidden', !asksWind);
    $('plot-wind').innerHTML = `<span>Rüzgâr</span><b>${wind ? `${WINDS[wind.from]}, ${LEVELS[wind.level].toLowerCase()}` : 'Yok'}</b>`;
    $('plot-number').innerHTML = `<span>Ok no</span><b>${!nextNumber ? 'Yok' : enabled ? nextNumber : '-'}</b>`;
    $('plot-wind').disabled = !enabled;
    $('plot-number').disabled = !enabled;
    $('plot-wind').setAttribute('aria-expanded', String(panel === 'wind'));
    $('plot-number').setAttribute('aria-expanded', String(panel === 'number'));
    $('plot-panel').classList.toggle('hidden', !panel);
    const chip = (attr, value, label, active, off = false) =>
      `<button type="button" class="chip-btn ${active ? 'active' : ''}" aria-pressed="${active}" data-${attr}="${value}" ${off ? 'disabled' : ''}>${label}</button>`;
    if (panel === 'wind') {
      $('plot-panel').innerHTML = `
        <strong>Rüzgâr nereden esiyor?</strong>
        <div class="chip-row">${Object.entries(WINDS).map(([id, label]) => chip('from', id, label, wind?.from === id)).join('')}</div>
        <strong>Ne kadar?</strong>
        <div class="chip-row">${Object.entries(LEVELS).map(([id, label]) => chip('level', id, label, wind?.level === Number(id), !wind)).join('')}</div>
        <div class="plot-panel-end">${chip('from', '', 'Rüzgâr yok', !wind)}<button type="button" class="btn-primary" data-close>Tamam</button></div>`;
    } else if (panel === 'number') {
      $('plot-panel').innerHTML = `
        <strong>Atacağın okun üstündeki numara</strong>
        <div class="plot-numbers">${Array.from({ length: ARROW_COUNT }, (_, i) => chip('num', i + 1, i + 1, nextNumber === i + 1, nums.includes(i + 1))).join('')}</div>
        <div class="plot-panel-end">${chip('num', '', 'Numara kullanma', !nextNumber)}<button type="button" class="btn-primary" data-close>Tamam</button></div>`;
    }
  }

  function onTool(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const { from, level, num } = btn.dataset;
    if (btn.id === 'plot-wind') panel = panel === 'wind' ? '' : 'wind';
    else if (btn.id === 'plot-number') panel = panel === 'number' ? '' : 'number';
    else if (from !== undefined) {
      if (!from) panel = '';
      handlers.onWind(from ? { from, level: view.wind?.level || 1 } : null);
      return;
    } else if (level) {
      handlers.onWind({ from: view.wind.from, level: Number(level) });
      return;
    } else if (num !== undefined) {
      panel = '';
      handlers.onNumber(num ? Number(num) : null);
      return;
    } else panel = '';
    renderTools();
  }

  // ---- Dokunma ---------------------------------------------------------------
  function fraction(e) {
    const box = $('plot-svg').getBoundingClientRect();
    return { fx: (e.clientX - box.left) / box.width, fy: (e.clientY - box.top) / box.height, px: box.height };
  }

  function drawAim() {
    const size = aim.size;
    const [x, y] = aim.hit;
    $('plot-aim').innerHTML = `<g transform="translate(${x} ${-y}) scale(${size / 100})"><path d="M-7 0h5M2 0h5M0-7v5M0 2v5"/><circle r="2"/></g>`;
    const score = window.Tuning.scoreAt(aim.hit, view.discipline);
    $('plot-score').textContent = score;
    $('plot-score').classList.remove('hidden');
  }

  function zoomIn() {
    clearTimeout(aim.timer);
    if (aim.zoomed) return;
    aim.zoomed = true;
    aim.size = fullSize(view.discipline) * ZOOM;
    const gap = aim.touch ? FINGER_GAP_PX / aim.px : 0;
    // Dokunulan nokta, parmağın hemen üstünde kalacak biçimde yakınlaş
    aim.x0 = aim.hit[0] - aim.fx * aim.size;
    aim.y0 = -aim.hit[1] - (aim.fy - gap) * aim.size;
    aim.gap = gap;
    setViewBox(aim.x0, aim.y0, aim.size);
    drawAim();
  }

  function start(e) {
    if (!view?.enabled || aim || e.button > 0) return;
    e.preventDefault();
    const { fx, fy, px } = fraction(e);
    const size = fullSize(view.discipline);
    aim = { id: e.pointerId, fx, fy, px, size, touch: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY };
    aim.hit = [(fx - 0.5) * size, -(fy - 0.5) * size];
    $('plot-svg').setPointerCapture(e.pointerId);
    aim.timer = setTimeout(zoomIn, HOLD_MS);
  }

  function move(e) {
    if (aim?.id !== e.pointerId) return;
    if (!aim.zoomed) {
      if (Math.hypot(e.clientX - aim.x, e.clientY - aim.y) < MOVE_PX) return;
      zoomIn();
    }
    const { fx, fy } = fraction(e);
    aim.hit = [aim.x0 + fx * aim.size, -(aim.y0 + (fy - aim.gap) * aim.size)];
    drawAim();
  }

  function end(e, commit) {
    if (aim?.id !== e.pointerId) return;
    clearTimeout(aim.timer);
    const limit = 1.6;
    const hit = aim.hit.map((v) => Math.round(Math.max(-limit, Math.min(limit, v)) * 1000) / 1000);
    aim = null;
    $('plot-aim').innerHTML = '';
    $('plot-score').classList.add('hidden');
    showFull();
    if (commit && view.enabled) handlers.onShot(window.Tuning.scoreAt(hit, view.discipline), hit);
  }

  function init(opts) {
    handlers = opts;
    $('plot-pad').innerHTML = `
      <svg id="plot-svg" class="plot-svg" viewBox="-1.15 -1.15 2.3 2.3" role="img" aria-label="Okun yerini işaretlemek için hedefe dokun">
        <g id="plot-face"></g><g id="plot-earlier"></g><g id="plot-now"></g><g id="plot-aim"></g>
      </svg>
      <div id="plot-tools" class="plot-tools">
        <button type="button" id="plot-wind" aria-controls="plot-panel"></button>
        <button type="button" id="plot-number" aria-controls="plot-panel"></button>
      </div>
      <div id="plot-panel" class="plot-panel hidden"></div>
      <b id="plot-score" class="plot-score hidden"></b>
      <div class="plot-foot">
        <p id="plot-note"></p>
        <button type="button" id="plot-miss" class="btn-secondary">Hedefte yok (M)</button>
      </div>`;
    const svg = $('plot-svg');
    svg.addEventListener('pointerdown', start);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', (e) => end(e, true));
    svg.addEventListener('pointercancel', (e) => end(e, false));
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    $('plot-tools').addEventListener('click', onTool);
    $('plot-panel').addEventListener('click', onTool);
    $('plot-miss').addEventListener('click', () => handlers.onShot('M', null));
  }

  window.PlotPad = { init, render, faceSvg, fullSize };
})();
