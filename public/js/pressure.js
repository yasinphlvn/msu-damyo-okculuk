/* ==========================================================================
   Baskı Antrenmanı ekranı: altı final anı, resmî süre, kalp atışı ve
   baskı altındaki başarı. Kurallar pressure-rules.js içindedir.
   ========================================================================== */

(function () {
  'use strict';

  const P = window.PressureRules;
  const { escapeHtml, icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, view: 'home', d: '', round: null, at: 0, arrows: [], clock: null, timer: null, returnFocus: null, sending: false };

  const signedIn = () => Boolean(window.ArcheryProfile.getToken());
  const discipline = () => S.opts.getDisciplines()[S.d];
  const isOpen = () => !$('pressure').classList.contains('hidden');
  const moment = () => S.round.moments[S.at];
  const isPlaying = () => isOpen() && ['brief', 'clock', 'entry'].includes(S.view);

  // ---- Kayıt: sunucu onaylayana kadar telefonda durur ----------------------------
  // Giriş anahtarı profil kimliğiyle başlar; profil bilgisi henüz yüklenmese de bilinir
  const queueKey = () => window.Club.key(`okzar_pressure_${window.ArcheryProfile.getToken().split('.')[0]}`);

  function queued() {
    try {
      return JSON.parse(S.opts.store.get(queueKey())) || [];
    } catch {
      return [];
    }
  }

  const setQueue = (list) => (list.length ? S.opts.store.set(queueKey(), JSON.stringify(list)) : S.opts.store.remove(queueKey()));

  async function flush() {
    if (S.sending || !window.ArcheryProfile.getProfile()) return;
    const batch = queued().slice(0, 60);
    if (!batch.length) return;
    S.sending = true;
    let done = false;
    try {
      await window.ArcheryProfile.saveTraining('POST', 'pressure', { moments: batch });
      done = true;
    } catch (err) {
      // Geçersiz kayıt kuyruğu tıkamasın; bağlantı hatasında kayıt telefonda kalır
      if (err.status === 400) {
        done = true;
        S.opts.showToast(err.message, 'error');
      }
    } finally {
      S.sending = false;
    }
    if (!done) return;
    const sent = new Set(batch.map((m) => m.id));
    setQueue(queued().filter((m) => !sent.has(m.id)));
    if (isOpen() && S.view === 'home') render();
    flush();
  }

  // ---- Giriş ekranı ----------------------------------------------------------------
  function statsHtml() {
    if (!signedIn()) {
      return `
        <p class="lab-lead">Baskı altındaki başarın profilinde birikir. Profilsiz de oynayabilirsin, ancak sonuçların saklanmaz.</p>
        <button type="button" class="btn-secondary" data-act="login">Giriş Yap veya Kayıt Ol</button>`;
    }
    const moments = window.ArcheryProfile.getTraining().pressure || [];
    const waiting = queued().length;
    const note = waiting ? `<p class="wa-rule-note">${waiting} sonuç telefonunda saklanıyor; bağlantı gelince gönderilecek.</p>` : '';
    const result = P.analyze(moments, S.d);
    if (!result.total) return `${note}<p class="lab-lead">Bu kategoride henüz baskı anı yaşamadın. Turlar biriktikçe normal atışınla karşılaştırman burada görünür.</p>`;
    const { title, body, note: why } = P.verdict(result.compared);
    const { actual, expected } = result.compared;
    const bar = (label, value, cls) => `<div class="pr-bar ${cls}"><span>${label}</span><i><b style="width:${value}%"></b></i><strong>%${value}</strong></div>`;
    return `
      ${note}
      <section class="lab-action is-keep">
        <h3>${escapeHtml(title)}</h3>
        ${actual === undefined ? '' : `${bar('Baskı altında', actual, 'is-actual')}${bar('Beklenen', expected, '')}`}
        <p>${escapeHtml(body)}</p>
        ${why ? `<p class="lab-why">${escapeHtml(why)}</p>` : ''}
      </section>
      <dl class="pr-kinds">${result.kinds.map((k) => `<div><dt>${k.name}</dt><dd>${k.wins}<small> / ${k.total}</small></dd></div>`).join('')}</dl>
      <h3 class="form-section-label">Son turların</h3>
      <div class="pr-recent">${result.recent.map((r) => `<span><b>${r.wins}</b>/${r.total}</span>`).join('')}</div>`;
  }

  function homeHtml() {
    const list = Object.values(S.opts.getDisciplines()).sort((a, b) => a.order - b.order);
    const known = P.baseline(window.ArcheryProfile.getSessions(), S.d, Date.now()).known;
    return `
      <p class="lab-lead">Son 64'ten finale altı maç anı. Her birinde skor belli, süre akıyor ve kazanmak için gereken puan ekranda.</p>
      <div class="chip-row lab-types">${list.map((d) => `<button type="button" class="chip-btn ${d.id === S.d ? 'active' : ''}" aria-pressed="${d.id === S.d}" data-disc="${d.id}">${escapeHtml(d.shortName)}</button>`).join('')}</div>
      <button type="button" class="btn-primary btn-hero" data-act="start">Tura Başla ${icon('next')}</button>
      <p class="profile-hint pr-hint">${known ? 'Gereken puanlar kendi atış ortalamana göre seçilir.' : `Bu kategoride ${P.MIN_BASE_ARROWS} okun kaydedilince gereken puanlar sana göre ayarlanır.`} Bir tur 10 ok sürer. Sonuçlar sıralamaya girmez, attığın oklar yüküne eklenir.</p>
      ${statsHtml()}`;
  }

  // ---- Final anı ---------------------------------------------------------------------
  const stepsHtml = () => `<div class="pr-steps" aria-hidden="true">${S.round.moments.map((m, i) => `<i class="${m.won === undefined ? (i === S.at ? 'now' : '') : m.won ? 'won' : 'lost'}"></i>`).join('')}</div>`;

  function boardHtml(m) {
    const shootoff = m.kind === 'shootoff';
    const sets = m.sets ? '<small>Set 4-4</small>' : '';
    return `
      <div class="pr-board">
        <div class="me"><span>Sen</span><b>${m.me}</b></div>
        <div class="mid"><strong>${escapeHtml(P.KINDS[m.kind].name)}</strong>${sets}</div>
        <div class="foe"><span>Rakip</span><b>${m.foe}</b></div>
      </div>
      <p class="pr-story">${shootoff ? (m.need === P.X_NEED ? "Maç berabere. Rakip altın okta 10 attı ve ok merkeze çok yakın." : `Maç berabere. Rakip altın okta ${m.foeArrow} attı.`) : m.kind === 'last' ? 'Rakip oklarını bitirdi. Senin tek okun kaldı.' : 'Rakip oklarını bitirdi. Senin üç okun kaldı.'}</p>`;
  }

  const needHtml = (m) => `
    <div class="pr-need"><span>Kazanmak için</span><b>${P.needText(m.need)}</b><span>${m.arrows3 ? '3 okta en az bu puan lazım' : m.need === P.X_NEED || m.need === 10 ? 'lazım' : 'veya üstü lazım'}</span></div>`;

  function briefHtml() {
    const m = moment();
    return `${stepsHtml()}<h3 class="pr-stage">${m.stage}</h3>${boardHtml(m)}${needHtml(m)}
      <button type="button" class="btn-primary btn-hero" data-act="ready">Hazırım</button>
      <p class="profile-hint pr-hint">Dokununca 10 saniyede çizgiye geç, sonra ${P.KINDS[m.kind].ms / 1000} saniyen var.</p>`;
  }

  function clockHtml() {
    const m = moment();
    return `${stepsHtml()}<div class="pr-clock"><p class="pr-say" role="status"></p><b class="pr-digits" role="timer"></b><i class="pr-fill"></i></div>${needHtml(m)}
      <button type="button" class="btn-primary btn-hero" data-act="entry" disabled>Attım, puanı gir</button>`;
  }

  function entryHtml() {
    const m = moment();
    const count = P.KINDS[m.kind].arrows;
    const full = S.arrows.length === count;
    const colors = S.opts.arrowColorClass;
    return `${stepsHtml()}
      <p class="pr-goal">${P.KINDS[m.kind].name}: kazanmak için <b>${P.needText(m.need)}</b></p>
      <div class="arrow-slots cols-${count}">${Array.from({ length: count }, (_, i) => `<div class="arrow-slot ${S.arrows[i] ? `filled ${colors(S.arrows[i])}` : i === S.arrows.length ? 'active-next' : ''}">${S.arrows[i] || i + 1}</div>`).join('')}</div>
      <div class="keypad-grid pr-keys">${P.VALUES.map((v) => `<button type="button" class="key-btn ${colors(v)}" data-score="${v}" ${full ? 'disabled' : ''}>${v}${v === 'M' ? '<small>ıska</small>' : ''}</button>`).join('')}</div>
      <div class="keypad-actions">
        <button type="button" class="btn-secondary" data-act="undo" ${S.arrows.length ? '' : 'disabled'}>${icon('undo')} Geri Al</button>
        <button type="button" class="btn-primary" data-act="confirm" ${full ? '' : 'disabled'}>Onayla</button>
      </div>
      <p class="profile-hint pr-hint">Süre bittikten sonra çıkan oku M gir.</p>`;
  }

  function resultHtml() {
    const m = moment();
    const total = m.shot.reduce((s, a) => s + P.points(a), 0);
    const short = m.need === P.X_NEED ? 'X gerekiyordu.' : `${m.need - total} puanla kaçtı.`;
    const lastOne = S.at === S.round.moments.length - 1;
    return `${stepsHtml()}
      <div class="pr-result ${m.won ? 'won' : 'lost'}" role="status">
        <span>${m.stage}</span><strong>${m.won ? 'Kazandın' : 'Kaybettin'}</strong>
        <div class="pr-shot">${m.shot.map((a) => `<span class="arrow-pill ${S.opts.arrowColorClass(a)}">${a}</span>`).join('')}</div>
        <p>${m.won ? `${P.needText(m.need)} lazımdı, başardın.` : short}</p>
      </div>
      <button type="button" class="btn-primary btn-hero" data-act="next">${lastOne ? 'Turu Bitir' : `Sıradaki: ${S.round.moments[S.at + 1].stage}`}</button>`;
  }

  function endHtml() {
    const wins = S.round.moments.filter((m) => m.won).length;
    return `
      <div class="pr-result ${wins >= 3 ? 'won' : 'lost'}"><span>Tur bitti</span><strong>${wins} / ${S.round.moments.length}</strong><p>baskı anını kazandın</p></div>
      <ul class="pr-list">${S.round.moments.map((m) => `<li class="${m.won ? 'won' : 'lost'}"><span><strong>${m.stage}</strong><small>${P.KINDS[m.kind].name}, ${P.needText(m.need)} lazımdı</small></span><b>${m.shot.join(' ')}</b></li>`).join('')}</ul>
      <button type="button" class="btn-primary" data-act="start">Yeni Tur</button>
      <button type="button" class="btn-secondary pr-wide" data-act="home">Baskı karneme bak</button>`;
  }

  const VIEWS = { home: homeHtml, brief: briefHtml, clock: clockHtml, entry: entryHtml, result: resultHtml, end: endHtml };

  function render() {
    $('pressure').dataset.view = S.view;
    $('pressure-pane').innerHTML = VIEWS[S.view]();
  }

  function show(view) {
    S.view = view;
    if (view !== 'clock') stopClock();
    window.ShotClock.keepAwake(isPlaying());
    render();
    $('pressure').scrollTop = 0;
  }

  // ---- Süre ------------------------------------------------------------------------------
  function stopClock() {
    clearInterval(S.timer);
    S.timer = null;
    S.clock = null;
    delete $('pressure').dataset.light;
  }

  function startClock() {
    const shootMs = P.KINDS[moment().kind].ms;
    show('clock');
    S.clock = { shootAt: Date.now() + P.PREPARE_MS, endAt: Date.now() + P.PREPARE_MS + shootMs, shootMs, shooting: false, nextBeat: 0 };
    window.ArcherySound.playSignal(2, window.ShotClock.signalKind());
    S.timer = setInterval(tick, 100);
    tick();
  }

  function tick() {
    const { clock } = S;
    const now = Date.now();
    if (now >= clock.endAt) {
      window.ArcherySound.playSignal(3, window.ShotClock.signalKind());
      navigator.vibrate?.([80, 60, 80, 60, 80]);
      show('entry');
      return;
    }
    const shooting = now >= clock.shootAt;
    const left = (shooting ? clock.endAt : clock.shootAt) - now;
    if (shooting && !clock.shooting) {
      clock.shooting = true;
      window.ArcherySound.playSignal(1, window.ShotClock.signalKind());
      document.querySelector('#pressure [data-act="entry"]').disabled = false;
    }
    const share = left / (shooting ? clock.shootMs : P.PREPARE_MS);
    if (shooting && now >= clock.nextBeat) {
      // Süre azaldıkça kalp hızlanır: dakikada 70'ten 130'a
      clock.nextBeat = now + 60000 / (130 - 60 * share);
      window.ArcherySound.playHeartbeat();
      navigator.vibrate?.(25);
    }
    $('pressure').dataset.light = !shooting ? 'red' : left <= 10000 ? 'yellow' : 'green';
    const say = shooting ? 'Atış serbest' : 'Çizgiye geç';
    const sayEl = document.querySelector('.pr-say');
    if (sayEl.textContent !== say) sayEl.textContent = say;
    document.querySelector('.pr-digits').textContent = Math.ceil(left / 1000);
    document.querySelector('.pr-fill').style.transform = `scaleX(${share.toFixed(3)})`;
  }

  // ---- Akış ---------------------------------------------------------------------------------
  function start() {
    window.ArcherySound.unlock();
    const moments = P.buildRound({ sessions: window.ArcheryProfile.getSessions(), disciplineId: S.d, now: Date.now() });
    S.round = { id: S.opts.randomId(), moments: moments.map((m) => ({ ...m, arrows3: P.KINDS[m.kind].arrows === 3 })) };
    S.at = 0;
    S.arrows = [];
    window.UI.wipe(() => show('brief'), moments[0].stage, discipline().name);
  }

  function confirmArrows() {
    const m = moment();
    m.shot = S.arrows;
    m.won = P.isWon(m.need, m.shot);
    S.arrows = [];
    if (signedIn()) {
      setQueue([...queued(), { id: S.opts.randomId(), round: S.round.id, at: Date.now(), d: S.d, kind: m.kind, need: m.need, arrows: m.shot }]);
      flush();
    }
    show('result');
    if (m.won) {
      window.ArcherySound.playEndSaved(true);
      S.opts.burst('PERFECT');
      navigator.vibrate?.([60, 50, 160]);
    } else window.ArcherySound.playDuelLoss();
  }

  const ACTIONS = {
    start,
    home: () => show('home'),
    login() {
      close();
      window.ArcheryProfile.open('login');
    },
    ready: () => {
      window.ArcherySound.unlock();
      startClock();
    },
    entry: () => show('entry'),
    undo() {
      S.arrows = S.arrows.slice(0, -1);
      render();
    },
    confirm: confirmArrows,
    next() {
      if (S.at === S.round.moments.length - 1) {
        show('end');
        return;
      }
      S.at += 1;
      show('brief');
    },
  };

  function onClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const { act, disc, score } = btn.dataset;
    if (btn.id === 'pressure-close') leave();
    else if (act) ACTIONS[act]();
    else if (disc) {
      S.d = disc;
      render();
    } else if (score) {
      window.ArcherySound.playClick();
      S.arrows = [...S.arrows, score];
      render();
    }
  }

  async function open() {
    if (!S.opts.getDisciplines()[S.opts.getDisciplineId()]) {
      S.opts.showToast('Sunucuya bağlanılıyor, lütfen bekleyin...');
      return;
    }
    S.returnFocus = document.activeElement;
    window.ArcheryProfile.close();
    S.d = S.opts.getDisciplineId();
    $('pressure').classList.remove('hidden');
    show('home');
    $('pressure-close').focus({ preventScroll: true });
    if (!signedIn()) return;
    if ((await window.ArcheryProfile.refresh()) && isOpen() && S.view === 'home') render();
    flush();
  }

  function close() {
    stopClock();
    window.ShotClock.keepAwake(false);
    $('pressure').classList.add('hidden');
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  /** Kaydedilen anlar kalır, yarım kalan an sayılmaz. */
  function leave() {
    if (!isPlaying() || confirm('Turdan çıkılsın mı? Bitirdiğin anlar kalır, bu an sayılmaz.')) close();
  }

  function init(opts) {
    S.opts = opts;
    $('pressure').addEventListener('click', onClick);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) leave();
    });
    document.querySelectorAll('.open-pressure').forEach((b) => b.addEventListener('click', open));
    window.addEventListener('online', flush);
    setInterval(flush, 15000);
  }

  window.Pressure = { init, open, isPlaying };
})();
