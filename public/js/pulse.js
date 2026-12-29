/* ==========================================================================
   Profilim > Saatim: nabız ve puan analizi
   Her nokta bir seri; sarı çizgiler nabız gruplarının ok ortalaması.
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const NAMES = { low: 'Düşük nabız', mid: 'Orta nabız', high: 'Yüksek nabız' };
  const W = 360;
  const H = 230;
  const PAD = { l: 30, r: 10, t: 12, b: 38 };
  const HIT_RADIUS = 28;
  const HINT = 'Ayrıntı için bir noktaya dokun.';

  const num = (v) => v.toFixed(2).replace('.', window.I18n.decimal);
  const range = (g) => (g.minBpm === g.maxBpm ? `${g.minBpm}` : `${g.minBpm}-${g.maxBpm}`);
  let picked = '';

  function verdict(a) {
    if (a.status === 'few') {
      return `Analiz için ${a.neededEnds} nabızlı seri gerekiyor. Şu an ${a.points.length} serin var, ${a.neededEnds - a.points.length} seri daha at.`;
    }
    if (a.status === 'narrow') {
      return 'Nabzın bütün serilerde birbirine çok yakın. Karşılaştırma için hem sakin hem tempolu antrenman kaydı gerekiyor.';
    }
    const low = a.groups[0];
    const high = a.groups[a.groups.length - 1];
    const gap = num(Math.abs(low.average - high.average));
    if (a.better === 'low') return `Nabzın düşükken ok başına ${gap} puan daha iyi atıyorsun.`;
    if (a.better === 'high') return `Nabzın yüksekken ok başına ${gap} puan daha iyi atıyorsun.`;
    return 'Düşük ve yüksek nabız arasında şimdilik belirgin bir puan farkı yok.';
  }

  function chartHtml(a) {
    const bpms = a.points.map((p) => p.bpm);
    const minX = Math.floor((Math.min(...bpms) - 2) / 10) * 10;
    const maxX = Math.ceil((Math.max(...bpms) + 2) / 10) * 10;
    const minY = Math.max(0, Math.floor(Math.min(...a.points.map((p) => p.average)) - 0.3));
    const x = (v) => PAD.l + ((v - minX) * (W - PAD.l - PAD.r)) / (maxX - minX);
    const y = (v) => PAD.t + ((10 - v) * (H - PAD.t - PAD.b)) / (10 - minY);
    const ticks = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
    const base = H - PAD.b;
    const yTicks = ticks(minY, 10, 10 - minY > 5 ? 2 : 1);
    const xTicks = ticks(minX, maxX, maxX - minX > 60 ? 20 : 10);
    const html = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Serilerin nabzı ve ok ortalaması. Grup ortalamaları grafiğin üstünde yazılı.">
        ${yTicks.map((t) => `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(t)}" y2="${y(t)}" class="cmp-grid"/><text x="${PAD.l - 7}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
        ${xTicks.map((t) => `<text x="${x(t)}" y="${base + 16}" text-anchor="middle">${t}</text>`).join('')}
        <text x="${(PAD.l + W - PAD.r) / 2}" y="${H - 5}" text-anchor="middle">Nabız (atım/dk)</text>
        ${a.points.map((p) => `<circle cx="${x(p.bpm).toFixed(1)}" cy="${y(p.average).toFixed(1)}" r="4" class="pa-dot"/>`).join('')}
        ${(a.groups || [])
          .map((g) => {
            // Tek nabızlık grubun çizgisi de görünsün
            const from = Math.min(x(g.minBpm), x(g.maxBpm) - 8);
            const to = Math.max(x(g.maxBpm), from + 16);
            const line = `x1="${from.toFixed(1)}" x2="${to.toFixed(1)}" y1="${y(g.average).toFixed(1)}" y2="${y(g.average).toFixed(1)}"`;
            return `<line ${line} class="pa-mean-edge"/><line ${line} class="pa-mean"/>`;
          })
          .join('')}
        <circle id="pa-focus" r="7" class="pa-focus" visibility="hidden"/>
      </svg>`;
    return { html, spots: a.points.map((p) => ({ p, cx: x(p.bpm), cy: y(p.average) })) };
  }

  function bindTip(spots) {
    const svg = $('pulse-chart').querySelector('svg');
    const tip = $('pulse-point');
    const focus = $('pa-focus');
    const hide = () => {
      tip.textContent = HINT;
      focus.setAttribute('visibility', 'hidden');
    };
    const show = (e) => {
      const box = svg.getBoundingClientRect();
      const px = ((e.clientX - box.left) / box.width) * W;
      const py = ((e.clientY - box.top) / box.height) * H;
      const far = (s) => Math.hypot(s.cx - px, s.cy - py);
      const near = spots.reduce((best, s) => (far(s) < far(best) ? s : best));
      if (far(near) > HIT_RADIUS) return hide();
      const { p, cx, cy } = near;
      focus.setAttribute('cx', cx);
      focus.setAttribute('cy', cy);
      focus.setAttribute('visibility', 'visible');
      const day = new Date(p.at).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      tip.textContent = `${p.bpm} atım/dk, ortalama ${num(p.average)} (${day}, ${p.label})`;
      return undefined;
    };
    hide();
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') hide(); // Dokunmada parmak kalkınca bilgi ekranda kalsın
    });
  }

  function render(analyses, { getDiscipline, escapeHtml }) {
    const box = $('pulse-analysis');
    box.classList.toggle('hidden', !analyses.length);
    if (!analyses.length) return;
    const a = analyses.find((item) => item.disciplineId === picked) || analyses[0];

    const select = $('pulse-discipline');
    select.classList.toggle('hidden', analyses.length < 2);
    select.innerHTML = analyses
      .map((item) => `<option value="${escapeHtml(item.disciplineId)}">${escapeHtml(getDiscipline(item.disciplineId)?.shortName || item.disciplineId)}</option>`)
      .join('');
    select.value = a.disciplineId;
    select.onchange = () => {
      picked = select.value;
      render(analyses, { getDiscipline, escapeHtml });
    };

    $('pulse-verdict').textContent = verdict(a);
    $('pulse-groups').innerHTML = (a.groups || [])
      .map(
        (g) => `
        <div${g.key === a.better ? ' class="best"' : ''}>
          <dt>${NAMES[g.key]}</dt>
          <dd>${num(g.average)}</dd>
          <small>${range(g)}<br>atım/dk<br>${g.ends} seri</small>
        </div>`
      )
      .join('');
    const { html, spots } = chartHtml(a);
    $('pulse-chart').innerHTML = html;
    bindTip(spots);
    $('pulse-legend').innerHTML = `
      <span><i class="pa-key-dot"></i>Bir seri</span>
      ${a.groups ? '<span><i class="pa-key-mean"></i>Grup ortalaması</span>' : ''}`;
  }

  window.PulseAnalysis = { render };
})();
