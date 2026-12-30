/* Projeksiyon için tam ekran atış süresi sayfası (/sure) */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Clock = window.ShotClock;
  const Sound = window.ArcherySound;
  const Remote = window.ClockRemote;
  let shown = { range: null, duels: [], training: [] };
  const board = window.RangeBoard.create($('clock-board'));

  const view = Clock.follow({
    render: Clock.stage($('clock-stage')),
    // Kişisel antrenmanın sinyalini sporcunun telefonu çalar
    onSignal: (count) => view.clock.kind !== 'training' && Sound.playSignal(count, Clock.signalKind()),
  });

  // ---- Kumanda: antrenör girişi yapılmış cihazda ---------------------------
  let socket = null;
  let canCommand = Remote.tokens().length > 0;
  let buttons = '';
  let noticeTimer = null;
  const wake = Remote.wakeOnTouch(document.body);

  function notice(text) {
    $('clock-notice').textContent = text;
    $('clock-notice').classList.remove('hidden');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => $('clock-notice').classList.add('hidden'), 5000);
  }

  function renderAccess() {
    $('clock-buttons').classList.toggle('hidden', !canCommand);
    $('clock-login').classList.toggle('hidden', canCommand);
  }

  // Ortak süreyi izler; perdede düello görünse de düğmeler ortak süreyi yönetir
  const control = Clock.follow({
    render(clock, state) {
      const html = Remote.buttonsHtml(clock, state);
      if (html === buttons) return;
      buttons = html;
      $('clock-buttons').innerHTML = html;
    },
  });

  const ask = (payload) =>
    new Promise((resolve) => socket.timeout(8000).emit('clock:admin', payload, (err, res) => resolve(err ? null : res)));

  async function command(btn) {
    if (!socket?.connected) {
      notice('Bağlantı yok. Komut için bağlantıyı bekleyin.');
      return;
    }
    const action = btn.dataset.clockAdmin;
    const left = btn.parentElement.querySelector('[data-clock-left]');
    const payload = action === 'start' ? { action, ...Remote.nextStart(shown.range) } : { action, arrowsLeft: Number(left?.value) || undefined };
    let res = null;
    for (const token of Remote.tokens()) {
      res = await ask({ ...payload, token });
      // Yalnızca süresi geçmiş giriş için sıradaki denenir; yanıtsız komut iki kez gitmesin
      if (!res?.unauthorized) break;
    }
    if (res?.ok) return;
    if (res?.unauthorized || !Remote.tokens().length) {
      canCommand = false;
      renderAccess();
      notice('Antrenör girişinin süresi dolmuş. Yeniden giriş yapın.');
    } else notice(res?.error || 'Yanıt alınamadı. Tekrar deneyin.');
  }

  $('clock-buttons').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-clock-admin]');
    if (btn) command(btn);
  });
  $('clock-login').href = window.Club.link('/admin');
  // Başka sekmede giriş yapılınca düğmeler kendiliğinden gelir
  window.addEventListener('storage', () => {
    canCommand = Remote.tokens().length > 0;
    renderAccess();
  });
  renderAccess();

  function refresh() {
    const clock = Clock.pickPublic(shown);
    if (clock !== view.clock) view.set(clock);
    if (shown.range !== control.clock) control.set(shown.range);
    board.update(shown, clock);
  }

  function renderSound() {
    $('clock-sound').innerHTML = window.UI.icon(Sound.muted ? 'sound-off' : 'sound-on');
  }

  function toggleFullscreen(on) {
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }

  function open(withSound) {
    Sound.setMuted(!withSound);
    if (withSound) {
      Sound.unlock();
      // Aynı bilgisayardaki yönetici paneli bu kilidi görünce sinyali ikinci kez çalmaz
      navigator.locks?.request('okzar-signal', { mode: 'shared' }, () => new Promise(() => {}));
    }
    renderSound();
    $('clock-gate').remove();
    toggleFullscreen(true);
    Clock.keepAwake(true);
    wake();
  }

  $('clock-open').addEventListener('click', () => open(true));
  $('clock-open-silent').addEventListener('click', () => open(false));
  $('clock-sound').addEventListener('click', () => {
    Sound.toggleMute();
    renderSound();
  });
  $('clock-full').addEventListener('click', () => toggleFullscreen(!document.fullscreenElement));
  document.addEventListener('visibilitychange', () => !document.hidden && !$('clock-gate') && Clock.keepAwake(true));
  renderSound();

  function start() {
    socket = window.Club.connect({ transports: ['polling', 'websocket'], reconnectionDelayMax: 5000 });
    Clock.sync(socket);
    // Yenilenen sayfa ses iznini kaybeder; perdedeki sayfa bu yüzden sormadan yenilenmez
    window.AppUpdate.watch(socket, { autoReload: () => Boolean($('clock-gate')) });
    socket.on('connect', () => {
      $('clock-offline').classList.add('hidden');
      socket.emit('clock:watch');
    });
    socket.on('disconnect', () => $('clock-offline').classList.remove('hidden'));
    socket.on('clock:public', (data) => {
      shown = data;
      refresh();
    });
    socket.on('clock:board', board.setTables);
    setInterval(refresh, 1000); // süresi biten düello perdeden kalksın
  }

  window.Club.ready().then((isReady) => isReady && start());
})();
