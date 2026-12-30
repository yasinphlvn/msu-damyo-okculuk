/* ==========================================================================
   Final Gecesi: projeksiyonda televizyon yayını gibi akan düello ve eleme maçı.
   Tanıtım, canlı skor, oklar tek tek açılırken son ok gerilimi ve kazanan.
   Skoru sunucu belirler (lib/final-night.js); perde, sonucu oklar açılana
   kadar söylemez.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, avatarHtml, countTo } = window.UI;
  const Rules = window.FinalRules;
  const Clock = window.ShotClock;
  const Sound = window.ArcherySound;
  const $ = (id) => document.getElementById(id);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const SIDES = ['a', 'b'];
  const WINNER_SHOWN_MS = 20000;
  const CANCELLED = Symbol('yayın kapandı');

  const F = {
    getToken: null,
    socket: null,
    on: false,
    run: 0, // yayın kapanınca süren sahneyi geçersiz kılar
    busy: false, // tanıtım, ok açılışı veya kazanan sahnesi oynuyor
    matches: [],
    pinned: '', // antrenörün seçtiği maç; boşsa yayın kendisi seçer
    shownId: null,
    seen: 0, // perdede okları açılmış tur sayısı
    celebratedAt: 0,
    pulses: [], // { id, side, bpm, until }
    clocks: { range: null, duels: [] },
    clockView: null,
  };

  const live = () => F.matches.filter((m) => !m.winner);
  const shown = () => F.matches.find((m) => m.id === F.shownId) || null;
  const roundCount = (m) => m.sets.length + m.shootOffs.length;
  const nameHtml = (m, side) => `<b translate="no">${escapeHtml(m.sides[side].name)}</b>`;

  function roundTitle(m) {
    if (m.kind === 'duel') return 'Düello';
    return window.BracketView.roundName(m.round, m.matchId);
  }

  async function wait(ms) {
    const { run } = F;
    await new Promise((resolve) => setTimeout(resolve, reducedMotion.matches ? Math.min(ms, 1200) : ms));
    if (run !== F.run) throw CANCELLED;
  }

  // ==========================================================================
  // SAHNE
  // ==========================================================================
  const RINGS = [
    [100, '#eef1f6'], [80, '#1b2130'], [60, '#1769d2'], [40, '#dd1f33'], [20, '#ffc928'],
  ];
  /** Halkanın orta yarıçapı; düelloda ok yeri girilmez, yer puana göre temsilîdir. */
  function arrowPlace(value, index, side) {
    const p = value === 'X' ? 10.6 : value === 'M' ? -0.6 : Number(value);
    const angle = ((index * 137.5 + p * 29 + (side === 'b' ? 200 : 0)) * Math.PI) / 180;
    const radius = Math.max(2, 105 - p * 10);
    return [110 + Math.cos(angle) * radius, 110 + Math.sin(angle) * radius];
  }

  function targetSvg(arrows, side, landing) {
    const rings = RINGS.map(([r, fill]) => `<circle cx="110" cy="110" r="${r}" fill="${fill}"/><circle cx="110" cy="110" r="${r - 10}" fill="none" stroke="${fill === '#1b2130' ? '#64748b' : '#1e293b'}" stroke-width="0.7"/>`).join('');
    const stuck = arrows
      .map((value, i) => {
        const [x, y] = arrowPlace(value, i, side);
        return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><g class="${i === landing ? 'fn-land' : ''}"><path d="M0 0 17 23" stroke="#0b0f18" stroke-width="5.5" stroke-linecap="round"/><path d="M0 0 17 23" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path class="fn-fletch" d="m12 16 9 1 4 9-8-1Z"/><circle r="4" fill="#fff" stroke="#0b0f18" stroke-width="1.6"/></g></g>`;
      })
      .join('');
    return `<svg viewBox="0 0 220 220" aria-hidden="true">${rings}${stuck}</svg>`;
  }

  const ringClass = (value) => (value === 'X' ? 'x' : { 10: 'gold', 9: 'gold', 8: 'red', 7: 'red', 6: 'blue', 5: 'blue', 4: 'black', 3: 'black' }[value] || (value === 'M' ? 'miss' : 'white'));
  const slotsHtml = (arrows, count) =>
    Array.from({ length: count }, (_, i) => (arrows[i] ? `<i class="ring-${ringClass(arrows[i])}">${escapeHtml(arrows[i])}</i>` : '<i></i>')).join('');

  function buildScene(m) {
    const side = (s) => {
      const p = m.sides[s];
      return `
        <section class="fn-side ${s}">
          <div class="fn-card">
            <div class="fn-photo${p.photo ? ' has-photo' : ''}" aria-hidden="true">${avatarHtml(p.name, p.photo)}</div>
            <div class="fn-who">
              ${p.rankTitle ? `<small translate="no">${escapeHtml(p.rankTitle)}</small>` : ''}
              <strong class="${p.name.length > 18 ? 'long' : ''}" translate="no">${escapeHtml(p.name)}</strong>
              ${p.belt ? `<span class="fn-belt">${icon('belt')} Altın Kemer sahibi</span>` : ''}
            </div>
            <div class="fn-pulse" hidden><i aria-hidden="true">♥</i><b></b><small>Canlı nabız</small></div>
          </div>
          <div class="fn-target"></div>
          <div class="fn-slots"></div>
          <p class="fn-state"></p>
        </section>`;
    };
    $('fn-scene').innerHTML = `
      ${side('a')}
      <div class="fn-center">
        <p class="fn-round"></p>
        <div class="fn-score"><b class="a"></b><span>-</span><b class="b"></b></div>
        <p class="fn-unit">${m.setSystem ? 'Set puanı' : 'Toplam puan'}</p>
        ${m.setSystem ? `<div class="fn-pips">${SIDES.map((s) => `<span class="${s}">${'<i></i>'.repeat(6)}</span>`).join('')}</div>` : ''}
        <ol class="fn-history"></ol>
      </div>
      ${side('b')}`;
    $('fn-kind').textContent = roundTitle(m);
    $('fn-category').textContent = m.discipline;
    $('fn-stake').classList.toggle('hidden', !(m.stake || m.belt));
    drawPulses();
  }

  const q = (selector) => $('fn-scene').querySelector(selector);

  function drawSide(side, arrows, count, { landing = -1, state = '' } = {}) {
    q(`.fn-side.${side} .fn-target`).innerHTML = targetSvg(arrows, side, landing);
    q(`.fn-side.${side} .fn-slots`).innerHTML = slotsHtml(arrows, count);
    q(`.fn-side.${side} .fn-state`).textContent = state;
  }

  function drawScore(m, count) {
    const score = Rules.scoreAfter(m, count);
    for (const s of SIDES) {
      countTo(q(`.fn-score .${s}`), score[s]);
      q(`.fn-pips .${s}`)?.querySelectorAll('i').forEach((pip, i) => pip.classList.toggle('on', i < score[s]));
    }
    q('.fn-history').innerHTML = Rules.roundsOf(m)
      .slice(0, count)
      .map((r) => {
        const [a, b] = r.shootOff ? [r.a[0], r.b[0]] : [Rules.sum(r.a), Rules.sum(r.b)];
        const lead = r.shootOff ? '' : a > b ? 'a' : a < b ? 'b' : '';
        return `<li class="${lead}"><small>${r.label}</small><b>${escapeHtml(a)}-${escapeHtml(b)}</b></li>`;
      })
      .join('');
  }

  /** html: adlar nameHtml ile gelir, kalan metin çevrilir */
  function say(html, { hot = false } = {}) {
    const el = $('fn-caption');
    if (el.dataset.html === html) return;
    el.dataset.html = html;
    el.innerHTML = `<p>${html}</p>`;
    el.classList.toggle('hot', hot);
  }

  const setTense = (on) => $('final-stage').classList.toggle('tense', on);

  /** Atış sürerken: skor, kimin kilitlediği ve maç seti uyarısı */
  function drawLive(m) {
    const done = roundCount(m);
    const shootOff = m.phase === 'shootoff';
    const points = m.phase === 'judge' ? [] : Rules.matchPoint(m, done);
    q('.fn-round').textContent = m.phase === 'judge' ? 'Hakem kararı' : shootOff ? 'Tek ok' : `${done + 1}. set`;
    drawScore(m, done);
    if (m.phase === 'judge') {
      const last = Rules.roundsOf(m).slice(-1)[0];
      SIDES.forEach((s) => drawSide(s, last[s], 1));
      say('Oklar eşit. Merkeze yakın oku hakem belirleyecek.', { hot: true });
      setTense(true);
      return;
    }
    SIDES.forEach((s) => drawSide(s, [], shootOff ? 1 : 3, { state: m.locked[s] ? 'Oklarını kilitledi' : 'Atıyor' }));
    q('.fn-side.a').classList.toggle('locked', m.locked.a);
    q('.fn-side.b').classList.toggle('locked', m.locked.b);
    setTense(points.length > 0);
    if (shootOff) say('Eşitlik. Kazananı tek ok belirleyecek.', { hot: true });
    else if (points.length === 2) say(m.setSystem ? 'Bu seti alan maçı kazanır.' : 'Son set. Toplamda önde bitiren kazanır.', { hot: true });
    else if (points.length === 1) say(`${nameHtml(m, points[0])} <span>bu seti alırsa maçı kazanır.</span>`, { hot: true });
    else say(m.setSystem ? '6 set puanına ulaşan kazanır.' : '15 okta en çok puan toplayan kazanır.');
  }

  // ==========================================================================
  // TANITIM
  // ==========================================================================
  async function playIntro(m) {
    const fighter = (s) => {
      const { name, photo, rankTitle, stats, belt } = m.sides[s];
      const rows = stats
        ? [[stats.average.toFixed(2), 'Ok ortalaması'], [stats.bestEnd, 'En iyi seri'], [stats.arrows, 'Atılan ok']]
        : [];
      return `
        <div class="fn-fighter ${s}">
          <div class="fn-photo big${photo ? ' has-photo' : ''}" aria-hidden="true">${avatarHtml(name, photo)}</div>
          <div class="fn-bio">
            ${rankTitle ? `<small translate="no">${escapeHtml(rankTitle)}</small>` : ''}
            <strong translate="no">${escapeHtml(name)}</strong>
            ${belt ? `<span class="fn-belt">${icon('belt')} Altın Kemer sahibi</span>` : ''}
            <dl>${rows.map(([value, label]) => `<div><dd>${value}</dd><dt>${label}</dt></div>`).join('')}</dl>
          </div>
        </div>`;
    };
    setTense(false);
    layer(
      'intro',
      `${fighter('a')}${fighter('b')}
       <div class="fn-vs" aria-hidden="true">VS</div>
       <div class="fn-billing"><strong>${roundTitle(m)}</strong><span>${escapeHtml(m.discipline)}</span>${m.stake ? `<em>${icon('belt')} Altın Kemer maçı</em>` : ''}</div>`
    );
    Sound.playDuelClash(1.05);
    await wait(7000);
    $('fn-layer').classList.add('out');
    await wait(450);
    layer('');
  }

  function layer(kind, html = '') {
    const el = $('fn-layer');
    el.className = kind ? `fn-layer ${kind}` : 'fn-layer hidden';
    el.innerHTML = html;
  }

  // ==========================================================================
  // OKLARIN AÇILIŞI
  // ==========================================================================
  const NEEDS = {
    win: (value) => (value === 'X' ? 'kazanmak için X gerekiyor' : value === '10' ? 'kazanmak için 10 gerekiyor' : `kazanmak için en az ${value} gerekiyor`),
    level: (value) => (value === 'X' ? 'eşitlemek için X gerekiyor' : `eşitlemek için ${value} gerekiyor`),
    stay: (value) => (value === '10' ? 'maçta kalmak için 10 gerekiyor' : `maçta kalmak için en az ${value} gerekiyor`),
  };

  async function reveal(m, index) {
    const round = Rules.roundsOf(m)[index];
    const count = round.a.length;
    const before = Rules.scoreAfter(m, index);
    const last = before.a < before.b ? 'a' : 'b'; // gerideki sporcunun oku sona kalır
    const order = [Rules.other(last), last];
    const isDecisive = Rules.matchPoint(m, index).length > 0;
    const open = { a: [], b: [] };

    q('.fn-round').textContent = round.label;
    SIDES.forEach((s) => {
      drawSide(s, [], count);
      q(`.fn-side.${s}`).classList.remove('locked');
    });
    drawScore(m, index);
    say(isDecisive ? 'Maçı bitirebilecek oklar açılıyor.' : 'Oklar açılıyor.', { hot: isDecisive });
    await wait(1400);

    for (let i = 0; i < count; i += 1) {
      for (const side of order) {
        if (isDecisive && i === count - 1 && side === last) await holdLastArrow(m, index, side);
        open[side].push(round[side][i]);
        drawSide(side, open[side], count, { landing: i, state: count > 1 ? String(Rules.sum(open[side])) : '' });
        Sound.playArrowShot(round[side][i]);
        await wait(count === 1 ? 1300 : 850);
      }
    }
    q('.fn-side.a').classList.remove('waiting');
    q('.fn-side.b').classList.remove('waiting');

    F.seen = index + 1;
    drawScore(m, F.seen);
    say(outcomeHtml(m, round, index));
    await wait(m.winner && F.seen === roundCount(m) ? 2200 : 3200);
  }

  async function holdLastArrow(m, index, side) {
    const needs = Rules.lastArrowNeeds(m, index, side);
    if (!needs) return;
    setTense(true);
    q(`.fn-side.${side}`).classList.add('waiting');
    say(`${nameHtml(m, side)}: <span>${NEEDS[needs.goal](needs.value)}</span>`, { hot: true });
    for (let beat = 0; beat < 4; beat += 1) {
      Sound.playHeartbeat(0.5);
      await wait(950);
    }
  }

  function outcomeHtml(m, round, index) {
    const [a, b] = [Rules.sum(round.a), Rules.sum(round.b)];
    if (round.shootOff) {
      const isLast = index === roundCount(m) - 1;
      if (isLast && m.winner && m.decidedBy === 'score') return `${nameHtml(m, m.winner)} <span>tek oku kazandı.</span>`;
      return 'Tek ok da eşit.';
    }
    if (a === b) return m.setSystem ? 'Set berabere. İkisine de 1 puan.' : 'Set berabere.';
    return `${nameHtml(m, a > b ? 'a' : 'b')} <span>seti aldı.</span>`;
  }

  // ==========================================================================
  // KAZANAN
  // ==========================================================================
  function showWinner(m) {
    const p = m.sides[m.winner];
    const score = Rules.scoreAfter(m, roundCount(m));
    const note = {
      forfeit: 'Rakibi maçtan çekildi.',
      judge: 'Hakem kararıyla kazandı.',
    }[m.decidedBy];
    const belt = { won: 'Altın Kemerin yeni sahibi', kept: 'Altın Kemerini korudu' }[m.belt];
    setTense(false);
    layer(
      `winner ${m.winner}`,
      `<div class="fn-rays" aria-hidden="true"></div>
       <div class="fn-photo big${p.photo ? ' has-photo' : ''}" aria-hidden="true">${avatarHtml(p.name, p.photo)}</div>
       <div class="fn-bio">
         <small>${m.matchId === 'r2-1' && m.kind === 'match' ? 'Şampiyon' : 'Kazanan'}</small>
         <strong class="${p.name.length > 18 ? 'long' : ''}" translate="no">${escapeHtml(p.name)}</strong>
         <div class="fn-final"><b>${score[m.winner]}</b><span>-</span><b>${score[Rules.other(m.winner)]}</b></div>
         ${note ? `<p>${note}</p>` : ''}
         ${belt ? `<span class="fn-belt">${icon('belt')} ${belt}</span>` : ''}
       </div>`
    );
    Sound.playEndSaved(true);
  }

  // ==========================================================================
  // AKIŞ
  // ==========================================================================
  /** Süren maç bitene kadar yayında kalır; antrenör seçtiyse seçtiği maç gösterilir. */
  function pick() {
    const pinned = F.matches.find((m) => m.id === F.pinned);
    if (pinned) return pinned;
    const current = shown();
    const next = live()[0];
    if (current && (!current.winner || !F.celebratedAt || !next || Date.now() - F.celebratedAt < WINNER_SHOWN_MS)) return current;
    return next || current || F.matches[0] || null;
  }

  /** Sahneleri sırayla oynatır; o sırada gelen setler sıraya girer. */
  async function direct() {
    for (;;) {
      const m = pick();
      if (!m) {
        F.shownId = null;
        setTense(false);
        layer('idle', '<strong>Final Gecesi</strong><p>Düello başlayınca yayın kendiliğinden açılır.</p>');
        return;
      }
      const count = roundCount(m);
      if (m.id !== F.shownId) {
        Object.assign(F, { shownId: m.id, seen: count, celebratedAt: 0 });
        buildScene(m);
        if (!m.winner) {
          drawLive(m);
          await playIntro(m);
          continue;
        }
        drawScore(m, count);
      }
      F.seen = Math.min(F.seen, count); // hakem düzeltmesi set silebilir
      if (count > F.seen) {
        await reveal(m, count - 1);
        continue;
      }
      if (!m.winner) {
        F.celebratedAt = 0;
        layer('');
        drawLive(m);
        return;
      }
      if (!F.celebratedAt) {
        F.celebratedAt = Date.now();
        showWinner(m);
        setTimeout(advance, WINNER_SHOWN_MS + 100);
      }
      return;
    }
  }

  async function advance() {
    if (!F.on || F.busy) return;
    const { run } = F;
    F.busy = true;
    try {
      await direct();
    } catch (err) {
      if (err !== CANCELLED) throw err;
    } finally {
      if (run === F.run) F.busy = false;
    }
  }

  // ---- Canlı nabız ----------------------------------------------------------
  function drawPulses() {
    if (!F.on || !F.shownId || !q('.fn-pulse')) return;
    for (const s of SIDES) {
      const box = q(`.fn-side.${s} .fn-pulse`);
      const pulse = F.pulses.find((p) => p.id === F.shownId && p.side === s && p.until > Date.now());
      box.hidden = !pulse;
      if (!pulse) continue;
      box.querySelector('b').textContent = pulse.bpm;
      box.style.setProperty('--beat', `${(60 / pulse.bpm).toFixed(2)}s`);
    }
  }

  // ---- Resmî süre -----------------------------------------------------------
  function followClock() {
    if (!F.on) return;
    const { range, duels } = F.clocks;
    const mine = duels.find((d) => `duel:${d.duelId}` === F.shownId);
    const clock = Clock.isOver(range) ? mine : range;
    $('fn-clock').classList.toggle('hidden', !clock);
    if (clock !== F.clockView.clock) F.clockView.set(clock || null);
  }

  // ---- Antrenörün maç seçimi --------------------------------------------------
  function renderPicker() {
    const select = $('final-pick');
    if (!F.matches.some((m) => m.id === F.pinned)) F.pinned = '';
    select.innerHTML = `<option value="">Maçı yayın seçsin</option>${F.matches
      .map((m) => `<option value="${escapeHtml(m.id)}" translate="no">${escapeHtml(`${m.sides.a.name} - ${m.sides.b.name}`)}</option>`)
      .join('')}`;
    select.value = F.pinned;
  }

  // Yayın sürerken düğmeler ve imleç gizlenir; fare oynayınca birkaç saniye görünür
  let idleTimer = null;
  function wakeControls() {
    if (!F.on) return;
    const overlay = $('projector-overlay');
    overlay.classList.add('awake');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => overlay.classList.remove('awake'), 3000);
  }

  const subscribe = () => F.socket?.emit('final:watch', { token: F.getToken() });

  window.FinalNight = {
    init({ getToken }) {
      F.getToken = getToken;
      F.clockView = Clock.follow({ render: Clock.strip($('fn-clock')) });
      $('final-pick').addEventListener('change', (e) => {
        F.pinned = e.target.value;
        advance();
      });
      for (const type of ['pointermove', 'pointerdown', 'keydown']) $('projector-overlay').addEventListener(type, wakeControls);
      setInterval(() => {
        drawPulses();
        followClock();
      }, 1000);
    },
    listen(socket) {
      F.socket = socket;
      socket.on('connect', () => F.on && subscribe());
      socket.on('final:update', (matches) => {
        F.matches = matches;
        renderPicker();
        advance();
      });
      socket.on('final:pulse', (list) => {
        F.pulses = list.map((p) => ({ ...p, until: Date.now() + p.leftMs }));
        drawPulses();
      });
      socket.on('clock:public', (data) => {
        F.clocks = data;
        followClock();
      });
    },
    /** Projeksiyonda bu görünüm açıldı veya kapandı. Kapalıyken saatten nabız istenmez. */
    setOn(on) {
      if (on === F.on) return;
      Object.assign(F, { on, run: F.run + 1, busy: false, shownId: null, pulses: [] });
      $('final-pick').classList.toggle('hidden', !on);
      if (on) {
        F.matches = [];
        layer('idle', '<strong>Final Gecesi</strong><p>Yayın hazırlanıyor.</p>');
        if (F.socket?.connected) subscribe();
        Clock.keepAwake(true);
      } else F.socket?.emit('final:unwatch');
    },
  };
})();
