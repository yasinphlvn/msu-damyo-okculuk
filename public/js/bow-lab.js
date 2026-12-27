/* ==========================================================================
   Yay ve Atış ekranı: atış değerlendirmesi, yay kartı ve ayar testleri.
   Kurallar tuning.js içindedir; burası yalnızca gösterir ve kaydeder.
   ========================================================================== */

(function () {
  'use strict';

  const T = window.Tuning;
  const { escapeHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const TYPES = [['recurve', 'Klasik'], ['compound', 'Makaralı']];
  const HAND_KEY = 'okzar_bow_hand_v1';

  const Lab = { opts: null, tab: 'review', type: 'recurve', source: '', test: '', answers: {}, returnFocus: null };

  const signedIn = () => Boolean(window.ArcheryProfile.getToken());
  const bowOf = (type) => window.ArcheryProfile.getBows()[type] || null;
  const dateText = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const chip = (attr, value, label, active) => `<button type="button" class="chip-btn ${active ? 'active' : ''}" aria-pressed="${active}" data-${attr}="${escapeHtml(value)}">${escapeHtml(label)}</button>`;

  /** Solak bilgisi yay kartından gelir; misafirde bu telefonda tutulur. */
  function handOf(type) {
    const saved = bowOf(type)?.hand;
    if (saved) return saved;
    try {
      return localStorage.getItem(HAND_KEY) === 'left' ? 'left' : 'right';
    } catch {
      return Lab.hand || 'right';
    }
  }

  // ---- Veriler ---------------------------------------------------------------
  /** Açık skor kartı ve profildeki yerleri işaretli oturumlar, yeniden eskiye */
  function sources() {
    const athlete = Lab.opts.getAthlete();
    const list = athlete?.ends.length ? [{ id: athlete.id, disciplineId: athlete.disciplineId, updatedAt: athlete.updatedAt, ends: athlete.ends, open: true }] : [];
    for (const s of window.ArcheryProfile.getSessions()) {
      if (s.plot && s.id !== athlete?.id) list.push({ id: s.id, disciplineId: s.disciplineId, updatedAt: s.updatedAt, ends: s.plot });
    }
    return list;
  }

  // ---- Değerlendirme ------------------------------------------------------------
  function groupSvg(ends, discipline, stats) {
    const hits = ends.flatMap((e) => (e.hits || []).filter(Boolean));
    // Bütün okları gösterecek kadar yakınlaş
    const reach = Math.max(0.3, ...hits.flat().map(Math.abs)) * 2.2;
    const size = Math.min(window.PlotPad.fullSize(discipline), reach);
    const unit = size / 100;
    const center = stats.center;
    return `
      <svg class="lab-target" viewBox="${-size / 2} ${-size / 2} ${size} ${size}" role="img" aria-label="Okların hedefteki dağılımı">
        ${window.PlotPad.faceSvg(discipline)}
        ${hits.map(([x, y]) => `<circle class="plot-hit" cx="${x}" cy="${-y}" r="${unit * 1.3}"/>`).join('')}
        ${center ? `<g transform="translate(${center[0]} ${-center[1]}) scale(${unit})" class="lab-center"><path d="M-9 0H9M0-9V9"/></g>` : ''}
      </svg>`;
  }

  function reviewHtml() {
    const list = sources();
    const disciplines = Lab.opts.getDisciplines();
    const plotButton = Lab.opts.getAthlete() ? '<button type="button" class="btn-primary" data-act="plot">Ok yerlerini işaretle</button>' : '';
    if (list.length === 0) {
      return `
        <p class="lab-lead">Değerlendirme için kayıtlı atış gerekir. Skor kartını aç, "Hedefte işaretle" ile en az 3 seri gir ve buraya dön.</p>
        ${plotButton}
        ${signedIn() ? '' : '<p class="profile-hint">Profille atarsan oturumların saklanır ve önceki atışlarınla karşılaştırılır.</p>'}`;
    }
    const at = Math.max(0, list.findIndex((s) => s.id === Lab.source));
    const chosen = list[at];
    const discipline = disciplines[chosen.disciplineId];
    const type = T.bowTypeOf(chosen.disciplineId);
    const previous = list.slice(at + 1).filter((s) => s.disciplineId === chosen.disciplineId).slice(0, 3).map((s) => s.ends);
    const { action, findings, stats } = T.evaluate({ ends: chosen.ends, discipline, bow: bowOf(type), previous });
    const cm = (v) => `${T.trNumber(Math.abs(v) * discipline.faceRadiusCm)} cm`;
    const offset = (axis, neg, pos) => (Math.abs(stats.center[axis]) * discipline.faceRadiusCm < 0.05 ? 'ortada' : `${cm(stats.center[axis])} ${stats.center[axis] < 0 ? neg : pos}`);

    return `
      ${list.length > 1 ? `
        <label class="form-section-label" for="lab-source">Hangi atış?</label>
        <select id="lab-source" class="input-field lab-select">
          ${list.map((s, i) => `<option value="${escapeHtml(s.id)}" ${i === at ? 'selected' : ''}>${s.open ? 'Açık skor kartım' : dateText(s.updatedAt)}, ${escapeHtml(disciplines[s.disciplineId].shortName)}</option>`).join('')}
        </select>` : ''}
      <section class="lab-action is-${action.kind}">
        <h3>${escapeHtml(action.title)}</h3>
        <p>${escapeHtml(action.body)}</p>
        ${action.why ? `<p class="lab-why">${escapeHtml(action.why)}</p>` : ''}
        ${action.kind === 'sight' ? '<button type="button" class="btn-secondary" data-act="to-card">Ayarladım, Yay Kartım\'a yaz</button>' : ''}
        ${chosen.open && action.kind.startsWith('need') ? plotButton : ''}
      </section>
      ${stats.center ? `
        <div class="lab-figure">
          ${groupSvg(chosen.ends, discipline, stats)}
          <dl>
            <div><dt>İşaretli ok</dt><dd>${stats.arrows}</dd></div>
            <div><dt>Grup merkezi, yatay</dt><dd>${offset(0, 'solda', 'sağda')}</dd></div>
            <div><dt>Grup merkezi, dikey</dt><dd>${offset(1, 'aşağıda', 'yukarıda')}</dd></div>
            <div><dt>Okların merkeze ortalama uzaklığı</dt><dd>${cm(stats.radius)}</dd></div>
          </dl>
        </div>` : ''}
      ${findings.length ? `<h3 class="form-section-label">Diğer bulgular</h3><ul class="lab-findings">${findings.map((f) => `<li><strong>${escapeHtml(f.title)}</strong>${escapeHtml(f.body)}</li>`).join('')}</ul>` : ''}
      <p class="profile-hint">Öneriler okların yerinden hesaplanır, kesin teşhis değildir. Her seferinde tek ayar değiştir, büyük değişikliği antrenörüne danış.</p>`;
  }

  // ---- Yay kartı ----------------------------------------------------------------
  const typeChips = () => `<div class="chip-row lab-types">${TYPES.map(([id, label]) => chip('type', id, label, Lab.type === id)).join('')}</div>`;
  const shown = (v) => (v === null || v === undefined || v === '' ? 'boş' : typeof v === 'number' ? T.trNumber(v, 3) : v);
  const inputValue = (v) => (typeof v === 'number' ? T.trNumber(v, 3) : v ?? '');

  function sightRow(distance = '', v = null, h = null) {
    const input = (name, value, label, extra = '') => `<input class="input-field" name="${name}" value="${escapeHtml(inputValue(value))}" inputmode="decimal" aria-label="${label}" ${extra}>`;
    return `<div class="sight-row">${input('distance', distance, 'Mesafe, metre', 'maxlength="3"')}${input('v', v, 'Yükseklik değeri', 'maxlength="9"')}${input('h', h, 'Yan değeri', 'maxlength="9"')}</div>`;
  }

  function logHtml(bow) {
    const steps = T.changeSteps(bow.log);
    if (steps.length === 0) return '';
    const sessions = sources();
    const mine = sessions.filter((s) => T.bowTypeOf(s.disciplineId) === Lab.type);
    const values = { ...bow.values };
    for (const [d, s] of Object.entries(bow.sights)) Object.assign(values, { [`sight:${d}:v`]: s.v, [`sight:${d}:h`]: s.h });
    return `
      <h3 class="form-section-label">Ayar geçmişi</h3>
      <ul class="lab-findings">
        ${steps.slice(0, 12).map((step, i) => {
          const onlySight = step.entries.every((e) => e.key.startsWith('sight:') || e.key === 'eyeToSight');
          const result = onlySight ? null : T.compareStep(steps, i, mine, Lab.opts.getDisciplines());
          return `
            <li>
              <small>${dateText(step.at)}</small>
              ${step.entries.map((e) => {
                const f = T.fieldOf(Lab.type, e.key);
                const canRevert = i === 0 && (values[e.key] ?? null) === e.to;
                return `<div class="log-line"><span><strong>${escapeHtml(f?.label || e.key)}</strong>${escapeHtml(shown(e.from))} yerine ${escapeHtml(shown(e.to))} ${escapeHtml(f?.unit || '')}</span>${canRevert ? `<button type="button" class="btn-secondary" data-revert="${escapeHtml(e.key)}">Geri dön</button>` : ''}</div>`;
              }).join('')}
              ${!onlySight && step.entries.length > 1 ? '<p class="lab-why">Aynı anda birden çok ayar değişmiş; sonucun hangisinden geldiği anlaşılamaz.</p>' : ''}
              ${result ? `<p class="lab-verdict is-${result.verdict}">${escapeHtml(result.text)}</p>` : ''}
            </li>`;
        }).join('')}
      </ul>`;
  }

  function cardHtml() {
    if (!signedIn()) {
      return `
        <p class="lab-lead">Yay kartın profilinde saklanır; nişangâh değerlerin, gez, buton ve diğer ayarların her cihazdan açılır.</p>
        <button type="button" class="btn-primary" data-act="login">Giriş Yap veya Kayıt Ol</button>`;
    }
    const bow = bowOf(Lab.type) || { values: {}, sights: {}, log: [] };
    const official = Object.values(Lab.opts.getDisciplines()).filter((d) => T.bowTypeOf(d.id) === Lab.type).map((d) => d.distanceM);
    const distances = [...new Set([...official, ...Object.keys(bow.sights).map(Number)])].sort((a, b) => a - b);
    const range = T.braceRange(bow.values.bowLength);
    return `
      ${typeChips()}
      <form id="bow-form">
        <h3 class="form-section-label">Hangi elinle çekiyorsun?</h3>
        <div class="chip-row" id="bow-hand">${chip('hand', 'right', 'Sağ', handOf(Lab.type) === 'right')}${chip('hand', 'left', 'Sol', handOf(Lab.type) === 'left')}</div>
        <h3 class="form-section-label lab-gap">Nişangâh değerlerim</h3>
        <div class="sight-row sight-head"><span>Mesafe (m)</span><span>Yükseklik</span><span>Yan</span></div>
        <div id="sight-rows">${distances.map((d) => sightRow(d, bow.sights[d]?.v, bow.sights[d]?.h)).join('')}</div>
        <button type="button" class="btn-secondary" data-act="add-sight">Mesafe ekle</button>
        <h3 class="form-section-label lab-gap">Yay ayarlarım</h3>
        <div class="bow-fields">
          ${T.BOW_FIELDS[Lab.type].map((f) => `
            <label>
              <span>${escapeHtml(f.label)} <small>${escapeHtml(f.unit)}</small></span>
              <input class="input-field" name="${f.key}" value="${escapeHtml(inputValue(bow.values[f.key]))}" inputmode="decimal" maxlength="9">
              ${f.hint ? `<small>${escapeHtml(f.hint)}</small>` : ''}
              ${f.key === 'braceHeight' && range ? `<small>${bow.values.bowLength} inç yay için yaygın başlangıç: ${range[0]} - ${range[1]} mm.</small>` : ''}
            </label>`).join('')}
          <label class="wide"><span>Ok</span><input class="input-field" name="arrow" value="${escapeHtml(bow.values.arrow || '')}" maxlength="80" placeholder="Marka, sertlik, boy, uç ağırlığı"></label>
        </div>
        <button type="submit" class="btn-primary">Yay Kartımı Kaydet</button>
      </form>
      ${logHtml(bow)}`;
  }

  function readForm() {
    const form = $('bow-form');
    const values = Object.fromEntries([...T.BOW_FIELDS[Lab.type].map((f) => f.key), 'arrow'].map((key) => [key, form.elements[key].value]));
    const cell = (row, name) => row.querySelector(`[name="${name}"]`).value;
    const sights = [...$('sight-rows').children].map((row) => ({ distance: cell(row, 'distance'), v: cell(row, 'v'), h: cell(row, 'h') }));
    return { hand: $('bow-hand').querySelector('.active').dataset.hand, values, sights };
  }

  async function saveCard(body, message) {
    try {
      await window.ArcheryProfile.saveBow(Lab.type, body);
      Lab.opts.showToast(message, 'success');
      render();
    } catch (err) {
      Lab.opts.showToast(err.message, 'error');
    }
  }

  function revert(key) {
    const bow = bowOf(Lab.type);
    const from = T.changeSteps(bow.log)[0].entries.find((e) => e.key === key).from;
    const values = { ...bow.values };
    const sights = Object.entries(bow.sights).map(([distance, s]) => ({ distance, ...s }));
    const [, distance, axis] = /^sight:(\d+):([vh])$/.exec(key) || [];
    if (distance) {
      let row = sights.find((s) => s.distance === distance);
      if (!row) sights.push((row = { distance, v: null, h: null }));
      row[axis] = from;
    } else values[key] = from;
    return saveCard({ hand: bow.hand, values, sights }, 'Eski değere dönüldü.');
  }

  // ---- Ayar testleri ---------------------------------------------------------------
  function testsHtml() {
    const tests = T.TESTS[Lab.type];
    const test = tests.find((t) => t.id === Lab.test);
    if (!test) {
      return `
        ${typeChips()}
        <p class="lab-lead">Gez, buton ve ok yatağı yalnızca puana bakılarak ayarlanamaz. Bu testler gerekir. Önce grubun tutarlı olsun, yoksa test atış hatanı ölçer.</p>
        <div class="lab-tests">
          ${tests.map((t, i) => `<button type="button" class="lab-test" data-test="${t.id}"><b>${i + 1}</b><span><strong>${escapeHtml(t.title)}</strong><small>${escapeHtml(t.goal)}</small></span></button>`).join('')}
        </div>
        ${Lab.type === 'compound' ? '<p class="wa-rule-note">Makara, kablo ve kiriş ayarı yay presi ister. Bunları kendin yapma, uzmana bırak.</p>' : ''}`;
    }
    const complete = test.questions.every((q) => Lab.answers[q.id]);
    const result = complete ? T.resolveTest(Lab.type, test.id, Lab.answers, handOf(Lab.type)) : null;
    const target = result?.key ? T.fieldOf(Lab.type, result.key) : null;
    return `
      <button type="button" class="btn-secondary" data-act="tests-back">Bütün testler</button>
      <h3 class="lab-title">${escapeHtml(test.title)}</h3>
      <ol class="lab-steps">${test.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>
      <h4 class="form-section-label">Hangi elinle çekiyorsun?</h4>
      <div class="chip-row">${chip('testhand', 'right', 'Sağ', handOf(Lab.type) === 'right')}${chip('testhand', 'left', 'Sol', handOf(Lab.type) === 'left')}</div>
      ${test.questions.map((q) => `
        <h4 class="form-section-label lab-gap">${escapeHtml(q.label)}</h4>
        <div class="chip-row" data-question="${q.id}">${q.options.map(([value, label]) => chip('answer', value, label, Lab.answers[q.id] === value)).join('')}</div>`).join('')}
      ${result ? `
        <section class="lab-action" id="test-result" role="status">
          <h3>${escapeHtml(result.title)}</h3>
          <p>${escapeHtml(result.body)}</p>
          ${result.why ? `<p class="lab-why">${escapeHtml(result.why)}</p>` : ''}
          ${target ? `<button type="button" class="btn-secondary" data-act="to-card">Ayarladım, "${escapeHtml(target.label)}" değerini yaz</button>` : ''}
        </section>` : '<p class="profile-hint lab-gap">Bütün soruları yanıtlayınca öneri burada çıkar.</p>'}`;
  }

  // ---- Ekran -----------------------------------------------------------------------
  const PANES = { review: reviewHtml, card: cardHtml, tests: testsHtml };

  function render() {
    document.querySelectorAll('#bow-lab .lab-tabs [data-lab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lab === Lab.tab);
      b.setAttribute('aria-pressed', String(b.dataset.lab === Lab.tab));
    });
    $('bow-lab-pane').innerHTML = PANES[Lab.tab]();
  }

  function show(tab) {
    Lab.tab = tab;
    render();
    $('bow-lab').scrollTop = 0;
  }

  const isOpen = () => !$('bow-lab').classList.contains('hidden');

  async function open(tab) {
    const athlete = Lab.opts.getAthlete();
    if (athlete) Lab.type = T.bowTypeOf(athlete.disciplineId);
    Lab.source = '';
    Lab.test = '';
    Lab.answers = {};
    Lab.returnFocus = document.activeElement;
    window.ArcheryProfile.close();
    $('bow-lab').classList.remove('hidden');
    show(tab);
    $('bow-lab-close').focus({ preventScroll: true });
    // Önceki oturumlar güncel olsun; yazılmaya başlanan form bozulmasın
    if (signedIn() && (await window.ArcheryProfile.refresh()) && isOpen() && !$('bow-lab-pane').contains(document.activeElement)) render();
  }

  function close() {
    $('bow-lab').classList.add('hidden');
    Lab.returnFocus?.focus?.({ preventScroll: true });
  }

  function setHand(hand) {
    Lab.hand = hand;
    try {
      localStorage.setItem(HAND_KEY, hand);
    } catch {
      // gizli sekmede yalnızca bu açılışta geçerli
    }
  }

  const ACTIONS = {
    plot() {
      close();
      Lab.opts.startPlotting();
    },
    login() {
      close();
      window.ArcheryProfile.open('login');
    },
    'to-card'() {
      if (Lab.tab === 'review') {
        const list = sources();
        Lab.type = T.bowTypeOf((list.find((s) => s.id === Lab.source) || list[0]).disciplineId);
      }
      show('card');
    },
    'add-sight'() {
      $('sight-rows').insertAdjacentHTML('beforeend', sightRow());
      $('sight-rows').lastElementChild.querySelector('input').focus();
    },
    'tests-back'() {
      Lab.test = '';
      show('tests');
    },
  };

  function onClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const d = btn.dataset;
    if (btn.id === 'bow-lab-close') close();
    else if (d.lab) show(d.lab);
    else if (d.act) ACTIONS[d.act]();
    else if (d.revert) revert(d.revert);
    else if (d.type) {
      Lab.type = d.type;
      render();
    } else if (d.hand) {
      setHand(d.hand);
      btn.parentElement.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', String(b === btn));
      });
    } else if (d.testhand) {
      const bow = bowOf(Lab.type);
      setHand(d.testhand);
      if (bow && bow.hand !== d.testhand) {
        const sights = Object.entries(bow.sights).map(([distance, s]) => ({ distance, ...s }));
        saveCard({ hand: d.testhand, values: bow.values, sights }, 'Yay kartındaki el bilgisi güncellendi.');
      } else render();
    } else if (d.test) {
      Lab.test = d.test;
      Lab.answers = {};
      show('tests');
    } else if (d.answer) {
      const question = btn.parentElement.dataset.question;
      Lab.answers[question] = d.answer;
      render();
      document.querySelector(`#bow-lab [data-question="${question}"] .active`).focus({ preventScroll: true });
      $('test-result')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function init(opts) {
    Lab.opts = opts;
    $('bow-lab').addEventListener('click', onClick);
    $('bow-lab').addEventListener('change', (e) => {
      if (e.target.id !== 'lab-source') return;
      Lab.source = e.target.value;
      render();
    });
    $('bow-lab').addEventListener('submit', (e) => {
      e.preventDefault();
      saveCard(readForm(), 'Yay kartın kaydedildi.');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close();
    });
    document.querySelectorAll('.open-bow-lab').forEach((b) => b.addEventListener('click', () => open(b.dataset.lab)));
  }

  window.BowLab = { init, open };
})();
