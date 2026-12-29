/* Yöneticinin sayfası (/yonetici): başvurular, bütün kulüpler ve bütün sporcular */
(function () {
  'use strict';

  const TOKEN_KEY = 'okzar_owner_token';
  const RETRY_MS = 3000;
  const $ = (id) => document.getElementById(id);
  const { escapeHtml } = window.UI;
  const S = { token: localStorage.getItem(TOKEN_KEY) || '', clubs: [], applications: [], athletes: [], inviteOf: '' };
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
    for (const section of ['owner-loading', 'owner-setup', 'owner-login', 'owner-panel']) $(section).classList.toggle('hidden', section !== id);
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
      ['Kulüp', S.clubs.length],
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

  function renderAthletes() {
    const query = $('owner-search').value.trim().toLocaleLowerCase('tr-TR');
    const code = $('owner-club').value;
    const nameOf = Object.fromEntries(S.clubs.map((c) => [c.code, c.name || c.code]));
    const rows = S.athletes
      .filter((a) => (!code || a.code === code) && a.name.toLocaleLowerCase('tr-TR').includes(query))
      .sort((a, b) => (b.lastShotAt || '').localeCompare(a.lastShotAt || '') || a.name.localeCompare(b.name, 'tr'));
    $('owner-athletes').innerHTML =
      rows
        .map(
          (a) => `<tr>
            <td><strong>${escapeHtml(a.name)}</strong>${a.pending ? '<div class="profile-flag">Antrenör onayı bekliyor</div>' : ''}</td>
            <td>${escapeHtml(nameOf[a.code])}</td><td class="mono">${a.sessions}</td><td class="mono">${number(a.arrows)}</td>
            <td class="mono">${a.average.toFixed(2)}</td><td>${dateOf(a.lastShotAt)}</td>
          </tr>`
        )
        .join('') || '<tr><td colspan="6" class="empty-state">Sporcu bulunamadı.</td></tr>';
  }

  function renderClubFilter() {
    const chosen = $('owner-club').value;
    $('owner-club').innerHTML = `<option value="">Bütün kulüpler</option>${S.clubs.map((c) => `<option value="${c.code}">${escapeHtml(c.name || c.code)}</option>`).join('')}`;
    $('owner-club').value = chosen;
  }

  function render() {
    renderTotals();
    renderApplications();
    renderClubFilter();
    renderAthletes();
    $('owner-list').innerHTML = S.clubs
      .map((c) => {
        const name = escapeHtml(c.name || c.code);
        const facts = c.ready ? `${c.profiles} sporcu, ${c.online} çevrimiçi, ${number(c.arrows)} ok` : 'Kayıtlar yükleniyor';
        const backup = c.lastDriveSyncStatus && c.lastDriveSyncStatus !== 'Başarılı' ? `<p>Drive yedeği alınamadı. ${escapeHtml(c.lastDriveSyncStatus)}</p>` : '';
        return `
        <li data-code="${c.code}">
          <div class="owner-head">
            ${c.logo ? `<img class="club-logo" src="${base(c)}${escapeHtml(c.logo)}" alt="">` : ''}
            <div><strong>${name}</strong><small>Kod: ${c.code}. ${facts}</small></div>
            <span class="owner-state ${c.closed ? 'closed' : ''}">${c.closed ? 'Kapalı' : 'Açık'}</span>
          </div>
          ${c.coach ? `<p>Antrenör: <span>${escapeHtml(c.coach.name)}</span>, <span>${escapeHtml(c.coach.contact)}</span></p>` : ''}
          ${c.pending ? `<p>Antrenörün onayını bekleyen: ${c.pending}</p>` : ''}
          ${backup}
          <div class="owner-actions">
            <a class="btn-primary" href="/yonetici/kulup?k=${c.code}" style="text-decoration:none;">Kulübe Gir</a>
            ${c.closed ? '' : '<button type="button" class="btn-secondary" data-act="invite">Karekod ve Bağlantı</button>'}
            ${c.isFirst ? '' : `<button type="button" class="btn-secondary" data-act="pin">Şifreyi Yenile</button>
            <button type="button" class="btn-secondary" data-act="${c.closed ? 'open' : 'close'}">${c.closed ? 'Yeniden Aç' : 'Kapat'}</button>`}
          </div>
          <div class="owner-invite" ${S.inviteOf === c.code ? '' : 'hidden'}></div>
        </li>`;
      })
      .join('');
    if (S.inviteOf) renderInvite(S.clubs.find((c) => c.code === S.inviteOf));
  }

  async function renderInvite(club) {
    const box = document.querySelector(`[data-code="${club.code}"] .owner-invite`);
    try {
      const qr = await (await fetch(`${base(club)}/api/qr`)).json();
      if (!qr.ok) throw new Error(qr.error);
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
      const [{ clubs, applications }, { athletes }] = await Promise.all([api('GET', '/api/owner/clubs'), api('GET', '/api/owner/athletes')]);
      Object.assign(S, { clubs, applications, athletes });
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
      if (!window.confirm(`${club.name} için yeni kulüp şifresi: ${pin}\nEski şifre çalışmayacak. Yeni şifreyi not alıp antrenöre ilet.`)) return null;
      return change(club.code, { pin }, `${club.name} yeni şifresi: ${pin}`);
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
  $('owner-list').addEventListener('click', async (e) => {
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
