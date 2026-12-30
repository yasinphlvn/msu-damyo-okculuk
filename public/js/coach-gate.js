/* Antrenör girişi (kulüp kodu ve şifresi) ile yeni kulüp başvurusu */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const wantsApply = () => new URLSearchParams(window.location.search).has('basvuru');
  let isBound = false;

  function show(view) {
    for (const name of ['login', 'apply']) $(`gate-${name}`).classList.toggle('hidden', name !== view);
    for (const btn of document.querySelectorAll('[data-gate]')) btn.classList.toggle('active', btn.dataset.gate === view);
  }

  function say(form, text, isError = false) {
    const note = form.querySelector('.gate-note');
    note.textContent = text;
    note.classList.toggle('hidden', !text);
    note.classList.toggle('bad', isError);
  }

  async function post(path, body) {
    const resp = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {
      throw new Error('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
    });
    const data = await resp.json().catch(() => ({}));
    if (!data.ok) throw new Error(data.error || 'İşlem tamamlanamadı.');
    return data;
  }

  function onSubmit(form, handler) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      say(form, '');
      try {
        await handler(Object.fromEntries(new FormData(form)));
      } catch (err) {
        say(form, err.message, true);
      } finally {
        button.disabled = false;
      }
    });
  }

  async function signIn(values) {
    const { code, token } = await post('/api/coach/login', values);
    localStorage.setItem(window.Club.keyOf(code, 'msu_damyo_admin_token'), token);
    window.location.href = `/antrenor?k=${encodeURIComponent(code)}`;
  }

  async function apply(values) {
    const { code } = await post('/api/coach/apply', values);
    $('gate-apply').reset();
    show('login');
    $('gate-login').elements.code.value = code;
    say($('gate-login'), 'Başvurun yöneticiye ulaştı. Onaylanınca bu kod ve şifrenle buradan girersin.');
  }

  async function forgot() {
    const form = $('gate-login');
    const code = form.elements.code.value.trim().toUpperCase();
    if (!code) {
      say(form, 'Önce kulüp kodunu yaz, sonra "Şifremi unuttum" düğmesine bas.', true);
      return form.elements.code.focus();
    }
    if (!window.confirm(`${code} kulübünün şifresini yenilemesi için yöneticiye haber verilsin mi?`)) return null;
    const button = form.querySelector('[data-forgot]');
    button.disabled = true;
    try {
      await post('/api/coach/forgot', { code });
      say(form, 'Yöneticiye haber verildi. Yeni şifreni sana o iletecek.');
    } catch (err) {
      say(form, err.message, true);
    } finally {
      button.disabled = false;
    }
    return null;
  }

  function open() {
    if (!isBound) {
      isBound = true;
      document.querySelectorAll('[data-gate]').forEach((btn) => btn.addEventListener('click', () => show(btn.dataset.gate)));
      onSubmit($('gate-login'), signIn);
      $('gate-login').querySelector('[data-forgot]').addEventListener('click', forgot);
      onSubmit($('gate-apply'), apply);
    }
    $('gate-login').elements.code.value = window.Club.code;
    show(wantsApply() ? 'apply' : 'login');
  }

  window.CoachGate = { open, wantsApply };
})();
