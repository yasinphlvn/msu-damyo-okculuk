/* Yöneticinin sayfası (/yonetici): başvurular, bütün kulüpler ve bütün sporcular */
(function () {
  'use strict';

  const TOKEN_KEY = 'okzar_owner_token';
  const RETRY_MS = 3000;
  const NEW_CLUB_MS = 7 * 24 * 60 * 60 * 1000;
  const $ = (id) => document.getElementById(id);
  const { escapeHtml } = window.UI;
  const S = { token: localStorage.getItem(TOKEN_KEY) || '', clubs: [], applications: [], athletes: [], inviteOf: '', activityOf: '' };
  const number = (n) => n.toLocaleString('tr-TR');
  const dateOf = (iso) => (iso ? new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Henüz yok');

  function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.textContent = message;
    $('toast-container').appendChild(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  async function api(method, path, body) {
    const resp = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
      body: body && JSON.stringify(body),
    }).catch(() => {
      throw new Error('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
    });
    const data = await resp.json().catch(() => ({}));
    if (!data.ok) throw Object.assign(new Error(data.error || 'İşlem tamamlanamadı.'), { status: resp.status, notReady: data.notReady });
    return data;
  }

  function show(id) {
    for (const section of ['owner-loading', 'owner-setup', 'owner-login', 'owner-recover', 'owner-panel']) $(section).classList.toggle('hidden', section !== id);
    $('owner-logout').classList.toggle('hidden', id !== 'owner-panel');
  }

  function setToken(token) {
    S.token = token;
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  const newPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const base = (club) => (club.isFirst ? '' : `/k/${club.code}`);

  function renderTotals() {
    const sum = (key) => S.clubs.reduce((total, c) => total + c[key], 0);
    const facts = [
      ['Açık kulüp', S.clubs.filter((c) => !c.closed && !c.isSolo).length],
      ['Kayıtlı sporcu', sum('profiles')],
      ['Şu an çevrimiçi', sum('online')],
      ['Atılan ok', sum('arrows')],
    ];
    $('owner-totals').innerHTML = facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${number(value)}</dd></div>`).join('');
  }

  function renderApplications() {
    $('owner-applications').classList.toggle('hidden', S.applications.length === 0);
    $('owner-applications').querySelector('ul').innerHTML = S.applications
      .map(
        (a) => `
        <li data-code="${a.code}">
          <div class="owner-head"><div><strong>${escapeHtml(a.name)}</strong><small>Kod: ${a.code}</small></div></div>
          <p>Antrenör: <span>${escapeHtml(a.coach.name)}</span><br>İletişim: <span>${escapeHtml(a.coach.contact)}</span><br>Başvuru: <span>${dateOf(a.createdAt)}</span></p>
          <div class="owner-actions">
            <button type="button" class="btn-primary" data-decide="approve">Onayla</button>
            <button type="button" class="btn-secondary" data-decide="reject">Reddet</button>
          </div>
        </li>`
      )
      .join('');
  }

  function renderResets() {
    const asked = S.clubs.filter((c) => c.resetAskedAt);
    const personal = S.clubs.flatMap((c) => c.coachResets.map((name) => ({ ...c, coachName: name })));
    $('owner-resets').classList.toggle('hidden', asked.length + personal.length === 0);
    $('owner-resets').querySelector('ul').innerHTML = asked
      .map(
        (c) => `
        <li data-code="${c.code}">
          <div class="owner-head"><div><strong>${escapeHtml(c.name || c.code)}</strong><small>Kod: ${c.code}</small></div></div>
          ${c.coach ? `<p>Antrenör: <span>${escapeHtml(c.coach.name)}</span>, <span>${escapeHtml(c.coach.contact)}</span></p>` : ''}
          <div class="owner-actions">
            <button type="button" class="btn-primary" data-act="pin">Kulüp Şifresini Yenile</button>
            <button type="button" class="btn-secondary" data-act="dismiss">Yok Say</button>
          </div>
        </li>`
      )
      .concat(personal.map(
        (c) => `
        <li>
          <div class="owner-head"><div><strong translate="no">${escapeHtml(c.coachName)}</strong><small translate="no">${escapeHtml(c.name || c.code)}</small></div></div>
          <div class="owner-actions"><a class="btn-primary" href="/yonetici/kulup?k=${c.code}&antrenorler=1" style="text-decoration:none;">Şifresini Yenile</a></div>
        </li>`
      ))
      .join('');
  }

  function renderAthletes() {
    const query = $('owner-search').value.trim().toLocaleLowerCase('tr-TR');
    const code = $('owner-club').value;
    const nameOf = Object.fromEntries(S.clubs.map((c) => [c.code, c.name || c.code]));
    const rows = S.athletes
      .filter((a) => (!code || a.code === code) && a.name.toLocaleLowerCase('tr-TR').includes(query))
      .sort((a, b) => b.resetAsked - a.resetAsked || (b.lastShotAt || '').localeCompare(a.lastShotAt || '') || a.name.localeCompare(b.name, 'tr'));
    $('owner-athletes').innerHTML =
      rows
        .map(
          (a) => `<tr>
            <td><strong>${escapeHtml(a.name)}</strong>${a.pending ? '<div class="profile-flag">Antrenör onayı bekliyor</div>' : ''}${a.resetAsked ? '<div class="profile-flag">Şifresini unuttu</div>' : ''}</td>
            <td>${escapeHtml(nameOf[a.code])}</td><td class="mono">${a.sessions}</td><td class="mono">${number(a.arrows)}</td>
            <td class="mono">${a.average.toFixed(2)}</td><td>${dateOf(a.lastShotAt)}</td>
            <td><div class="owner-actions"><a class="btn-secondary" href="/yonetici/kulup?k=${a.code}&sporcu=${encodeURIComponent(a.id)}" style="text-decoration:none;">Aç</a><button type="button" class="btn-secondary" data-reset="${escapeHtml(a.id)}">Şifre Sıfırla</button></div></td>
          </tr>`
        )
        .join('') || '<tr><td colspan="7" class="empty-state">Sporcu bulunamadı.</td></tr>';
  }

  function renderClubFilter() {
    const chosen = $('owner-club').value;
    $('owner-club').innerHTML = `<option value="">Bütün kulüpler</option>${S.clubs.map((c) => `<option value="${c.code}">${escapeHtml(c.name || c.code)}</option>`).join('')}`;
    $('owner-club').value = chosen;
  }

  function render() {
    renderTotals();
    renderResets();
    renderApplications();
    renderClubFilter();
    renderAthletes();
    $('owner-list').innerHTML = S.clubs
      .map((c) => {
        if (c.isSolo) {
          return `
        <li data-code="${c.code}">
          <div class="owner-head"><div><strong>Bireysel Okçular</strong><small>${c.ready ? `${c.profiles} sporcu, ${c.online} çevrimiçi, ${number(c.arrows)} ok` : 'Kayıtlar yükleniyor'}</small></div></div>
          <p>Kulübü olmayan okçular. Birbirlerini ve kulüpleri görmezler, hiçbir sıralamaya girmezler.</p>
          ${c.reports ? `<p>İncelenmeyi bekleyen şikâyet: ${c.reports}</p>` : ''}
          <div class="owner-actions"><a class="btn-secondary" href="/yonetici/kulup?k=${c.code}" style="text-decoration:none;">Panelini Aç</a></div>
        </li>`;
        }
        const isNew = c.coach && !c.closed && Date.now() - Date.parse(c.createdAt) < NEW_CLUB_MS;
        const name = escapeHtml(c.name || c.code);
        const facts = c.ready ? `${c.profiles} sporcu, ${c.online} çevrimiçi, ${number(c.arrows)} ok` : 'Kayıtlar yükleniyor';
        const backup = c.lastDriveSyncStatus && c.lastDriveSyncStatus !== 'Başarılı' ? `<p>Drive yedeği alınamadı. ${escapeHtml(c.lastDriveSyncStatus)}</p>` : '';
        const database = { ok: c.isFirst ? '<p>Kalıcı veritabanı bağlı.</p>' : '', error: '<p>Kalıcı veritabanına ulaşılamıyor. Kayıtlar Drive yedeğine yazılıyor, bağlantı gelince aktarılacak.</p>' }[c.database] || '';
        return `
        <li data-code="${c.code}">
          <div class="owner-head">
            ${c.logo ? `<img class="club-logo" src="${base(c)}${escapeHtml(c.logo)}" alt="">` : ''}
            <div><strong>${name}</strong><small>Kod: ${c.code}. ${facts}</small></div>
            <span class="owner-state ${c.closed ? 'closed' : ''}">${c.closed ? 'Kapatıldı' : isNew ? 'Yeni açıldı' : 'Kullanımda'}</span>
          </div>
          ${c.coach ? `<p>Antrenör: <span>${escapeHtml(c.coach.name)}</span>, <span>${escapeHtml(c.coach.contact)}</span></p>` : ''}
          ${c.pending ? `<p>Antrenörün onayını bekleyen: ${c.pending}</p>` : ''}
          ${database}
          ${c.reports ? `<p>İncelenmeyi bekleyen şikâyet: ${c.reports}</p>` : ''}
          <p>${c.coaches ? `Kendi hesabı olan antrenör: ${c.coaches}.` : 'Henüz kendi hesabı olan antrenör yok.'} ${c.sharedLogin ? 'Ortak kulüp şifresiyle giriş açık.' : 'Ortak kulüp şifresiyle giriş kapalı.'}</p>
          ${backup}
          <div class="owner-actions">
            ${c.closed ? '' : `<a class="btn-primary" href="/yonetici/kulup?k=${c.code}" style="text-decoration:none;">Kulübe Gir</a>`}
            ${c.closed ? '' : '<button type="button" class="btn-secondary" data-act="invite">Karekod ve Bağlantı</button>'}
            ${c.closed ? '' : `<a class="btn-secondary" href="/yonetici/kulup?k=${c.code}&antrenorler=1" style="text-decoration:none;">Antrenör Hesapları</a>`}
            <button type="button" class="btn-secondary" data-act="pin">Kulüp Şifresini Yenile</button>
            <button type="button" class="btn-secondary" data-act="signout">Antrenör Oturumlarını Kapat</button>
            <button type="button" class="btn-secondary" data-act="activity">İşlem Geçmişi</button>
            ${c.isFirst ? '' : `<button type="button" class="btn-secondary" data-act="${c.closed ? 'open' : 'close'}">${c.closed ? 'Yeniden Aç' : 'Kapat'}</button>`}
          </div>
          <div class="owner-activity" ${S.activityOf === c.code ? '' : 'hidden'}></div>
          <div class="owner-invite" ${S.inviteOf === c.code ? '' : 'hidden'}></div>
        </li>`;
      })
      .join('');
    if (S.inviteOf) renderInvite(S.clubs.find((c) => c.code === S.inviteOf));
    if (S.activityOf) renderActivity(S.activityOf);
  }

  async function renderActivity(code) {
    const box = $('owner-list').querySelector(`[data-code="${code}"] .owner-activity`);
    try {
      const { activity } = await api('GET', `/api/owner/clubs/${code}/activity`);
      box.innerHTML = window.CoachActivity.html(activity);
    } catch (err) {
      box.textContent = err.message;
    }
  }

  async function renderInvite(club) {
    const box = document.querySelector(`[data-code="${club.code}"] .owner-invite`);
    try {
      const qr = await api('GET', `${base(club)}/api/qr`);
      box.innerHTML = `<img src="${qr.qrDataUrl}" alt="${escapeHtml(club.name || club.code)} karekodu"><p>${escapeHtml(qr.url)}<br><br>Sporcu karekodu okutur ya da OKZAR'ı açıp <strong>${club.code}</strong> kodunu yazar.</p>`;
    } catch {
      box.textContent = 'Karekod alınamadı. Lütfen tekrar deneyin.';
    }
  }

  async function load() {
    try {
      const { hasOwner } = await api('GET', '/api/owner/status');
      if (!hasOwner) return show('owner-setup');
      if (!S.token) return show('owner-login');
      const [{ clubs, applications, contact, controller }, { athletes }] = await Promise.all([api('GET', '/api/owner/clubs'), api('GET', '/api/owner/athletes')]);
      Object.assign(S, { clubs, applications, athletes });
      const form = $('owner-contact').querySelector('form');
      if (!form.contains(document.activeElement)) {
        form.email.value = contact;
        form.controller.value = controller;
      }
      render();
      return show('owner-panel');
    } catch (err) {
      if (err.status === 401) {
        setToken('');
        return show('owner-login');
      }
      $('owner-loading').querySelector('p').textContent = err.message;
      show('owner-loading');
      return setTimeout(load, RETRY_MS);
    }
  }

  function onSubmit(sectionId, handler) {
    const form = $(sectionId).querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await handler(Object.fromEntries(new FormData(form)), form);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  const warnBackup = (backedUp) => {
    if (!backedUp) showToast('Değişiklik yapıldı ama Drive yedeği alınamadı. Birkaç dakika sonra sayfayı yenileyip denetle.', 'error');
  };

  async function change(code, body, message) {
    const { backedUp } = await api('PUT', `/api/owner/clubs/${code}`, body);
    await load();
    showToast(message);
    warnBackup(backedUp);
  }

  const ACTIONS = {
    invite(club) {
      S.inviteOf = S.inviteOf === club.code ? '' : club.code;
      render();
    },
    pin(club) {
      const pin = newPin();
      if (!window.confirm(`${club.name || club.code} için yeni kulüp şifresi: ${pin}\nEski şifre çalışmayacak. Yeni şifreyi not alıp antrenöre ilet.${club.sharedLogin ? '' : '\nOrtak şifreyle giriş yeniden açılacak.'}`)) return null;
      return change(club.code, { pin }, `${club.name || club.code} yeni şifresi: ${pin}`);
    },
    async dismiss(club) {
      const { backedUp } = await api('POST', `/api/owner/clubs/${club.code}/dismiss-reset`);
      await load();
      warnBackup(backedUp);
    },
    async signout(club) {
      if (!window.confirm(`${club.name || club.code} panelindeki bütün antrenör oturumları kapatılsın mı? Şifreyi bilen yeniden girebilir.`)) return;
      await api('POST', `/api/owner/clubs/${club.code}/signout`);
      showToast('Antrenör oturumları kapatıldı.');
    },
    activity(club) {
      S.activityOf = S.activityOf === club.code ? '' : club.code;
      render();
    },
    close(club) {
      if (!window.confirm(`${club.name} kapatılsın mı? Sporcular giremez, kayıtları silinmez.`)) return null;
      return change(club.code, { closed: true }, `${club.name} kapatıldı.`);
    },
    open: (club) => change(club.code, { closed: false }, `${club.name} yeniden açıldı.`),
  };

  onSubmit('owner-setup', async (values) => {
    setToken((await api('POST', '/api/owner/setup', values)).token);
    await load();
  });
  onSubmit('owner-login', async (values, form) => {
    setToken((await api('POST', '/api/owner/login', values)).token);
    form.reset();
    await load();
  });
  onSubmit('owner-new', async (values, form) => {
    const { club, backedUp } = await api('POST', '/api/owner/clubs', values);
    form.reset();
    S.inviteOf = club.code;
    await load();
    showToast(`${club.name} açıldı. Kulüp şifresi: ${values.pin}`);
    warnBackup(backedUp);
  });
  document.querySelector('[data-new-pin]').addEventListener('click', () => {
    $('owner-new-pin').value = newPin();
  });
  const onClubAction = async (e) => {
    const button = e.target.closest('[data-act]');
    if (!button) return;
    const club = S.clubs.find((c) => c.code === button.closest('li').dataset.code);
    button.disabled = true;
    try {
      await ACTIONS[button.dataset.act](club);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
  for (const id of ['owner-list', 'owner-resets']) $(id).addEventListener('click', onClubAction);

  // ---- Şifremi unuttum --------------------------------------------------------
  const recoverForm = $('owner-recover').querySelector('form');
  function showCodeForm(isSent) {
    recoverForm.classList.toggle('hidden', !isSent);
    $('owner-send-code').classList.toggle('hidden', isSent);
  }
  for (const button of document.querySelectorAll('[data-recover]')) {
    button.addEventListener('click', () => {
      recoverForm.reset();
      showCodeForm(false);
      show('owner-recover');
      window.scrollTo(0, 0);
    });
  }
  $('owner-recover-back').addEventListener('click', () => show(S.token ? 'owner-panel' : 'owner-login'));
  $('owner-send-code').addEventListener('click', async () => {
    $('owner-send-code').disabled = true;
    try {
      await api('POST', '/api/owner/forgot');
      showCodeForm(true);
      recoverForm.elements.code.focus();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      $('owner-send-code').disabled = false;
    }
  });
  onSubmit('owner-recover', async (values, form) => {
    setToken((await api('POST', '/api/owner/recover', values)).token);
    form.reset();
    await load();
    showToast('Yönetici şifren değişti.');
  });
  $('owner-applications').addEventListener('click', async (e) => {
    const button = e.target.closest('[data-decide]');
    if (!button) return;
    const item = S.applications.find((a) => a.code === button.closest('li').dataset.code);
    const isApproved = button.dataset.decide === 'approve';
    if (!isApproved && !window.confirm(`${item.name} başvurusu reddedilsin mi?`)) return;
    button.disabled = true;
    try {
      const { backedUp } = await api('POST', `/api/owner/applications/${item.code}/${button.dataset.decide}`);
      await load();
      showToast(isApproved ? `${item.name} açıldı. Antrenörüne haber ver, kendi yazdığı kod ve şifreyle girecek.` : `${item.name} başvurusu reddedildi.`);
      warnBackup(backedUp);
    } catch (err) {
      showToast(err.message, 'error');
      button.disabled = false;
    }
  });
  onSubmit('owner-announce', async ({ title, text, days }, form) => {
    if (!window.confirm('Bu duyuru bütün kulüplerdeki sporculara gönderilsin mi?')) return;
    const { count } = await api('POST', '/api/owner/announcements', { title, text, days: Number(days) });
    form.reset();
    showToast(`Duyuru ${count} kulübe gönderildi.`);
  });
  onSubmit('owner-contact', async ({ email, controller }, form) => {
    const saved = await api('PUT', '/api/owner/contact', { email, controller });
    form.email.value = saved.contact;
    form.controller.value = saved.controller;
    showToast('Bilgiler kaydedildi.');
    warnBackup(saved.backedUp);
  });
  onSubmit('owner-password', async (values, form) => {
    setToken((await api('PUT', '/api/owner/password', values)).token);
    form.reset();
    showToast('Yönetici şifren değişti.');
  });
  $('owner-athletes').addEventListener('click', async (e) => {
    const button = e.target.closest('[data-reset]');
    if (!button) return;
    const athlete = S.athletes.find((a) => a.id === button.dataset.reset);
    if (!window.confirm(`${athlete.name} için yeni geçici şifre oluşturulsun mu? Eski şifre ve açık girişler geçersiz olur.`)) return;
    try {
      const club = S.clubs.find((c) => c.code === athlete.code);
      const { temporaryPassword } = await api('POST', `${base(club)}/api/admin/profiles/${encodeURIComponent(athlete.id)}/reset-password`);
      load();
      window.alert(`${athlete.name} için geçici şifre: ${temporaryPassword}\n\nBu şifre bir daha gösterilmez. Sporcu giriş yaptıktan sonra Profilim bölümünden değiştirebilir.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  $('owner-search').addEventListener('input', renderAthletes);
  $('owner-club').addEventListener('change', renderAthletes);
  $('owner-logout').addEventListener('click', () => {
    setToken('');
    show('owner-login');
  });
  // Başvurular sayfa açıkken de görünsün
  setInterval(() => {
    if (!document.hidden && !$('owner-panel').classList.contains('hidden')) load();
  }, 60000);
  load();
})();
