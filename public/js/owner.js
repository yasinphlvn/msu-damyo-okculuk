/* Site sahibinin sayfası (/kulupler): kulüp açma, kapatma, PIN yenileme ve davet */
(function () {
  'use strict';

  const TOKEN_KEY = 'okzar_owner_token';
  const RETRY_MS = 3000;
  const $ = (id) => document.getElementById(id);
  const { escapeHtml } = window.UI;
  const S = { token: sessionStorage.getItem(TOKEN_KEY) || '', clubs: [], inviteOf: '' };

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
  }

  function setToken(token) {
    S.token = token;
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  const newPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const base = (club) => (club.isFirst ? '' : `/k/${club.code}`);

  function render() {
    $('owner-list').innerHTML = S.clubs
      .map((c) => {
        const name = escapeHtml(c.name || c.code);
        const facts = c.ready ? `${c.profiles} profil, ${c.athletes} açık kart, ${c.online} çevrimiçi` : 'Kayıtlar yükleniyor';
        const backup = c.lastDriveSyncStatus && c.lastDriveSyncStatus !== 'Başarılı' ? `<p>Drive yedeği alınamadı. ${escapeHtml(c.lastDriveSyncStatus)}</p>` : '';
        return `
        <li data-code="${c.code}">
          <div class="owner-head">
            ${c.logo ? `<img class="club-logo" src="${base(c)}${escapeHtml(c.logo)}" alt="">` : ''}
            <div><strong>${name}</strong><small>Kod: ${c.code}. ${facts}</small></div>
            <span class="owner-state ${c.closed ? 'closed' : ''}">${c.closed ? 'Kapalı' : 'Açık'}</span>
          </div>
          ${backup}
          <div class="owner-actions">
            <a class="btn-secondary" href="/admin?k=${c.code}" style="text-decoration:none;">Yönetici Paneli</a>
            ${c.closed ? '' : '<button type="button" class="btn-secondary" data-act="invite">Karekod ve Bağlantı</button>'}
            ${c.isFirst ? '' : `<button type="button" class="btn-secondary" data-act="pin">PIN'i Yenile</button>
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
      S.clubs = (await api('GET', '/api/owner/clubs')).clubs;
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
      if (!window.confirm(`${club.name} için yeni PIN: ${pin}\nEski PIN çalışmayacak. Bu PIN'i not alıp kulüp yöneticisine ilet.`)) return null;
      return change(club.code, { pin }, `${club.name} yönetici PIN'i ${pin} oldu.`);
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
    showToast(`${club.name} açıldı. Yönetici PIN'i: ${values.pin}`);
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
  $('owner-logout').addEventListener('click', () => {
    setToken('');
    show('owner-login');
  });
  load();
})();
