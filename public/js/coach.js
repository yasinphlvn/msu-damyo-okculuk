/* ==========================================================================
   Yönetici: antrenör hedefleri, notlar ve sporcuların gelişim karşılaştırması
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  // Koyu zemin için renk körlüğü denetiminden geçmiş sıra; renk sporcuya bağlıdır
  const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05'];
  const S = { opts: null, profiles: [], picked: [], editingId: '' };
  const esc = (s) => S.opts.escapeHtml(s);
  const week = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });

  function trendText(p) {
    if (p.last30 === null) return '—';
    if (p.previous30 === null) return p.last30.toFixed(2);
    const d = p.last30 - p.previous30;
    const arrow = Math.abs(d) < 0.05 ? '→' : d > 0 ? '▲' : '▼';
    return `${p.last30.toFixed(2)} ${arrow} ${d > 0 ? '+' : ''}${d.toFixed(2)}`;
  }

  function goalText(p) {
    if (!p.goals.length) return '—';
    return p.goals
      .map((g) => {
        const name = g.type === 'weeklyArrows' ? 'Bu hafta ok' : S.opts.getDiscipline(g.disciplineId)?.shortName || '';
        return `<div>${esc(name)}: ${g.value}/${g.target}${g.value >= g.target ? ' ✓' : ''}</div>`;
      })
      .join('');
  }

  // ---- Karşılaştırma grafiği ----------------------------------------------
  function renderCompare() {
    const slots = S.picked.map((id) => S.profiles.find((p) => p.id === id) || null);
    const chosen = slots.map((p, i) => ({ p, color: COLORS[i] })).filter((x) => x.p);
    $('compare-box').classList.toggle('hidden', chosen.length === 0);
    if (!chosen.length) return;
    const weeks = chosen[0].p.weekly;
    const values = chosen.flatMap(({ p }) => p.weekly.map((w) => w.average).filter((v) => v !== null));
    $('compare-legend').innerHTML = chosen
      .map(({ p, color }) => `<span><i style="background:${color}"></i>${esc(p.name)}</span>`)
      .join('');
    $('compare-table').innerHTML = `
      <thead><tr><th>Hafta</th>${chosen.map(({ p }) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead>
      <tbody>${weeks
        .map(
          (w, i) =>
            `<tr><td class="mono">${week(w.start)}</td>${chosen
              .map(({ p }) => `<td class="mono">${p.weekly[i].average === null ? '—' : `${p.weekly[i].average.toFixed(2)} (${p.weekly[i].arrows} ok)`}</td>`)
              .join('')}</tr>`
        )
        .join('')}</tbody>`;
    if (!values.length) {
      $('compare-chart').innerHTML = '<div class="empty-state">Seçilen sporcuların son 12 haftada atışı yok.</div>';
      return;
    }

    const W = 720;
    const H = 260;
    const pad = { l: 40, r: 16, t: 14, b: 30 };
    const min = Math.max(0, Math.floor(Math.min(...values) - 0.5));
    const max = Math.min(10, Math.max(min + 1, Math.ceil(Math.max(...values))));
    const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / (weeks.length - 1);
    const y = (v) => pad.t + ((max - v) * (H - pad.t - pad.b)) / (max - min);
    const step = max - min > 5 ? 2 : 1;
    const ticks = Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, i) => min + i * step);
    const lines = chosen
      .map(({ p, color }) => {
        const pts = p.weekly.map((w, i) => ({ i, v: w.average })).filter((d) => d.v !== null);
        // Atış yapılmayan haftada çizgi kesilir
        let d = '';
        pts.forEach((pt, n) => {
          d += `${n > 0 && pts[n - 1].i === pt.i - 1 ? 'L' : 'M'}${x(pt.i).toFixed(1)} ${y(pt.v).toFixed(1)}`;
        });
        return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${pts
          .map((pt) => `<circle cx="${x(pt.i).toFixed(1)}" cy="${y(pt.v).toFixed(1)}" r="4.5" fill="${color}" stroke="#071224" stroke-width="2"/>`)
          .join('')}`;
      })
      .join('');
    $('compare-chart').innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Haftalık ok ortalaması karşılaştırması. Değerler aşağıdaki tabloda.">
        ${ticks.map((t) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" class="cmp-grid"/><text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
        ${weeks.map((w, i) => (i % 2 === 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${week(w.start)}</text>` : '')).join('')}
        <line id="cmp-cross" class="cmp-cross" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
        ${lines}
      </svg>
      <div id="cmp-tip" class="cmp-tip hidden"></div>`;

    const svg = $('compare-chart').querySelector('svg');
    const tip = $('cmp-tip');
    const cross = $('cmp-cross');
    svg.addEventListener('pointermove', (e) => {
      const box = svg.getBoundingClientRect();
      const px = ((e.clientX - box.left) / box.width) * W;
      const i = Math.max(0, Math.min(weeks.length - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (weeks.length - 1))));
      cross.setAttribute('x1', x(i));
      cross.setAttribute('x2', x(i));
      cross.setAttribute('visibility', 'visible');
      tip.innerHTML = `<strong>${week(weeks[i].start)} haftası</strong>${chosen
        .map(({ p, color }) => `<div><i style="background:${color}"></i>${esc(p.name)}: ${p.weekly[i].average === null ? 'atış yok' : p.weekly[i].average.toFixed(2)}</div>`)
        .join('')}`;
      tip.classList.remove('hidden');
      const left = (x(i) / W) * box.width;
      tip.style.left = `${Math.max(0, left > box.width / 2 ? left - tip.offsetWidth - 12 : left + 12)}px`;
    });
    svg.addEventListener('pointerleave', () => {
      tip.classList.add('hidden');
      cross.setAttribute('visibility', 'hidden');
    });
  }

  function toggleCompare(id, on, checkbox) {
    if (!on) {
      S.picked = S.picked.map((x) => (x === id ? null : x));
    } else {
      const free = [0, 1, 2, 3].find((i) => !S.picked[i]);
      if (free === undefined) {
        checkbox.checked = false;
        S.opts.showToast('Aynı anda en fazla 4 sporcu karşılaştırılabilir.');
        return;
      }
      S.picked[free] = id;
    }
    renderCompare();
  }

  // ---- Hedef penceresi -----------------------------------------------------
  function openGoals(id) {
    const p = S.profiles.find((x) => x.id === id);
    if (!p) return;
    S.editingId = id;
    const goals = p.coach?.goals || {};
    $('coach-title').textContent = `${p.name}: hedefler ve not`;
    $('coach-weekly').value = goals.weeklyArrows || '';
    $('coach-note').value = p.coach?.note || '';
    $('coach-scores').innerHTML = S.opts
      .getDisciplines()
      .map(
        (d) => `
        <label class="form-section-label">${esc(d.shortName)} hedef puanı (en çok ${d.maxScore})
          <input class="input-field" type="number" min="0" max="${d.maxScore}" step="1" data-disc="${d.id}" value="${goals.targetScores?.[d.id] || ''}" />
        </label>`
      )
      .join('');
    $('coach-modal').classList.remove('hidden');
  }

  const closeGoals = () => $('coach-modal').classList.add('hidden');

  function init(opts) {
    S.opts = opts;
    $('coach-close').addEventListener('click', closeGoals);
    $('coach-modal').addEventListener('click', (e) => {
      if (e.target === $('coach-modal')) closeGoals();
    });
    $('coach-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetScores = {};
      $('coach-scores')
        .querySelectorAll('[data-disc]')
        .forEach((inp) => {
          targetScores[inp.dataset.disc] = inp.value;
        });
      try {
        const resp = await opts.adminFetch(`/api/admin/profiles/${encodeURIComponent(S.editingId)}/coach`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weeklyArrows: $('coach-weekly').value, targetScores, note: $('coach-note').value }),
        });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error);
        closeGoals();
        opts.showToast('Hedefler kaydedildi. Sporcu bunları Profilim ekranında görür.', 'success');
        opts.reload();
      } catch (err) {
        opts.showToast(err.message || 'Hedefler kaydedilemedi.', 'error');
      }
    });
  }

  window.ArcheryCoach = {
    init,
    trendText,
    goalText,
    openGoals,
    toggleCompare,
    isPicked: (id) => S.picked.includes(id),
    update(profiles) {
      S.profiles = profiles;
      renderCompare();
    },
  };
})();
