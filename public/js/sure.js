/* Projeksiyon için tam ekran atış süresi sayfası (/sure) */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Clock = window.ShotClock;
  const Sound = window.ArcherySound;
  let shown = { range: null, duels: [], training: [] };
  const board = window.RangeBoard.create($('clock-board'));

  const view = Clock.follow({
    render: Clock.stage($('clock-stage')),
    // Kişisel antrenmanın sinyalini sporcunun telefonu çalar
    onSignal: (count) => view.clock.kind !== 'training' && Sound.playSignal(count, Clock.signalKind()),
  });

  function refresh() {
    const clock = Clock.pickPublic(shown);
    if (clock !== view.clock) view.set(clock);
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
    const socket = window.Club.connect({ transports: ['polling', 'websocket'], reconnectionDelayMax: 5000 });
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
