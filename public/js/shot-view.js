/* ==========================================================================
   Atış değerlendirmesinin ortak görünümü: grup çizimi, ayar geçmişi ve
   numaralı oklar. Sporcu ekranı ve antrenör ekranı aynı parçaları kullanır.
   ========================================================================== */

(function () {
  'use strict';

  const T = window.Tuning;
  const { escapeHtml } = window.UI;
  const dateText = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const shown = (v) => (v === null || v === undefined || v === '' ? 'boş' : typeof v === 'number' ? T.trNumber(v, 3) : v);

  /** marks: { point: [x, y], label? } */
  function targetSvg(marks, discipline, { center = null, label }) {
    // Bütün işaretleri gösterecek kadar yakınlaş
    const reach = Math.max(0.3, ...marks.flatMap((m) => m.point).map(Math.abs)) * 2.2;
    const size = Math.min(window.PlotPad.fullSize(discipline), reach);
    const unit = size / 100;
    const mark = ({ point: [x, y], label: text }) =>
      text
        ? `<circle class="plot-hit" cx="${x}" cy="${-y}" r="${unit * 4.4}"/><text class="plot-num" x="${x}" y="${-y + unit * 2}" font-size="${unit * 6}">${escapeHtml(text)}</text>`
        : `<circle class="plot-hit" cx="${x}" cy="${-y}" r="${unit * 1.3}"/>`;
    return `
      <svg class="lab-target" viewBox="${-size / 2} ${-size / 2} ${size} ${size}" role="img" aria-label="${escapeHtml(label)}">
        ${window.PlotPad.faceSvg(discipline)}
        ${marks.map(mark).join('')}
        ${center ? `<g transform="translate(${center[0]} ${-center[1]}) scale(${unit})" class="lab-center"><path d="M-9 0H9M0-9V9"/></g>` : ''}
      </svg>`;
  }

  /** Grup çizimi ve ölçüleri */
  function groupHtml(ends, discipline, stats) {
    if (!stats.center) return '';
    const cm = (v) => `${T.trNumber(Math.abs(v) * discipline.faceRadiusCm)} cm`;
    const offset = (axis, neg, pos) => (Math.abs(stats.center[axis]) * discipline.faceRadiusCm < 0.05 ? 'ortada' : `${cm(stats.center[axis])} ${stats.center[axis] < 0 ? neg : pos}`);
    const marks = ends.flatMap((e) => (e.hits || []).filter(Boolean)).map((point) => ({ point }));
    return `
      <div class="lab-figure">
        ${targetSvg(marks, discipline, { center: stats.center, label: 'Okların hedefteki dağılımı' })}
        <dl>
          <div><dt>İşaretli ok</dt><dd>${stats.arrows}</dd></div>
          <div><dt>Grup merkezi, yatay</dt><dd>${offset(0, 'solda', 'sağda')}</dd></div>
          <div><dt>Grup merkezi, dikey</dt><dd>${offset(1, 'aşağıda', 'yukarıda')}</dd></div>
          <div><dt>Okların merkeze ortalama uzaklığı</dt><dd>${cm(stats.radius)}</dd></div>
        </dl>
      </div>`;
  }

  const findingsHtml = (findings) =>
    findings.length
      ? `<h3 class="form-section-label">Diğer bulgular</h3><ul class="lab-findings">${findings.map((f) => `<li><strong>${escapeHtml(f.title)}</strong>${escapeHtml(f.body)}</li>`).join('')}</ul>`
      : '';

  /**
   * Yay ayarı geçmişi; sessions: { disciplineId, ends, updatedAt } listesi.
   * canRevert yalnızca sporcunun kendi kartında açıktır.
   */
  function historyHtml({ bow, type, sessions, disciplines, canRevert = false }) {
    const steps = T.changeSteps(bow?.log || []);
    if (steps.length === 0) return '';
    const mine = sessions.filter((s) => T.bowTypeOf(s.disciplineId) === type);
    const values = { ...bow.values };
    for (const [d, s] of Object.entries(bow.sights)) Object.assign(values, { [`sight:${d}:v`]: s.v, [`sight:${d}:h`]: s.h });
    return `
      <h3 class="form-section-label">Ayar geçmişi</h3>
      <ul class="lab-findings">
        ${steps.slice(0, 12).map((step, i) => {
          const onlySight = step.entries.every((e) => e.key.startsWith('sight:') || e.key === 'eyeToSight');
          const result = onlySight ? null : T.compareStep(steps, i, mine, disciplines);
          return `
            <li>
              <small>${dateText(step.at)}</small>
              ${step.entries.map((e) => {
                const f = T.fieldOf(type, e.key);
                const revert = canRevert && i === 0 && (values[e.key] ?? null) === e.to;
                return `<div class="log-line"><span><strong>${escapeHtml(f?.label || e.key)}</strong>${escapeHtml(shown(e.from))} yerine ${escapeHtml(shown(e.to))} ${escapeHtml(f?.unit || '')}</span>${revert ? `<button type="button" class="btn-secondary" data-revert="${escapeHtml(e.key)}">Geri dön</button>` : ''}</div>`;
              }).join('')}
              ${!onlySight && step.entries.length > 1 ? '<p class="lab-why">Aynı anda birden çok ayar değişmiş; sonucun hangisinden geldiği anlaşılamaz.</p>' : ''}
              ${result ? `<p class="lab-verdict is-${result.verdict}">${escapeHtml(result.text)}</p>` : ''}
            </li>`;
        }).join('')}
      </ul>`;
  }

  // ---- Gelişim analizi --------------------------------------------------------
  const TREND = {
    up: (t) => ['Yükseliyorsun', `Ok ortalaman ayda yaklaşık ${T.trNumber(t.change, 2)} puan artıyor.`],
    down: (t) => ['Ortalaman düşüyor', `Ok ortalaman ayda yaklaşık ${T.trNumber(-t.change, 2)} puan azalıyor. Önce ok yükünü ve son yay ayarı değişikliğini kontrol et.`],
    flat: (t) => ['Ortalaman sabit', `Son ${t.spanDays} günde rastgele dalgalanmayı aşan bir artış veya düşüş yok.`],
    waiting: (t) => ['Eğilim için erken', t.needed ? `Bu kategoride ${t.needed} oturum daha gerekir.` : 'Oturumların en az iki haftaya yayılması gerekir.'],
  };

  function trendSvg(sessions) {
    const W = 320;
    const H = 110;
    const values = sessions.map((s) => s.totalScore / s.arrowsShot);
    const min = Math.floor((Math.min(...values) - 0.1) * 2) / 2;
    const max = Math.max(min + 0.5, Math.ceil((Math.max(...values) + 0.1) * 2) / 2);
    const times = sessions.map((s) => Date.parse(s.updatedAt));
    const span = Math.max(1, times[times.length - 1] - times[0]);
    const x = (i) => 34 + ((times[i] - times[0]) / span) * (W - 46);
    const y = (v) => 10 + ((max - v) / (max - min)) * (H - 34);
    const day = (ms) => new Date(ms).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
    return `
      <svg class="trend-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Oturumların ok ortalaması: ilk ${T.trNumber(values[0], 2)}, son ${T.trNumber(values[values.length - 1], 2)}">
        ${[max, min].map((v) => `<path class="trend-grid" d="M34 ${y(v)}H${W - 8}"/><text x="28" y="${y(v) + 4}" text-anchor="end">${T.trNumber(v)}</text>`).join('')}
        <polyline points="${values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>
        ${values.map((v, i) => `<circle class="${sessions[i].mode === 'competition' ? 'is-competition' : ''}" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5"><title>${day(times[i])}: ${T.trNumber(v, 2)}</title></circle>`).join('')}
        <text x="34" y="${H - 4}">${day(times[0])}</text><text x="${W - 8}" y="${H - 4}" text-anchor="end">${day(times[times.length - 1])}</text>
      </svg>
      ${sessions.some((s) => s.mode === 'competition') ? '<p class="trend-legend"><span>Antrenman</span><span class="is-competition">Müsabaka</span></p>' : ''}`;
  }

  /** result: Insights.analyze çıktısı */
  function insightsHtml(result, discipline) {
    if (result.sessions.length === 0) {
      return `<p class="lab-lead">Bu kategoride son ${window.Insights.WINDOW_DAYS} günde en az ${window.Insights.MIN_SESSION_ARROWS} okluk oturum yok.</p>`;
    }
    const [title, body] = TREND[result.trend.kind](result.trend);
    return `
      <h3 class="form-section-label">En çok puan kazandıracak adımlar</h3>
      ${result.steps.length
        ? `<ol class="gain-steps">${result.steps.map((s) => `
            <li>
              <b>${s.gain ? `+${s.gain}` : ''}<small>${s.gain ? 'puan' : 'takip et'}</small></b>
              <div><strong>${escapeHtml(s.title)}</strong><p>${escapeHtml(s.body)}</p></div>
            </li>`).join('')}</ol>
          <p class="profile-hint">Puanlar ${discipline.maxArrows} okluk tam tur içindir ve tahmindir. Aynı oklar birden çok adımda sayılabildiği için toplanmaz.</p>`
        : '<p class="lab-lead">Şu anki verilerle öne çıkan, rastgele olmayan bir kayıp görünmüyor.</p>'}
      ${result.tighter ? `<p class="lab-lead"><strong>Grubunu %20 küçültürsen</strong> tam turda yaklaşık ${result.tighter} puan kazanırsın.</p>` : ''}
      <h3 class="form-section-label lab-gap">${escapeHtml(title)}</h3>
      <p class="lab-lead">${escapeHtml(body)}</p>
      ${result.sessions.length > 1 ? trendSvg(result.sessions) : ''}
      ${result.strengths.length ? `<h3 class="form-section-label lab-gap">Güçlü yanlar</h3><ul class="lab-findings">${result.strengths.map((s) => `<li><strong>${escapeHtml(s.title)}</strong>${escapeHtml(s.body)}</li>`).join('')}</ul>` : ''}
      ${result.missing.length ? `<h3 class="form-section-label lab-gap">Analizi derinleştirmek için</h3><ul class="phase-tips">${result.missing.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>` : ''}`;
  }

  // ---- Numaralı oklar ---------------------------------------------------------
  /** Aynı ok takımıyla atılan serilerden ok karnesi */
  function arrowRows(sessions, disciplineId, bow) {
    const since = Date.parse(bow?.arrowSetAt || 0);
    return T.arrowReport(
      sessions
        .filter((s) => s.disciplineId === disciplineId)
        .map((s) => s.ends.filter((e) => Date.parse(e.recordedAt) >= since))
    );
  }

  function arrowsHtml(rows, discipline) {
    const cm = (v) => `${T.trNumber(Math.hypot(...v) * discipline.faceRadiusCm)} cm`;
    const text = {
      off: (r) => `Bu ok gruptan sürekli ${r.side.join(' ve ')} ayrılıyor (ortalama ${cm(r.center)}).`,
      wide: () => 'Bu ok diğerlerinden belirgin biçimde daha dağınık vuruyor.',
      fine: () => 'Grupla birlikte.',
      waiting: (r) => (r.shots < T.ARROW_MIN_SHOTS ? `Karar için ${T.ARROW_MIN_SHOTS - r.shots} atış daha gerekir.` : 'Karşılaştırmak için diğer oklarla da atış gerekir.'),
    };
    const bad = rows.filter((r) => r.verdict === 'off' || r.verdict === 'wide');
    const ready = rows.some((r) => r.verdict !== 'waiting');
    const numbers = bad.map((r) => r.num).join(', ');
    const head = bad.length
      ? { kind: 'sight', title: bad.length === 1 ? `${numbers} numaralı oku ayır` : `Şu okları ayır: ${numbers}`, body: 'Tüyünü, gezini, ucunu ve düzlüğünü kontrol et; ağırlığını takımın geri kalanıyla karşılaştır. Çatlak veya ezik varsa o oku bir daha atma. Sorun yoksa gezini çevirip yeniden dene.' }
      : ready
        ? { kind: 'keep', title: 'Ayrılan ok yok', body: 'Yeterince atılan oklar grupla birlikte vuruyor.' }
        : { kind: 'need', title: 'Biraz daha atış gerekir', body: `Her ok için en az ${T.ARROW_MIN_SHOTS} numaralı atış işaretle. Aynı oku farklı günlerde de atman sonucu güvenilir yapar.` };
    const marks = rows.map((r) => ({ point: r.center, label: String(r.num) }));
    return `
      <section class="lab-action is-${head.kind}"><h3>${escapeHtml(head.title)}</h3><p>${escapeHtml(head.body)}</p></section>
      <div class="lab-arrows">
        ${targetSvg(marks, discipline, { label: 'Her okun grup merkezine göre ortalama yeri' })}
        <p class="profile-hint">Hedefin ortası grubunun merkezidir. Her numara, o okun ortalama vurduğu yeri gösterir.</p>
      </div>
      <ul class="lab-findings">
        ${rows.map((r) => `<li class="${bad.includes(r) ? 'is-bad' : ''}"><strong>${r.num} numaralı ok <small>${r.shots} atış</small></strong>${escapeHtml(text[r.verdict](r))}</li>`).join('')}
      </ul>`;
  }

  window.ShotView = { dateText, groupHtml, findingsHtml, historyHtml, arrowRows, arrowsHtml, insightsHtml };
})();
