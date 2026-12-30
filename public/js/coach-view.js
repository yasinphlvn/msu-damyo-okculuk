/* ==========================================================================
   Antrenör ekranı: bir sporcunun son değerlendirmesi, ayar geçmişi, okları,
   yükü, müsabakası ve haftalık planı. Antrenör öneriyi ve planı buradan onaylar.
   ========================================================================== */

(function () {
  'use strict';

  const T = window.Tuning;
  const R = window.TrainingRules;
  const { escapeHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const V = { opts: null, id: '', data: null, source: '', tasks: null };

  const headers = { 'Content-Type': 'application/json' };
  const url = (part) => `/api/admin/profiles/${encodeURIComponent(V.id)}/${part}`;
  const plotted = () => V.data.athlete.sessions.filter((s) => s.plot).map((s) => ({ id: s.id, disciplineId: s.disciplineId, updatedAt: s.updatedAt, ends: s.plot }));
  const loadNow = () => R.loadStatus(R.dailyArrows(V.data.athlete.sessions, V.data.athlete.diary), Date.now());

  function chosenReview() {
    const list = plotted();
    if (!list.length) return null;
    const at = Math.max(0, list.findIndex((s) => s.id === V.source));
    const session = list[at];
    const discipline = V.opts.getDisciplines()[session.disciplineId];
    const type = T.bowTypeOf(session.disciplineId);
    const bow = V.data.athlete.bows[type];
    const previous = list.slice(at + 1).filter((s) => s.disciplineId === session.disciplineId).slice(0, 3).map((s) => s.ends);
    return { list, session, discipline, type, bow, result: T.evaluate({ ends: session.ends, discipline, bow, previous }) };
  }

  // ---- Bölümler -----------------------------------------------------------------
  function reviewHtml(review) {
    if (!review) return '<p class="lab-lead">Bu sporcu henüz hedefte ok yeri işaretlemedi.</p>';
    const { list, session, discipline, result } = review;
    const { action, findings, stats } = result;
    const advice = V.data.athlete.advice;
    const given = advice?.sessionId === session.id ? advice : null;
    return `
      <select id="cv-source" class="input-field lab-select" aria-label="Hangi atış?">
        ${list.map((s) => `<option value="${escapeHtml(s.id)}" ${s === session ? 'selected' : ''}>${window.ShotView.dateText(s.updatedAt)}, ${escapeHtml(V.opts.getDisciplines()[s.disciplineId].shortName)}</option>`).join('')}
      </select>
      <section class="lab-action is-${action.kind}">
        <h3>${escapeHtml(action.title)}</h3>
        <p>${escapeHtml(action.body)}</p>
        ${action.why ? `<p class="lab-why">${escapeHtml(action.why)}</p>` : ''}
      </section>
      ${window.ShotView.groupHtml(session.ends, discipline, stats)}
      ${window.ShotView.findingsHtml(findings)}
      <form id="cv-advice" class="cv-form">
        <label class="form-section-label">Bu atış için notun<textarea class="input-field" name="note" rows="2" maxlength="500">${escapeHtml(given?.note || '')}</textarea></label>
        ${given ? `<p class="profile-hint">${given.status === 'approved' ? 'Öneriyi onayladın.' : 'Not gönderdin.'} ${window.ShotView.dateText(given.at)}</p>` : ''}
        <div class="lab-links">
          <button type="submit" class="btn-primary" value="approved">Öneriyi onayla</button>
          <button type="submit" class="btn-secondary" value="note">Yalnızca notu gönder</button>
        </div>
      </form>`;
  }

  function loadHtml() {
    const { diary, showShoulder } = V.data.athlete;
    const load = loadNow();
    const shoulder = Object.entries(diary).filter(([, e]) => e.shoulder !== undefined).sort(([a], [b]) => b.localeCompare(a)).slice(0, 7);
    const day = (d) => d.split('-').reverse().slice(0, 2).join('.');
    return `
      <p class="lab-lead"><strong>${escapeHtml(load.title)}.</strong> Son 7 gün ${load.week} ok, önceki dört haftanın ortalaması ${load.usual} ok.</p>
      ${showShoulder
        ? `<p class="lab-lead"><strong>Omuz:</strong> ${shoulder.length ? shoulder.map(([d, e]) => `${day(d)} ${R.SHOULDER[e.shoulder].toLocaleLowerCase('tr-TR')}`).join(', ') : 'henüz kayıt yok'}</p>`
        : '<p class="profile-hint">Sporcu omuz durumunu paylaşmıyor.</p>'}`;
  }

  function eventHtml() {
    const { event, sessions } = V.data.athlete;
    if (!event) return '<p class="lab-lead">Kayıtlı müsabaka yok.</p>';
    const discipline = V.opts.getDisciplines()[event.disciplineId];
    const left = R.daysUntil(event.date, Date.now());
    const range = window.ScoreForecast.predict({ sessions, discipline, now: Date.now() });
    return `<p class="lab-lead"><strong>${escapeHtml(event.name)}</strong>, ${left >= 0 ? `${left} gün kaldı` : 'geçti'}, ${escapeHtml(discipline.shortName)}.
      ${event.target ? `Hedefi ${event.target}.` : ''} ${range.low !== undefined ? `Son atışlarına göre beklenen aralık ${range.low} - ${range.high}.` : 'Puan aralığı için yeterli oturum yok.'}</p>`;
  }

  function pressureHtml() {
    const P = window.PressureRules;
    const { pressure } = V.data.athlete;
    if (!pressure.length) return '<p class="lab-lead">Bu sporcu henüz Baskı Antrenmanı yapmadı.</p>';
    const id = pressure.slice(-1)[0].d; // en son çalıştığı kategori
    const result = P.analyze(pressure, id);
    const { title, body, note } = P.verdict(result.compared);
    return `
      <p class="profile-hint">${escapeHtml(V.opts.getDisciplines()[id].name)}</p>
      <p class="lab-lead"><strong>${escapeHtml(title)}.</strong> ${escapeHtml(body)}</p>
      ${note ? `<p class="lab-why">${escapeHtml(note)}</p>` : ''}
      <p class="lab-lead">${result.kinds.map((k) => `${k.name}: ${k.wins} / ${k.total}`).join(', ')}</p>`;
  }

  /** Bütün hazır çalışmalar; yay türüne uymayanlar listelenmez. */
  function drillOptions(type) {
    return Object.entries(R.DRILLS)
      .filter(([, d]) => !d.bow || d.bow === type)
      .map(([id, d]) => `<option value="${id}">${escapeHtml(d.title)}</option>`)
      .join('');
  }

  function planHtml(type) {
    const { plan } = V.data.athlete;
    const current = plan && !R.planExpired(plan, Date.now()) ? plan : null;
    const state = !current ? 'Taslak uygulamanın önerisidir, onaylayınca sporcuya gider.' : current.status === 'approved' ? 'Plan onaylı. Değiştirip yeniden kaydedebilirsin.' : 'Sporcu bu planı hazırladı, onayını bekliyor.';
    return `
      <form id="cv-plan" class="cv-form">
        <p class="profile-hint">${state}</p>
        ${V.tasks.map((t, i) => `
          <fieldset class="cv-task" data-row="${i}">
            <input class="input-field" name="title" value="${escapeHtml(t.title)}" maxlength="80" aria-label="Çalışma adı" required>
            <textarea class="input-field" name="detail" rows="3" maxlength="400" aria-label="Açıklama">${escapeHtml(t.detail)}</textarea>
            <div class="cv-task-foot">
              <label>Haftada <input class="input-field" name="target" type="number" min="1" max="14" value="${t.target}" required> kez</label>
              ${t.done ? `<span>${t.done} kez yaptı</span>` : ''}
              <button type="button" class="btn-secondary" data-remove="${i}">Çıkar</button>
            </div>
            ${R.DRILLS[t.drill]?.strength ? '<p class="lab-why">Güç çalışması. Sporcunun yaşına, yay sertliğine ve sağlığına uygunsa onayla.</p>' : ''}
          </fieldset>`).join('')}
        <div class="extra-row"><select id="cv-drill" class="input-field" aria-label="Eklenecek çalışma">${drillOptions(type)}<option value="">Kendi çalışmam</option></select><button type="button" class="btn-secondary" data-add>Ekle</button></div>
        <label class="form-section-label">Plan notu<textarea class="input-field" name="planNote" rows="2" maxlength="300">${escapeHtml(V.note)}</textarea></label>
        <button type="submit" class="btn-primary">Planı onayla ve gönder</button>
      </form>`;
  }

  function render() {
    const review = chosenReview();
    const type = review?.type || T.bowTypeOf(V.data.athlete.sessions[0]?.disciplineId || 'recurve');
    const bow = V.data.athlete.bows[type];
    const numbered = plotted().filter((s) => s.ends.some((e) => e.nums));
    const arrowDiscipline = numbered[0] && V.opts.getDisciplines()[numbered[0].disciplineId];
    const rows = arrowDiscipline ? window.ShotView.arrowRows(numbered, arrowDiscipline.id, V.data.athlete.bows[T.bowTypeOf(arrowDiscipline.id)]) : [];
    const openNow = V.open || { review: true, plan: true };
    const section = (key, title, body) => `<details class="cv-section" data-key="${key}" ${openNow[key] ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
    // Sporcunun en son attığı kategori
    const growth = V.opts.getDisciplines()[V.data.athlete.sessions[0]?.disciplineId];
    const analysis = growth && window.Insights.analyze({ sessions: V.data.athlete.sessions, discipline: growth, bow: V.data.athlete.bows[T.bowTypeOf(growth.id)], now: Date.now() });
    const ofGrowth = (html) => (growth ? `<p class="profile-hint">${escapeHtml(growth.name)}</p>${html()}` : '<p class="lab-lead">Henüz oturum yok.</p>');
    const growthHtml = ofGrowth(() => window.ShotView.insightsHtml(analysis, growth));
    const forecastHtml = ofGrowth(() => window.ShotView.forecastHtml(window.ScoreForecast.predict({ sessions: V.data.athlete.sessions, discipline: growth, now: Date.now() }), growth, analysis.trend.kind));
    $('cv-title').textContent = V.data.athlete.name;
    $('cv-body').innerHTML = [
      section('review', 'Atış değerlendirmesi', reviewHtml(review)),
      section('growth', 'Gelişim analizi', growthHtml),
      section('plan', 'Haftalık plan', planHtml(type)),
      section('load', 'Ok yükü', loadHtml()),
      section('event', 'Müsabaka', eventHtml()),
      section('pressure', 'Baskı altındaki başarı', pressureHtml()),
      section('forecast', 'Yarışma tahmini', forecastHtml),
      section('bow', 'Yay ayarı geçmişi', window.ShotView.historyHtml({ bow, type, sessions: plotted(), disciplines: V.opts.getDisciplines() }) || '<p class="lab-lead">Kayıtlı ayar değişikliği yok.</p>'),
      section('care', 'Malzeme bakımı', window.GearCare.coachHtml(V.data.athlete)),
      section('arrows', 'Numaralı oklar', rows.length ? window.ShotView.arrowsHtml(rows, arrowDiscipline) : '<p class="lab-lead">Yeterli numaralı atış yok.</p>'),
    ].join('');
  }

  // ---- Kayıt -------------------------------------------------------------------------
  function apply(data) {
    V.data = data;
    const { plan } = data.athlete;
    const current = plan && !R.planExpired(plan, Date.now()) ? plan : null;
    V.tasks = (current ? current.tasks : data.planDraft).map((t) => ({ ...t }));
    V.note = current?.note || '';
  }

  /** Yeniden çizmeden önce formdaki yazılanları ve açık bölümleri saklar */
  function keepEdits() {
    V.open = Object.fromEntries([...document.querySelectorAll('#cv-body .cv-section')].map((s) => [s.dataset.key, s.open]));
    document.querySelectorAll('#cv-plan .cv-task').forEach((row) => {
      const task = V.tasks[Number(row.dataset.row)];
      for (const name of ['title', 'detail', 'target']) task[name] = row.querySelector(`[name="${name}"]`).value;
    });
    V.note = $('cv-plan').elements.planNote.value;
  }

  async function send(part, body) {
    try {
      const data = await (await V.opts.adminFetch(url(part), { method: 'PUT', headers, body: JSON.stringify(body) })).json();
      if (!data.ok) throw new Error(data.error);
      return data;
    } catch (err) {
      V.opts.showToast(err.message || 'Kaydedilemedi.', 'error');
      return null;
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    keepEdits();
    if (e.target.id === 'cv-advice') {
      const review = chosenReview();
      const status = e.submitter?.value === 'note' ? 'note' : 'approved';
      const data = await send('advice', { sessionId: review.session.id, title: review.result.action.title, status, note: e.target.elements.note.value });
      if (!data) return;
      V.data = data; // plandaki kaydedilmemiş düzenleme korunur
      V.opts.showToast(status === 'approved' ? 'Öneri onaylandı. Sporcu değerlendirmesinde görür.' : 'Not gönderildi.', 'success');
    } else {
      const data = await send('plan', { tasks: V.tasks.map(({ id, drill, title, detail, target }) => ({ id, drill, title, detail, target })), note: V.note });
      if (!data) return;
      apply(data);
      V.opts.showToast('Plan onaylandı ve sporcuya gönderildi.', 'success');
    }
    render();
    V.opts.reload();
  }

  function onClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'cv-close') {
      $('coach-view').classList.add('hidden');
    } else if (btn.dataset.remove !== undefined) {
      keepEdits();
      V.tasks.splice(Number(btn.dataset.remove), 1);
      render();
    } else if (btn.dataset.add !== undefined) {
      const id = $('cv-drill').value;
      keepEdits();
      const drill = R.DRILLS[id];
      V.tasks.push(drill ? { drill: id, title: drill.title, detail: drill.detail, target: drill.target } : { drill: null, title: '', detail: '', target: 1 });
      render();
      document.querySelector('#cv-plan .cv-task:last-of-type [name="title"]').focus();
    }
  }

  async function open(id) {
    V.id = id;
    V.source = '';
    V.open = null;
    try {
      const data = await (await V.opts.adminFetch(url('training'))).json();
      if (!data.ok) throw new Error(data.error);
      apply(data);
    } catch (err) {
      V.opts.showToast(err.message || 'Sporcu bilgisi açılamadı.', 'error');
      return;
    }
    render();
    $('coach-view').classList.remove('hidden');
    $('coach-view').scrollTop = 0;
    $('cv-close').focus({ preventScroll: true });
  }

  function init(opts) {
    V.opts = opts;
    $('coach-view').addEventListener('click', onClick);
    $('coach-view').addEventListener('submit', onSubmit);
    $('coach-view').addEventListener('change', (e) => {
      if (e.target.id !== 'cv-source') return;
      keepEdits();
      V.source = e.target.value;
      render();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') $('coach-view').classList.add('hidden');
    });
  }

  window.CoachView = { init, open };
})();
