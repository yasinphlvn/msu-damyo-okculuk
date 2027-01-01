/* Antrenör girişi (kulüp kodu ile kendi hesabı veya ortak kulüp şifresi) ile yeni kulüp başvurusu */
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
    const { code, opened } = await post('/api/coach/apply', values);
    if (opened) return signIn({ code, password: values.password });
    $('gate-apply').reset();
    show('login');
    $('gate-login').elements.code.value = code;
    say($('gate-login'), 'Kulübün şu an kendiliğinden açılamadı, başvurun yöneticiye ulaştı. Onaylanınca bu kod ve şifrenle buradan girersin.');
    return null;
  }

  async function forgot() {
    const form = $('gate-login');
    const code = form.elements.code.value.trim().toUpperCase();
    if (!code) {
      say(form, 'Önce kulüp kodunu yaz, sonra "Şifremi unuttum" düğmesine bas.', true);
      return form.elements.code.focus();
    }
    const username = form.elements.username.value.trim();
    const question = username
      ? `${username} hesabının şifresini yenilemesi için baş antrenöre ve yöneticiye haber verilsin mi?`
      : `${code} kulübünün ortak şifresini yenilemesi için yöneticiye haber verilsin mi? Kendi hesabın varsa önce kullanıcı adını yaz.`;
    if (!window.confirm(question)) return null;
    const button = form.querySelector('[data-forgot]');
    button.disabled = true;
    try {
      await post('/api/coach/forgot', { code, username });
      say(form, username ? 'Baş antrenöre ve yöneticiye haber verildi. Yeni şifreni onlardan alacaksın.' : 'Yöneticiye haber verildi. Yeni şifreni sana o iletecek.');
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
    $('gate-login').elements.code.value = window.Club.isSolo ? '' : window.Club.code;
    show(wantsApply() ? 'apply' : 'login');
  }

  window.CoachGate = { open, wantsApply };
})();
