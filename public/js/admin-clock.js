/* ==========================================================================
   Yönetici: atış süresi kumandası (sıralama, eleme, final) ve projeksiyon
   ========================================================================== */

(function () {
  'use strict';

  const Clock = window.ShotClock;
  const V = window.BracketView;
  const $ = (id) => document.getElementById(id);

  const C = { opts: null, socket: null, data: { range: null, duels: [], training: [], perArrowSec: 30, collectSec: 90, breakOn: false }, brackets: [], buttons: '', views: [] };
  const form = { kind: 'qualification', venue: 'indoor', groups: '1', shootOff: '0', perArrow: '30', auto: '1', breakOn: '0' };

  const liveMatches = () =>
    C.brackets.flatMap((bracket) =>
      bracket.matches.filter((m) => V.isLive(m) && m.status.phase !== 'judge').map((match) => ({ bracket, match }))
    );

  function send(payload) {
    if (!C.socket?.connected) {
      C.opts.showToast('Bağlantı yok. Süren atış ekranda devam eder; komut için bağlantıyı bekleyin.', 'error');
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      C.socket.timeout(8000).emit('clock:admin', { ...payload, token: C.opts.getToken() }, (err, res) => {
        const ok = !err && Boolean(res?.ok);
        if (!ok) C.opts.showToast(res?.error || 'Yanıt alınamadı. Tekrar deneyin.', 'error');
        resolve(ok);
      });
    });
  }

  function renderForm() {
    document.querySelectorAll('[data-clock-field]').forEach((bar) => {
      bar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.value === form[bar.dataset.clockField]));
    });
    document.querySelectorAll('[data-clock-for]').forEach((el) => {
      el.hidden = !el.dataset.clockFor.split(' ').includes(form.kind);
    });
    const stepper = Clock.collectStepper(C.data.collectSec, 'data-clock-admin');
    if (C.stepper !== stepper) $('clock-collect').innerHTML = C.stepper = stepper;
    $('clock-collect').hidden = form.auto !== '1';
    $('clock-end-label').textContent = form.kind === 'match' ? 'Sıradaki set no' : 'Sıradaki seri no';

    const select = $('clock-match');
    const before = select.value;
    const matches = liveMatches();
    select.innerHTML = matches.length
      ? matches.map(({ bracket, match }) => `<option value="${V.escapeHtml(`${bracket.id}/${match.id}`)}">${V.escapeHtml(`${V.roundName(match.round, match.id)}: ${match.a.name} - ${match.b.name}`)}</option>`).join('')
      : '<option value="">Süren eleme maçı yok</option>';
    if ([...select.options].some((o) => o.value === before)) select.value = before;
    renderFirst();
  }

  function renderFirst() {
    const found = liveMatches().find(({ bracket, match }) => `${bracket.id}/${match.id}` === $('clock-match').value);
    const before = $('clock-first').value;
    $('clock-first').innerHTML = `<option value="">Kurala göre (puanı düşük olan)</option>${found ? ['a', 'b'].map((s) => `<option value="${s}">${V.escapeHtml(found.match[s].name)}</option>`).join('') : ''}`;
    if (found && C.lastMatch === $('clock-match').value) $('clock-first').value = before;
    C.lastMatch = $('clock-match').value;
  }

  async function start() {
    const end = Number($('clock-end').value) || 1;
    const [bracketId, matchId] = $('clock-match').value.split('/');
    const ok = await send({
      action: 'start',
      kind: form.kind,
      venue: form.venue,
      twoGroups: form.groups === '2',
      shootOff: form.shootOff === '1',
      auto: form.auto === '1',
      end,
      bracketId,
      matchId,
      first: $('clock-first').value || undefined,
    });
    if (!ok) return;
    $('clock-first').value = '';
  }

  // ---- Kumanda düğmeleri: sekmede ve projeksiyonda aynı ---------------------
  const button = (action, label, kind = 'btn-secondary') => `<button type="button" class="${kind}" data-clock-admin="${action}">${label}</button>`;

  function buttonsHtml(clock, { phase, index }) {
    const stopAll = button('halt', 'Acil Durdur (5 sinyal)', 'btn-secondary danger');
    if (phase === 'halt') {
      const left = clock.alternate
        ? ''
        : `<select class="input-field" data-clock-left aria-label="Kalan ok sayısı">${Array.from({ length: clock.arrows }, (_, i) => clock.arrows - i).map((n) => `<option value="${n}">${n} ok kaldı</option>`).join('')}</select>`;
      return `${left}${button('resume', 'Devam Et', 'btn-primary')}${button('finish', 'Puanlamaya Geç')}`;
    }
    if (phase === 'prepare') return `${stopAll}${button('finish', 'Atışı Bitir')}`;
    if (phase === 'shoot' || phase === 'warning') {
      const last = clock.segments[index + 1].phase === 'score';
      const label = clock.alternate && !last ? 'Ok Atıldı, Sırayı Geçir' : last ? 'Hat Boşaldı, Puanlama' : 'Hat Boşaldı, Sıradaki Grup';
      return `${button('advance', label, 'btn-primary')}${stopAll}${last ? '' : button('finish', 'Atışı Bitir')}`;
    }
    if (clock?.collecting) {
      const { hold, onBreak, canBreak } = clock.collecting;
      return `${button('next', onBreak ? 'Arayı Atla, Başlat' : 'Hemen Başlat', 'btn-primary')}${canBreak ? button('break', '10 dk Ara Ver') : ''}${button('more', hold ? '1 dk Sonra Başlat' : '+1 dk')}${hold === 'judge' ? '' : button('wait', 'Beklet')}${button('clear', 'Bitir')}`;
    }
    return `${button('start', 'Atışı Başlat', 'btn-primary')}${clock ? button('clear', 'Ekranı Temizle') : ''}`;
  }

  function renderButtons(clock, state) {
    const html = buttonsHtml(clock, state);
    if (html === C.buttons) return;
    C.buttons = html;
    document.querySelectorAll('.clock-buttons').forEach((el) => (el.innerHTML = html));
  }

  async function signal(count) {
    // Aynı bilgisayarda sesli perde sayfası (/sure) açıksa sinyali o çalar
    const held = (await navigator.locks?.query())?.held || [];
    if (!held.some((l) => l.name === 'okzar-signal')) window.ArcherySound.playSignal(count, Clock.signalKind());
  }

  function refresh() {
    C.control.set(C.data.range);
    const shown = Clock.pickPublic(C.data);
    C.views.forEach((view) => view.set(shown));
    C.board.update(C.data, shown);
  }

  function renderProjectorStrip() {
    const shown = Clock.pickPublic(C.data);
    $('proj-strip').classList.toggle('hidden', C.projecting || Clock.isOver(shown));
    // Ortak süre başlayınca projeksiyon ona geçer, puanlamadan sonra sıralamaya döner
    const liveId = Clock.isOver(C.data.range) ? null : C.data.range.id;
    if (liveId === C.liveId) return;
    C.liveId = liveId;
    C.opts.onLive(Boolean(liveId));
  }

  function init(opts) {
    C.opts = opts;
    C.board = window.RangeBoard.create($('proj-clock-board'));
    C.control = Clock.follow({ render: renderButtons, onSignal: signal });
    const stages = [Clock.stage($('clock-preview')), Clock.stage($('proj-clock-stage')), Clock.strip($('proj-strip'))];
    C.views = stages.map((render) => Clock.follow({ render }));
    setInterval(() => {
      refresh();
      renderProjectorStrip();
    }, 1000);

    document.querySelectorAll('[data-clock-field]').forEach((bar) => {
      bar.addEventListener('click', async (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const field = bar.dataset.clockField;
        if (field === 'perArrow') {
          await send({ action: 'perArrow', seconds: Number(btn.value) });
          return;
        }
        if (field === 'breakOn') {
          await send({ action: 'breakOn', on: btn.value === '1' });
          return;
        }
        if (field === 'kind' && form.kind !== btn.value) $('clock-end').value = 1;
        form[field] = btn.value;
        renderForm();
      });
    });
    $('clock-match').addEventListener('change', renderFirst);
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clock-admin]');
      if (!btn) return;
      window.ArcherySound.unlock();
      const action = btn.dataset.clockAdmin;
      if (action === 'start') start();
      else if (action === 'collect') send({ action, seconds: Number(btn.dataset.seconds) });
      else send({ action, arrowsLeft: Number(btn.parentElement.querySelector('[data-clock-left]')?.value) || undefined });
    });
    $('clock-sound').checked = !window.ArcherySound.muted;
    $('clock-sound').addEventListener('change', (e) => window.ArcherySound.setMuted(!e.target.checked));
    $('clock-signal').value = Clock.signalKind();
    $('clock-signal').addEventListener('change', (e) => Clock.setSignalKind(e.target.value));
    renderForm();
  }

  window.ArcheryAdminClock = {
    init,
    listen(socket) {
      C.socket = socket;
      Clock.sync(socket);
      socket.on('connect', () => socket.emit('clock:watch'));
      socket.on('clock:board', (tables) => C.board.setTables(tables));
      socket.on('clock:public', (data) => {
        // Seri kendiliğinden ilerlerse formdaki sıra numarası da ilerler
        if (data.range && data.range.id !== C.data.range?.id && data.range.kind === form.kind) $('clock-end').value = Math.min(99, data.range.end + 1);
        C.data = data;
        form.perArrow = String(data.perArrowSec);
        form.breakOn = data.breakOn ? '1' : '0';
        refresh();
        renderForm();
        renderProjectorStrip();
      });
    },
    setBrackets(brackets) {
      C.brackets = brackets;
      renderForm();
    },
    isLive: () => !Clock.isOver(C.data.range),
    setProjecting(on) {
      if (on === C.projecting) return;
      C.projecting = on;
      renderProjectorStrip();
    },
  };
})();
