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
  };

  const escapeHtml = (s) => Profile.opts.escapeHtml(s);
  const toast = (msg, type) => Profile.opts.showToast(msg, type);

  async function api(method, path, body) {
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

  function apply(data) {
    if (data.token) {
      Profile.token = data.token;
      Profile.opts.store.set(Profile.opts.tokenKey, data.token);
    }
    Profile.data = {
      profile: data.profile,
      stats: data.stats,
      progress: data.progress,
      watch: data.watch,
      pulseAnalysis: data.pulseAnalysis,
    };
    renderEntryBox();
  }

  function clear() {
    Profile.token = '';
    Profile.data = null;
    Profile.opts.store.remove(Profile.opts.tokenKey);
    renderEntryBox();
  }

  /** Profil bilgisini tazeler; sunucu yedeği henüz yüklemediyse girişi düşürmez. */
  async function refresh() {
    if (!Profile.token) return false;
    try {
      apply(await api('GET', '/api/profile/me'));
      return true;
    } catch (err) {
      if (err.status === 401) clear();
      return false;
    }
  }

  // ---- Giriş ekranındaki kutu ---------------------------------------------
  function renderEntryBox() {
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
      $('profile-user-sub').textContent = p
        ? [p.rankTitle, `@${p.username}`, t && t.arrows ? `${t.arrows} ok, ort. ${t.averagePerArrow.toFixed(2)}` : '']
            .filter(Boolean)
            .join(' • ')
        : '';
    }
  }

  // ---- Pencere -------------------------------------------------------------
  function openModal(view) {
    if (view) Profile.view = view;
    if ($('profile-modal').classList.contains('hidden')) Profile.returnFocus = document.activeElement;
    $('profile-modal').classList.remove('hidden');
    renderModal();
    if (Profile.token) {
      refresh().then(() => {
        if (!$('profile-modal').classList.contains('hidden')) renderModal();
      });
    } else {
      $(Profile.view === 'register' ? 'reg-name' : 'login-username').focus();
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
      $('profile-tab-login').classList.toggle('active', !isReg);
      $('profile-tab-register').classList.toggle('active', isReg);
      $('profile-tab-login').setAttribute('aria-selected', String(!isReg));
      $('profile-tab-register').setAttribute('aria-selected', String(isReg));
      $('profile-login-form').classList.toggle('hidden', isReg);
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
    $('profile-detail-sub').textContent = [profile.rankTitle, `@${profile.username}`, `Kayıt: ${fmt(profile.createdAt)}`]
      .filter(Boolean)
      .join(' • ');

    const pct = (...keys) => `%${Math.round((keys.reduce((acc, k) => acc + (stats.hits[k] || 0), 0) / Math.max(1, totals.arrows)) * 100)}`;
    $('profile-player-card').innerHTML = window.UI.playerCardHtml({
      name: profile.name,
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
      $('edit-rank').value = profile.rankTitle;
    }
  }

  // ---- Akıllı saat ----------------------------------------------------------
  function renderWatch() {
    const { watch, stats, pulseAnalysis } = Profile.data;
    $('watch-link-form').classList.toggle('hidden', Boolean(watch));
    $('watch-linked').classList.toggle('hidden', !watch);
    if (watch) {
      $('watch-status').textContent = watch.pulseConsent
        ? 'Saatin bağlı. Antrenmanda puanın ve nabzın kaydediliyor.'
        : 'Saatin bağlı. Yalnızca puanın kaydediliyor, nabız kaydı kapalı.';
      $('watch-consent-btn').textContent = watch.pulseConsent ? 'Nabız Kaydını Kapat' : 'Nabız Kaydına İzin Ver';
    }

    window.PulseAnalysis.render(pulseAnalysis, { getDiscipline: Profile.opts.getDiscipline, escapeHtml });

    const session = stats.sessions.find((s) => s.pulse);
    $('watch-pulse').classList.toggle('hidden', !session);
    if (!session) return;
    $('watch-pulse-rows').innerHTML = Object.values(session.pulse)
      .sort((a, b) => a.endNumber - b.endNumber)
      .map((end) => {
        const measured = end.shots.filter((bpm) => bpm !== null);
        const avg = Math.round(measured.reduce((sum, bpm) => sum + bpm, 0) / measured.length);
        return `
        <tr>
          <td class="mono">${end.endNumber}</td>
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
      showError(errorId, '');
      btn.disabled = true;
      try {
        await action(form);
      } catch (err) {
        if (err.data?.codeRequired) $('reg-code-box').classList.remove('hidden');
        showError(errorId, err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function signedIn(data, message) {
    apply(data);
    toast(message, 'success');
    $('profile-login-form').reset();
    $('profile-register-form').reset();
    closeModal();
    Profile.opts.onSignedIn();
  }

  function init(opts) {
    Profile.opts = opts;
    Profile.token = opts.store.get(opts.tokenKey) || '';

    $('open-login-btn').addEventListener('click', () => openModal('login'));
    $('open-register-btn').addEventListener('click', () => openModal('register'));
    $('open-profile-btn').addEventListener('click', () => openModal());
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

    bindForm('profile-login-form', 'login-error', async () => {
      const data = await api('POST', '/api/profile/login', {
        username: $('login-username').value,
        password: $('login-password').value,
      });
      signedIn(data, `Hoş geldin ${data.profile.name}!`);
    });

    bindForm('profile-register-form', 'reg-error', async () => {
      if ($('reg-password').value !== $('reg-password2').value) throw new Error('Şifreler birbiriyle aynı değil.');
      const data = await api('POST', '/api/profile/register', {
        name: $('reg-name').value,
        rankTitle: $('reg-rank').value,
        username: $('reg-username').value,
        password: $('reg-password').value,
        joinCode: $('reg-code').value || opts.getJoinCode(),
      });
      signedIn(data, 'Profilin oluşturuldu. Atışların artık profiline kaydedilecek.');
    });

    bindForm('profile-edit-form', 'edit-error', async () => {
      const newPassword = $('edit-new-password').value;
      apply(
        await api('PUT', '/api/profile/me', {
          name: $('edit-name').value,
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
      if (allow && !window.confirm('Atış sırasındaki nabzının profiline kaydedilmesine açık rıza veriyor musun? İznini istediğin an geri alabilirsin.')) return;
      await api('PUT', '/api/profile/watch', { pulseConsent: allow });
    });
    bindWatchButton('watch-unlink-btn', () => api('DELETE', '/api/profile/watch'));
    bindWatchButton('watch-pulse-delete-btn', async () => {
      if (!window.confirm('Kayıtlı bütün nabız verilerin kalıcı olarak silinsin mi?')) return;
      await api('DELETE', '/api/profile/pulse');
      toast('Nabız kayıtların silindi.');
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
    getToken: () => Profile.token,
    getProfile: () => Profile.data?.profile || null,
    /** Sunucu oturumu geçersiz saydığında çağrılır. */
    invalidate() {
      clear();
      openModal('login');
    },
  };
})();
