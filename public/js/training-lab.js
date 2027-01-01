/* ==========================================================================
   Antrenmanım ekranı: haftalık plan, gelişim, yük ve yorgunluk, müsabaka hazırlığı, yarışma tahmini.
   Kurallar training-rules.js içindedir; burası yalnızca gösterir ve kaydeder.
   ========================================================================== */

(function () {
  'use strict';

  const R = window.TrainingRules;
  const { escapeHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const Lab = { opts: null, tab: 'plan', returnFocus: null, editingEvent: false, busy: false };

  const signedIn = () => Boolean(window.ArcheryProfile.getToken());
  const training = () => window.ArcheryProfile.getTraining();
  const sessions = () => window.ArcheryProfile.getSessions();
  const today = () => R.dayOf(Date.now());
  const dayText = (day, options = { day: 'numeric', month: 'long' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { timeZone: 'UTC', ...options });
  const loadNow = () => R.loadStatus(R.dailyArrows(sessions(), training().diary), Date.now());
  const shoulderToday = () => training().diary[today()]?.shoulder;

  // ---- Plan --------------------------------------------------------------------
  function taskHtml(task, approved) {
    const locked = task.strength && !approved;
    const finished = task.done >= task.target;
    return `
      <li class="plan-task ${finished ? 'is-done' : ''}">
        <strong>${escapeHtml(task.title)}</strong>
        ${task.why ? `<small>${escapeHtml(task.why)}</small>` : ''}
        <p>${escapeHtml(task.detail)}</p>
        ${locked
          ? '<p class="lab-why">Güç çalışması olduğu için antrenörün planı onaylayınca açılır.</p>'
          : `<div class="plan-count">
              <button type="button" class="btn-secondary" data-task="${task.id}" data-done="${task.done - 1}" ${task.done === 0 ? 'disabled' : ''} aria-label="${escapeHtml(task.title)}: bir tekrarı geri al">−</button>
              <b>${task.done} / ${task.target}</b>
              <button type="button" class="btn-secondary" data-task="${task.id}" data-done="${task.done + 1}" ${finished ? 'disabled' : ''}>${finished ? 'Tamamlandı' : 'Yaptım'}</button>
            </div>`}
      </li>`;
  }

  function planHtml() {
    const { plan } = training();
    const expired = R.planExpired(plan, Date.now());
    const pain = shoulderToday() >= 1 ? `<p class="wa-rule-note">Bugün omzunu "${R.SHOULDER[shoulderToday()]}" olarak işaretledin. ${R.shoulderAdvice(shoulderToday())}</p>` : '';
    if (!plan || expired) {
      return `
        <p class="lab-lead">${plan ? 'Geçen haftanın planı bitti.' : 'Bu haftanın çalışmaları son atış değerlendirmenden, ok yükünden ve müsabaka tarihinden hazırlanır.'}${window.Club.isSolo ? '' : ' Antrenörün planı kendi ekranında görür, değiştirebilir ve onaylar.'}</p>
        <button type="button" class="btn-primary" data-act="make-plan">Bu haftanın planını hazırla</button>
        ${sessions().some((s) => s.plot) ? '' : '<p class="profile-hint lab-gap">Henüz yeri işaretlenmiş atışın yok; plan şimdilik genel çalışmalardan oluşur.</p>'}`;
    }
    const approved = plan.status === 'approved';
    const until = R.dayOf(Date.parse(plan.startedAt) + 6 * 24 * 60 * 60 * 1000);
    return `
      ${pain}
      <section class="lab-coach ${approved ? '' : 'is-waiting'}">
        <h3>${window.Club.isSolo ? 'Bu haftanın planı' : approved ? 'Antrenörün planı onayladı' : 'Antrenör onayı bekliyor'}</h3>
        <p>${approved ? '' : 'Beklerken teknik çalışmalara başlayabilirsin. '}Plan ${dayText(until)} gününe kadar geçerli.</p>
        ${plan.note ? `<p translate="no">${escapeHtml(plan.note)}</p>` : ''}
      </section>
      <ul class="lab-findings">${plan.tasks.map((t) => taskHtml(t, approved)).join('')}</ul>
      ${approved && !window.Club.isSolo ? '' : '<button type="button" class="btn-secondary" data-act="make-plan">Planı yeniden hazırla</button>'}
      <p class="profile-hint">${window.Club.isSolo ? 'Ağrı hissedersen çalışmayı bırak. Güç çalışmasına ilk kez başlıyorsan bir antrenörden göstermesini iste.' : 'Ağrı hissedersen çalışmayı bırak ve antrenörüne söyle.'}</p>`;
  }

  // ---- Gelişim ------------------------------------------------------------------------
  function growthHtml() {
    const disciplines = Lab.opts.getDisciplines();
    const ids = [...new Set(sessions().map((s) => s.disciplineId))].filter((id) => disciplines[id]);
    if (ids.length === 0) return '<p class="lab-lead">Gelişim analizi için önce birkaç oturum atman gerekir.</p>';
    const id = ids.includes(Lab.growth) ? Lab.growth : ids[0]; // en son atılan kategori başta
    return `${categoryChips(ids, id)}${window.ShotView.insightsHtml(analysisOf(disciplines[id]), disciplines[id])}`;
  }

  function analysisOf(discipline) {
    const bow = window.ArcheryProfile.getBows()[window.Tuning.bowTypeOf(discipline.id)] || null;
    return window.Insights.analyze({ sessions: sessions(), discipline, bow, now: Date.now() });
  }

  function categoryChips(ids, chosen) {
    if (ids.length < 2) return '';
    const names = Lab.opts.getDisciplines();
    return `<div class="chip-row lab-types">${ids.map((d) => `<button type="button" class="chip-btn ${d === chosen ? 'active' : ''}" aria-pressed="${d === chosen}" data-growth="${d}">${escapeHtml(names[d].shortName)}</button>`).join('')}</div>`;
  }

  // ---- Yarışma tahmini ------------------------------------------------------------
  const forecastOf = (discipline) => window.ScoreForecast.predict({ sessions: sessions(), discipline, now: Date.now() });

  function forecastHtml() {
    const disciplines = Lab.opts.getDisciplines();
    const { event } = training();
    const next = event && R.daysUntil(event.date, Date.now()) >= 0 ? event : null;
    const ids = [...new Set([...(next ? [next.disciplineId] : []), ...sessions().map((s) => s.disciplineId)])].filter((id) => disciplines[id]);
    if (ids.length === 0) return '<p class="lab-lead">Yarışma tahmini için önce birkaç oturum atman gerekir.</p>';
    const id = ids.includes(Lab.growth) ? Lab.growth : ids[0]; // yaklaşan müsabakanın kategorisi başta
    const discipline = disciplines[id];
    const result = forecastOf(discipline);
    return `
      ${categoryChips(ids, id)}
      ${window.ShotView.forecastHtml(result, discipline, analysisOf(discipline).trend.kind)}
      ${result.low !== undefined ? '<button type="button" class="btn-secondary lab-gap" data-tl="growth">Bu kaybı azaltacak adımlar</button>' : ''}`;
  }

  // ---- Yük ------------------------------------------------------------------------
  function chartHtml(load) {
    const max = Math.max(1, ...load.chart.map((d) => d.arrows));
    const total = load.chart.reduce((sum, d) => sum + d.arrows, 0);
    return `
      <h3 class="form-section-label">Son 28 gün, günlük ok</h3>
      <div class="load-chart" role="img" aria-label="Son 28 günde toplam ${total} ok, en yoğun gün ${max} ok">
        ${load.chart.map((d, i) => `<i class="${i >= 21 ? 'is-week' : ''}" style="height:${Math.round((d.arrows / max) * 100)}%" title="${dayText(d.day)}: ${d.arrows} ok"></i>`).join('')}
      </div>
      <div class="load-axis"><span>${dayText(load.chart[0].day, { day: 'numeric', month: 'short' })}</span><span>En yoğun gün: ${total ? max : 0} ok</span><span>Bugün</span></div>`;
  }

  function loadHtml() {
    const load = loadNow();
    const t = training();
    const entry = t.diary[today()] || {};
    const level = entry.shoulder;
    return `
      <section class="lab-action is-${load.kind === 'spike' || load.kind === 'rest' ? 'sight' : 'keep'}">
        <h3>${escapeHtml(load.title)}</h3>
        <p>${escapeHtml(load.body)}</p>
      </section>
      ${chartHtml(load)}
      <form id="extra-form" class="lab-gap">
        <label class="form-section-label" for="extra-arrows">Bugün uygulamaya girmediğin oklar</label>
        <div class="extra-row"><input id="extra-arrows" class="input-field" inputmode="numeric" maxlength="4" value="${entry.extra || ''}" placeholder="0"><button type="submit" class="btn-secondary">Kaydet</button></div>
      </form>
      <h3 class="form-section-label lab-gap">Omzun nasıl?</h3>
      ${t.shoulderConsent
        ? `
          <div class="chip-row">${R.SHOULDER.map((label, i) => `<button type="button" class="chip-btn ${level === i ? 'active' : ''}" aria-pressed="${level === i}" data-shoulder="${i}">${label}</button>`).join('')}</div>
          ${level ? `<p class="wa-rule-note lab-gap" role="status">${R.shoulderAdvice(level)}</p>` : ''}
          <p class="profile-hint lab-gap club-only">${t.shareShoulder ? 'Antrenörün bu kayıtları görebilir.' : 'Bu kayıtlar antrenör ekranında görünmez.'}</p>
          <div class="lab-links">
            <button type="button" class="btn-secondary club-only" data-consent="${t.shareShoulder ? 'keep' : 'share'}">${t.shareShoulder ? 'Paylaşımı kapat' : 'Antrenörümle paylaş'}</button>
            <button type="button" class="btn-secondary" data-consent="off">İzni kaldır ve kayıtları sil</button>
          </div>`
        : `
          <p class="lab-lead">Omuz durumu sağlık verisidir ve isteğe bağlıdır. İzin verirsen profilinle birlikte sunucuda ve yöneticinin Google Drive yedeğinde saklanır. Antrenörün ve yönetici onu ancak ayrıca paylaşırsan görür. İznini istediğin an geri alıp kayıtları silebilirsin. <a href="/acik-riza#omuz" target="_blank">Açık rıza metni</a></p>
          <button type="button" class="btn-secondary" data-consent="keep">Açık rıza veriyorum</button>`}
      <p class="profile-hint">Bu ekran teşhis koymaz. Uyarı sınırı (alışılanın 1,3 katı) genç tenisçilerle yapılan bir araştırmadan alınmıştır; okçulukta kesin sınır değildir.</p>`;
  }

  // ---- Müsabaka --------------------------------------------------------------------
  function eventFormHtml(event) {
    const list = Object.values(Lab.opts.getDisciplines()).sort((a, b) => a.order - b.order);
    return `
      <form id="event-form" class="event-form">
        <label class="form-section-label">Müsabakanın adı<input class="input-field" name="name" maxlength="80" required value="${escapeHtml(event?.name || '')}"></label>
        <label class="form-section-label">Tarih<input class="input-field" name="date" type="date" required min="${today()}" value="${event?.date || ''}"></label>
        <label class="form-section-label">Kategori
          <select class="input-field" name="disciplineId">${list.map((d) => `<option value="${d.id}" ${event?.disciplineId === d.id ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('')}</select>
        </label>
        <label class="form-section-label">Hedef puanın (isteğe bağlı)<input class="input-field" name="target" inputmode="numeric" maxlength="3" value="${event?.target || ''}"></label>
        <button type="submit" class="btn-primary">Kaydet</button>
        ${event ? '<button type="button" class="btn-secondary" data-act="cancel-event">Vazgeç</button>' : ''}
      </form>`;
  }

  function targetText(target, range) {
    if (!target) return '';
    if (target > range.high) return `Hedefin ${target}, son atışlarına göre aralığın üstünde. Uzun vadeli hedef olarak tut, bu müsabaka için ${range.high} daha gerçekçi.`;
    if (target < range.low) return `Hedefin ${target}, son atışlarının altında. ${range.middle} ve üstünü hedefleyebilirsin.`;
    return `Hedefin ${target}, son atışlarına göre gerçekçi.`;
  }

  function eventHtml() {
    const { event } = training();
    if (!event || Lab.editingEvent) {
      return `${event ? '' : '<p class="lab-lead">Müsabakanı ekle; geri sayım, gerçekçi puan aralığın ve o haftaya uygun hazırlık adımları burada görünsün.</p>'}${eventFormHtml(event)}`;
    }
    const now = Date.now();
    const discipline = Lab.opts.getDisciplines()[event.disciplineId];
    const left = R.daysUntil(event.date, now);
    const phase = R.eventPhase(left);
    const range = forecastOf(discipline);
    const done = R.rehearsals(sessions(), discipline, now);
    return `
      <section class="event-head">
        <b>${left > 0 ? left : left === 0 ? 'Bugün' : 'Bitti'}</b>
        <div><strong>${escapeHtml(event.name)}</strong><span>${left > 0 ? 'gün kaldı, ' : ''}${dayText(event.date, { day: 'numeric', month: 'long', year: 'numeric' })}</span><span>${escapeHtml(discipline.name)}</span></div>
      </section>
      <section class="lab-action is-keep">
        <h3>${escapeHtml(phase.title)}</h3>
        <ul class="phase-tips">${phase.tips.map((tip) => `<li>${escapeHtml(tip)}</li>`).join('')}</ul>
      </section>
      ${left >= 0 ? `
        <h3 class="form-section-label">Gerçekçi puan aralığın</h3>
        ${range.low !== undefined
          ? `<p class="score-range"><b>${range.low} - ${range.high}</b> <span>/ ${discipline.maxScore}</span></p>
             <p class="lab-lead">Son ${range.sessions} oturumuna göre, benzer koşullarda her 5 müsabakanın yaklaşık 4'ünde bu aralıkta kalman beklenir. ${escapeHtml(targetText(event.target, range))}</p>
             <button type="button" class="btn-secondary" data-act="event-forecast">Puanın nerede kaybolduğunu gör</button>`
          : `<p class="lab-lead">Hesap için son 60 günde bu kategoride en az ${range.minArrows} okluk ${range.needed} oturum gerekir. Şu an ${range.sessions} tane var.</p>`}
        <h3 class="form-section-label lab-gap">Prova</h3>
        <p class="lab-lead">Son 30 günde ${done ? `${done} tam prova attın.` : 'tam prova atmadın.'} Prova ${discipline.officialEnds} seri, ${discipline.maxArrows} oktur.</p>
        <button type="button" class="btn-primary" data-act="rehearse">Provayı hazırla</button>` : ''}
      <div class="lab-links lab-gap">
        <button type="button" class="btn-secondary" data-act="edit-event">Düzenle</button>
        <button type="button" class="btn-secondary" data-act="delete-event">Müsabakayı sil</button>
      </div>`;
  }

  // ---- Ekran ------------------------------------------------------------------------
  const PANES = { plan: planHtml, growth: growthHtml, load: loadHtml, event: eventHtml, forecast: forecastHtml };

  function render() {
    document.querySelectorAll('#training-lab .lab-tabs [data-tl]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tl === Lab.tab);
      b.setAttribute('aria-pressed', String(b.dataset.tl === Lab.tab));
    });
    $('training-lab-pane').innerHTML = signedIn()
      ? PANES[Lab.tab]()
      : `<p class="lab-lead">Plan, yük ve müsabaka hazırlığı önceki antrenmanlarını kullanır. Bunun için profilinle giriş yapman gerekir.</p>
         <button type="button" class="btn-primary" data-act="login">Giriş Yap veya Kayıt Ol</button>`;
  }

  function show(tab) {
    Lab.tab = tab;
    Lab.editingEvent = false;
    render();
    $('training-lab').scrollTop = 0;
  }

  const isOpen = () => !$('training-lab').classList.contains('hidden');

  async function open(tab) {
    Lab.returnFocus = document.activeElement;
    window.ArcheryProfile.close();
    $('training-lab').classList.remove('hidden');
    show(tab);
    $('training-lab-close').focus({ preventScroll: true });
    if (signedIn() && (await window.ArcheryProfile.refresh()) && isOpen() && !$('training-lab-pane').contains(document.activeElement)) render();
  }

  function close() {
    $('training-lab').classList.add('hidden');
    Lab.returnFocus?.focus?.({ preventScroll: true });
  }

  async function save(method, path, body, message) {
    if (Lab.busy) return;
    Lab.busy = true;
    try {
      await window.ArcheryProfile.saveTraining(method, path, body);
      Lab.editingEvent = false;
      if (message) Lab.opts.showToast(message, 'success');
      render();
    } catch (err) {
      Lab.opts.showToast(err.message, 'error');
    } finally {
      Lab.busy = false;
    }
  }

  const ACTIONS = {
    login() {
      close();
      window.ArcheryProfile.open('login');
    },
    'make-plan': () => {
      const started = training().plan?.tasks.some((t) => t.done > 0) && !R.planExpired(training().plan, Date.now());
      if (started && !confirm('Yeni plan hazırlanınca işaretlediğin tekrarlar silinir. Devam edilsin mi?')) return;
      save('POST', 'plan', {}, 'Haftalık planın hazır.');
    },
    'edit-event': () => {
      Lab.editingEvent = true;
      render();
    },
    'cancel-event': () => {
      Lab.editingEvent = false;
      render();
    },
    'delete-event': () => {
      if (confirm('Müsabaka silinsin mi?')) save('DELETE', 'event', undefined, 'Müsabaka silindi.');
    },
    'event-forecast': () => {
      Lab.growth = training().event.disciplineId;
      show('forecast');
    },
    rehearse() {
      close();
      Lab.opts.startRehearsal(training().event.disciplineId);
    },
  };

  function onClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const d = btn.dataset;
    if (btn.id === 'training-lab-close') close();
    else if (d.tl) show(d.tl);
    else if (d.act) ACTIONS[d.act]();
    else if (d.growth) {
      Lab.growth = d.growth;
      render();
    } else if (d.task) save('PUT', `plan/tasks/${d.task}`, { done: Number(d.done) });
    else if (d.shoulder) save('PUT', 'diary', { day: today(), shoulder: Number(d.shoulder) });
    else if (d.consent) {
      if (d.consent === 'off' && !confirm('Omuz kayıtların silinsin ve izin kaldırılsın mı?')) return;
      save('PUT', 'shoulder-consent', { allowed: d.consent !== 'off', share: d.consent === 'share' });
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    if (e.target.id === 'extra-form') {
      save('PUT', 'diary', { day: today(), extra: $('extra-arrows').value.trim() }, 'Ok sayısı kaydedildi.');
    } else {
      save('PUT', 'event', Object.fromEntries(new FormData(e.target)), 'Müsabaka kaydedildi.');
    }
  }

  function init(opts) {
    Lab.opts = opts;
    $('training-lab').addEventListener('click', onClick);
    $('training-lab').addEventListener('submit', onSubmit);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close();
    });
    document.querySelectorAll('.open-training-lab').forEach((b) => b.addEventListener('click', () => open(b.dataset.tl)));
  }

  window.TrainingLab = { init, open };
})();
