/* ==========================================================================
   Resmî atış süresi: ortak görünüm (projeksiyon, yönetici ve sporcu ekranı).
   Sunucu bölümlerin başlangıç anlarını gönderir; ekran süreyi kendisi akıtır,
   böylece bağlantı kopsa da ışıklar ve sinyaller zamanında değişir.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml } = window.UI;
  const WARNING_MS = 30000;
  const FINISHED_SHOWN_MS = 15000; // sunucudaki değerle aynı
  const FORGOTTEN_MS = 15 * 60 * 1000;
  const LATE_MS = 1500; // bundan geç açılan ekran eski sinyali çalmaz
  const SIGNAL_KEY = 'okzar_signal';

  const T = { offset: 0, rtt: Infinity, views: new Set(), timer: null };
  const serverNow = () => Date.now() + T.offset;

  // ---- Sunucu saatine uyum -------------------------------------------------
  /** En hızlı yanıt veren ölçüm geçerlidir. */
  function sync(socket) {
    const measure = () => {
      if (!socket.connected) return;
      const sent = Date.now();
      socket.emit('clock:now', (now) => {
        const rtt = Date.now() - sent;
        if (rtt > T.rtt) return;
        T.rtt = rtt;
        T.offset = now + rtt / 2 - Date.now();
      });
    };
    socket.on('connect', () => {
      T.rtt = Infinity;
      for (let i = 0; i < 5; i += 1) setTimeout(measure, i * 250);
    });
    // Cihazın saati zamanla kayabilir
    setInterval(() => {
      T.rtt += 5;
      measure();
    }, 60000);
  }

  // ---- Sayacın o anki durumu -----------------------------------------------
  /** side: bu ekranın sahibi sporcunun tarafı; seyirci ekranında null */
  function read(clock, side = null) {
    if (!clock) return { phase: 'idle', running: false, index: -1, seg: null, seconds: 0, share: 0 };
    const now = serverNow();
    let index = 0;
    while (index + 1 < clock.segments.length && clock.segments[index + 1].startsAt <= now) index += 1;
    const seg = clock.segments[index];
    const running = seg.ms !== null;
    const left = running ? Math.min(seg.ms, Math.max(0, seg.startsAt + seg.ms - now)) : 0;
    let { phase } = seg;
    if (side && clock.alternate && phase === 'shoot' && seg.turn !== side) phase = 'wait';
    else if (phase === 'shoot' && !clock.alternate && seg.ms > WARNING_MS && left <= WARNING_MS) phase = 'warning';
    return { phase, running, index, seg, left, seconds: Math.ceil(left / 1000), share: running && seg.ms ? left / seg.ms : 0, age: now - seg.startsAt };
  }

  const isOver = (clock) => !clock || (() => {
    const s = read(clock);
    // Ok toplama geri sayarken yönetici ve perde süreyi göstermeyi sürdürür
    return s.phase === 'score' && s.age >= FINISHED_SHOWN_MS && !clock.collecting;
  })();

  const LIGHT = { prepare: 'red', shoot: 'green', warning: 'yellow', wait: 'red', score: 'red', halt: 'red', idle: 'off' };

  /** Ok toplama: sıradaki seri kendiliğinden başlayana kadar. */
  function collectTexts({ collecting: { hold, missing, onBreak, allIn }, end, kind }, { seconds }) {
    const next = `${end + 1}. ${['qualification', 'practice', 'training'].includes(kind) ? 'seri' : 'set'}`;
    const names = missing.slice(0, 2).join(', ') + (missing.length > 2 ? ` ve ${missing.length - 2} kişi daha` : '');
    if (kind === 'training' && hold === 'scores') return ['Puanını gir', `Sonra ${next} başlar.`];
    if (hold === 'judge') return ['Bekleyin', `${next} hakemin işaretiyle başlayacak.`];
    if (hold) return ['Puan bekleniyor', names];
    if (onBreak) return seconds <= 60 ? ['Ara bitiyor', `${next} birazdan başlıyor.`] : ['Ara', `Sonra ${next} başlayacak.`];
    if (kind === 'training') return ['Okları topla', allIn ? `Sonra ${next}` : 'Puanını gir'];
    if (missing.length) return ['Okları toplayın', `Puan bekleniyor: ${names}`];
    return seconds <= 30 ? ['Hedeften dönün', `${next} birazdan başlıyor.`] : ['Okları toplayın', `Sonra ${next} başlayacak.`];
  }

  const minutes = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const digitsOf = ({ phase, seconds }) => (phase === 'score' ? minutes(seconds) : seconds);

  function texts(clock, state) {
    const { phase, seg } = state;
    if (phase === 'score' && clock.collecting) return collectTexts(clock, state);
    const who = seg?.group ? `${seg.group} grubu` : seg?.turn ? clock.names[seg.turn] : 'Sporcular';
    const total = seg?.ms ? Math.round((clock.arrows * clock.perArrowMs) / 1000) : 0;
    return {
      idle: ['Beklemede', 'Sıradaki atış için hakemin işaretini bekleyin.'],
      prepare: ['Hatta geçin', `${clock?.alternate ? `İlk oku ${who} atacak.` : `${who} atış çizgisine.`} Yeşil yanmadan yayı kaldırmayın.`],
      shoot: clock?.alternate
        ? [seg.turn ? clock.names[seg.turn] : '', `${seg.arrow}. ok, 20 saniye. Ok çıkınca sıra rakibe geçer.`]
        : ['Atış serbest', `${clock?.arrows} ok için ${total} saniye.`],
      warning: ['Son 30 saniye', 'Süre bitince ok atılmaz.'],
      wait: ['Sıra rakipte', 'Yay kolunu indir, sıranı bekle.'],
      score: ['Atış bitti', 'Hedefe gidip okları puanlayın.'],
      halt: ['Atışı durdurun', 'Yayları indirin, geri çekilin.'],
    }[phase];
  }

  // ---- Sinyaller -----------------------------------------------------------
  const signalKind = () => {
    try {
      return localStorage.getItem(SIGNAL_KEY) === 'whistle' ? 'whistle' : 'horn';
    } catch {
      return 'horn';
    }
  };

  function setSignalKind(kind) {
    try {
      localStorage.setItem(SIGNAL_KEY, kind);
    } catch {
      // gizli sekmede seçim saklanmaz
    }
    window.ArcherySound.playSignal(1, kind);
  }

  // ---- Ortak akış ----------------------------------------------------------
  function tick() {
    for (const view of T.views) view.update();
  }

  /**
   * Bir sayacı izler.
   * @param {{ render: (clock: object|null, state: object) => void, onSignal?: (count: number, state: object) => void }} opts
   */
  function follow({ render, onSignal }) {
    const view = {
      clock: null,
      side: null,
      mark: '',
      update() {
        const state = read(view.clock, view.side);
        const mark = view.clock ? `${view.clock.id}/${state.seg.startsAt}/${state.seg.phase}` : '';
        if (mark !== view.mark) {
          view.mark = mark;
          if (mark && state.age < LATE_MS && state.seg.sounds) onSignal?.(state.seg.sounds, state);
        }
        render(view.clock, state);
      },
      set(clock, side = null) {
        view.clock = clock;
        view.side = side;
        view.update();
      },
    };
    T.views.add(view);
    T.timer = T.timer || setInterval(tick, 100);
    view.update();
    return view;
  }

  // ---- Atış alanı canlandırması --------------------------------------------
  const archer = (i, cls) => `
    <g class="sc-lane" style="--lane:${i}">
      <g class="sc-archer ${cls}">
        <ellipse class="sc-shadow" cx="0" cy="2" rx="26" ry="5"/>
        <g class="sc-leg back"><path d="M0-44-7 0h9"/></g>
        <g class="sc-leg front"><path d="M0-44 7 0h9"/></g>
        <path class="sc-body" d="M-9-86Q0-94 10-86L8-42H-8Z"/>
        <path class="sc-quiver" d="M-13-60-5-58-11-30-18-33Z"/>
        <circle class="sc-head" cx="1" cy="-102" r="10"/>
        <g class="sc-bowarm"><path class="sc-limb" d="M4-82H42"/>
          <path class="sc-bow" d="M42-124Q62-103 45-82 62-61 42-40"/>
          <path class="sc-string" d="M42-124 42-82 42-40"/><path class="sc-string drawn" d="M42-124 6-82 42-40"/>
          <path class="sc-nock" d="M8-82H56"/>
        </g>
        <g class="sc-drawarm"><path class="sc-limb" d="M-2-82-20-76 4-82"/></g>
      </g>
      <path class="sc-flight" d="M0-82H46M0-86 8-82 0-78"/>
    </g>`;

  const butt = (i) => `
    <g class="sc-butt" style="--lane:${i}"><path d="M-16 0-4-120M22 0 8-120" class="sc-stand"/>
      ${['#eef1f6', '#1b2130', '#1769d2', '#dd1f33', '#ffc928'].map((c, r) => `<ellipse cx="0" cy="-82" rx="${17 - r * 3.4}" ry="${42 - r * 8.4}" fill="${c}"/>`).join('')}
      <g class="sc-stuck"><path d="M-46-88H0M-44-76H-1M-48-80H1"/></g></g>`;

  function sceneSvg() {
    const lanes = [0, 1, 2];
    return `
      <svg class="sc-scene" viewBox="0 0 1 240" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
        <path class="sc-ground" d="M0 148H4000V240H0Z"/>
        <g class="sc-mark wait"><path d="M42 148-250 240"/><text class="wait" x="62" y="176">Bekleme çizgisi</text></g>
        <g class="sc-mark shoot"><path d="M42 148-250 240"/><text x="62" y="176">Atış çizgisi</text></g>
        <g class="sc-mark butts"><text x="-340" y="176">Hedef</text></g>
        ${lanes.map(butt).join('')}
        ${lanes.map((i) => archer(i, ['a', 'b', 'c'][i])).join('')}
        <g class="sc-stop"><path d="M-26-63h52l37 37v52l-37 37h-52l-37-37v-52Z"/><text x="0" y="15" text-anchor="middle">DUR</text></g>
      </svg>`;
  }

  // ---- Büyük ekran ---------------------------------------------------------
  const SIGNALS = [
    [2, 'Hatta geç', ['prepare']],
    [1, 'Atış başlar', ['shoot', 'warning', 'wait']],
    [3, 'Puanlama', ['score']],
    [5, 'Durdur', ['halt']],
  ];

  function setText(el, text) {
    if (el.textContent !== String(text)) el.textContent = text;
  }

  /** Sıralı atışta iki tarafın attığı ok sayısı; sıradaki okun numarasından bulunur. */
  function firedArrows(clock, { seg, index, phase }) {
    if (phase === 'score') return { a: clock.arrows, b: clock.arrows };
    const isShot = (s) => s?.phase === 'shoot';
    const ref = isShot(seg) ? seg : phase === 'halt' ? clock.segments[index - 1] : clock.segments[index + 1];
    if (!isShot(ref)) return { a: 0, b: 0 };
    const before = ref.arrow - 1;
    const opened = ref.turn === clock.first ? before : ref.arrow;
    return clock.first === 'a' ? { a: opened, b: before } : { a: before, b: opened };
  }

  /** Projeksiyon sahnesini kurar; dönen render bir follow() görünümüne verilir. */
  function stage(root) {
    root.classList.add('sc-stage');
    root.innerHTML = `
      <div class="sc-top">
        <img src="/img/okzar-logo.svg" alt="OKZAR" width="548" height="108" />
        <span class="sc-title"></span><span class="sc-round"></span><span class="sc-groups"></span>
      </div>
      <div class="sc-main">
        <div class="sc-lights" aria-hidden="true"><i class="red"></i><i class="yellow"></i><i class="green"></i></div>
        <div class="sc-digits" role="timer"></div>
        <div class="sc-side a"><strong></strong><b></b><span class="sc-pips"></span><small></small></div>
        <div class="sc-side b"><strong></strong><b></b><span class="sc-pips"></span><small></small></div>
        <div class="sc-say" role="status"><strong></strong><p></p></div>
      </div>
      <div class="sc-bar"><i></i><span class="sc-ticks"></span></div>
      ${sceneSvg()}
      <ul class="sc-signals">${SIGNALS.map(([n, label, phases]) => `<li data-for="${phases.join(' ')}"><span>${`<i></i>`.repeat(n)}</span><b>${n} sinyal</b> ${label}</li>`).join('')}</ul>`;
    const q = (sel) => root.querySelector(sel);
    const parts = {
      title: q('.sc-title'), round: q('.sc-round'), groups: q('.sc-groups'), digits: q('.sc-digits'),
      say: q('.sc-say strong'), note: q('.sc-say p'), bar: q('.sc-bar i'), ticks: q('.sc-ticks'),
      signals: [...root.querySelectorAll('.sc-signals li')],
      sides: Object.fromEntries(['a', 'b'].map((s) => [s, { name: q(`.sc-side.${s} strong`), time: q(`.sc-side.${s} b`), pips: q(`.sc-side.${s} .sc-pips`), score: q(`.sc-side.${s} small`) }])),
    };
    let drawn = '';

    return function render(clock, state) {
      const { phase, seg, running } = state;
      const [say, note] = texts(clock, state);
      root.dataset.phase = phase;
      root.dataset.light = LIGHT[phase];
      root.dataset.turn = seg?.turn || '';
      root.classList.toggle('duo', Boolean(clock?.alternate));
      root.classList.toggle('last', running && phase !== 'prepare' && state.seconds <= 10);
      setText(parts.title, clock?.title || 'Resmî Atış Süresi');
      setText(parts.round, clock?.round || '');
      setText(parts.digits, running ? digitsOf(state) : { score: clock?.collecting ? '–' : '0', halt: 'DUR', idle: '' }[phase]);
      setText(parts.say, say);
      setText(parts.note, note);
      parts.bar.style.transform = `scaleX(${state.share.toFixed(4)})`;
      parts.signals.forEach((li) => li.classList.toggle('on', li.dataset.for.split(' ').includes(phase)));

      const key = `${clock?.id}/${seg?.startsAt}`;
      if (key === drawn && !clock?.alternate) return;
      drawn = key;
      const ticks = running && seg.phase === 'shoot' && !clock.alternate ? Math.round(seg.ms / clock.perArrowMs) : 1;
      parts.ticks.innerHTML = '<i></i>'.repeat(ticks);
      parts.groups.innerHTML = (clock?.groups || []).map((g) => `<i class="${seg.group === g ? 'on' : ''}">${escapeHtml(g)}</i>`).join('');
      if (!clock?.alternate) return;
      const fired = firedArrows(clock, state);
      for (const side of ['a', 'b']) {
        const p = parts.sides[side];
        const mine = seg.turn === side && seg.phase === 'shoot';
        setText(p.name, clock.names[side]);
        setText(p.time, mine ? state.seconds : clock.perArrowMs / 1000);
        const pips = Array.from({ length: clock.arrows }, (_, i) => `<i class="${i < fired[side] ? 'done' : ''}"></i>`).join('');
        if (p.pips.innerHTML !== pips) p.pips.innerHTML = pips;
        setText(p.score, clock.score ? clock.score[side] : '');
      }
    };
  }

  // ---- Sporcunun şeridi ----------------------------------------------------
  /** Telefonda skor tabelasının yerine geçen süre şeridi. */
  function strip(root) {
    root.classList.add('sc-strip');
    root.innerHTML = `
      <i class="sc-fill"></i><b class="sc-digits" role="timer"></b>
      <span class="sc-say" role="status"><strong></strong><small></small></span>
      <span class="sc-actions"></span>`;
    const [fill, digits, say, note] = ['.sc-fill', '.sc-digits', '.sc-say strong', '.sc-say small'].map((s) => root.querySelector(s));
    return function render(clock, state) {
      root.dataset.phase = state.phase;
      root.dataset.light = LIGHT[state.phase];
      const [title, text] = texts(clock, state);
      const myTurn = state.phase === 'shoot' && clock.alternate;
      setText(digits, state.running ? digitsOf(state) : { halt: 'DUR', score: '0' }[state.phase] || '–');
      setText(say, state.seg?.group ? `${state.seg.group}: ${title}` : myTurn && clock.side ? 'Sıra sende' : title);
      setText(note, myTurn ? `${state.seg.arrow}. ok` : state.running && !['wait', 'score'].includes(state.phase) ? clock.round : text);
      fill.style.transform = `scaleX(${state.share.toFixed(4)})`;
    };
  }

  // ---- Ekranın uyumaması ---------------------------------------------------
  let lock = null;
  async function keepAwake(on) {
    if (on && !lock && !document.hidden) {
      lock = 'pending';
      lock = (await navigator.wakeLock?.request('screen').catch(() => null)) || null;
      lock?.addEventListener('release', () => (lock = null));
    } else if (!on && lock?.release) lock.release();
  }

  /** Perdede ne gösterilsin: süren ortak sayaç, yoksa süren düello, yoksa ortak sayacın son hâli. */
  function pickPublic({ range, duels, training = [] }) {
    if (range && (range.collecting || read(range).phase !== 'score')) return range;
    if (duels.length) return duels.slice(-1)[0];
    // Birden çok kişisel sürede kimin ışığı olduğu karışır; o zaman süreler tablodaki satırlarda görünür
    const own = training.filter((c) => !isForgotten(c));
    return own.length === 1 ? own[0] : range;
  }

  /** Puanı girilmeden bırakılmış kişisel süre perdeyi tutmasın */
  const isForgotten = (clock) => {
    const { phase, age } = read(clock);
    return ['score', 'halt'].includes(phase) && age > FORGOTTEN_MS;
  };

  const minutesText = (sec) => `${String(sec / 60).replace('.', window.I18n.decimal)} dk`;

  /** Ok toplama süresini yarım dakikalık adımlarla değiştiren satır */
  const collectStepper = (sec, attr) => `
    <div class="collect-step"><span>Ok toplama süresi</span>
      <button type="button" class="icon-btn" ${attr}="collect" data-seconds="${sec - 30}" ${sec <= 30 ? 'disabled' : ''} aria-label="Yarım dakika azalt">−</button>
      <b>${minutesText(sec)}</b>
      <button type="button" class="icon-btn" ${attr}="collect" data-seconds="${sec + 30}" ${sec >= 1800 ? 'disabled' : ''} aria-label="Yarım dakika artır">+</button>
    </div>`;

  window.ShotClock = { LIGHT, isForgotten, collectStepper, minutes, sync, read, isOver, follow, stage, strip, keepAwake, signalKind, setSignalKind, pickPublic };
})();
