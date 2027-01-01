/* ==========================================================================
   OKZAR: sporcu uygulaması
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = window.Club.key('msu_damyo_archery_session_v1');
  const JOIN_CODE_KEY = window.Club.key('msu_damyo_join_code_v1');
  const PROFILE_TOKEN_KEY = window.Club.key('msu_damyo_profile_token_v1');
  const DEVICE_KEY = 'msu_damyo_device_key_v1';
  const PENDING_KEY = window.Club.key('msu_damyo_pending_ends_v1');
  const DRAFT_KEY = window.Club.key('msu_damyo_draft_arrows_v1');
  const PLOT_KEY = 'msu_damyo_plot_mode_v1';
  const NUMBERS_KEY = 'okzar_arrow_numbers_v1'; // son seride atılan ok numaraları, sırayla
  const CARD_KEY = window.Club.key('okzar_last_card_v1'); // mağaza uygulaması bağlantısız açılınca gösterilen kart
  const WIND_KEY = 'okzar_wind_v1';
  const WIND_MS = 3 * 60 * 60 * 1000; // eski rüzgâr yeni antrenmana taşınmasın

  // Safe storage wrapper for iOS/Android QR in-app browsers & Private Mode
  const memStore = {};
  const safeStore = {
    get(key, useSession = false) {
      try {
        const s = useSession ? window.sessionStorage : window.localStorage;
        const val = s.getItem(key);
        if (val !== null) return val;
      } catch {
        // ignore restricted WebView storage errors
      }
      return Object.prototype.hasOwnProperty.call(memStore, key) ? memStore[key] : null;
    },
    set(key, val, useSession = false) {
      memStore[key] = String(val);
      try {
        const s = useSession ? window.sessionStorage : window.localStorage;
        s.setItem(key, String(val));
      } catch {
        // fallback stays in memStore
      }
    },
    remove(key, useSession = false) {
      delete memStore[key];
      try {
        const s = useSession ? window.sessionStorage : window.localStorage;
        s.removeItem(key);
      } catch {
        // ignore
      }
    },
  };

  // Secret of this device: proves to the server that a guest scorecard was opened here
  function getDeviceKey() {
    let key = safeStore.get(DEVICE_KEY);
    if (!key) {
      key = Array.from(window.crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
      safeStore.set(DEVICE_KEY, key);
    }
    return key;
  }

  function randomId() {
    return Array.from(window.crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function readJson(key, fallback) {
    try {
      return JSON.parse(safeStore.get(key)) || fallback;
    } catch {
      return fallback;
    }
  }

  // Sent with every join and score change
  function ownershipProof() {
    return { deviceKey: getDeviceKey(), profileToken: window.ArcheryProfile.getToken() || undefined };
  }

  const ARROW_SCORE_MAP = {
    X: 10, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6,
    '5': 5, '4': 4, '3': 3, '2': 2, '1': 1, M: 0,
  };

  // Ring radii on 220x220 target SVG (center 110, 110)
  const RING_RADII = {
    X: [0, 4],
    '10': [5, 10],
    '9': [12, 18.5],
    '8': [21, 28.5],
    '7': [31, 38.5],
    '6': [41, 48.5],
    '5': [51, 58.5],
    '4': [61, 68.5],
    '3': [71, 78.5],
    '2': [81, 88.5],
    '1': [91, 98.5],
    M: [103, 107],
  };

  // Application State
  const JOIN_TIMEOUT_MS = 10000;
  const App = {
    socket: null,
    pendingJoin: null,
    config: null,
    leaderboards: null,
    selectedMode: 'competition',
    selectedDiscipline: 'recurve_indoor',
    trainingTargetEnds: 0,
    joinCode: safeStore.get(JOIN_CODE_KEY) || '',
    joinCodeVerified: false,

    // Active athlete state
    athlete: null,
    rankInfo: null,
    currentArrows: [],
    currentHits: [], // currentArrows ile aynı sırada; tuşla girilen okta null
    currentNums: [], // okların üstündeki numaralar; yoksa null
    pickedNumber: null, // sıradaki ok için elle seçilen numara
    plotMode: safeStore.get(PLOT_KEY) === '1',
    editingEndNumber: null,
    activeTab: 'scoring',
    tabAfterJoin: 'scoring',
    lbMode: 'competition',
    lbDiscipline: 'recurve_indoor',

  };

  // ==========================================================================
  // DOM REFERENCES
  // ==========================================================================
  const $ = (id) => document.getElementById(id);
  const { escapeHtml, icon, wipe, renderRows } = window.UI;
  const INTRO_SEEN_KEY = 'msu_damyo_intro_seen';

  const els = {
    intro: $('brand-intro'),
    introSkipBtn: $('intro-skip-btn'),
    fxCanvas: $('fx-canvas'),
    fxBanner: $('fx-banner'),
    fxBannerTitle: $('fx-banner-title'),
    fxBannerSub: $('fx-banner-sub'),
    toastContainer: $('toast-container'),

    openBrandModalBtn: $('open-brand-modal-btn'),
    brandModal: $('brand-modal'),
    closeBrandModal: $('close-brand-modal'),
    closeBrandModal2: $('close-brand-modal-2'),
    replayIntroBtn: $('replay-intro-btn'),

    entryView: $('entry-view'),
    entrySessionTitle: $('entry-session-title'),
    entryLiveCount: $('entry-live-count'),
    athleteJoinForm: $('athlete-join-form'),
    joinCodeBox: $('join-code-box'),
    joinCodeStatusBadge: $('join-code-status-badge'),
    athleteJoinCodeInput: $('athlete-join-code-input'),
    athleteNameInput: $('athlete-name-input'),
    athleteRankInput: $('athlete-rank-input'),
    trainingEndsBox: $('training-ends-box'),
    trainingTargetChips: $('training-target-chips'),
    disciplineCards: $('discipline-cards'),
    selectedRuleNote: $('selected-rule-note'),

    athleteView: $('athlete-view'),
    athleteBottomNav: $('athlete-bottom-nav'),
    athNameDisplay: $('ath-name-display'),
    athModeBadge: $('ath-mode-badge'),
    athDiscBadge: $('ath-disc-badge'),
    athRank: $('ath-rank'),
    athRankOf: $('ath-rank-of'),
    switchSessionBtn: $('switch-session-btn'),

    kpiTotal: $('kpi-total'),
    kpiEnds: $('kpi-ends'),
    hudSegments: $('hud-segments'),
    kpiTens: $('kpi-tens'),
    kpiXs: $('kpi-xs'),
    kpiAvg: $('kpi-avg'),

    paneScoring: $('pane-scoring'),
    paneLeaderboard: $('pane-leaderboard'),
    paneScorecard: $('pane-scorecard'),
    paneDuel: $('pane-duel'),

    currentEndTitle: $('current-end-title'),
    currentEndSub: $('current-end-sub'),
    currentEndSum: $('current-end-sum'),
    lockWarningBanner: $('lock-warning-banner'),
    compoundIndoorHint: $('compound-indoor-hint'),
    arrowSlots: $('arrow-slots'),
    scoreKeypad: $('score-keypad'),
    undoArrowBtn: $('undo-arrow-btn'),
    submitEndBtn: $('submit-end-btn'),
    editModeBar: $('edit-mode-bar'),
    editModeText: $('edit-mode-text'),
    cancelEditBtn: $('cancel-edit-btn'),

    waTargetSvg: $('wa-target-svg'),
    targetImpactMarkers: $('target-impact-markers'),
    targetCamera: $('target-camera'),
    miniTop3List: $('mini-top3-list'),

    lbDisciplineTabs: $('lb-discipline-tabs'),
    lbPodium: $('lb-podium'),
    lbRows: $('lb-rows'),

    scorecardHalvesInfo: $('scorecard-halves-info'),
    scorecardTableBody: $('scorecard-table-body'),
    deleteLastEndBtn: $('delete-last-end-btn'),
    scorecardDistribution: $('scorecard-distribution'),
    statBestEnd: $('stat-best-end'),
    statAvgEnd: $('stat-avg-end'),
    statNines: $('stat-nines'),
    statMisses: $('stat-misses'),
  };

  // ==========================================================================
  // UTILITIES & TOASTS
  // ==========================================================================
  function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${type}`;
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transform = 'translateY(-12px)';
      div.style.transition = 'all 0.25s ease';
      setTimeout(() => div.remove(), 260);
    }, 3200);
  }

  function arrowColorClass(val) {
    const v = String(val).toUpperCase();
    if (v === 'X') return 'ring-x';
    if (v === '10' || v === '9') return 'ring-gold';
    if (v === '8' || v === '7') return 'ring-red';
    if (v === '6' || v === '5') return 'ring-blue';
    if (v === '4' || v === '3') return 'ring-black';
    if (v === '2' || v === '1') return 'ring-white';
    return 'ring-miss';
  }

  function updateSoundIcon() {
    document.querySelectorAll('.sound-toggle').forEach((btn) => {
      btn.innerHTML = icon(window.ArcherySound.muted ? 'sound-off' : 'sound-on');
    });
  }

  // ==========================================================================
  // MAIN MENU -> SETUP -> SCORING
  // ==========================================================================
  const STEPS = ['menu', 'setup'];

  function showStep(step) {
    STEPS.forEach((s) => $(`step-${s}`).classList.toggle('hidden', s !== step));
    els.entryView.dataset.step = step;
    window.scrollTo(0, 0);
  }

  /** Telefonun geri tuşu menüye dönsün diye adım geçmişe yazılır. */
  function openStep(step) {
    if (window.history.state?.step) window.history.replaceState({ step }, '');
    else window.history.pushState({ step }, '');
    showStep(step);
  }

  function closeStep() {
    if (window.history.state?.step) window.history.back();
    else showStep('menu');
  }

  function selectMode(mode) {
    App.selectedMode = mode;
    $('setup-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    els.trainingEndsBox.classList.toggle('hidden', mode !== 'training');
    $('setup-pressure').classList.toggle('hidden', mode !== 'training');
    if (App.tabAfterJoin !== 'duel') $('setup-title').textContent = mode === 'training' ? 'Antrenman' : 'Müsabaka';
    renderDisciplineCards();
  }

  function openSetup(choice) {
    App.tabAfterJoin = choice === 'duel' ? 'duel' : 'scoring';
    if (choice === 'duel') $('setup-title').textContent = 'Düello';
    selectMode(choice === 'duel' ? App.selectedMode : choice);
    openStep('setup');
  }

  // ==========================================================================
  // OKZAR INTRO CONTROLLER
  // ==========================================================================
  /** gate: telefonlar dokunmadan ses çalmaz, ilk açılış bu yüzden dokunma bekler */
  function playCinematicIntro({ gate }) {
    els.intro.classList.remove('fade-out');
    els.intro.style.display = 'block';
    window.BrandIntro.play({ gate, onEnd: dismissIntro });
  }

  function dismissIntro() {
    window.BrandIntro.stop();
    els.intro.classList.add('fade-out');
    setTimeout(() => {
      els.intro.style.display = 'none';
    }, 660);
  }

  // ==========================================================================
  // PARTICLE & CONFETTI CELEBRATION ENGINE (10 / X / PERFECT END)
  // ==========================================================================
  const FX = {
    particles: [],
    animId: null,
    bannerTimer: null,

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      els.fxCanvas.width = window.innerWidth * dpr;
      els.fxCanvas.height = window.innerHeight * dpr;
      const ctx = els.fxCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },

    burst(type) {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight * 0.34;
      let count = 34;
      let palette = ['#FACC15', '#FDE047', '#F59E0B', '#FFFFFF'];

      if (type === 'X') {
        count = 72;
        palette = ['#FACC15', '#FDE047', '#C8102E', '#FFFFFF', '#F59E0B'];
      } else if (type === 'PERFECT') {
        count = 115;
        palette = ['#FACC15', '#E8C75E', '#C8102E', '#38BDF8', '#FFFFFF'];
      }

      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const speed = (type === 'PERFECT' ? 5.5 : 4.2) + Math.random() * 7.5;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * 32,
          y: cy + (Math.random() - 0.5) * 24,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (type === 'PERFECT' ? 3.5 : 2.2),
          size: 3.5 + Math.random() * 5.5,
          color: palette[Math.floor(Math.random() * palette.length)],
          alpha: 1,
          decay: 0.013 + Math.random() * 0.012,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.25,
          shape: Math.random() > 0.45 ? 'rect' : 'circle',
        });
      }

      if (!this.animId) this.loop();
    },

    showBanner(kind, title, sub) {
      if (this.bannerTimer) clearTimeout(this.bannerTimer);
      els.fxBanner.className = 'fx-banner';
      void els.fxBanner.offsetWidth; // trigger reflow
      els.fxBannerTitle.textContent = title;
      els.fxBannerSub.textContent = sub;
      els.fxBanner.classList.add(kind, 'show');
      this.bannerTimer = setTimeout(() => {
        els.fxBanner.classList.remove('show');
      }, 1500);
    },

    loop() {
      const ctx = els.fxCanvas.getContext('2d');
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22; // gravity
        p.vx *= 0.985;
        p.rot += p.vrot;
        p.alpha -= p.decay;

        if (p.alpha <= 0) {
          this.particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'rect') {
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (this.particles.length > 0) {
        this.animId = requestAnimationFrame(() => this.loop());
      } else {
        this.animId = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    },
  };

  window.addEventListener('resize', () => FX.resize());

  // ==========================================================================
  // ENTRY SCREEN RENDERING
  // ==========================================================================
  function renderDisciplineCards() {
    if (!App.config) return;
    const { disciplines, disciplineOrder } = App.config;
    const counts = App.leaderboards?.counts?.[App.selectedMode] || {};

    els.disciplineCards.innerHTML = disciplineOrder
      .map((id) => {
        const d = disciplines[id];
        const activeCount = counts[id] || 0;
        const selected = App.selectedDiscipline === id ? 'selected' : '';
        return `
          <button type="button" class="disc-card ${selected}" data-disc="${id}" aria-pressed="${Boolean(selected)}">
            <span class="disc-dist">${escapeHtml(d.distance)}</span>
            <strong>${escapeHtml(d.name)}</strong>
            <small>${d.officialEnds} seri × ${d.arrowsPerEnd} ok, en çok ${d.maxScore}</small>
            ${activeCount ? `<small class="disc-count">${activeCount} sporcu atıyor</small>` : ''}
          </button>
        `;
      })
      .join('');

    const selectedDisc = disciplines[App.selectedDiscipline];
    if (selectedDisc) {
      els.selectedRuleNote.textContent = selectedDisc.ruleSummary;
    }
    window.BowLab.showReminder();

    els.disciplineCards.querySelectorAll('.disc-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.ArcherySound.unlock();
        window.ArcherySound.playClick();
        App.selectedDiscipline = btn.dataset.disc;
        renderDisciplineCards();
      });
    });
  }

  function updateEntryLiveHeader() {
    if (!App.leaderboards) return;
    // The logo above already says OKZAR
    els.entrySessionTitle.textContent = (App.leaderboards.sessionTitle || '').replace(/^OKZAR( — |$)/, '');
    const total = App.leaderboards.counts?.totalAthletes || 0;
    const online = App.leaderboards.counts?.onlineCount || 0;
    els.entryLiveCount.textContent =
      total > 0 && !window.Club.isSolo ? `${online} çevrimiçi, ${total} sporcu` : 'Canlı Sistem Hazır';
    for (const mode of ['competition', 'training']) {
      const count = App.leaderboards.counts?.[mode]?.total;
      $(`menu-count-${mode}`).textContent = count && !window.Club.isSolo ? `${count} sporcu` : '';
    }
    renderDisciplineCards();
  }

  // ==========================================================================
  // ACTIVE ATHLETE UI RENDERING
  // ==========================================================================
  function getCurrentDiscipline() {
    if (!App.config || !App.athlete) return null;
    return App.config.disciplines[App.athlete.disciplineId];
  }

  function renderAthleteWorkspace() {
    const ath = App.athlete;
    const disc = getCurrentDiscipline();
    if (!ath || !disc) return;
    if (window.OkzarApp) safeStore.set(CARD_KEY, JSON.stringify({ athlete: ath, rankInfo: App.rankInfo }));

    els.athNameDisplay.textContent = ath.rankTitle ? `${ath.name} (${ath.rankTitle})` : ath.name;
    els.athModeBadge.textContent = ath.mode === 'competition' ? 'Müsabaka' : 'Antrenman';
    els.athleteView.dataset.mode = ath.mode;
    els.athDiscBadge.textContent = disc.shortName;

    // Rank in own discipline
    const rank = App.rankInfo?.rank;
    els.athRank.textContent = rank || '—';
    els.athRankOf.textContent = `${App.rankInfo?.totalInDiscipline || 1} sporcu`;

    window.Penalty.renderHud(ath, App.rankInfo);
    const targetEndCount = ath.mode === 'competition' ? disc.officialEnds : ath.trainingTargetEnds;
    els.kpiEnds.textContent = targetEndCount ? `${ath.endsCompleted}/${targetEndCount}` : ath.endsCompleted;
    els.hudSegments.innerHTML = Array.from(
      { length: targetEndCount || 0 },
      (_, i) => `<i class="${i < ath.endsCompleted ? 'done' : i === ath.endsCompleted ? 'now' : ''}"></i>`
    ).join('');
    els.kpiTens.textContent = `${ath.tensAndXs}`;
    els.kpiXs.textContent = `${ath.xs}`;
    els.kpiAvg.textContent = Number(ath.averagePerArrow || 0).toFixed(2);

    // Lock & compound indoor hints
    const isLocked = ath.mode === 'competition' && Boolean(App.leaderboards?.competitionLocked);
    els.lockWarningBanner.classList.toggle('hidden', !isLocked);
    els.compoundIndoorHint.classList.toggle('hidden', !disc.compoundInnerTen);

    renderCurrentEndSlots();
    renderMiniTop3();
    renderScorecard();
    renderLeaderboard();
    window.ArcheryDuel.render();
    window.AthleteClock.render();
  }

  // ==========================================================================
  // UNSENT ENDS: every end is kept on the phone until the server confirms it
  // ==========================================================================
  const Pending = { items: readJson(PENDING_KEY, []), inFlight: false };

  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const pendingHere = () => Pending.items.filter((p) => p.athleteId === App.athlete?.id);

  function savePending() {
    safeStore.set(PENDING_KEY, JSON.stringify(Pending.items));
    renderPendingBar();
  }

  function saveDraft() {
    if (!App.athlete || App.editingEndNumber !== null) return;
    safeStore.set(DRAFT_KEY, JSON.stringify({ athleteId: App.athlete.id, arrows: App.currentArrows, hits: App.currentHits, nums: App.currentNums }));
  }

  function renderPendingBar() {
    const bar = $('pending-bar');
    const here = pendingHere();
    const elsewhere = Pending.items.length - here.length;
    const failed = here.find((p) => p.error);
    const offline = !App.socket?.connected;
    let text = '';
    let buttons = '';
    if (failed) {
      text = `${here.length} seri kaydedilemedi: ${failed.error}`;
      buttons = '<button type="button" class="btn-secondary" data-pending="retry">Tekrar Dene</button><button type="button" class="btn-secondary" data-pending="drop">Sil</button>';
    } else if (here.length && offline) {
      text = `Bağlantı yok. ${here.length} seri telefonunda saklanıyor; bağlantı gelince kendiliğinden gönderilecek.`;
    } else if (offline && App.athlete) {
      text = 'Bağlantı yok. Puan girmeye devam edebilirsin; serilerin telefonunda saklanır.';
    } else if (elsewhere && App.athlete) {
      text = `Önceki skor kartından gönderilememiş ${elsewhere} seri var.`;
      buttons = '<button type="button" class="btn-secondary" data-pending="adopt">Bu Karta Ekle</button><button type="button" class="btn-secondary" data-pending="discard">Sil</button>';
    }
    bar.classList.toggle('hidden', !text);
    bar.innerHTML = text ? `<span>${escapeHtml(text)}</span>${buttons}` : '';
  }

  function handlePendingAction(action) {
    const id = App.athlete?.id;
    if (action === 'retry') {
      pendingHere().forEach((p) => delete p.error);
    } else if (action === 'drop') {
      if (!confirm('Kaydedilemeyen seriler telefondan silinsin mi?')) return;
      Pending.items = Pending.items.filter((p) => p.athleteId !== id);
    } else if (action === 'adopt') {
      const count = getCurrentDiscipline().arrowsPerEnd;
      if (Pending.items.some((p) => p.athleteId !== id && p.arrows.length !== count)) {
        showToast('Bu seriler farklı bir kategoriye ait, bu karta eklenemez.', 'error');
        return;
      }
      Pending.items.forEach((p) => {
        p.athleteId = id;
        delete p.error;
      });
    } else {
      if (!confirm('Önceki karttan kalan seriler telefondan silinsin mi?')) return;
      Pending.items = Pending.items.filter((p) => p.athleteId === id);
    }
    savePending();
    renderCurrentEndSlots();
    flushPending();
  }

  function flushPending() {
    const next = pendingHere()[0];
    if (!next || next.error || Pending.inFlight || !App.socket?.connected) return;
    Pending.inFlight = true;
    App.socket.timeout(10000).emit(
      'score:submitEnd',
      { athleteId: next.athleteId, arrows: next.arrows, hits: next.hits, nums: next.nums, wind: next.wind, clientEndId: next.clientEndId, ...ownershipProof() },
      (err, res) => {
        Pending.inFlight = false;
        // No answer: the same id is sent again later and the server never counts it twice
        if (err || !res) {
          renderPendingBar();
          return;
        }
        // The server has just woken up and is still loading the cards: the end stays queued and goes out by itself
        if (res.notReady) {
          renderPendingBar();
          return;
        }
        if (!res.ok) {
          next.error = res.error || 'Sunucu kabul etmedi.';
          savePending();
          renderCurrentEndSlots();
          return;
        }
        Pending.items = Pending.items.filter((p) => p !== next);
        savePending();
        if (App.athlete?.id === res.athlete.id) onEndSaved(res);
        flushPending();
      }
    );
  }

  // ==========================================================================
  // 3D TARGET: loads after the scorecard opens; the flat target stays as fallback
  // ==========================================================================
  const Stage = { scene: null, loading: false, replaying: null };
  const FLIGHT_FALLBACK_MS = 95;
  const HIT_COLORS = { 'ring-x': '#fff1a8', 'ring-gold': '#ffc928', 'ring-red': '#ff5a6c', 'ring-blue': '#5aa2ff', 'ring-black': '#aab6cc', 'ring-white': '#ffffff', 'ring-miss': '#8d9cb6' };
  const toStage = (val, idx, hit) => {
    const { x, y } = placeArrow(val, idx, hit);
    return { x: (x - 110) / 100, y: (110 - y) / 100 };
  };
  const stagePoints = (arrows, hits = []) => arrows.map((val, idx) => toStage(val, idx, hits[idx]));

  function dropStage() {
    Stage.scene?.dispose();
    Stage.scene = null;
    Stage.replaying?.();
    els.paneScoring.classList.remove('has-3d');
  }

  function showStage() {
    Stage.scene.attach($('shot-3d'), 0.24);
    Stage.scene.set(stagePoints(App.currentArrows, App.currentHits));
  }

  async function loadStage() {
    if (Stage.loading) return;
    Stage.loading = true;
    try {
      const { createTargetScene } = await import('/js/scene3d.js');
      Stage.scene = createTargetScene({ onSlow: dropStage });
      if (!Stage.scene) return;
      els.paneScoring.classList.add('has-3d');
      showStage();
    } catch (err) {
      console.warn('3B hedef yüklenemedi, düz hedef kullanılıyor.', err);
      dropStage();
    }
  }

  /** Mükemmel seri: kamera saplanan okların etrafında döner. Dokununca geçilir. */
  function playPerfectReplay({ arrows, hits }, sub) {
    const box = $('cinematic');
    const length = 2900;
    $('cinematic-sub').textContent = sub;
    box.classList.remove('hidden');
    Stage.scene.attach($('cinematic-3d'), 0, 1.5);
    Stage.scene.cinematic(stagePoints(arrows, hits), length);
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        box.removeEventListener('click', finish);
        Stage.replaying = null;
        box.classList.add('hidden');
        if (Stage.scene) {
          Stage.scene.endCinematic();
          showStage();
        }
        resolve();
      };
      const timer = setTimeout(finish, length);
      Stage.replaying = finish;
      box.addEventListener('click', finish);
    });
  }

  function openSummary({ justFinished = false } = {}) {
    if (!App.athlete) return;
    window.RoundSummary.open({ athlete: App.athlete, discipline: getCurrentDiscipline(), rankInfo: App.rankInfo, justFinished });
  }

  function onEndSaved(res) {
    const justFinished = res.athlete.isComplete && !App.athlete.isComplete;
    App.athlete = res.athlete;
    App.rankInfo = res.rankInfo;
    const { endNumber, endTotal } = res.lastEnd;
    window.ArcherySound.playEndSaved(res.isPerfectEnd);
    if (res.isPerfectEnd) {
      FX.burst('PERFECT');
      navigator.vibrate?.([60, 50, 60, 50, 160]);
    } else if (res.rankImproved) {
      setTimeout(() => window.ArcherySound.playRankUp(), 380);
      FX.showBanner('fx-rank', `${res.rankInfo.rank}. Sıraya Yükseldin`, `Seri ${endNumber}: ${endTotal} puan`);
    } else {
      const penalty = res.rankInfo.penalty;
      FX.showBanner('fx-end', `${endTotal} Puan`, penalty?.status === 'active' ? `Kalan ceza ${penalty.remaining}` : `Seri ${endNumber} kaydedildi`);
    }
    renderAthleteWorkspace();
    renderTargetMarkers();

    const sub = `${endTotal} / ${endTotal} tam puan`;
    // Sporcu sonraki seriye başladıysa ekranı kapatma
    const canReplay = res.isPerfectEnd && Stage.scene && !Stage.replaying && App.activeTab === 'scoring' && App.currentArrows.length === 0 && !prefersReducedMotion();
    const replay = canReplay ? playPerfectReplay(res.lastEnd, sub) : null;
    if (res.isPerfectEnd && !replay) FX.showBanner('fx-perfect', 'Mükemmel Seri', sub);
    if (justFinished) {
      (replay || new Promise((done) => setTimeout(done, 1500))).then(() => {
        if (App.athlete?.isComplete) wipe(() => openSummary({ justFinished: true }));
      });
    }
  }

  // Edits refer to end numbers, so they wait until everything on the phone has been sent
  function canChangeSavedEnds() {
    if (App.socket?.connected && pendingHere().length === 0) return true;
    showToast('Düzeltme için bağlantının gelmesini ve bekleyen serilerin gönderilmesini bekleyin.', 'error');
    return false;
  }

  function renderCurrentEndSlots() {
    const ath = App.athlete;
    const disc = getCurrentDiscipline();
    if (!ath || !disc) return;

    const isEditing = App.editingEndNumber !== null;
    const shotEnds = ath.endsCompleted + pendingHere().length;
    const endLimit = ath.mode === 'competition' ? disc.officialEnds : ath.trainingTargetEnds || Infinity;
    const endNum = isEditing ? App.editingEndNumber : shotEnds + 1;
    const isRoundDone = !isEditing && (ath.isComplete || shotEnds >= endLimit);
    saveDraft();
    renderPendingBar();
    const isLocked = ath.mode === 'competition' && Boolean(App.leaderboards?.competitionLocked);

    if (isRoundDone) {
      els.currentEndTitle.textContent = 'Tur Tamamlandı';
      els.currentEndSub.textContent =
        App.rankInfo?.penalty?.status === 'active'
          ? 'Ceza bitmedi. Yeni bir kart açıp atışa devam et.'
          : `${shotEnds} seri bitti. Skorun Kartım sekmesinde.`;
    } else if (isEditing) {
      els.currentEndTitle.textContent = `Seri ${endNum}`;
      els.currentEndSub.textContent = 'Değiştirmek istediğin oka dokun.';
    } else {
      els.currentEndTitle.textContent = `Seri ${endNum}`;
      els.currentEndSub.textContent = '';
    }

    $('round-result-btn').classList.toggle('hidden', !isRoundDone || !ath.ends.length);
    els.editModeBar.classList.toggle('hidden', !isEditing);
    if (isEditing) {
      els.editModeText.textContent = `Seri ${endNum} düzenleniyor`;
    }

    // Sum of currently entered arrows
    const currentSum = App.currentArrows.reduce((acc, a) => acc + (ARROW_SCORE_MAP[a] ?? 0), 0);
    els.currentEndSum.innerHTML = `${currentSum}<small>/${disc.arrowsPerEnd * 10}</small>`;
    if (isRoundDone) els.currentEndSum.textContent = window.Penalty.shownScore(ath, App.rankInfo?.penalty);

    els.arrowSlots.className = `arrow-slots cols-${disc.arrowsPerEnd}`;
    let slotsHtml = '';
    for (let i = 0; i < disc.arrowsPerEnd; i++) {
      const val = App.currentArrows[i];
      const isNext = !val && i === App.currentArrows.length && !isRoundDone && !isLocked;
      if (val) {
        slotsHtml += `
          <button type="button" class="arrow-slot filled ${arrowColorClass(val)}" data-slot-idx="${i}" aria-label="${i + 1}. ok: ${val}. Silmek için dokun">
            ${val}
          </button>
        `;
      } else {
        slotsHtml += `
          <div class="arrow-slot ${isNext ? 'active-next' : ''}">${i + 1}</div>
        `;
      }
    }
    els.arrowSlots.innerHTML = slotsHtml;

    // Allow tapping a filled slot to remove it for quick edit
    els.arrowSlots.querySelectorAll('button.arrow-slot').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.slotIdx);
        if (!Number.isNaN(idx)) {
          App.currentArrows.splice(idx, 1);
          App.currentHits.splice(idx, 1);
          App.currentNums.splice(idx, 1);
          window.ArcherySound.playClick();
          renderCurrentEndSlots();
          renderTargetMarkers();
        }
      });
    });

    // Enable/disable keypad & submit button
    const canInput = !isLocked && !isRoundDone;
    els.scoreKeypad.querySelectorAll('button').forEach((btn) => {
      btn.disabled = !canInput || App.currentArrows.length >= disc.arrowsPerEnd;
    });
    els.undoArrowBtn.disabled = !canInput || App.currentArrows.length === 0;
    els.submitEndBtn.disabled = !canInput || App.currentArrows.length !== disc.arrowsPerEnd;
    els.submitEndBtn.textContent = isEditing ? 'Düzeltmeyi Kaydet' : 'Seriyi Kaydet';
    renderPlot(canInput && App.currentArrows.length < disc.arrowsPerEnd);
  }

  function renderPlot(enabled) {
    els.paneScoring.classList.toggle('plot-mode', App.plotMode);
    $('plot-toggle').setAttribute('aria-pressed', String(App.plotMode));
    $('plot-toggle').querySelector('span').textContent = App.plotMode ? 'Tuşlarla gir' : 'Hedefte işaretle';
    if (!App.plotMode) return;
    window.PlotPad.render({
      discipline: getCurrentDiscipline(),
      hits: App.currentHits,
      nums: App.currentNums,
      nextNumber: nextNumber(),
      wind: asksWind() ? currentWind() : undefined,
      earlier: App.athlete.ends.filter((e) => e.endNumber !== App.editingEndNumber).flatMap((e) => (e.hits || []).filter(Boolean)),
      enabled,
    });
  }

  // Rüzgâr yalnızca açık havada ve yeni seride sorulur
  const asksWind = () => getCurrentDiscipline().distanceM > 18 && App.editingEndNumber === null;

  function currentWind() {
    const saved = readJson(WIND_KEY, null);
    return saved && Date.now() - saved.at < WIND_MS ? { from: saved.from, level: saved.level } : null;
  }

  function setWind(wind) {
    if (wind) safeStore.set(WIND_KEY, JSON.stringify({ ...wind, at: Date.now() }));
    else safeStore.remove(WIND_KEY);
    renderCurrentEndSlots();
  }

  /** Oklar genelde aynı sırayla atılır: önce son serinin sırası, sonra boştaki en küçük numara. */
  function nextNumber() {
    const order = readJson(NUMBERS_KEY, null);
    if (!order) return null;
    const free = (n) => n && !App.currentNums.includes(n);
    if (free(App.pickedNumber)) return App.pickedNumber;
    const usual = order[App.currentNums.length];
    if (free(usual)) return usual;
    return Array.from({ length: 12 }, (_, i) => i + 1).find(free);
  }

  function setNumber(num) {
    App.pickedNumber = num;
    if (!num) safeStore.remove(NUMBERS_KEY);
    else if (!readJson(NUMBERS_KEY, null)) safeStore.set(NUMBERS_KEY, '[]');
    renderCurrentEndSlots();
  }

  function clearCurrentEnd() {
    App.currentArrows = [];
    App.currentHits = [];
    App.currentNums = [];
    App.pickedNumber = null;
  }

  function setPlotMode(on) {
    App.plotMode = on;
    safeStore.set(PLOT_KEY, on ? '1' : '0');
    renderCurrentEndSlots();
    renderTargetMarkers();
  }

  /** Okun 220x220 hedef üzerindeki yeri; sıraya göre dağıtılır ki noktalar üst üste binmesin */
  function arrowPosition(val, idx) {
    const [rMin, rMax] = RING_RADII[val] || [90, 96];
    const angle = ((idx * 137.5 + (ARROW_SCORE_MAP[val] || 0) * 29) * Math.PI) / 180;
    const radius = rMin + (rMax - rMin) * 0.55;
    return { x: 110 + Math.cos(angle) * radius, y: 110 + Math.sin(angle) * radius };
  }

  /** İşaretlenen okun gerçek yeri, yoksa puanına göre temsili yeri */
  function placeArrow(val, idx, hit) {
    return hit ? { x: 110 + hit[0] * 100, y: 110 - hit[1] * 100 } : arrowPosition(val, idx);
  }

  /** Kamera, atılan bütün okları gösterecek kadar merkeze yaklaşır. */
  function cameraZoom() {
    if (App.currentArrows.length === 0) return 1;
    const lowest = Math.min(...App.currentArrows.map((a) => ARROW_SCORE_MAP[a] ?? 0));
    return lowest >= 9 ? 3 : lowest >= 7 ? 1.9 : lowest >= 5 ? 1.35 : 1;
  }

  function renderTargetMarkers(flashVal = null) {
    const zoom = cameraZoom();
    els.targetCamera.style.transform = `scale(${zoom})`;
    const last = App.currentArrows.length - 1;
    els.targetImpactMarkers.innerHTML = App.currentArrows
      .map((val, idx) => {
        const { x, y } = placeArrow(val, idx, App.currentHits[idx]);
        const landing = flashVal && idx === last;
        return `
          <g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(1.3 / zoom).toFixed(2)})">
            ${landing ? '<circle class="hit-ring" r="7"/>' : ''}
            <g class="${landing ? 'hit-land' : ''}">
              <circle r="5.4" fill="#fff"/><circle r="3.6" fill="${val === 'M' ? '#475569' : '#0b1020'}"/><circle r="1.3" fill="#fff"/>
            </g>
          </g>`;
      })
      .join('');

    if (Stage.scene && !Stage.replaying) {
      if (flashVal) Stage.scene.shoot(toStage(flashVal, last, App.currentHits[last]), { color: HIT_COLORS[arrowColorClass(flashVal)], big: ARROW_SCORE_MAP[flashVal] === 10 });
      else Stage.scene.set(stagePoints(App.currentArrows, App.currentHits));
    }

    const ringEl = flashVal && els.waTargetSvg.querySelector(`[data-ring="${flashVal}"]`);
    if (ringEl) {
      ringEl.classList.remove('target-hit-flash');
      void ringEl.getBoundingClientRect();
      ringEl.classList.add('target-hit-flash');
    }
  }

  function renderMiniTop3() {
    if (!App.athlete || !App.leaderboards) return;
    const list = App.leaderboards.boards?.[App.athlete.mode]?.[App.athlete.disciplineId] || [];
    const top3 = list.filter((r) => r.rank).slice(0, 3);
    renderRows(
      els.miniTop3List,
      top3.map((r) => rowHtml(r, { compact: true })).join('') || '<li class="empty-state">Henüz puan girilmedi.</li>'
    );
  }

  /** Sıralama satırı */
  function rowHtml(r, { compact = false } = {}) {
    const endCap = r.mode === 'competition' ? r.officialEnds : r.trainingTargetEnds;
    const details = [
      `Seri ${r.endsCompleted}${endCap ? `/${endCap}` : ''}`,
      `10+X ${r.tensAndXs}`,
      `X ${r.xs}`,
      `Ort ${r.averagePerArrow.toFixed(2)}`,
    ];
    if (!compact && r.arrowsShot) details.push(new Date(r.updatedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
    const pills =
      !compact && r.lastEnd ? r.lastEnd.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('') : '';
    const more = compact || r.id === App.athlete?.id ? '' : window.Safety.buttonHtml(r);
    return `
      <li class="row ${r.id === App.athlete?.id ? 'is-me' : ''} ${more ? 'has-more' : ''} ${window.Penalty.rowClass(r)}" data-id="${escapeHtml(r.id)}">
        <span class="row-rank">${window.Penalty.rank(r)}</span>
        <span class="row-main">
          <strong><i class="online-dot ${r.online ? 'on' : ''}" title="${r.online ? 'Çevrimiçi' : 'Çevrimdışı'}"></i>${window.UI.rowPhotoHtml(r)}${escapeHtml(r.name)}${r.rankTitle && !compact ? ` <em>${escapeHtml(r.rankTitle)}</em>` : ''}${window.Honors.badge(r)}${window.Penalty.badge(r.penalty)}</strong>
          <small>${details.map((d) => `<span>${d}</span>`).join('')}</small>
          ${pills ? `<span class="row-pills">${pills}</span>` : ''}
        </span>
        <span class="row-score">${window.Penalty.score(r)}</span>
        ${more}
      </li>`;
  }

  function renderLeaderboard() {
    if (!App.config || !App.leaderboards) return;
    const { disciplines, disciplineOrder } = App.config;

    // Mode toggle highlight
    document.querySelectorAll('.lb-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lbMode === App.lbMode);
    });

    $('lb-brackets').innerHTML =
      App.lbMode === 'competition'
        ? window.ArcheryMatch.forDiscipline(App.lbDiscipline)
            .slice(0, 1)
            .map((b) => `<h3 class="form-section-label">Eleme Maçları</h3>${window.BracketView.bracketHtml(b)}`)
            .join('')
        : '';

    // Discipline filter tabs with live counts
    const modeCounts = App.leaderboards.counts?.[App.lbMode] || {};
    els.lbDisciplineTabs.innerHTML = disciplineOrder
      .map((id) => {
        const d = disciplines[id];
        const cnt = modeCounts[id] || 0;
        const isActive = App.lbDiscipline === id;
        const isMyOwn = App.athlete && App.athlete.disciplineId === id && App.athlete.mode === App.lbMode;
        return `
          <button type="button" class="filter-tab ${isActive ? 'active' : ''}" data-lb-disc="${id}">
            <span>${escapeHtml(d.shortName)} (${d.distance})</span>
            ${isMyOwn ? '<span aria-label="Senin kategorin">★</span>' : ''}
            <span class="filter-count">${cnt}</span>
          </button>
        `;
      })
      .join('');

    els.lbDisciplineTabs.querySelectorAll('.filter-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.ArcherySound.playClick();
        App.lbDiscipline = btn.dataset.lbDisc;
        renderLeaderboard();
      });
    });

    window.Honors.renderStrip(App.lbDiscipline);

    const list = App.leaderboards.boards?.[App.lbMode]?.[App.lbDiscipline] || [];
    const ranked = list.filter((r) => r.rank);
    els.lbPodium.classList.toggle('hidden', ranked.length === 0);
    const podiumHtml = ranked
      .slice(0, 3)
      .map(
        (r, i) => `
        <div class="podium-step place-${i + 1}">
          <span class="podium-avatar">${window.UI.avatarHtml(r.name, r.photo)}</span>
          <strong>${escapeHtml(r.name)}</strong>
          <div class="podium-block"><b>${r.totalScore}</b><span>${r.rank}</span></div>
        </div>`
      )
      .join('');
    // Değişmeyen kürsü her canlı güncellemede yeniden canlanmasın
    if (App.podiumHtml !== podiumHtml) {
      App.podiumHtml = podiumHtml;
      els.lbPodium.innerHTML = podiumHtml;
    }
    renderRows(
      els.lbRows,
      list.map((r) => rowHtml(r)).join('') || '<li class="empty-state">Bu kategoride henüz sporcu yok.</li>'
    );
  }

  function renderScorecard() {
    const ath = App.athlete;
    const disc = getCurrentDiscipline();
    if (!ath || !disc) return;

    const fmtDateTime = (iso) => {
      const d = iso ? new Date(iso) : new Date();
      return `${d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`;
    };

    els.scorecardHalvesInfo.textContent = `1. Yarı (${disc.halfEnds} Seri): ${ath.firstHalfScore} • 2. Yarı: ${ath.secondHalfScore} • Toplam: ${ath.totalScore}${App.rankInfo?.penalty?.deducted ? ` (ceza −${App.rankInfo.penalty.deducted})` : ''} • Kayıt: ${fmtDateTime(ath.createdAt)}`;
    const shots = Math.max(1, ath.arrowsShot);
    const pct = (n) => `%${Math.round((n / shots) * 100)}`;
    $('player-card').innerHTML = window.UI.playerCardHtml({
      name: ath.name,
      photo: App.leaderboards?.boards?.[ath.mode]?.[ath.disciplineId]?.find((r) => r.id === ath.id)?.photo,
      sub: [ath.rankTitle, disc.shortName].filter(Boolean).join(' • '),
      arrows: ath.arrowsShot,
      average: ath.averagePerArrow,
      stats: [
        ['Ok ort.', Number(ath.averagePerArrow || 0).toFixed(2)],
        ['Sarı isabet', pct(ath.tensAndXs + ath.nines)],
        ['10+X', pct(ath.tensAndXs)],
        ['X', pct(ath.xs)],
        ['En iyi seri', ath.bestEndScore],
        ['Iska', ath.misses],
      ],
    });
    const isLocked = ath.mode === 'competition' && Boolean(App.leaderboards?.competitionLocked);
    $('open-summary-btn').classList.toggle('hidden', ath.ends.length === 0);
    els.deleteLastEndBtn.disabled = isLocked || ath.ends.length === 0;

    if (ath.ends.length === 0) {
      els.scorecardTableBody.innerHTML = '<tr><td colspan="6" class="empty-state">Henüz seri girilmedi. "Atış" sekmesinden ilk serinizi kaydedin.</td></tr>';
    } else {
      els.scorecardTableBody.innerHTML = ath.ends
        .map((e) => {
          const pills = e.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('');
          const editBtn = isLocked
            ? '<span style="font-size:0.74rem; color:var(--text-muted);">Kilitli</span>'
            : `<button type="button" class="btn-secondary edit-end-btn" data-end="${e.endNumber}" style="padding:4px 9px;">Düzenle</button>`;
          return `
            <tr>
              <td class="mono" style="font-weight:700; color:var(--gold-300);">S${e.endNumber}</td>
              <td>${pills}</td>
              <td class="mono" style="font-weight:700;">${e.endTotal}</td>
              <td class="mono" style="font-weight:800; color:var(--gold-300);">${e.runningTotal}</td>
              <td class="mono" style="font-size:0.72rem; color:var(--text-secondary); white-space:nowrap;">${fmtDateTime(e.recordedAt)}${e.editedAt ? ' (Düz.)' : ''}</td>
              <td>${editBtn}</td>
            </tr>
          `;
        })
        .join('');

      els.scorecardTableBody.querySelectorAll('.edit-end-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const endNo = Number(btn.dataset.end);
          const targetEnd = ath.ends.find((e) => e.endNumber === endNo);
          if (!targetEnd) return;
          App.editingEndNumber = endNo;
          App.currentArrows = [...targetEnd.arrows];
          App.currentHits = targetEnd.arrows.map((_, i) => targetEnd.hits?.[i] || null);
          App.currentNums = targetEnd.arrows.map((_, i) => targetEnd.nums?.[i] || null);
          App.pickedNumber = null;
          switchAthleteTab('scoring');
          renderCurrentEndSlots();
          renderTargetMarkers();
          showToast(`Seri #${endNo} düzenleme modunda açıldı.`);
        });
      });
    }

    // Hit distribution bars
    const buckets = [
      { label: 'X', count: 0, color: '#fde047' },
      { label: '10', count: 0, color: '#facc15' },
      { label: '9', count: 0, color: '#eab308' },
      { label: '8 - 7', count: 0, color: '#dc2626' },
      { label: '6 - 5', count: 0, color: '#2563eb' },
      { label: '4 - 1', count: 0, color: '#64748b' },
      { label: 'M (0)', count: 0, color: '#475569' },
    ];
    for (const end of ath.ends) {
      for (const a of end.arrows) {
        if (a === 'X') buckets[0].count++;
        else if (a === '10') buckets[1].count++;
        else if (a === '9') buckets[2].count++;
        else if (a === '8' || a === '7') buckets[3].count++;
        else if (a === '6' || a === '5') buckets[4].count++;
        else if (a === 'M') buckets[6].count++;
        else buckets[5].count++;
      }
    }
    const totalArrows = Math.max(1, ath.arrowsShot);
    els.scorecardDistribution.innerHTML = buckets
      .map((b) => {
        const pct = Math.round((b.count / totalArrows) * 100);
        return `
          <div class="dist-bar-row">
            <span class="mono" style="font-weight:700;">${b.label}</span>
            <div class="dist-bar-track">
              <div class="dist-bar-fill" style="width:${pct}%; background:${b.color};"></div>
            </div>
            <span class="mono" style="text-align:right; color:var(--text-secondary);">${b.count}</span>
          </div>
        `;
      })
      .join('');

    els.statBestEnd.textContent = ath.bestEndScore;
    els.statAvgEnd.textContent = Number(ath.averagePerEnd || 0).toFixed(2);
    els.statNines.textContent = ath.nines;
    els.statMisses.textContent = ath.misses;
  }

  const TAB_ORDER = ['scoring', 'leaderboard', 'duel', 'scorecard'];

  function switchAthleteTab(tab) {
    if (tab !== App.activeTab) {
      const pane = { scoring: els.paneScoring, leaderboard: els.paneLeaderboard, duel: els.paneDuel, scorecard: els.paneScorecard }[tab];
      const forward = TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(App.activeTab);
      pane.classList.remove('from-left', 'from-right');
      void pane.offsetWidth;
      pane.classList.add(forward ? 'from-right' : 'from-left');
      setTimeout(() => pane.classList.remove('from-left', 'from-right'), 900);
      window.scrollTo(0, 0);
    }
    App.activeTab = tab;
    els.athleteView.dataset.tab = tab;
    els.paneScoring.classList.toggle('hidden', tab !== 'scoring');
    els.paneLeaderboard.classList.toggle('hidden', tab !== 'leaderboard');
    els.paneScorecard.classList.toggle('hidden', tab !== 'scorecard');
    els.paneDuel.classList.toggle('hidden', tab !== 'duel');

    els.athleteBottomNav.querySelectorAll('.nav-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    if (tab === 'leaderboard') renderLeaderboard();
    if (tab === 'scorecard') renderScorecard();
    if (tab === 'duel') window.ArcheryDuel.render();
  }

  // ==========================================================================
  // JOIN / SUBMIT / SOCKET LOGIC
  // ==========================================================================
  function saveLocalSession(ath) {
    safeStore.set(
      STORAGE_KEY,
      JSON.stringify({
        athleteId: ath.id,
        name: ath.name,
        rankTitle: ath.rankTitle || '',
        mode: ath.mode,
        disciplineId: ath.disciplineId,
        trainingTargetEnds: ath.trainingTargetEnds || 0,
        joinCode: App.joinCode || '',
      })
    );
  }

  function updateJoinCodeUI() {
    const required = Boolean(App.config?.requireJoinCode);
    if (!els.joinCodeBox) return;
    els.joinCodeBox.classList.toggle('hidden', !required);
    if (els.athleteJoinCodeInput) {
      els.athleteJoinCodeInput.required = required;
      if (App.joinCode && !els.athleteJoinCodeInput.value) {
        els.athleteJoinCodeInput.value = App.joinCode;
      }
    }
    if (els.joinCodeStatusBadge) {
      els.joinCodeStatusBadge.classList.toggle('hidden', !(required && App.joinCodeVerified));
    }
  }

  function renderClubLine() {
    const club = App.config.club;
    const line = $('club-line');
    line.classList.remove('hidden');
    if (club.isSolo) {
      line.innerHTML = '<span><small>Kulüpsüz</small><strong>Bireysel Okçu</strong></span><button type="button" class="btn-secondary">Kulübe Gir</button>';
      line.querySelector('button').addEventListener('click', () => (window.ArcheryProfile.getToken() ? window.ArcheryProfile.open() : window.Club.change()));
      return;
    }
    line.innerHTML = `
      ${club.logo ? `<img class="club-logo" src="${escapeHtml(window.Club.api(club.logo))}" alt="">` : ''}
      <span><small>Kulübün</small><strong translate="no">${escapeHtml(club.name || club.code)}</strong></span>
      <button type="button" class="btn-secondary">Kulüp Değiştir</button>`;
    line.querySelector('button').addEventListener('click', window.Club.change);
  }

  async function verifyJoinCodeWithServer(code, fromQr = false) {
    const cleaned = String(code || '').trim().toUpperCase();
    if (!cleaned) return false;
    try {
      const resp = await fetch(window.Club.api('/api/verify-join-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        App.joinCode = cleaned;
        App.joinCodeVerified = true;
        safeStore.set(JOIN_CODE_KEY, cleaned);
        if (els.athleteJoinCodeInput) els.athleteJoinCodeInput.value = cleaned;
        updateJoinCodeUI();
        if (fromQr) {
          showToast('QR kod ile oturum şifresi doğrulandı!', 'success');
        }
        return true;
      }
      App.joinCodeVerified = false;
      updateJoinCodeUI();
      if (fromQr) {
        showToast(data.error || 'QR kodundaki katılım şifresi güncel değil.', 'error');
      }
      return false;
    } catch {
      return false;
    }
  }

  function restoreDraft(athlete, discipline) {
    const draft = readJson(DRAFT_KEY, {});
    App.currentArrows =
      draft.athleteId === athlete.id && Array.isArray(draft.arrows) ? draft.arrows.slice(0, discipline.arrowsPerEnd) : [];
    App.currentHits = App.currentArrows.map((_, i) => draft.hits?.[i] || null);
    App.currentNums = App.currentArrows.map((_, i) => draft.nums?.[i] || null);
  }

  function showWorkspace() {
    els.entryView.classList.add('hidden');
    els.athleteView.classList.remove('hidden');
    els.athleteBottomNav.classList.remove('hidden');
    loadStage();
  }

  /**
   * Mağaza uygulaması: kart bağlantı beklemeden telefondaki haliyle açılır, seriler
   * telefonda birikir. Bağlanınca joinAsAthlete aynı kartı sunucudan tazeler.
   */
  function openSavedCard() {
    if (!window.OkzarApp || !App.config) return;
    const session = readJson(STORAGE_KEY, {});
    const { athlete, rankInfo } = readJson(CARD_KEY, {});
    const discipline = App.config.disciplines[athlete?.disciplineId];
    if (!discipline || athlete.id !== session.athleteId) return;
    App.athlete = athlete;
    App.rankInfo = rankInfo;
    App.lbMode = athlete.mode;
    App.lbDiscipline = athlete.disciplineId;
    restoreDraft(athlete, discipline);
    showWorkspace();
    switchAthleteTab('scoring');
    renderAthleteWorkspace();
    renderTargetMarkers();
    renderPendingBar();
  }

  function joinAsAthlete(payload, silent = false) {
    const sendJoin = () => {
      const fullPayload = {
        ...payload,
        ...ownershipProof(),
        joinCode: payload.joinCode || App.joinCode || (els.athleteJoinCodeInput ? els.athleteJoinCodeInput.value.trim().toUpperCase() : ''),
      };
      // Yanıt gelene kadar istek saklı kalır: yolda bağlantı koparsa yeniden gönderilir, sunucu aynı kartı açar
      App.pendingJoin = sendJoin;
      App.socket.timeout(JOIN_TIMEOUT_MS).emit('athlete:join', fullPayload, (err, res) => {
        if (App.pendingJoin !== sendJoin) return;
        if (err) {
          if (App.socket.connected) sendJoin();
          return;
        }
        App.pendingJoin = null;
        if (!res || !res.ok) {
          // Server restarted and is still loading profiles from Drive: keep the session and retry
          if (res?.notReady && silent) {
            setTimeout(() => {
              if (safeStore.get(STORAGE_KEY)) joinAsAthlete(payload, true);
            }, 4000);
            return;
          }
          if (res?.profileInvalid) {
            leaveWorkspace();
            window.ArcheryProfile.invalidate();
            showToast(res.error, 'error');
            return;
          }
          // The card was moved to another device
          if (res?.cardOwned && silent) {
            leaveWorkspace();
            showToast(res.error, 'error');
            return;
          }
          if (res?.codeRequired) {
            App.joinCodeVerified = false;
            if (App.config) App.config.requireJoinCode = true;
            updateJoinCodeUI();
            if (els.athleteJoinCodeInput) els.athleteJoinCodeInput.focus();
          }
          if (!silent) showToast(res?.error || 'Katılım başarısız.', 'error');
          return;
        }
        if (fullPayload.joinCode) {
          App.joinCode = fullPayload.joinCode;
          App.joinCodeVerified = true;
          safeStore.set(JOIN_CODE_KEY, fullPayload.joinCode);
        }
        const sameCard = App.athlete?.id === res.athlete.id;
        App.athlete = res.athlete;
        App.rankInfo = res.rankInfo;
        // A dropped connection must not lose the arrows being entered
        if (!sameCard) {
          restoreDraft(res.athlete, res.discipline);
          App.editingEndNumber = null;
        }
        App.lbMode = res.athlete.mode;
        App.lbDiscipline = res.athlete.disciplineId;
        saveLocalSession(res.athlete);

        const enter = () => {
          if (!App.athlete) return;
          showWorkspace();
          if (!silent) window.scrollTo(0, 0);
        };
        if (silent) enter();
        else wipe(enter, res.athlete.name, `${res.athlete.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}, ${res.discipline.name}`);

        if (!sameCard) switchAthleteTab(App.tabAfterJoin);
        App.tabAfterJoin = 'scoring';
        renderAthleteWorkspace();
        renderTargetMarkers();
        window.ArcheryMatch.render();
        window.ArcheryDuel.onJoined(res.athlete);
        window.Announcements.sync();
        window.OkzarApp?.askForPush();
        window.Safety.sync();
        flushPending();
      });
    };

    if (!App.socket || !App.socket.connected) {
      if (!silent) showToast('Sunucuya bağlanılıyor, lütfen bekleyin...');
      // Açılışta bağlantı henüz kurulmamış olabilir; istek saklanır, bağlanınca bir kez gönderilir
      if (!silent || !App.pendingJoin) App.pendingJoin = sendJoin;
      App.socket?.connect();
      return;
    }
    sendJoin();
  }

  function leaveWorkspace() {
    safeStore.remove(STORAGE_KEY);
    App.pendingJoin = null;
    App.athlete = null;
    window.RoundSummary.close();
    clearCurrentEnd();
    App.editingEndNumber = null;
    window.ArcheryDuel.reset();
    window.AthleteClock.reset();
    els.athleteView.classList.add('hidden');
    els.athleteBottomNav.classList.add('hidden');
    els.entryView.classList.remove('hidden');
    App.tabAfterJoin = 'scoring';
    showStep('menu');
    updateJoinCodeUI();
    renderDisciplineCards();
  }

  // Re-joins the open scorecard so the server links it to (or renames it after) the profile
  function rejoinWithProfile() {
    if (!App.athlete) return;
    const { id, name, rankTitle, mode, disciplineId, trainingTargetEnds } = App.athlete;
    joinAsAthlete({ athleteId: id, name, rankTitle, mode, disciplineId, trainingTargetEnds }, true);
  }

  function onProfileChanged() {
    rejoinWithProfile();
    window.Announcements.sync();
    window.Safety.sync();
    window.Attendance.sync();
  }

  /** @param {number[]|null} hit Hedefte işaretlendiyse okun yeri */
  function handleArrowTap(scoreVal, hit = null) {
    const disc = getCurrentDiscipline();
    if (!disc || App.currentArrows.length >= disc.arrowsPerEnd) return;

    window.ArcherySound.unlock();
    const flightMs = Stage.scene && !prefersReducedMotion() ? Stage.scene.flightMs : FLIGHT_FALLBACK_MS;
    window.ArcherySound.playArrowShot(scoreVal, flightMs / 1000);

    App.currentArrows.push(scoreVal);
    App.currentHits.push(hit);
    App.currentNums.push(App.plotMode ? nextNumber() : null);
    App.pickedNumber = null;
    renderCurrentEndSlots();
    renderTargetMarkers(scoreVal);

    // Celebrate when the arrow lands
    setTimeout(() => celebrateArrow(scoreVal), flightMs);
  }

  function celebrateArrow(scoreVal) {
    if (scoreVal === 'X') {
      FX.burst('X');
      FX.showBanner('fx-x', 'Tam İsabet', 'X, hedefin tam merkezi');
      navigator.vibrate?.([30, 40, 90]);
    } else if (scoreVal === '10') {
      FX.burst('10');
      FX.showBanner('fx-ten', '10 Puan', 'Altın merkez');
      navigator.vibrate?.(45);
    } else {
      navigator.vibrate?.(12);
    }
  }

  function handleSubmitEnd() {
    const ath = App.athlete;
    const disc = getCurrentDiscipline();
    if (!ath || !disc || App.currentArrows.length !== disc.arrowsPerEnd) return;

    if (App.editingEndNumber !== null) {
      if (!canChangeSavedEnds()) return;
      els.submitEndBtn.disabled = true;
      const endNum = App.editingEndNumber;
      App.socket.emit(
        'score:updateEnd',
        { athleteId: ath.id, endNumber: endNum, arrows: App.currentArrows, hits: App.currentHits, nums: App.currentNums, ...ownershipProof() },
        (res) => {
          if (!res || !res.ok) {
            showToast(res?.error || 'Seri güncellenemedi.', 'error');
            renderCurrentEndSlots();
            return;
          }
          App.athlete = res.athlete;
          App.rankInfo = res.rankInfo;
          App.editingEndNumber = null;
          clearCurrentEnd();
          window.ArcherySound.playEndSaved(false);
          showToast(`Seri #${endNum} güncellendi.`, 'success');
          renderAthleteWorkspace();
          renderTargetMarkers();
        }
      );
      return;
    }

    if (App.currentNums.every(Boolean)) safeStore.set(NUMBERS_KEY, JSON.stringify(App.currentNums));
    Pending.items.push({
      clientEndId: randomId(),
      athleteId: ath.id,
      arrows: App.currentArrows,
      hits: App.currentHits,
      nums: App.currentNums,
      wind: App.plotMode && asksWind() ? currentWind() : null,
    });
    clearCurrentEnd();
    savePending();
    renderCurrentEndSlots();
    renderTargetMarkers();
    if (App.socket.connected) flushPending();
    else showToast('Bağlantı yok. Seri telefonunda saklandı, bağlantı gelince gönderilecek.');
  }

  // ==========================================================================
  // EVENT BINDINGS & INIT
  // ==========================================================================
  function bindEvents() {
    // Intro controls
    els.introSkipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.ArcherySound.unlock();
      dismissIntro();
    });

    // Sound toggle
    document.querySelectorAll('.sound-toggle').forEach((btn) =>
      btn.addEventListener('click', () => {
        const muted = window.ArcherySound.toggleMute();
        updateSoundIcon();
        showToast(muted ? 'Ses kapatıldı.' : 'Ses açıldı.');
      })
    );

    // Brand showcase modal
    const openBrandModal = () => {
      window.ArcherySound.unlock();
      window.ArcherySound.playClick();
      els.brandModal.classList.remove('hidden');
    };
    const closeBrandModal = () => els.brandModal.classList.add('hidden');

    els.openBrandModalBtn.addEventListener('click', openBrandModal);
    els.closeBrandModal.addEventListener('click', closeBrandModal);
    els.closeBrandModal2.addEventListener('click', closeBrandModal);
    els.brandModal.addEventListener('click', (e) => {
      if (e.target === els.brandModal) closeBrandModal();
    });
    els.replayIntroBtn.addEventListener('click', () => {
      closeBrandModal();
      window.ArcherySound.setMuted(false);
      updateSoundIcon();
      playCinematicIntro({ gate: false });
    });

    // Main menu
    document.querySelectorAll('[data-menu]').forEach((tile) => {
      tile.addEventListener('click', () => {
        window.ArcherySound.unlock();
        window.ArcherySound.playClick();
        openSetup(tile.dataset.menu);
      });
    });
    document.querySelectorAll('.step-back').forEach((btn) => btn.addEventListener('click', closeStep));
    window.addEventListener('popstate', (e) => showStep(e.state?.step || 'menu'));

    $('setup-mode').querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.ArcherySound.playClick();
        selectMode(btn.dataset.mode);
      });
    });

    // Training ends target chips
    els.trainingTargetChips.querySelectorAll('.chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        window.ArcherySound.playClick();
        App.trainingTargetEnds = Number(chip.dataset.ends) || 0;
        els.trainingTargetChips.querySelectorAll('.chip-btn').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
      });
    });

    // Athlete join form submit
    els.athleteJoinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      window.ArcherySound.unlock();
      const signedIn = Boolean(window.ArcheryProfile.getToken());
      const profile = window.ArcheryProfile.getProfile();
      const name = signedIn ? profile?.name || '' : els.athleteNameInput.value.trim();
      const rankTitle = signedIn ? profile?.rankTitle || '' : els.athleteRankInput.value.trim();
      const joinCode = els.athleteJoinCodeInput ? els.athleteJoinCodeInput.value.trim().toUpperCase() : App.joinCode;
      if (App.config?.requireJoinCode && !joinCode) {
        showToast('Lütfen oturum katılım şifresini girin veya QR kodu okutun.', 'error');
        els.athleteJoinCodeInput?.focus();
        return;
      }
      if (!signedIn && name.length < 2) {
        showToast('Lütfen Ad Soyad bilginizi girin.', 'error');
        return;
      }
      joinAsAthlete({
        name,
        rankTitle,
        joinCode,
        mode: App.selectedMode,
        disciplineId: App.selectedDiscipline,
        trainingTargetEnds: App.trainingTargetEnds,
        starting: App.tabAfterJoin !== 'duel',
      });
    });

    // Score keypad buttons
    els.scoreKeypad.querySelectorAll('.key-btn').forEach((btn) => {
      btn.addEventListener('click', () => handleArrowTap(btn.dataset.score));
    });

    els.undoArrowBtn.addEventListener('click', () => {
      if (App.currentArrows.length === 0) return;
      window.ArcherySound.playClick();
      App.currentArrows.pop();
      App.currentHits.pop();
      App.currentNums.pop();
      renderCurrentEndSlots();
      renderTargetMarkers();
    });

    els.submitEndBtn.addEventListener('click', handleSubmitEnd);
    window.PlotPad.init({ onShot: handleArrowTap, onWind: setWind, onNumber: setNumber });
    $('plot-toggle').addEventListener('click', () => {
      window.ArcherySound.playClick();
      setPlotMode(!App.plotMode);
    });

    els.cancelEditBtn.addEventListener('click', () => {
      App.editingEndNumber = null;
      clearCurrentEnd();
      renderCurrentEndSlots();
      renderTargetMarkers();
    });

    // Bottom navigation tabs
    els.athleteBottomNav.querySelectorAll('.nav-tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.ArcherySound.playClick();
        switchAthleteTab(btn.dataset.tab);
      });
    });

    // Leaderboard mode switcher
    document.querySelectorAll('.lb-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.ArcherySound.playClick();
        App.lbMode = btn.dataset.lbMode;
        renderLeaderboard();
      });
    });

    // Delete last end
    els.deleteLastEndBtn.addEventListener('click', () => {
      if (!App.athlete || App.athlete.ends.length === 0 || !canChangeSavedEnds()) return;
      if (!confirm(`Son seri (Seri #${App.athlete.ends.length}) silinsin mi?`)) return;
      App.socket.emit('score:deleteLastEnd', { athleteId: App.athlete.id, ...ownershipProof() }, (res) => {
        if (!res || !res.ok) {
          showToast(res?.error || 'Seri silinemedi.', 'error');
          return;
        }
        App.athlete = res.athlete;
        App.rankInfo = res.rankInfo;
        showToast('Son seri silindi.');
        renderAthleteWorkspace();
      });
    });

    // Switch session / Logout back to entry screen
    els.switchSessionBtn.addEventListener('click', () => {
      wipe(leaveWorkspace);
      window.ArcheryProfile.refresh();
    });

    // Reconnect immediately when mobile screen wakes up or returns to tab
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && App.socket && !App.socket.connected) {
        App.socket.connect();
      }
    });
  }

  async function init() {
    if (!(await window.Club.ready())) return;
    FX.resize();
    updateSoundIcon();
    bindEvents();
    window.ArcheryProfile.init({
      store: safeStore,
      tokenKey: PROFILE_TOKEN_KEY,
      escapeHtml,
      showToast,
      getDiscipline: (id) => App.config?.disciplines?.[id],
      getJoinCode: () => els.athleteJoinCodeInput.value.trim() || App.joinCode,
      getGuestIdentity: () => ({
        name: App.athlete?.name || els.athleteNameInput.value.trim(),
        rankTitle: App.athlete?.rankTitle || els.athleteRankInput.value.trim(),
      }),
      onSignedIn: onProfileChanged,
      onUpdated: onProfileChanged,
      onDeleted: () => {
        Pending.items = [];
        for (const key of [STORAGE_KEY, PENDING_KEY, DRAFT_KEY]) safeStore.remove(key);
        leaveWorkspace();
        window.Announcements.sync();
        window.Attendance.sync();
      },
      onSignedOut: () => {
        els.athleteNameInput.value = '';
        els.athleteRankInput.value = '';
        leaveWorkspace();
        window.Announcements.sync();
        window.Safety.sync();
        window.Attendance.sync();
      },
    });

    window.Announcements.init({ ownershipProof });
    window.Safety.init({ showToast, ownershipProof });
    window.Attendance.init();
    window.Honors.init({
      showToast,
      getDisciplines: () => App.config?.disciplines || {},
      getDiscipline: () => App.athlete?.disciplineId || App.selectedDiscipline,
      onChange: () => {
        renderLeaderboard();
        window.ArcheryDuel.render();
      },
    });
    window.RoundSummary.init({ showToast });
    window.SeasonStory.init({ showToast, getDisciplines: () => App.config?.disciplines || {} });
    window.StoryShare.init({
      showToast,
      getDisciplines: () => App.config?.disciplines || {},
      getName: () => window.ArcheryProfile.getProfile()?.name || App.athlete?.name || '',
      getClubName: () => (window.Club.isSolo ? '' : App.config?.club?.name || window.Club.code),
      isSignedIn: () => Boolean(window.ArcheryProfile.getToken()),
    });
    window.BowLab.init({
      showToast,
      getAthlete: () => App.athlete,
      getSelectedDiscipline: () => App.selectedDiscipline,
      getDisciplines: () => App.config?.disciplines || {},
      startPlotting: () => {
        window.RoundSummary.close();
        setPlotMode(true);
        switchAthleteTab('scoring');
      },
    });
    window.TrainingLab.init({
      showToast,
      getDisciplines: () => App.config?.disciplines || {},
      // Prova: resmî seri sayısıyla antrenman kartı hazırlar, sporcu yalnızca başlatır
      startRehearsal: (disciplineId) => {
        const go = () => {
          if (App.athlete) leaveWorkspace();
          App.selectedDiscipline = disciplineId;
          openSetup('training');
          const ends = App.config.disciplines[disciplineId].officialEnds;
          els.trainingTargetChips.querySelector(`[data-ends="${ends}"]`).click();
        };
        wipe(go);
      },
    });
    window.Pressure.init({
      showToast,
      store: safeStore,
      randomId,
      arrowColorClass,
      getDisciplines: () => App.config?.disciplines || {},
      getDisciplineId: () => App.athlete?.disciplineId || App.selectedDiscipline,
      burst: (type) => FX.burst(type),
    });
    document.querySelectorAll('.show-summary').forEach((btn) => btn.addEventListener('click', () => wipe(() => openSummary())));
    window.ArcheryMatch.init({
      getAthlete: () => App.athlete,
      getSocket: () => App.socket,
      arrowColorClass,
      showToast,
      ownershipProof,
      playClick: () => window.ArcherySound.playClick(),
    });
    window.AthleteClock.init({
      getAthlete: () => App.athlete,
      getSocket: () => App.socket,
      showToast,
      ownershipProof,
    });
    window.ArcheryDuel.init({
      getAthlete: () => App.athlete,
      getSocket: () => App.socket,
      getLeaderboards: () => App.leaderboards,
      arrowColorClass,
      arrowPosition,
      showToast,
      ownershipProof,
      burst: (type) => FX.burst(type),
      playClick: () => window.ArcherySound.playClick(),
    });
    $('pending-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pending]');
      if (btn) handlePendingAction(btn.dataset.pending);
    });

    // Parse URL parameters from QR code or shared invite link (?code=...&mode=...&disc=...&tab=admin&duel=...)
    const params = new URLSearchParams(window.location.search);
    const urlCode = (params.get('code') || params.get('sifre') || params.get('pin') || '').trim().toUpperCase();
    const urlMode = params.get('mode');
    const urlDisc = params.get('disc');
    const urlTab = params.get('tab');
    const duelLink = params.get('duel');
    if (duelLink) {
      window.ArcheryDuel.setLinkOpponent(duelLink);
      params.delete('duel'); // sayfa yenilenince yeniden meydan okumasın
      window.history.replaceState(null, '', `?${params}`);
    }

    const rollCall = params.get('yoklama');
    if (rollCall) {
      params.delete('yoklama'); // sayfa yenilenince süresi dolmuş kod yeniden gönderilmesin
      window.history.replaceState(null, '', `?${params}`);
    }

    if (rollCall) {
      showStep('menu');
      window.Attendance.fromLink(rollCall);
    } else if (urlTab === 'admin') {
      window.location.href = window.Club.link('/antrenor');
    } else if (urlCode || urlMode || urlDisc || duelLink) {
      // QR veya davet bağlantısıyla gelen doğrudan ad yazma ekranına geçer
      openSetup(urlMode === 'training' ? 'training' : 'competition');
      if (duelLink) App.tabAfterJoin = 'duel';
    } else {
      showStep('menu');
    }

    // Cinematic intro: once per visit, replayable from the brand window
    if (rollCall || safeStore.get(INTRO_SEEN_KEY, true)) {
      els.intro.style.display = 'none';
    } else {
      safeStore.set(INTRO_SEEN_KEY, '1', true);
      playCinematicIntro({ gate: true });
    }

    // Fetch World Archery config from server
    try {
      const resp = await fetch(window.Club.api('/api/config'));
      const cfg = await resp.json();
      if (cfg.ok) {
        App.config = cfg;
        if (urlDisc && cfg.disciplines && cfg.disciplines[urlDisc]) {
          App.selectedDiscipline = urlDisc;
        }
        renderDisciplineCards();
        updateJoinCodeUI();
        renderClubLine();
      }
    } catch {
      showToast('Sunucu yapılandırması alınamadı.', 'error');
    }

    // Auto-verify join code passed via QR link or saved previously
    if (urlCode) {
      App.joinCode = urlCode;
      if (els.athleteJoinCodeInput) els.athleteJoinCodeInput.value = urlCode;
      if (App.config?.requireJoinCode) {
        await verifyJoinCodeWithServer(urlCode, true);
      } else {
        safeStore.set(JOIN_CODE_KEY, urlCode);
      }
    } else if (App.joinCode && App.config?.requireJoinCode) {
      await verifyJoinCodeWithServer(App.joinCode, false);
    }

    openSavedCard();

    // Connect real-time Socket.IO (polling first -> seamless upgrade to websocket for all firewalls/tunnels/mobile networks)
    App.socket = window.Club.connect({
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });

    window.AppUpdate.watch(App.socket, {
      // Girilen oklar ve seriler telefonda saklıdır; yalnızca açık arena ve yazılan form bozulmasın
      autoReload: () => $('duel-arena').classList.contains('hidden') && !window.Pressure.isPlaying() && !document.activeElement?.matches('input, textarea, select'),
    });
    App.socket.on('connect', () => {
      if (App.pendingJoin) {
        App.pendingJoin();
        return;
      }
      // Auto-resume saved athlete session seamlessly on reload/reconnect
      const savedRaw = safeStore.get(STORAGE_KEY);
      if (savedRaw) {
        try {
          const saved = JSON.parse(savedRaw);
          if (saved && (saved.name || window.ArcheryProfile.getToken()) && saved.disciplineId) {
            els.athleteNameInput.value = saved.name;
            els.athleteRankInput.value = saved.rankTitle || '';
            if (saved.joinCode && !App.joinCode) {
              App.joinCode = saved.joinCode;
            }
            joinAsAthlete(saved, true);
          }
        } catch {
          safeStore.remove(STORAGE_KEY);
        }
      }
    });

    App.socket.on('disconnect', () => {
      if (els.entryLiveCount) {
        els.entryLiveCount.textContent = 'Yeniden bağlanılıyor...';
      }
      renderPendingBar();
    });

    App.socket.on('config:update', (cfgPatch) => {
      if (!App.config) App.config = {};
      Object.assign(App.config, cfgPatch || {});
      updateJoinCodeUI();
      renderClubLine();
    });

    const receiveBoards = (data) => {
      App.leaderboards = data;
      updateEntryLiveHeader();
      window.ArcheryProfile.refreshWaitingPhoto();

      if (App.athlete) {
        // Refresh own live rank
        const ownList = data.boards?.[App.athlete.mode]?.[App.athlete.disciplineId] || [];
        const mine = ownList.find((x) => x.id === App.athlete.id);
        if (mine) {
          App.rankInfo = { ...App.rankInfo, rank: mine.rank, totalInDiscipline: ownList.length };
        }
        renderAthleteWorkspace();
      }
    };
    App.socket.on('leaderboards:update', (data) => window.Safety.feed('boards', data, receiveBoards));

    // An end entered on the paired watch
    App.socket.on('athlete:sync', ({ athlete, rankInfo }) => {
      if (App.athlete?.id !== athlete.id) return;
      App.athlete = athlete;
      App.rankInfo = rankInfo;
      const end = athlete.ends[athlete.ends.length - 1];
      showToast(`Saatten Seri #${end.endNumber} kaydedildi: ${end.endTotal} puan.`, 'success');
      renderAthleteWorkspace();
    });

    App.socket.on('penalty:mine', ({ athleteId, penalty }) => {
      if (App.athlete?.id !== athleteId) return;
      App.rankInfo = { ...App.rankInfo, penalty };
      renderAthleteWorkspace();
    });

    // Antrenör bilgileri düzeltti; atışlar değişmediği için kart olduğu gibi kalır
    App.socket.on('profile:edited', ({ athleteId, name, rankTitle, message = 'Antrenörün bilgilerini güncelledi.' }) => {
      if (App.athlete?.id !== athleteId) return;
      App.athlete = { ...App.athlete, name, rankTitle };
      renderAthleteWorkspace();
      window.ArcheryProfile.refresh();
      showToast(message);
    });

    App.socket.on('profile:photo', ({ message }) => {
      showToast(message);
      window.ArcheryProfile.refresh();
    });

    App.socket.on('brackets:update', (brackets) => {
      window.ArcheryMatch.update(brackets);
      renderLeaderboard();
    });
    window.Honors.listen(App.socket);
    window.ArcheryDuel.listen(App.socket);
    window.AthleteClock.listen(App.socket);
    window.Announcements.listen(App.socket);
    window.Safety.listen(App.socket);
    window.Attendance.listen(App.socket);
    setInterval(flushPending, 5000);

    App.socket.on('athlete:removed', ({ athleteId, reason }) => {
      if (App.athlete && App.athlete.id === athleteId) {
        const { athleteId: _old, ...saved } = readJson(STORAGE_KEY, {});
        safeStore.remove(STORAGE_KEY);
        App.athlete = null;
        window.ArcheryDuel.reset();
        window.AthleteClock.reset();
        els.athleteView.classList.add('hidden');
        els.athleteBottomNav.classList.add('hidden');
        els.entryView.classList.remove('hidden');
        showStep('menu');
        window.ArcheryProfile.refresh();
        if (reason === 'account_deleted') return; // profil girişi düşünce kendi mesajını gösterir
        if (reason === 'new_day') {
          joinAsAthlete(saved, true); // aynı kategoride 0'dan yeni kart
          showToast('Yeni gün, kartın 0\'dan başladı. Önceki atışların geçmişinde duruyor.');
          return;
        }
        showToast(
          reason === 'auto_archive'
            ? 'Son atışınızın üzerinden 24 saat geçtiği için oturumunuz arşivlendi.'
            : 'Oturum antrenör tarafından sıfırlandı veya arşivlendi.'
        );
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
