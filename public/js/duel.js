/* ==========================================================================
   Düello: rakip daveti, animasyonlu VS girişi, canlı arena ve sonuç ekranı.
   Maç kurallarını sunucu yürütür; bu dosya yalnızca gösterir ve ok gönderir.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml } = window.BracketView;
  const $ = (id) => document.getElementById(id);
  const points = (a) => (a === 'X' ? 10 : a === 'M' ? 0 : Number(a));
  const sum = (arrows) => arrows.reduce((acc, a) => acc + points(a), 0);
  const asList = (entry) => (Array.isArray(entry) ? entry : [entry]);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const NO_STATE = { incoming: [], outgoing: null, duels: [] };
  const D = {
    opts: null,
    state: NO_STATE,
    openId: null, // arenada açık düello
    seen: new Map(), // düello -> ekranda gösterilmiş tamamlanan set sayısı
    finished: new Set(), // sonucu gösterilmiş düellolar
    playing: false, // giriş veya set açılışı oynuyor
    run: 0, // arena kapanınca süren animasyonu geçersiz kılar
    skip: null,
    arrows: [],
    step: '',
    sending: false,
    challengeId: null,
    linkOpponent: null,
  };

  const active = () => D.state.duels.find((d) => !d.result) || null;
  const Ghost = window.GhostRival;
  const opened = () => [...D.state.duels, ...Ghost.duels()].find((d) => d.id === D.openId) || null;
  const rounds = (duel) => [
    ...duel.sets.map((r, i) => ({ ...r, label: `${i + 1}. Set`, shootOff: false })),
    ...duel.shootOffs.map((r) => ({ ...r, label: 'Tek Ok', shootOff: true })),
  ];
  const completedRounds = (duel) => rounds(duel).filter((r) => r.me && r.opponent);
  const { avatarHtml, icon } = window.UI;

  /** Bekleme; dokunup geçilirse veya hareket azaltılmışsa kısalır. */
  function wait(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, reducedMotion.matches ? Math.min(ms, 500) : ms);
      D.skip = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  function send(event, payload, onDone) {
    const socket = D.opts.getSocket();
    const athlete = D.opts.getAthlete();
    if (!athlete) return;
    if (!socket.connected) {
      D.opts.showToast('Bağlantı yok. Bağlantı gelince tekrar deneyin.', 'error');
      onDone?.(false);
      return;
    }
    socket.timeout(8000).emit(event, { ...payload, athleteId: athlete.id, ...D.opts.ownershipProof() }, (err, res) => {
      if (err || !res?.ok) D.opts.showToast(res?.error || 'Yanıt alınamadı. Tekrar deneyin.', 'error');
      onDone?.(!err && Boolean(res?.ok));
    });
  }

  const invite = (opponentId, viaLink = false) => send('duel:invite', { opponentId, viaLink });

  // ==========================================================================
  // DÜELLO SEKMESİ
  // ==========================================================================
  function rivals() {
    const me = D.opts.getAthlete();
    const boards = D.opts.getLeaderboards()?.boards;
    if (!me || !boards) return [];
    return [...(boards.competition[me.disciplineId] || []), ...(boards.training[me.disciplineId] || [])].filter(
      (r) => r.online && r.id !== me.id && !r.blocked
    );
  }

  function photoOf(athleteId) {
    const boards = D.opts.getLeaderboards()?.boards || {};
    return Object.values(boards)
      .flatMap((byDiscipline) => Object.values(byDiscipline).flat())
      .find((r) => r.id === athleteId)?.photo;
  }
  const myPhoto = () => photoOf(D.opts.getAthlete()?.id);
  const foePhoto = (duel) => (duel.ghost?.kind === 'own' ? myPhoto() : duel.ghost ? duel.opponent.photo : photoOf(duel.opponent.id));

  const foeInitials = (duel) => (duel.ghost?.kind === 'own' ? duel.me : duel.opponent.name);

  /** Davetin kalan süresini gösteren çubuk; yeniden çizilince kaldığı yerden sürer. */
  function timerBar(item) {
    const elapsed = item.ttlMs - Math.max(0, item.expiresAt - Date.now());
    return `<div class="duel-timer"><i style="animation-duration:${item.ttlMs}ms; animation-delay:-${elapsed}ms"></i></div>`;
  }

  function outgoingHtml() {
    const out = D.state.outgoing;
    if (!out) return '';
    return `
      <div class="duel-outgoing" role="status">
        <div><strong>${escapeHtml(out.name)}</strong> davet edildi, yanıtı bekleniyor.</div>
        ${timerBar(out)}
        <button type="button" class="btn-secondary" data-duel="cancel-invite">Daveti Geri Çek</button>
      </div>`;
  }

  function renderPane() {
    const pane = $('pane-duel');
    const duel = active();
    $('nav-duel-dot').classList.toggle('hidden', !duel && !Ghost.active() && !D.state.incoming.length);
    if (pane.classList.contains('hidden') || !D.opts.getAthlete()) return;

    const list = rivals()
      .map((r) => {
        const invited = D.state.outgoing?.athleteId === r.id;
        const label = r.inDuel ? 'Düelloda' : invited ? 'Bekleniyor' : 'Davet Et';
        return `
          <li class="duel-rival">
            <span class="duel-avatar foe" aria-hidden="true">${avatarHtml(r.name, r.photo)}</span>
            <span class="duel-rival-name"><strong>${escapeHtml(r.name)}${window.Honors.badge(r)}</strong>
              <small>${r.arrowsShot ? `Ok ortalaması ${r.averagePerArrow.toFixed(2)}` : 'Henüz atışı yok'} • ${r.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}</small>
            </span>
            <button type="button" class="btn-primary duel-invite-btn" data-duel="invite" data-id="${escapeHtml(r.id)}" ${duel || invited || r.inDuel ? 'disabled' : ''}>${label}</button>
            ${window.Safety.buttonHtml(r)}
          </li>`;
      })
      .join('');

    const done = D.state.duels.filter((d) => d.result);
    const wins = done.filter((d) => d.result === 'win').length;
    const history = done
      .map(
        (d) => `
          <li class="duel-past ${d.result}">
            <span>${escapeHtml(d.opponent.name)}</span>
            <span class="mono">${d.score.me} - ${d.score.opponent}</span>
            <span>${d.forfeit ? 'Çekilme' : d.result === 'win' ? 'Galibiyet' : 'Mağlubiyet'}</span>
            ${window.Safety.buttonHtml(d.opponent)}
          </li>`
      )
      .join('');

    pane.innerHTML = `
      <div class="panel-card duel-hero">
        <h2>${icon('swords')} Düello Arenası</h2>
        ${window.Club.isSolo ? '<p>Arkadaşını bağlantıyla çağır. Oklarınız iki telefonda aynı anda açılır. Düello puanları skor kartını etkilemez.</p>' : '<p>Kendi kategorinden bir rakip seç, meydan oku. Oklarınız iki telefonda aynı anda açılır. Düello puanları skor kartını ve sıralamayı etkilemez.</p>'}
        ${duel ? `<button type="button" class="btn-primary btn-crimson" data-duel="open">${escapeHtml(duel.opponent.name)} ile düelloya dön</button>` : outgoingHtml()}
      </div>
      ${window.Honors.beltHtml(D.opts.getAthlete().disciplineId)}
      <div class="panel-card">
        <h3 class="form-section-label">${window.Club.isSolo ? 'Arkadaşınla düello' : 'Çevrimiçi Rakipler'}</h3>
        ${window.Club.isSolo && !list ? '<p class="lab-lead">Bağlantıyı arkadaşına gönder. Açınca adını yazar, sen de daveti kabul edersin. Üyelik gerekmez.</p>' : list ? `<ul class="duel-list">${list}</ul>` : '<div class="empty-state">Kategorinde şu an çevrimiçi rakip yok. Aşağıdan bağlantı göndererek rakibini çağırabilirsin.</div>'}
        <button type="button" class="btn-secondary duel-share" data-duel="share">${icon('share')} Bağlantıyla Rakip Çağır</button>
      </div>
      ${Ghost.cardHtml({ me: D.opts.getAthlete(), photo: myPhoto(), isDueling: Boolean(duel) })}
      ${history ? `<div class="panel-card"><h3 class="form-section-label">Son 24 Saat: ${wins} galibiyet, ${done.length - wins} mağlubiyet</h3><ul class="duel-list">${history}</ul></div>` : ''}`;
  }

  async function shareLink() {
    const me = D.opts.getAthlete();
    const url = window.location.origin + window.Club.link('/', { mode: me.mode, disc: me.disciplineId, duel: me.id });
    const text = window.I18n.t(`${me.name} seni OKZAR düellosuna çağırıyor! Bağlantıyı aç, adını yaz, düello başlasın:`);
    try {
      if (navigator.share) {
        await navigator.share({ title: window.I18n.t('OKZAR Düellosu'), text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      D.opts.showToast('Davet bağlantısı kopyalandı. Rakibine gönder.', 'success');
    } catch (err) {
      if (err.name !== 'AbortError') window.prompt('Bu bağlantıyı rakibine gönder:', url);
    }
  }

  // ==========================================================================
  // GELEN MEYDAN OKUMA
  // ==========================================================================
  function renderChallenge() {
    const box = $('duel-challenge');
    const next = active() ? null : D.state.incoming[0];
    if ((next?.id || null) === D.challengeId) return;
    D.challengeId = next?.id || null;
    box.classList.toggle('hidden', !next);
    if (!next) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <div class="duel-challenge-card">
        <div class="duel-crossed" aria-hidden="true">${arrowSvg('mine')}${arrowSvg('foe')}</div>
        <div class="duel-challenge-kicker">Meydan Okuma</div>
        <h2 id="duel-challenge-title">${escapeHtml(next.name)}</h2>
        <p>${next.rankTitle ? `${escapeHtml(next.rankTitle)} • ` : ''}Seni düelloya davet ediyor!</p>
        ${timerBar(next)}
        <div class="duel-challenge-actions">
          <button type="button" class="btn-secondary" data-duel="decline">Reddet</button>
          <button type="button" class="btn-primary btn-crimson" data-duel="accept">Kabul Et</button>
        </div>
        ${window.Safety.canOpen(next) ? `<button type="button" class="duel-challenge-report" data-safety="person" data-ref="${escapeHtml(next.ref)}">Şikâyet et veya engelle</button>` : ''}
      </div>`;
    box.querySelector('[data-duel="accept"]').focus({ preventScroll: true });
    window.ArcherySound.playDuelChallenge();
    navigator.vibrate?.([120, 70, 120, 70, 260]);
  }

  // ==========================================================================
  // ARENA
  // ==========================================================================
  const arrowSvg = (who) => `
    <svg class="duel-arrow ${who}" viewBox="0 0 240 24" aria-hidden="true">
      <path d="M12 12H212" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <path d="M238 12 206 3l8 9-8 9Z" fill="#f5de8a"/>
      <path d="M2 1h26l14 11H16ZM2 23h26l14-11H16Z" fill="currentColor"/>
    </svg>`;

  const RINGS = [
    [100, '#f8fafc'], [90, '#f8fafc'], [80, '#0f172a'], [70, '#0f172a'], [60, '#2563eb'], [50, '#2563eb'],
    [40, '#dc2626'], [30, '#dc2626'], [20, '#facc15'], [11, '#facc15'], [5.2, '#fde047'],
  ];

  /** landing: bu sıradan sonraki oklar uçarak saplanır */
  function targetSvg(arrows, landing) {
    const stuck = arrows
      .map((a, i) => {
        const { x, y } = D.opts.arrowPosition(a, i);
        return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><g class="${i >= landing ? 'duel-land' : ''}">
          <path d="M0 0 20 26" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><path d="M0 0 20 26" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>
          <path d="m14 19 9 1 4 9-8-1Z" class="duel-fletch"/><circle r="4" fill="#fff" stroke="#0f172a" stroke-width="1.6"/></g></g>`;
      })
      .join('');
    const rings = RINGS.map(([r, fill], i) => `<circle cx="110" cy="110" r="${r}" fill="${fill}" stroke="${i === 2 || i === 3 ? '#64748b' : '#1e293b'}"/>`).join('');
    return `<svg viewBox="0 0 220 220" aria-hidden="true">${rings}${stuck}</svg>`;
  }

  const pills = (arrows) => arrows.map((a) => `<span class="arrow-pill ${D.opts.arrowColorClass(a)}">${escapeHtml(a)}</span>`).join('');

  function drawTargets(mine, foe, { mineLanding = mine.length, foeLanding = foe.length } = {}) {
    $('duel-target-me').innerHTML = `${targetSvg(mine, mineLanding)}<div class="duel-pills">${pills(mine) || '&nbsp;'}</div>`;
    $('duel-target-foe').innerHTML = `${targetSvg(foe, foeLanding)}<div class="duel-pills">${pills(foe) || '&nbsp;'}</div>`;
  }

  function drawScore(duel, score = duel.score) {
    const pips = (value, side) =>
      duel.setSystem ? `<div class="duel-pips ${side}">${Array.from({ length: 6 }, (_, i) => `<i class="${i < value ? 'on' : ''}"></i>`).join('')}</div>` : '';
    const total = score.me + score.opponent;
    // Toplam puan sisteminde farklar küçük kaldığı için puan farkı büyütülür
    const share = duel.setSystem ? (total ? score.me / total : 0.5) : 0.5 + (score.me - score.opponent) / 40;
    $('duel-score').innerHTML = `
      <div class="duel-side me"><span class="duel-avatar">${avatarHtml(duel.me, myPhoto())}</span><strong>Sen</strong>${pips(score.me, 'me')}</div>
      <div class="duel-numbers"><b>${score.me}</b><small>${duel.setSystem ? 'set puanı' : 'toplam'}</small><b>${score.opponent}</b></div>
      <div class="duel-side foe"><span class="duel-avatar foe">${avatarHtml(foeInitials(duel), foePhoto(duel))}</span><strong>${escapeHtml(duel.opponent.name)}</strong>${pips(score.opponent, 'foe')}</div>`;
    $('duel-tug').style.setProperty('--share', `${Math.round(Math.min(0.94, Math.max(0.06, share)) * 100)}%`);
  }

  function renderArena({ landing = false } = {}) {
    const duel = opened();
    if (!duel || D.playing) return;
    const { phase, setIndex } = duel;
    const shootOff = phase === 'shootoff';
    const count = shootOff ? 1 : 3;
    const step = `${duel.id}/${phase}/${setIndex}`;
    if (D.step !== step) {
      D.step = step;
      D.arrows = [];
    }
    const round = (shootOff ? duel.shootOffs : duel.sets)[setIndex];
    const sent = Boolean(round?.me);
    const mine = sent ? asList(round.me) : D.arrows;
    window.AthleteClock.setDuelReady(!duel.ghost && !sent && !round?.opponentReady && !duel.result);

    $('duel-round').textContent = shootOff ? '🔥 Altın Ok' : `${setIndex + 1}. Set`;
    drawScore(duel);
    drawTargets(mine, [], { mineLanding: landing ? mine.length - 1 : mine.length });
    $('duel-history').innerHTML = completedRounds(duel)
      .map((r) => {
        const [me, foe] = [sum(asList(r.me)), sum(asList(r.opponent))];
        return `<span class="${me > foe ? 'win' : me < foe ? 'loss' : ''}">${r.label} <b>${me}-${foe}</b></span>`;
      })
      .join('');

    const foeStatus = duel.ghost ? 'Seni bekliyor' : !duel.opponent.online ? '📴 Bağlantısı koptu' : round?.opponentReady ? 'Oklarını kilitledi' : 'Atıyor…';
    $('duel-foe-status').textContent = foeStatus;
    $('duel-foe-status').classList.toggle('ready', Boolean(round?.opponentReady));
    $('duel-me-status').textContent = sent ? 'Oklarını kilitledin' : 'Sıra sende';

    $('duel-leave').textContent = duel.ghost ? 'Bırak' : duel.canLeaveFreely ? 'Düelloyu Kapat' : 'Pes Et';
    $('duel-entry').innerHTML = sent
      ? `<div class="duel-waiting"><span class="duel-pulse" aria-hidden="true">${arrowSvg('foe')}</span>
          <p role="status">${duel.opponent.online ? 'Rakibin okları bekleniyor. İkinizinki aynı anda açılacak.' : 'Rakibin bağlantısı koptu. Geri gelince düello kaldığı yerden sürer.'}</p></div>`
      : `<p class="match-info">${shootOff ? 'Eşitlik! Tek ok her şeyi belirler; X, 10\'u geçer.' : duel.ghost ? '3 okunun puanını gir. Hayaletin okları, setini kilitleyince açılır.' : '3 okunun puanını gir. Rakibin, setini kilitleyene kadar göremez.'}</p>
        ${window.ArcheryMatch.entryHtml({ arrows: D.arrows, count, sending: D.sending, sendLabel: shootOff ? '🔥 Oku Kilitle' : 'Seti Kilitle' })}`;
  }

  function stamp(text, kind) {
    const el = $('duel-stamp');
    el.className = 'duel-stamp';
    void el.offsetWidth; // animasyonu baştan başlatır
    el.textContent = text;
    el.className = `duel-stamp show ${kind}`;
  }

  function shake() {
    const arena = $('duel-arena');
    arena.classList.remove('shake');
    void arena.offsetWidth;
    arena.classList.add('shake');
  }

  async function playIntro(duel) {
    const box = $('duel-intro');
    const fighter = (name, photo, who, tag, initialsOf = name) => `
      <div class="duel-fighter ${who}"><div>
        <span class="duel-avatar big ${who}">${avatarHtml(initialsOf, photo)}</span>
        <small>${tag}</small><strong>${escapeHtml(name)}</strong>
      </div></div>`;
    box.innerHTML = `
      ${fighter(duel.opponent.name, foePhoto(duel), 'foe', duel.ghost ? 'Hayalet' : 'Rakip', foeInitials(duel))}
      ${fighter(duel.me, myPhoto(), 'mine', 'Sen')}
      <div class="duel-clash" aria-hidden="true">
        <div class="duel-fly mine">${arrowSvg('mine')}</div><div class="duel-fly foe">${arrowSvg('foe')}</div>
        <i class="duel-flash"></i><i class="duel-ring"></i><i class="duel-ring late"></i>
        <div class="duel-vs">VS</div>
      </div>
      ${duel.belt ? `<div class="duel-intro-belt"><span class="duel-belt">${icon('belt')} Altın Kemer maçı</span></div>` : ''}
      <div class="duel-go">${duel.setSystem ? '6 set puanına ulaşan kazanır' : '15 okta en çok puan kazanır'}</div>`;
    box.className = 'duel-intro';
    window.ArcherySound.playDuelClash(1.05);
    await wait(1050);
    shake();
    navigator.vibrate?.(180);
    await wait(2400);
    box.classList.add('out');
    await wait(450);
    box.className = 'duel-intro hidden';
    box.innerHTML = '';
  }

  async function playReveal(duel, run) {
    window.AthleteClock.setDuelReady(false);
    const round = completedRounds(duel).slice(-1)[0];
    const [mine, foe] = [asList(round.me), asList(round.opponent)];
    $('duel-round').textContent = round.shootOff ? '🔥 Altın Ok' : round.label;
    $('duel-entry').innerHTML = '<div class="duel-waiting"><p class="duel-reveal-text" role="status">Oklar açılıyor…</p></div>';
    $('duel-me-status').textContent = '';
    $('duel-foe-status').textContent = 'Oklar geliyor';
    drawTargets(mine, []);
    await wait(700);
    for (let i = 1; i <= foe.length; i += 1) {
      if (D.run !== run) return;
      drawTargets(mine, foe.slice(0, i), { foeLanding: i - 1 });
      window.ArcherySound.playArrowShot(foe[i - 1]);
      await wait(800);
    }
    if (D.run !== run) return;
    const [me, them] = [sum(mine), sum(foe)];
    const wonArrow = round.shootOff && me === them && mine[0] === 'X' && foe[0] !== 'X';
    const lostArrow = round.shootOff && me === them && foe[0] === 'X' && mine[0] !== 'X';
    const outcome = me > them || wonArrow ? 'win' : me < them || lostArrow ? 'loss' : 'tie';
    const gained = duel.setSystem && !round.shootOff;
    const text = {
      win: `${round.shootOff ? 'Altın ok senin!' : 'Set senin!'}${gained ? ' +2' : ''}`,
      loss: round.shootOff ? 'Altın ok rakibin' : 'Set rakibin',
      tie: `Berabere${gained ? ' +1' : ''}`,
    }[outcome];
    stamp(`${me} - ${them}  ${text}`, outcome);
    drawScore(duel);
    shake();
    navigator.vibrate?.(outcome === 'win' ? [80, 50, 160] : 90);
    if (outcome === 'win') D.opts.burst('X');
    await wait(2100);
    $('duel-stamp').className = 'duel-stamp';
  }

  function beltResult({ belt, result }) {
    if (belt === 'won') return result === 'win' ? 'Altın Kemer artık senin!' : 'Altın Kemer rakibine geçti';
    return result === 'win' ? 'Kemerini korudun!' : 'Kemer sahibinde kaldı';
  }

  function showResult(duel) {
    const won = duel.result === 'win';
    const box = $('duel-result');
    box.className = `duel-result ${duel.result}`;
    box.innerHTML = `
      <div class="duel-rays" aria-hidden="true"></div>
      <div class="duel-result-card" role="status">
        ${won && duel.belt ? window.Honors.beltArt(duel.disciplineId) : `<div class="duel-trophy" aria-hidden="true">${won ? '🏆' : '🛡️'}</div>`}
        <h2>${won ? 'ZAFER!' : 'BU KEZ OLMADI'}</h2>
        <p>${duel.ghost ? Ghost.resultText(duel) : duel.forfeit ? (won ? `${escapeHtml(duel.opponent.name)} düellodan çekildi.` : 'Düellodan çekildin.') : won ? `${escapeHtml(duel.opponent.name)} karşısında kazandın.` : `${escapeHtml(duel.opponent.name)} kazandı. Rövanş senin hakkın!`}</p>
        <div class="duel-final"><b>${duel.score.me}</b><span>-</span><b>${duel.score.opponent}</b></div>
        ${duel.belt ? `<div class="duel-belt">${icon('belt')} ${beltResult(duel)}</div>` : ''}
        <div id="duel-moment"></div>
        <div id="duel-rematch-state"></div>
        ${duel.ghost
          ? `<button type="button" class="btn-primary btn-crimson" data-duel="ghost-start" data-kind="${duel.ghost.kind}">Yeniden Yarış</button>`
          : '<button type="button" class="btn-primary btn-crimson" data-duel="rematch">🔁 Rövanş İste</button>'}
        <button type="button" class="btn-secondary" data-duel="close">Arenadan Çık</button>
      </div>`;
    if (won) {
      window.ArcherySound.playEndSaved(true);
      D.opts.burst('PERFECT');
      setTimeout(() => D.openId === duel.id && D.opts.burst('PERFECT'), 700);
      navigator.vibrate?.([100, 60, 100, 60, 320]);
      if (duel.belt) window.StoryShare.offer({ belt: duel.disciplineId }, $('duel-moment'));
    } else {
      window.ArcherySound.playDuelLoss();
    }
    renderRematch();
  }

  function renderRematch() {
    const state = $('duel-rematch-state');
    if (!state || opened()?.ghost) return;
    state.innerHTML = outgoingHtml();
    $('duel-result').querySelector('[data-duel="rematch"]').disabled = Boolean(D.state.outgoing);
  }

  function openArena(duel) {
    D.openId = duel.id;
    if (!D.seen.has(duel.id)) D.seen.set(duel.id, completedRounds(duel).length);
    $('duel-arena').classList.toggle('ghost', Boolean(duel.ghost));
    D.run += 1;
    D.playing = false;
    $('duel-intro').className = 'duel-intro hidden';
    $('duel-result').className = 'duel-result hidden';
    $('duel-result').innerHTML = '';
    $('duel-stamp').className = 'duel-stamp';
    $('duel-arena').classList.remove('hidden');
    document.body.classList.add('duel-open');
  }

  function closeArena() {
    D.openId = null;
    D.run += 1;
    D.playing = false;
    D.skip?.();
    $('duel-arena').classList.add('hidden');
    document.body.classList.remove('duel-open');
    renderPane();
  }

  /** Sunucudan gelen son durumla ekranı eşitler; bekleyen animasyonları sırayla oynatır. */
  async function sync() {
    if (D.playing) return;
    const live = active() || Ghost.active();
    // Yarım kalan hayalet düello kendiliğinden açılmaz; onu bekleyen bir rakip yoktur
    if (live && !D.seen.has(live.id) && !(live.ghost && rounds(live).length)) {
      const fresh = rounds(live).length === 0;
      D.seen.set(live.id, completedRounds(live).length);
      openArena(live);
      if (fresh && $('brand-intro').style.display === 'none') {
        await play(() => playIntro(live));
        return;
      }
    }

    const duel = opened();
    if (!duel) {
      // Arena küçültülmüşken biten setler ve düellolar kısa bir bildirimle geçilir
      for (const d of D.state.duels) {
        if (!D.seen.has(d.id)) D.finished.add(d.id);
        const done = completedRounds(d).length;
        if (d.result && !D.finished.has(d.id)) {
          D.finished.add(d.id);
          D.opts.showToast(d.result === 'win' ? `🏆 ${d.opponent.name} ile düelloyu kazandın!` : `${d.opponent.name} ile düello bitti.`);
        } else if (!d.result && done > D.seen.get(d.id)) {
          D.opts.showToast(`⚔️ Set bitti: ${d.score.me} - ${d.score.opponent}. Sıradaki okların bekleniyor.`);
        }
        D.seen.set(d.id, done);
      }
      if (D.openId) closeArena(); // rakip ayrıldığı için silinen düello
      return;
    }

    const done = completedRounds(duel).length;
    if (done > D.seen.get(duel.id)) {
      D.seen.set(duel.id, done);
      await play((run) => playReveal(duel, run));
      return;
    }
    if (duel.result) {
      if (!D.finished.has(duel.id)) {
        D.finished.add(duel.id);
        showResult(duel);
      } else renderRematch();
      return;
    }
    renderArena();
  }

  async function play(animation) {
    D.run += 1;
    const { run } = D;
    D.playing = true;
    renderBehindAnimation();
    await animation(run);
    if (D.run !== run) return;
    D.playing = false;
    D.skip = null;
    sync();
  }

  /** Giriş animasyonunun arkasında boş arena yerine düellonun kendisi dursun. */
  function renderBehindAnimation() {
    const duel = opened();
    if (rounds(duel).length) return;
    D.playing = false;
    renderArena();
    D.playing = true;
  }

  function submitArrows() {
    const duel = opened();
    D.sending = true;
    renderArena();
    send(duel.ghost ? 'ghost:submit' : 'duel:submit', { duelId: duel.id, shootOff: duel.phase === 'shootoff', setIndex: duel.setIndex, arrows: D.arrows }, () => {
      D.sending = false;
      renderArena();
    });
  }

  function leaveDuel() {
    const duel = opened();
    if (!duel || duel.result) return closeArena();
    if (duel.ghost) {
      if (window.confirm('Hayalet düello sonuçsuz kapatılsın mı?')) send('ghost:leave', { duelId: duel.id });
      return undefined;
    }
    const question = duel.canLeaveFreely
      ? 'Rakibin bağlantısı uzun süredir yok. Düello sonuçsuz kapatılsın mı?'
      : 'Pes edersen düelloyu rakibin kazanır. Emin misin?';
    if (window.confirm(question)) send('duel:leave', { duelId: duel.id });
    return undefined;
  }

  // ==========================================================================
  // OLAYLAR
  // ==========================================================================
  const ACTIONS = {
    invite: (btn) => invite(btn.dataset.id),
    'cancel-invite': () => send('duel:cancelInvite'),
    accept: () => send('duel:respond', { inviteId: D.challengeId, accept: true }),
    decline: () => send('duel:respond', { inviteId: D.challengeId, accept: false }),
    share: shareLink,
    open: () => {
      openArena(active());
      sync();
    },
    minimize: closeArena,
    close: closeArena,
    leave: leaveDuel,
    rematch: () => invite(opened().opponent.id),
    'ghost-start': (btn) => send('ghost:start', { kind: btn.dataset.kind }),
    'ghost-open': () => {
      openArena(Ghost.active());
      sync();
    },
    'ghost-consent': () => send('ghost:consent', { allowed: !Ghost.hasConsent() }),
  };

  function init(opts) {
    D.opts = opts;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-duel]');
      if (!btn) return;
      window.ArcherySound.unlock();
      opts.playClick();
      ACTIONS[btn.dataset.duel](btn);
    });
    $('duel-intro').addEventListener('click', () => D.skip?.());
    $('duel-entry').addEventListener('click', (e) => {
      const key = e.target.closest('[data-match-key]');
      if (key) {
        D.arrows.push(key.dataset.matchKey);
        window.ArcherySound.playArrowShot(key.dataset.matchKey);
        renderArena({ landing: true });
      } else if (e.target.closest('[data-match-undo]')) {
        D.arrows.pop();
        opts.playClick();
        renderArena();
      } else if (e.target.closest('[data-match-send]')) submitArrows();
    });
  }

  window.ArcheryDuel = {
    init,
    render: renderPane,
    listen(socket) {
      socket.on('duel:state', (raw) => {
        const state = window.Safety.mask(raw);
        if (state.athleteId !== D.opts.getAthlete()?.id) return;
        for (const item of [...state.incoming, state.outgoing].filter(Boolean)) item.expiresAt = Date.now() + item.leftMs;
        D.state = state;
        renderPane();
        renderChallenge();
        sync();
      });
      socket.on('ghost:state', (raw) =>
        window.Safety.feed('ghosts', raw, (state) => {
          if (state.athleteId !== D.opts.getAthlete()?.id) return;
          Ghost.set(state);
          renderPane();
          sync();
        })
      );
      socket.on('duel:notice', ({ message }) => D.opts.showToast(message));
    },
    /** Davet bağlantısıyla gelen sporcu katılınca bağlantı sahibine meydan okur. */
    setLinkOpponent(id) {
      D.linkOpponent = id;
    },
    onJoined(athlete) {
      const opponentId = D.linkOpponent;
      D.linkOpponent = null;
      if (opponentId && opponentId !== athlete.id) invite(opponentId, true);
    },
    reset() {
      D.state = NO_STATE;
      Ghost.reset();
      renderChallenge();
      closeArena();
    },
  };
})();
