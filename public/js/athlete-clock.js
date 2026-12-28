/* ==========================================================================
   Sporcunun atış süresi: skor tabelasındaki şerit, tam ekran, antrenmanda
   isteğe bağlı kişisel süre ve düello arenasındaki ortak süre.
   ========================================================================== */

(function () {
  'use strict';

  const Clock = window.ShotClock;
  const { icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const PREF_KEY = 'okzar_training_clock';
  const COLLECT_KEY = 'okzar_collect_sec';
  const DUEL_END_MS = 3500; // "Atış bitti" ekranı bu kadar durur, sonra puan tuşları gelir

  const A = { opts: null, main: null, duel: null, canStartDuel: false, drawn: {}, collectSec: 90 };

  function wantsTraining() {
    try {
      return localStorage.getItem(PREF_KEY) === '1';
    } catch {
      return false;
    }
  }

  function setWantsTraining(on) {
    try {
      localStorage.setItem(PREF_KEY, on ? '1' : '0');
    } catch {
      // gizli sekmede seçim saklanmaz
    }
    render();
  }

  /** Sporcunun antrenmanda seçtiği ok toplama süresi; seçmediyse salonunki */
  function ownCollectSec() {
    try {
      return Number(localStorage.getItem(COLLECT_KEY)) || A.collectSec;
    } catch {
      return A.collectSec;
    }
  }

  function setCollect(seconds) {
    try {
      localStorage.setItem(COLLECT_KEY, String(seconds));
    } catch {
      // gizli sekmede seçim saklanmaz
    }
    if (A.main?.kind === 'training') send('clock:training', { action: 'collect', seconds });
    render();
    A.mainView.update();
  }

  function send(event, payload) {
    const socket = A.opts.getSocket();
    const athlete = A.opts.getAthlete();
    if (!socket.connected) {
      A.opts.showToast('Bağlantı yok. Bağlantı gelince tekrar deneyin.', 'error');
      return;
    }
    socket.timeout(8000).emit(event, { ...payload, athleteId: athlete.id, ...A.opts.ownershipProof() }, (err, res) => {
      if (err || !res?.ok) A.opts.showToast(res?.error || 'Yanıt alınamadı. Tekrar deneyin.', 'error');
    });
  }

  function signal(count, { withSound }) {
    navigator.vibrate?.(Array.from({ length: count * 2 - 1 }, (_, i) => (i % 2 ? 130 : 260)));
    if (withSound) window.ArcherySound.playSignal(count, Clock.signalKind());
  }

  /** Yalnızca içerik değişince yazar: süre her 100 ms'de çizilir, düğmeler dokunurken yenilenmesin. */
  function draw(id, html) {
    if (A.drawn[id] === html) return;
    A.drawn[id] = html;
    $(id).innerHTML = html;
  }

  const button = (action, label, kind = 'btn-secondary', extra = '') =>
    `<button type="button" class="${kind}" data-clock="${action}" ${extra}>${label}</button>`;

  /** Kişisel ve düello süresinin düğmeleri */
  function ownActions(clock, state, { waiting = false } = {}) {
    if (state.phase === 'halt') {
      const go = clock.alternate
        ? button('resume', 'Devam Et', 'btn-primary')
        : Array.from({ length: clock.arrows }, (_, i) => button('resume', `${i + 1} ok`, 'btn-primary', `data-left="${i + 1}" aria-label="${i + 1} ok kaldı, devam et"`)).join('');
      return `${go}${button('cancel', 'Vazgeç')}`;
    }
    if (state.phase === 'shoot' || state.phase === 'warning') {
      const label = clock.alternate ? 'Attım' : waiting ? 'Rakip atıyor' : 'Oklarım Bitti';
      return `${button('shot', label, 'btn-primary', waiting ? 'disabled' : '')}${button('halt', 'Durdur')}`;
    }
    if (state.phase === 'score') {
      if (!clock.collecting) return '';
      const { onBreak, canBreak } = clock.collecting;
      return `${button('next', onBreak ? 'Arayı Atla' : 'Başlat', 'btn-primary')}${canBreak ? button('break', '10 dk Ara') : ''}${button('cancel', 'Bitir')}`;
    }
    return `${button('halt', 'Durdur')}${button('cancel', 'Vazgeç')}`;
  }

  // ---- Skor tabelasının yerindeki şerit ve tam ekran -----------------------
  function render() {
    const athlete = A.opts.getAthlete();
    const live = Boolean(athlete && A.main && !Clock.isOver(A.main));
    $('athlete-clock').classList.toggle('hidden', !live);
    $('athlete-view').classList.toggle('clock-on', live);
    if (!live) $('clock-full').classList.add('hidden');
    const optional = athlete?.mode === 'training';
    const on = optional && wantsTraining();
    $('clock-toggle').classList.toggle('hidden', !optional);
    $('clock-toggle').setAttribute('aria-pressed', String(on));
    $('clock-start').classList.toggle('hidden', !on || live);
    $('training-collect').classList.toggle('hidden', !wantsTraining());
    draw('training-collect', Clock.collectStepper(ownCollectSec(), 'data-clock'));
    $('training-clock-chips').querySelectorAll('button').forEach((b) => b.classList.toggle('active', (b.dataset.on === '1') === wantsTraining()));
  }

  function renderMain(clock, state) {
    if (A.wasLive !== (A.wasLive = Boolean(clock) && !Clock.isOver(clock))) render();
    if (!A.wasLive) return;
    A.drawStrip(clock, state);
    const own = clock.kind === 'training';
    const shooting = ['shoot', 'warning'].includes(state.phase);
    draw('athlete-clock-actions', `${own && shooting ? button('shot', 'Bitti', 'btn-primary') : ''}${own && clock.collecting ? button('next', 'Başlat', 'btn-primary') : ''}<button type="button" class="icon-btn" data-clock="expand" aria-label="Süreyi tam ekran göster">${icon('screen')}</button>`);
    if ($('clock-full').classList.contains('hidden')) return;
    A.drawFull(clock, state);
    draw('clock-full-actions', `${own ? Clock.collectStepper(ownCollectSec(), 'data-clock') : ''}${own ? ownActions(clock, state) : ''}${button('collapse', 'Küçült')}`);
  }

  // ---- Düello --------------------------------------------------------------
  function duelSetupHtml(clock, state) {
    const { ready, alternate, seconds, collectSec } = A.duel;
    const auto = clock?.collecting && state.running ? `<small>${Clock.minutes(state.seconds)} sonra başlar</small>` : '';
    const order = alternate ? 'Sırayla' : 'Birlikte';
    const detail = alternate ? `Ok başına ${seconds.alternate} saniye` : `Ok başına ${seconds.together} saniye, aynı anda`;
    return `
      <div class="duel-clock-setup">
        ${button('order', `${order} atış<small>${detail}</small>`, 'btn-secondary', 'aria-label="Atış düzenini değiştir"')}
        ${ready.me ? button('unready', 'Rakip bekleniyor') : button('ready', `${ready.opponent ? 'Rakip hazır, başlat' : 'Hazırım'}${auto}`, 'btn-primary')}
        ${Clock.collectStepper(collectSec, 'data-clock')}
      </div>`;
  }

  function renderDuel(clock, state) {
    const live = Boolean(clock) && (state.phase !== 'score' || state.age < DUEL_END_MS);
    $('duel-clock').parentElement.classList.toggle('clock-live', live);
    $('duel-clock-stage').classList.toggle('hidden', !live);
    if (live) A.drawDuel(clock, state);
    draw('duel-clock-actions', live
      ? `<div class="sc-full-actions">${state.phase === 'wait' ? button('halt', 'Durdur') : ownActions(clock, state, { waiting: A.duel.done.me })}</div>`
      : A.duel && A.canStartDuel ? duelSetupHtml(clock, state) : '');
  }

  const DUEL_ACTIONS = {
    ready: { action: 'ready' },
    unready: { action: 'ready', ready: false },
  };

  function act(btn) {
    const { clock: action, left } = btn.dataset;
    if (action === 'expand' || action === 'collapse') {
      $('clock-full').classList.toggle('hidden', action === 'collapse');
      return;
    }
    const inDuel = Boolean(btn.closest('#duel-clock'));
    if (action === 'collect') {
      const seconds = Number(btn.dataset.seconds);
      if (inDuel) send('clock:duel', { action, seconds });
      else setCollect(seconds);
      return;
    }
    const payload = DUEL_ACTIONS[action] || { action, arrowsLeft: Number(left) || undefined };
    if (action === 'order') payload.alternate = !A.duel.alternate;
    send(inDuel ? 'clock:duel' : 'clock:training', payload);
  }

  window.AthleteClock = {
    init(opts) {
      A.opts = opts;
      A.drawStrip = Clock.strip($('athlete-clock'));
      $('athlete-clock').querySelector('.sc-actions').id = 'athlete-clock-actions';
      A.drawFull = Clock.stage($('clock-full-stage'));
      A.drawDuel = Clock.stage($('duel-clock-stage'));
      // Müsabakada sinyali salondaki ekran çalar; telefonlar yalnızca titrer
      A.mainView = Clock.follow({ render: renderMain, onSignal: (n) => signal(n, { withSound: A.main.kind === 'training' }) });
      A.duelView = Clock.follow({ render: renderDuel, onSignal: (n) => signal(n, { withSound: true }) });
      document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-clock]');
        if (!btn) return;
        window.ArcherySound.unlock();
        act(btn);
      });
      $('clock-toggle').addEventListener('click', () => {
        setWantsTraining(!wantsTraining());
        opts.showToast(wantsTraining() ? 'Resmî süre açık. Seriye başlarken Süreyi Başlat düğmesine dokun.' : 'Resmî süre kapatıldı.');
      });
      $('clock-start').addEventListener('click', () => {
        window.ArcherySound.unlock();
        send('clock:training', { action: 'start', collectSec: ownCollectSec() });
      });
      $('training-clock-chips').addEventListener('click', (e) => {
        const chip = e.target.closest('button');
        if (chip) setWantsTraining(chip.dataset.on === '1');
      });
      setInterval(() => Clock.keepAwake(Boolean(A.opts.getAthlete()) && (!Clock.isOver(A.main) || !Clock.isOver(A.duel?.clock))), 1000);
      render();
    },
    listen(socket) {
      Clock.sync(socket);
      socket.on('clock:mine', ({ athleteId, main, duel, collectSec }) => {
        if (athleteId !== A.opts.getAthlete()?.id) return;
        A.main = main;
        A.duel = duel;
        A.collectSec = collectSec;
        A.mainView.set(main, main?.side);
        A.duelView.set(duel?.clock || null, duel?.side);
        render();
      });
    },
    render,
    /** Arena, bu sette süre başlatmanın anlamlı olup olmadığını bildirir. */
    setDuelReady(canStart) {
      A.canStartDuel = canStart;
      A.duelView.update();
    },
    reset() {
      A.main = null;
      A.duel = null;
      A.mainView.set(null);
      A.duelView.set(null);
      render();
    },
  };
})();
