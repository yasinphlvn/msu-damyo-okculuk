/* Panelde antrenör hesapları: kendi hesabını açma, şifre, hesapları yönetme ve işlem geçmişi */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = { opts: null, data: null };

  const whenOf = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  /** Kim yaptı: yönetici, adıyla antrenör ya da kimliği bilinmeyen ortak giriş */
  function whoHtml(entry) {
    if (entry.by === 'owner') return '<b>Yönetici</b>';
    return entry.name ? `<b translate="no">${window.UI.escapeHtml(entry.name)}</b>` : '<b>Ortak şifreyle giren</b>';
  }

  /** @param {{ at: string, by: string, name?: string, action: string, subject: string }[]} activity */
  function activityHtml(activity) {
    const { escapeHtml } = window.UI;
    if (!activity.length) return '<p>Henüz işlem yok.</p>';
    return `<ul>${activity
      .map((e) => `<li><small>${whenOf(e.at)}</small> ${whoHtml(e)} <span>${escapeHtml(e.action)}</span>${e.subject ? ` <span translate="no">(${escapeHtml(e.subject)})</span>` : ''}</li>`)
      .join('')}</ul>`;
  }

  async function call(path, method = 'GET', body = undefined) {
    const data = await (
      await S.opts.adminFetch(path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    ).json();
    if (!data.ok) throw new Error(data.error || 'İşlem tamamlanamadı.');
    return data;
  }

  function renderNotice({ me }) {
    const text = me.isShared
      ? 'Ortak kulüp şifresiyle girdin, yaptığın işlemlerde adın görünmez.'
      : me.mustChange
        ? 'Geçici şifreyle girdin. Kendi şifreni belirle.'
        : '';
    $('coach-notice').classList.toggle('hidden', !text);
    $('coach-notice').querySelector('span').textContent = text;
    $('coach-notice').querySelector('button').textContent = me.isShared ? 'Kendi Hesabımı Aç' : 'Şifremi Değiştir';
    $('panel-coach').textContent = me.name || '';
  }

  function coachHtml(coach) {
    const { escapeHtml } = window.UI;
    const { me, canManage } = S.data;
    const isMe = coach.id === me.id;
    const state = coach.closed ? 'Kapatıldı' : coach.isLead ? 'Baş antrenör' : 'Antrenör';
    const login = coach.lastLoginAt ? `Son giriş: ${whenOf(coach.lastLoginAt)}` : 'Henüz girmedi';
    const actions = !canManage || isMe
      ? ''
      : coach.closed
        ? '<button type="button" class="btn-secondary" data-coach-act="open">Yeniden Aç</button>'
        : `<button type="button" class="${coach.resetAsked ? 'btn-primary' : 'btn-secondary'}" data-coach-act="reset">Şifresini Yenile</button>
           ${coach.resetAsked ? '<button type="button" class="btn-secondary" data-coach-act="dismiss">İsteği Yok Say</button>' : ''}
           <button type="button" class="btn-secondary" data-coach-act="${coach.isLead ? 'unlead' : 'lead'}">${coach.isLead ? 'Baş Antrenörlüğü Al' : 'Baş Antrenör Yap'}</button>
           <button type="button" class="btn-secondary" data-coach-act="close">Hesabı Kapat</button>`;
    return `
      <li data-coach="${escapeHtml(coach.id)}">
        <div class="owner-head">
          <div>
            <strong translate="no">${escapeHtml(coach.name)}</strong>
            ${coach.username ? `<small><span translate="no">${escapeHtml(coach.username)}</span>. <span>${login}</span></small>` : ''}
          </div>
          <span class="owner-state ${coach.closed ? 'closed' : ''}">${isMe ? 'Sen' : state}</span>
        </div>
        ${coach.resetAsked ? '<div class="profile-flag">Şifresini unuttu</div>' : ''}
        ${actions ? `<div class="owner-actions">${actions}</div>` : ''}
      </li>`;
  }

  function render() {
    const { me, canManage, sharedLogin, coaches, activity } = S.data;
    renderNotice(S.data);
    $('coach-self').classList.toggle('hidden', !me.isShared);
    $('coach-password').classList.toggle('hidden', !me.id);
    $('coach-add').classList.toggle('hidden', !canManage);
    $('coach-shared').classList.toggle('hidden', !canManage);
    $('coach-activity-box').classList.toggle('hidden', !canManage);
    $('setting-new-pin-box').classList.toggle('hidden', !canManage && !me.isShared);
    $('coach-list').innerHTML = coaches.map(coachHtml).join('') || '<li>Henüz kendi hesabı olan antrenör yok.</li>';
    $('coach-shared-state').textContent = sharedLogin
      ? 'Açık. Kulüp şifresini bilen herkes girebilir ve yaptığı işlemde adı görünmez. Bütün antrenörler kendi hesabını açınca kapat.'
      : 'Kapalı. Antrenörler yalnızca kendi kullanıcı adı ve şifresiyle girer.';
    $('coach-shared-btn').textContent = sharedLogin ? 'Ortak Girişi Kapat' : 'Ortak Girişi Aç';
    if (canManage) $('coach-activity').innerHTML = activityHtml(activity);
  }

  async function load() {
    try {
      S.data = await call('/api/admin/coaches');
      render();
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  }

  const showPassword = (name, { username, temporaryPassword }) =>
    window.alert(`${name} için giriş bilgileri\n\nKullanıcı adı: ${username}\nGeçici şifre: ${temporaryPassword}\n\nBu şifre bir daha gösterilmez. Antrenör girince kendi şifresini belirlesin.`);

  const ACTIONS = {
    async reset(coach) {
      if (!window.confirm(`${coach.name} için yeni geçici şifre oluşturulsun mu? Eski şifre ve açık girişler geçersiz olur.`)) return;
      showPassword(coach.name, await call(`/api/admin/coaches/${coach.id}/reset-password`, 'POST'));
    },
    dismiss: (coach) => call(`/api/admin/coaches/${coach.id}/reset-request`, 'DELETE'),
    async lead(coach) {
      if (!window.confirm(`${coach.name} baş antrenör olsun mu? Hesap açıp kapatabilir, şifre yenileyebilir ve işlem geçmişini görür.`)) return;
      await call(`/api/admin/coaches/${coach.id}`, 'PUT', { isLead: true });
    },
    unlead: (coach) => call(`/api/admin/coaches/${coach.id}`, 'PUT', { isLead: false }),
    async close(coach) {
      if (!window.confirm(`${coach.name} hesabı kapatılsın mı? Açık girişleri hemen kapanır, yaptığı işlemler geçmişte kalır.`)) return;
      await call(`/api/admin/coaches/${coach.id}`, 'PUT', { closed: true });
      if (S.data.sharedLogin) S.opts.showToast('Hesap kapandı. Ortak kulüp şifresini de biliyorsa o şifreyi değiştir.', 'info');
    },
    open: (coach) => call(`/api/admin/coaches/${coach.id}`, 'PUT', { closed: false }),
  };

  function onSubmit(id, handler) {
    $(id).addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await handler(Object.fromEntries(new FormData(form)));
        form.reset();
        await load();
      } catch (err) {
        S.opts.showToast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  async function onAction(e) {
    const button = e.target.closest('[data-coach-act]');
    if (!button) return;
    const coach = S.data.coaches.find((c) => c.id === button.closest('li').dataset.coach);
    button.disabled = true;
    try {
      await ACTIONS[button.dataset.coachAct](coach);
      await load();
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function toggleShared() {
    const open = !S.data.sharedLogin;
    if (!open && !window.confirm('Ortak kulüp şifresiyle giriş kapatılsın mı? Kendi hesabı olmayan antrenör, sen ona hesap açana kadar giremez.')) return;
    try {
      await call('/api/admin/shared-login', 'PUT', { open });
      await load();
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  }

  /** @param {{ adminFetch: Function, showToast: Function, setToken: (token: string) => void, openTab: () => void }} opts */
  function init(opts) {
    S.opts = opts;
    $('coach-notice').querySelector('button').addEventListener('click', opts.openTab);
    $('coach-list').addEventListener('click', onAction);
    $('coach-shared-btn').addEventListener('click', toggleShared);
    onSubmit('coach-self', async (values) => {
      const { token, isLead } = await call('/api/admin/coaches/me', 'POST', values);
      opts.setToken(token);
      opts.showToast(isLead ? 'Hesabın açıldı. Kulübün baş antrenörü sensin, diğer antrenörlere buradan hesap açabilirsin.' : 'Hesabın açıldı. Bundan sonra kullanıcı adın ve şifrenle gir.', 'success');
    });
    onSubmit('coach-password', async (values) => {
      opts.setToken((await call('/api/admin/coaches/me', 'PUT', values)).token);
      opts.showToast('Şifren değişti.', 'success');
    });
    onSubmit('coach-add', async (values) => showPassword(values.name, await call('/api/admin/coaches', 'POST', values)));
  }

  function setCount(count) {
    $('coach-count').textContent = count;
    $('coach-count').classList.toggle('hidden', !count);
  }

  window.AdminCoaches = { init, load, setCount };
  window.CoachActivity = { html: activityHtml };
})();
