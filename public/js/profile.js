/* ==========================================================================
   OKZAR: kalıcı Sporcu Profili (kayıt, giriş, Profilim)
   app.js ile window.ArcheryProfile üzerinden konuşur.
   ========================================================================== */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const Profile = {
    token: '',
    data: null, // { profile, stats }
    opts: null,
    view: 'login', // 'login' | 'register'
    returnFocus: null,
    retryTimer: null,
  };

  const RETRY_MS = 4000;
  const APPROVAL_CHECK_MS = 15000;
  const WAKE_WAIT_MS = 90000; // Uykudan uyanan sunucu yedeği yükleyene kadar

  const escapeHtml = (s) => Profile.opts.escapeHtml(s);
  const toast = (msg, type) => Profile.opts.showToast(msg, type);

  const api = (method, path, body) => siteApi(method, window.Club.api(path), body);

  /** Kulüpler arası işlemlerin adresi kulübe bağlı değildir. */
  async function siteApi(method, path, body) {
    let resp;
    let data;
    try {
      resp = await fetch(path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(Profile.token ? { Authorization: `Bearer ${Profile.token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      data = await resp.json();
    } catch {
      throw Object.assign(new Error('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.'), { status: 0 });
    }
    if (!resp.ok || !data.ok) {
      throw Object.assign(new Error(data.error || 'İşlem tamamlanamadı.'), { status: resp.status, data });
    }
    return data;
  }

  /** Sunucu yeni uyandıysa kayıtlar yüklenene kadar aynı isteği kendiliğinden tekrarlar. */
  async function apiWhenReady(method, path, body, onWait) {
    const deadline = Date.now() + WAKE_WAIT_MS;
    for (;;) {
      try {
        return await api(method, path, body);
      } catch (err) {
        if (!err.data?.notReady || Date.now() > deadline) throw err;
        onWait();
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }
  }

  function apply(data) {
    if (data.token) {
      Profile.token = data.token;
      Profile.opts.store.set(Profile.opts.tokenKey, data.token);
    }
    Profile.data = {
      profile: data.profile,
      photoStatus: data.photoStatus,
      stats: data.stats,
      progress: data.progress,
      watch: data.watch,
      pulseAnalysis: data.pulseAnalysis,
      latestPulse: data.latestPulse,
      bows: data.bows,
      training: data.training,
      hasRecovery: data.hasRecovery,
      joinedClub: data.joinedClub || null,
    };
    if (data.recoveryCode) Profile.recoveryCode = data.recoveryCode; // yalnızca bu açılışta gösterilir, telefona yazılmaz
    renderEntryBox();
    if (data.profile.pending || ['pending', 'loading'].includes(data.joinedClub?.status)) {
      clearTimeout(Profile.retryTimer);
      Profile.retryTimer = setTimeout(refresh, APPROVAL_CHECK_MS);
    }
  }

  function clear() {
    Profile.token = '';
    Profile.data = null;
    Profile.recoveryCode = '';
    Profile.opts.store.remove(Profile.opts.tokenKey);
    renderEntryBox();
  }

  /** Profil bilgisini tazeler; sunucu yedeği henüz yüklemediyse girişi düşürmez. */
  async function refresh() {
    clearTimeout(Profile.retryTimer);
    if (!Profile.token || Profile.deleting) return false;
    const token = Profile.token;
    try {
      const data = await api('GET', '/api/profile/me');
      if (token !== Profile.token) return false; // bu arada çıkış yapıldı ya da başka profile geçildi
      const wasPending = Profile.data?.profile.pending;
      const wasJoining = Profile.data?.joinedClub?.status === 'pending';
      apply(data);
      if (wasJoining && data.joinedClub?.status === 'member') toast(`${data.joinedClub.name} seni kabul etti. Kulübüne ana ekrandan geçebilirsin.`, 'success');
      if (!$('profile-modal').classList.contains('hidden')) renderModal();
      if (wasPending && !data.profile.pending) toast('Antrenörün kaydını onayladı. Atışa başlayabilirsin.', 'success');
      return true;
    } catch (err) {
      if (token !== Profile.token) return false;
      if (err.status === 401) {
        clear();
        toast('Profil girişin sona erdi. Yeniden giriş yap.', 'error');
        if (!$('profile-modal').classList.contains('hidden')) renderModal();
      } else {
        clearTimeout(Profile.retryTimer);
        Profile.retryTimer = setTimeout(refresh, RETRY_MS);
      }
      return false;
    }
  }

  // ---- Giriş ekranındaki kutu ---------------------------------------------
  function renderEntryBox() {
    window.BowLab?.showReminder();
    renderOwnPhoto();
    renderClubWait();
    const signedIn = Boolean(Profile.token);
    const p = Profile.data?.profile;
    $('profile-guest-box').classList.toggle('hidden', signedIn);
    $('profile-user-box').classList.toggle('hidden', !signedIn);
    $('guest-name-fields').classList.toggle('hidden', signedIn);
    // Gizli alan "required" kalırsa tarayıcı formu göndermez
    $('athlete-name-input').required = !signedIn;
    if (signedIn) {
      $('profile-user-name').textContent = p ? p.name : 'Profil yükleniyor...';
      const t = Profile.data?.stats?.totals;
      $('profile-user-sub').textContent = p?.pending
        ? 'Antrenörünün onayı bekleniyor. Onaylanınca atışa başlayabilirsin.'
        : p
        ? [p.rankTitle, `@${p.username}`, t && t.arrows ? `${t.arrows} ok, ort. ${t.averagePerArrow.toFixed(2)}` : '']
            .filter(Boolean)
            .join(' • ')
        : 'Sunucu uyanıyor, profilin silinmedi.';
    }
  }

  // ---- Bireysel Okçu ile kulüp arasında geçiş ---------------------------------
  /** Ana ekranda: onay beklerken bireysel atış, onaylanınca kulübe geçiş */
  function renderClubWait() {
    const box = $('club-wait');
    const { profile, joinedClub } = Profile.data || {};
    let html = '';
    if (!window.Club.isSolo && profile?.pending) {
      html = '<p>Antrenörün onaylayana kadar beklemen gerekmez. Bireysel atışların, onaylanınca kulüp profiline geçer.</p><button type="button" class="btn-primary" data-club="shoot">Beklerken Atışa Başla</button>';
    } else if (joinedClub?.status === 'member') {
      html = `<p><span translate="no">${escapeHtml(joinedClub.name)}</span> <span>seni kabul etti. Geçmişin kulüp profilinde.</span></p><button type="button" class="btn-primary" data-club="enter">Kulübüme Geç</button>`;
    } else if (joinedClub?.status === 'pending') {
      html = `<p><span translate="no">${escapeHtml(joinedClub.name)}</span> <span>onayı bekleniyor. Bu arada atışa devam edebilirsin.</span></p>`;
    }
    box.innerHTML = html;
    box.classList.toggle('hidden', !html);
  }

  const JOIN_TEXT = {
    pending: 'Antrenörün onayı bekleniyor. Onaylanınca geçmişin kulüp profiline kopyalanır.',
    loading: 'Kulübün kayıtları yükleniyor.',
    member: 'Kulübe kabul edildin. Geçmişin kulüp profilinde.',
    refused: 'Kulüp kaydın onaylanmadı ya da silindi. Bireysel kayıtların duruyor.',
    closed: 'Bu kulüp şu an kapalı. Bireysel kayıtların duruyor.',
  };

  /** Profilim penceresinde: kulübe katılma */
  function renderJoinClub() {
    const box = $('join-club');
    box.classList.toggle('hidden', !window.Club.isSolo);
    if (!window.Club.isSolo || box.contains(document.activeElement)) return;
    const { joinedClub, profile } = Profile.data;
    const status = joinedClub?.status;
    const isOpen = !joinedClub || ['refused', 'closed'].includes(status);
    box.innerHTML = `
      ${joinedClub ? `<h3 translate="no">${escapeHtml(joinedClub.name)}</h3><p>${JOIN_TEXT[status]}</p>` : '<h3>Kulübe katıl</h3>'}
      ${joinedClub?.username && joinedClub.username !== profile.username ? `<p>Kulüpteki kullanıcı adın: <span translate="no">${escapeHtml(joinedClub.username)}</span></p>` : ''}
      ${status === 'member' ? '<button type="button" class="btn-primary" data-club="enter">Kulübüme Geç</button>' : ''}
      ${status === 'pending' ? '<button type="button" class="btn-secondary" data-club="cancel">Başvurumu Geri Çek</button>' : ''}
      ${isOpen ? `
        <p>Antrenörünün verdiği kodu yaz. O onaylayınca puan geçmişin kulübe de kopyalanır; antrenörün puanlarını, ok yükünü ve yay ayarını görür. Nabzını ve omuz kaydını görmez.</p>
        <form>
          <label class="form-section-label" for="join-club-code">Kulüp kodu</label>
          <input id="join-club-code" class="input-field mono" lang="en" type="text" maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Örn. KARTAL" required>
          <input id="join-club-pass" class="input-field hidden" type="text" maxlength="24" autocomplete="off" placeholder="Katılım şifresi" aria-label="Katılım şifresi">
          <div id="join-club-error" class="profile-error hidden" role="alert"></div>
          <button type="submit" class="btn-primary">Katılma İsteği Gönder</button>
        </form>` : ''}`;
  }

  function renderRecovery() {
    const box = $('recovery-box');
    const code = Profile.recoveryCode;
    const isMissing = window.Club.isSolo && !code && !Profile.data.hasRecovery;
    box.classList.toggle('hidden', !code && !isMissing);
    box.innerHTML = code
      ? `<h3>Kurtarma kodun</h3><strong class="mono" translate="no">${escapeHtml(code)}</strong><p>Şifreni unutursan hesabını yalnızca bu kod açar. Ekran görüntüsünü al; bir daha gösterilmez.</p><button type="button" class="btn-primary" data-club="saved">Kaydettim</button>`
      : isMissing ? '<h3>Kurtarma kodun yok</h3><p>Şifreni unutursan hesabını açabilmek için şimdi bir kod al.</p><button type="button" class="btn-secondary" data-club="code">Kurtarma Kodu Al</button>' : '';
  }

  const CLUB_ACTIONS = {
    async shoot() {
      const { code, token } = await siteApi('POST', '/api/athlete/solo', { code: window.Club.code });
      window.Club.enterWithToken(code, token);
    },
    async enter() {
      const { code, token } = await siteApi('POST', '/api/athlete/enter-club');
      window.Club.enterWithToken(code, token);
    },
    async cancel() {
      if (!window.confirm('Kulübe katılma isteğin geri çekilsin mi?')) return;
      await siteApi('DELETE', '/api/athlete/join-club');
      await refresh();
    },
    async code() {
      if (Profile.data.hasRecovery && !window.confirm('Yeni kod alınca eskisi geçersiz olur. Devam edilsin mi?')) return;
      Profile.recoveryCode = (await api('POST', '/api/profile/recovery-code')).recoveryCode;
      Profile.data.hasRecovery = true;
      renderRecovery();
      $('recovery-box').scrollIntoView({ block: 'center' });
    },
    saved() {
      Profile.recoveryCode = '';
      renderRecovery();
    },
  };

  async function onClubAction(e) {
    const btn = e.target.closest('[data-club]');
    if (!btn) return;
    btn.disabled = true;
    try {
      await CLUB_ACTIONS[btn.dataset.club]();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function onJoinClub(e) {
    e.preventDefault();
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    showError('join-club-error', '');
    try {
      const { joinedClub } = await siteApi('POST', '/api/athlete/join-club', { code: $('join-club-code').value, joinCode: $('join-club-pass').value });
      document.activeElement?.blur();
      Profile.data.joinedClub = joinedClub;
      renderJoinClub();
      await refresh();
      toast(joinedClub.status === 'member' ? 'Kulübe katıldın.' : 'İsteğin antrenöre ulaştı.', 'success');
    } catch (err) {
      if (err.data?.codeRequired) $('join-club-pass').classList.remove('hidden');
      showError('join-club-error', err.message);
      btn.disabled = false;
    }
  }

  /** Ana ekrandaki ve alt menüdeki küçük yuvarlak fotoğraf. Bekleyen fotoğrafı yalnızca sahibi, kendi telefonunda görür. */
  function renderOwnPhoto() {
    const { profile, photoStatus } = Profile.data || {};
    const pending = photoStatus?.pending;
    const photo = pending || profile?.photo;
    const userIcon = window.UI.icon('user');
    $('menu-photo').innerHTML = profile ? window.UI.avatarHtml(profile.name, photo) : userIcon;
    $('menu-photo').classList.toggle('has-photo', Boolean(photo));
    $('menu-photo').classList.toggle('waiting', Boolean(pending));
    $('nav-photo').innerHTML = photo ? `<span class="nav-photo">${window.UI.avatarHtml(profile.name, photo)}</span>` : userIcon;
  }

  // ---- Pencere -------------------------------------------------------------
  function openModal(view) {
    if (view) Profile.view = view;
    if ($('profile-modal').classList.contains('hidden')) Profile.returnFocus = document.activeElement;
    $('profile-modal').classList.remove('hidden');
    renderModal();
    if (Profile.token) {
      refresh();
    } else {
      $({ register: 'reg-name', recover: 'rec-username' }[Profile.view] || 'login-username').focus();
    }
  }

  function closeModal() {
    $('profile-modal').classList.add('hidden');
    document.querySelectorAll('#profile-modal input[type="password"]').forEach((i) => {
      i.value = '';
    });
    if (Profile.returnFocus && Profile.returnFocus.focus) Profile.returnFocus.focus();
  }

  function showError(id, msg) {
    $(id).textContent = msg || '';
    $(id).classList.toggle('hidden', !msg);
  }

  function renderModal() {
    const signedIn = Boolean(Profile.token);
    $('profile-auth-view').classList.toggle('hidden', signedIn);
    $('profile-detail-view').classList.toggle('hidden', !signedIn);
    $('profile-modal-title').textContent = signedIn ? 'Profilim' : 'Sporcu Profili';
    if (!signedIn) {
      const isReg = Profile.view === 'register';
      const isRecover = Profile.view === 'recover';
      $('profile-tab-login').classList.toggle('active', !isReg);
      $('profile-recover-form').classList.toggle('hidden', !isRecover);
      showError('rec-error', '');
      $('profile-tab-register').classList.toggle('active', isReg);
      $('profile-tab-login').setAttribute('aria-selected', String(!isReg));
      $('profile-tab-register').setAttribute('aria-selected', String(isReg));
      $('profile-login-form').classList.toggle('hidden', isReg || isRecover);
      $('profile-register-form').classList.toggle('hidden', !isReg);
      showError('login-error', '');
      showError('reg-error', '');
      if (isReg) {
        const guest = Profile.opts.getGuestIdentity();
        if (!$('reg-name').value) $('reg-name').value = guest.name;
        if (!$('reg-rank').value) $('reg-rank').value = guest.rankTitle;
      }
      return;
    }
    if (Profile.data) renderDetails();
  }

  const HIT_BUCKETS = [
    { label: 'X', keys: ['X'], color: '#fde047' },
    { label: '10', keys: ['10'], color: '#facc15' },
    { label: '9', keys: ['9'], color: '#eab308' },
    { label: '8 - 7', keys: ['8', '7'], color: '#dc2626' },
    { label: '6 - 5', keys: ['6', '5'], color: '#2563eb' },
    { label: '4 - 1', keys: ['4', '3', '2', '1'], color: '#64748b' },
    { label: 'M (0)', keys: ['M'], color: '#475569' },
  ];

  function renderDetails() {
    const { profile, stats, progress } = Profile.data;
    const { totals } = stats;
    const discName = (id) => Profile.opts.getDiscipline(id)?.shortName || id;
    const fmt = (iso) =>
      new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    $('profile-detail-name').textContent = profile.name;
    $('profile-detail-sub').textContent = [profile.department, profile.branch, profile.rankTitle, `@${profile.username}`, `Kayıt: ${fmt(profile.createdAt)}`]
      .filter(Boolean)
      .join(' • ');

    const pct = (...keys) => `%${Math.round((keys.reduce((acc, k) => acc + (stats.hits[k] || 0), 0) / Math.max(1, totals.arrows)) * 100)}`;
    window.ProfilePhoto.render(Profile.data);
    renderRecovery();
    renderJoinClub();
    $('profile-player-card').innerHTML = window.UI.playerCardHtml({
      name: profile.name,
      photo: profile.photo,
      sub: [profile.rankTitle, 'Tüm oturumlar'].filter(Boolean).join(' • '),
      arrows: totals.arrows,
      average: totals.averagePerArrow,
      stats: [
        ['Ok ort.', totals.averagePerArrow.toFixed(2)],
        ['Sarı isabet', pct('X', '10', '9')],
        ['10+X', pct('X', '10')],
        ['X', pct('X')],
        ['Oturum', totals.sessions],
        ['Toplam ok', totals.arrows],
      ],
    });

    const goals = progress.goals
      .map((g) => {
        const name = g.type === 'weeklyArrows' ? 'Bu haftaki ok sayısı' : `${discName(g.disciplineId)} hedef puanı`;
        const pct = Math.min(100, Math.round((g.value / g.target) * 100));
        return `
          <div class="goal-row">
            <div><span>${escapeHtml(name)}</span><strong class="mono">${g.value} / ${g.target}${g.value >= g.target ? ' ✓' : ''}</strong></div>
            <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${pct}%; background:var(--gold-400);"></div></div>
          </div>`;
      })
      .join('');
    $('profile-coach').classList.toggle('hidden', !goals && !progress.coachNote);
    $('profile-coach').innerHTML = `
      <h3 class="form-section-label">Antrenörümden</h3>
      ${progress.coachNote ? `<p class="coach-note">${escapeHtml(progress.coachNote)}</p>` : ''}
      ${goals}`;

    $('profile-badges').innerHTML = progress.badges
      .map(
        (b) => `
        <div class="badge-item${b.earned ? ' earned' : ''}">
          <span class="badge-icon">${b.icon}</span>
          <strong>${b.name}${b.earned ? ' ✓' : ''}</strong>
          ${b.hint}${b.earned || b.target === 1 ? '' : ` (${b.value}/${b.target})`}
        </div>`
      )
      .join('');

    $('profile-empty').classList.toggle('hidden', totals.sessions > 0);
    $('profile-stats').classList.toggle('hidden', totals.sessions === 0);

    $('profile-distribution').innerHTML = HIT_BUCKETS.map((b) => {
      const count = b.keys.reduce((acc, k) => acc + (stats.hits[k] || 0), 0);
      const pct = totals.arrows ? Math.round((count / totals.arrows) * 100) : 0;
      return `
        <div class="dist-bar-row">
          <span class="mono" style="font-weight:700;">${b.label}</span>
          <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${pct}%; background:${b.color};"></div></div>
          <span class="mono" style="text-align:right; color:var(--text-secondary);">${count}</span>
        </div>`;
    }).join('');

    $('profile-disciplines').innerHTML = stats.disciplines
      .map(
        (d) => `
        <tr>
          <td>${escapeHtml(discName(d.disciplineId))}</td>
          <td class="mono">${d.sessions}</td>
          <td class="mono">${d.averagePerArrow.toFixed(2)}</td>
          <td class="mono" style="font-weight:800; color:var(--gold-300);">${d.bestScore}</td>
        </tr>`
      )
      .join('');

    $('profile-sessions').innerHTML = stats.sessions
      .map(
        (s) => `
        <tr>
          <td class="mono" style="font-size:0.76rem; white-space:nowrap;">${fmt(s.updatedAt)}</td>
          <td>${s.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}<div style="font-size:0.74rem; color:var(--text-secondary);">${escapeHtml(discName(s.disciplineId))}</div></td>
          <td class="mono">${s.arrowsShot}</td>
          <td class="mono">${Number(s.averagePerArrow || 0).toFixed(2)}</td>
          <td class="mono" style="font-weight:800; color:var(--gold-300);">${s.totalScore}</td>
        </tr>`
      )
      .join('');

    renderWatch();

    const settings = $('profile-settings');
    if (!settings.open) {
      $('edit-name').value = profile.name;
      $('edit-department').value = profile.department;
      $('edit-branch').value = profile.branch;
      $('edit-rank').value = profile.rankTitle;
    }
  }

  // ---- Akıllı saat ----------------------------------------------------------
  function renderWatch() {
    const { watch, latestPulse, pulseAnalysis } = Profile.data;
    $('watch-link-form').classList.toggle('hidden', Boolean(watch));
    $('watch-linked').classList.toggle('hidden', !watch);
    if (watch) {
      $('watch-status').textContent = watch.pulseConsent
        ? 'Saatin bağlı. Antrenman, müsabaka, düello ve elemede puanın ve nabzın kaydediliyor.'
        : 'Saatin bağlı. Yalnızca puanın kaydediliyor, nabız kaydı kapalı.';
      $('watch-outdated').classList.toggle('hidden', !watch.outdated);
      $('watch-consent-btn').textContent = watch.pulseConsent ? 'Nabız Kaydını Kapat' : 'Nabız Kaydına İzin Ver';
      $('watch-live-status').textContent = watch.livePulseConsent
        ? 'Final Gecesi perdesinde canlı nabzın salondakilere görünür. Kaydedilmez.'
        : 'Canlı nabzın Final Gecesi perdesinde gösterilmiyor.';
      $('watch-live-btn').textContent = watch.livePulseConsent ? 'Canlı Nabzımı Gizle' : 'Canlı Nabzımı Perdede Göster';
    }

    window.PulseAnalysis.render(pulseAnalysis, { getDiscipline: Profile.opts.getDiscipline, escapeHtml });

    $('watch-pulse').classList.toggle('hidden', !latestPulse);
    if (!latestPulse) return;
    const kinds = { training: 'antrenmandaki', competition: 'müsabakadaki', duel: 'düellodaki', match: 'eleme maçındaki' };
    $('watch-pulse-title').textContent = `Son ${kinds[latestPulse.kind]} nabzım`;
    $('watch-pulse-rows').innerHTML = latestPulse.rows
      .map((end) => {
        const measured = end.shots.filter((bpm) => bpm !== null);
        const avg = Math.round(measured.reduce((sum, bpm) => sum + bpm, 0) / measured.length);
        return `
        <tr>
          <td class="mono">${end.label}</td>
          <td class="mono" style="font-weight:800; color:var(--gold-300);">${end.endTotal}</td>
          <td class="mono">${end.shots.map((bpm) => bpm ?? '–').join(' · ')}</td>
          <td class="mono">${avg}</td>
        </tr>`;
      })
      .join('');
  }

  function bindWatchButton(id, action) {
    $(id).addEventListener('click', async () => {
      $(id).disabled = true;
      try {
        await action();
        await refresh();
        renderDetails();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        $(id).disabled = false;
      }
    });
  }

  // ---- Formlar -------------------------------------------------------------
  function bindForm(formId, errorId, action) {
    const form = $(formId);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type="submit"]');
      const label = btn.textContent;
      showError(errorId, '');
      btn.disabled = true;
      try {
        await action(form, () => {
          btn.textContent = 'Sunucu uyanıyor, bekle...';
        });
      } catch (err) {
        if (err.data?.codeRequired) $('reg-code-box').classList.remove('hidden');
        showError(errorId, err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  }

  /** Şifresini unutan sporcuyu antrenörüne bildirir. */
  async function askReset(btn, username, errorId) {
    showError(errorId, '');
    if (window.Club.isSolo) {
      if (Profile.token) return showError(errorId, 'Kurtarma kodun varsa profilinden çıkıp "Şifremi unuttum" ile yeni şifre belirle. Kodun yoksa önce aşağıdan yeni kod al.');
      openModal('recover');
      $('rec-username').value = username;
      return null;
    }
    if (!username.trim()) {
      showError(errorId, 'Önce kullanıcı adını yaz, sonra "Şifremi unuttum" düğmesine bas.');
      return $('login-username').focus();
    }
    if (!window.confirm('Şifreni sıfırlaması için antrenörüne haber verilsin mi?')) return null;
    btn.disabled = true;
    try {
      await apiWhenReady('POST', '/api/profile/forgot', { username }, () => toast('Sunucu uyanıyor, bekle...'));
      toast('Antrenörüne haber verildi. Sana vereceği geçici şifreyle gir, sonra Profilim bölümünden değiştir.', 'success');
    } catch (err) {
      showError(errorId, err.message);
    } finally {
      btn.disabled = false;
    }
    return null;
  }

  function signedIn(data, message) {
    apply(data);
    toast(message, 'success');
    $('profile-login-form').reset();
    $('profile-register-form').reset();
    $('profile-recover-form').reset();
    if (data.recoveryCode) renderModal(); // kod kaydedilmeden pencere kapanmasın
    else closeModal();
    Profile.opts.onSignedIn();
  }

  function init(opts) {
    Profile.opts = opts;
    Profile.token = opts.store.get(opts.tokenKey) || '';

    $('open-login-btn').addEventListener('click', () => openModal('login'));
    $('open-register-btn').addEventListener('click', () => openModal('register'));
    $('open-profile-btn').addEventListener('click', () => openModal());
    $('menu-photo').addEventListener('click', () => openModal());
    $('nav-profile-btn').addEventListener('click', () => openModal());
    $('profile-tab-login').addEventListener('click', () => openModal('login'));
    $('profile-tab-register').addEventListener('click', () => openModal('register'));
    $('close-profile-modal').addEventListener('click', closeModal);
    $('profile-modal').addEventListener('click', (e) => {
      if (e.target === $('profile-modal')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('profile-modal').classList.contains('hidden')) closeModal();
    });

    $('login-forgot').addEventListener('click', (e) => askReset(e.currentTarget, $('login-username').value, 'login-error'));
    $('edit-forgot').addEventListener('click', (e) => askReset(e.currentTarget, Profile.data.profile.username, 'edit-error'));

    bindForm('profile-login-form', 'login-error', async (form, onWait) => {
      const body = { username: $('login-username').value, password: $('login-password').value };
      const data = await apiWhenReady('POST', '/api/profile/login', body, onWait);
      signedIn(data, `Hoş geldin ${data.profile.name}!`);
    });

    bindForm('profile-recover-form', 'rec-error', async (form, onWait) => {
      const body = { username: $('rec-username').value, code: $('rec-code').value, newPassword: $('rec-password').value };
      signedIn(await apiWhenReady('POST', '/api/profile/recover', body, onWait), 'Şifren yenilendi. Yeni kurtarma kodunu kaydet.');
    });
    $('rec-back').addEventListener('click', () => openModal('login'));
    for (const id of ['club-wait', 'join-club', 'recovery-box']) $(id).addEventListener('click', onClubAction);
    $('join-club').addEventListener('submit', onJoinClub);
    $('recovery-new-btn').addEventListener('click', async () => {
      try {
        await CLUB_ACTIONS.code();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    bindForm('profile-register-form', 'reg-error', async (form, onWait) => {
      if ($('reg-password').value !== $('reg-password2').value) throw new Error('Şifreler birbiriyle aynı değil.');
      const body = {
        name: $('reg-name').value,
        department: $('reg-department').value,
        branch: $('reg-branch').value,
        rankTitle: $('reg-rank').value,
        username: $('reg-username').value,
        password: $('reg-password').value,
        joinCode: $('reg-code').value || opts.getJoinCode(),
      };
      const data = await apiWhenReady('POST', '/api/profile/register', body, onWait);
      signedIn(
        data,
        data.existing
          ? 'Bu profil zaten kayıtlıydı, giriş yaptın.'
          : 'Profilin oluşturuldu. Atışların artık profiline kaydedilecek.'
      );
    });

    bindForm('profile-edit-form', 'edit-error', async () => {
      const newPassword = $('edit-new-password').value;
      apply(
        await api('PUT', '/api/profile/me', {
          name: $('edit-name').value,
          department: $('edit-department').value,
          branch: $('edit-branch').value,
          rankTitle: $('edit-rank').value,
          currentPassword: $('edit-current-password').value,
          newPassword,
        })
      );
      $('edit-current-password').value = '';
      $('edit-new-password').value = '';
      $('profile-settings').open = false;
      renderDetails();
      toast(newPassword ? 'Profil ve şifre güncellendi.' : 'Profil güncellendi.', 'success');
      Profile.opts.onUpdated();
    });

    $('delete-forgot').addEventListener('click', (e) => askReset(e.currentTarget, Profile.data.profile.username, 'delete-error'));
    bindForm('profile-delete-form', 'delete-error', async (form) => {
      form.querySelector('button[type="submit"]').textContent = 'Siliniyor, bekle...'; // yedek de yazılana kadar sürer
      Profile.deleting = true;
      try {
        await api('POST', '/api/profile/delete', { password: $('delete-password').value });
      } finally {
        Profile.deleting = false;
      }
      form.reset();
      $('profile-delete').open = false;
      clear();
      closeModal();
      Profile.opts.onDeleted();
      toast('Hesabın silindi.', 'success');
    });

    bindForm('watch-link-form', 'watch-error', async (form) => {
      const { watch } = await api('POST', '/api/profile/watch', {
        code: $('watch-code').value,
        pulseConsent: $('watch-consent').checked,
      });
      Profile.data.watch = watch;
      form.reset();
      renderWatch();
      toast('Saatin bağlandı.', 'success');
    });
    bindWatchButton('watch-consent-btn', async () => {
      const allow = !Profile.data.watch.pulseConsent;
      if (!allow && !window.confirm('Nabız kaydı kapansın ve kayıtlı bütün nabız verilerin silinsin mi?')) return;
      if (allow && !window.confirm('Atış sırasındaki nabzının profiline kaydedilmesine açık rıza veriyor musun? İznini istediğin an geri alabilirsin.')) return;
      await api('PUT', '/api/profile/watch', { pulseConsent: allow });
    });
    bindWatchButton('watch-live-btn', async () => {
      const allow = !Profile.data.watch.livePulseConsent;
      if (allow && !window.confirm('Düello ve eleme maçlarında canlı nabzının Final Gecesi perdesinde, salondaki herkese gösterilmesine açık rıza veriyor musun? Nabız sağlık verisidir. Bu gösterim kaydedilmez, iznini istediğin an geri alabilirsin.')) return;
      await api('PUT', '/api/profile/watch', { livePulseConsent: allow });
    });
    bindWatchButton('watch-unlink-btn', () => api('DELETE', '/api/profile/watch'));
    bindWatchButton('watch-pulse-delete-btn', async () => {
      if (!window.confirm('Kayıtlı bütün nabız verilerin kalıcı olarak silinsin mi?')) return;
      await api('DELETE', '/api/profile/pulse');
      toast('Nabız kayıtların silindi.');
    });

    window.ProfilePhoto.init({
      showToast: opts.showToast,
      async save(method, path, body) {
        const { photo, photoStatus } = await api(method, `/api/profile/${path}`, body);
        Profile.data.profile.photo = photo;
        Profile.data.photoStatus = photoStatus;
        renderOwnPhoto();
        renderDetails();
        return { photoStatus };
      },
    });

    $('profile-edit-btn').addEventListener('click', () => {
      $('profile-settings').open = true;
      $('profile-settings').scrollIntoView({ block: 'start' });
      $('edit-name').focus({ preventScroll: true });
    });

    $('profile-logout-btn').addEventListener('click', () => {
      clear();
      closeModal();
      toast('Profilden çıkış yapıldı.');
      Profile.opts.onSignedOut();
    });

    renderEntryBox();
    refresh();
  }

  window.ArcheryProfile = {
    init,
    refresh,
    /** Onay sıralamayı da tazeler; ana ekranda veya profil penceresinde bekleyen sporcu sonucu hemen görür. */
    refreshWaitingPhoto() {
      const watching = !$('profile-modal').classList.contains('hidden') || $('menu-photo').offsetParent;
      if (Profile.data?.photoStatus?.pending && watching) refresh();
    },
    getToken: () => Profile.token,
    getProfile: () => Profile.data?.profile || null,
    getSessions: () => Profile.data?.stats?.sessions || [],
    /** Kod verilirse yoklamaya girer, verilmezse bugünkü durumu getirir. */
    async attendance(code, onWait = () => {}) {
      const { attendance } = await apiWhenReady(code ? 'POST' : 'GET', '/api/profile/attendance', code ? { code } : undefined, onWait);
      return attendance;
    },
    getBows: () => Profile.data?.bows || {},
    getMoment: (query) => api('GET', `/api/profile/moment?${new URLSearchParams(query)}`),
    getSeason: (id) => api('GET', `/api/profile/season?id=${encodeURIComponent(id)}`),
    async saveBow(type, body) {
      const { bows } = await api('PUT', `/api/profile/bows/${type}`, body);
      Profile.data.bows = bows;
    },
    getTraining: () => Profile.data?.training || { diary: {} },
    /** Plan, yük günlüğü ve müsabaka değişiklikleri; hepsi güncel antrenman bilgisini döndürür. */
    async saveTraining(method, path, body) {
      const { training } = await api(method, `/api/profile/${path}`, body);
      Profile.data.training = training;
    },
    open: openModal,
    close: closeModal,
    /** Sunucu oturumu geçersiz saydığında çağrılır. */
    invalidate() {
      clear();
      openModal('login');
    },
  };
})();
