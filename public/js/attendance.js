/* ==========================================================================
   Yoklama (sporcu): antrenörün ekranındaki karekodu okutan sporcu geldi sayılır.
   Karekodu okuyamayan aynı ekrandaki 6 haneli kodu yazar.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const S = { data: null, code: '', error: '', busy: false, returnFocus: null };

  const signedIn = () => Boolean(window.ArcheryProfile.getToken());
  const isOpen = () => !$('attendance').classList.contains('hidden');
  const timeText = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const rateText = ({ came, held }) => (held ? `Son 30 günde ${held} yoklamanın ${came} tanesine geldin.` : '');

  function renderMenu() {
    const btn = $('menu-attendance');
    const show = signedIn() && Boolean(S.data?.open);
    btn.classList.toggle('hidden', !show);
    if (!show) return;
    const came = S.data.status === 'came';
    btn.classList.toggle('is-done', came);
    btn.innerHTML = `${icon(came ? 'check' : 'qr')}<span><strong>${came ? 'Yoklaman alındı' : 'Yoklama açık'}</strong><small>${came ? 'Antrenörün geldiğini görüyor' : 'Geldiğini bildirmek için dokun'}</small></span>${icon('next')}`;
  }

  // ---- Pencere -----------------------------------------------------------------
  function bodyHtml() {
    if (!signedIn()) {
      return `
        <p class="lab-lead">Yoklamaya kendi profilinle girilir. Giriş yapınca geldiğin kendiliğinden bildirilir.</p>
        <div class="lab-links">
          <button type="button" class="btn-primary" data-att="login">Giriş Yap</button>
          <button type="button" class="btn-secondary" data-att="register">Kayıt Ol</button>
        </div>
        ${S.code ? `<p class="profile-hint">Uygulama telefonunun ana ekranındaysa onu aç, menüdeki yoklama satırına dokun ve bu kodu yaz: <b class="mono">${escapeHtml(S.code)}</b></p>` : ''}`;
    }
    if (S.busy || !S.data) return `<p class="lab-lead" role="status">${S.error ? escapeHtml(S.error) : 'Yoklaman alınıyor...'}</p>`;
    if (S.data.status === 'came') {
      const name = window.ArcheryProfile.getProfile()?.name || '';
      return `
        <div class="att-done" role="status">
          ${icon('check')}
          <strong>Geldiğin kaydedildi</strong>
          <p translate="no">${escapeHtml(name)}</p>
          ${S.data.scannedAt ? `<p>Saat ${timeText(S.data.scannedAt)}</p>` : ''}
        </div>
        <p class="lab-lead">${rateText(S.data)}</p>
        <button type="button" class="btn-primary" data-att="close">Tamam</button>`;
    }
    const error = S.error ? `<p class="att-error" role="alert">${escapeHtml(S.error)}</p>` : '';
    if (!S.data.open) return error || '<p class="lab-lead">Antrenörün bugün henüz yoklama açmadı.</p>';
    return `
      ${error}
      <p class="lab-lead">Antrenörünün ekranındaki karekodu telefonunun kamerasıyla okut ya da altındaki 6 haneli kodu yaz.</p>
      <form id="att-form" class="att-form" autocomplete="off">
        <label for="att-code">Yoklama kodu</label>
        <input id="att-code" class="input-field mono" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" required>
        <button type="submit" class="btn-primary">Geldiğimi Bildir</button>
        <button type="button" class="btn-secondary app-only" data-scan-qr>${icon('qr')} Karekod Okut</button>
      </form>`;
  }

  function render() {
    renderMenu();
    if (!isOpen()) return;
    const typed = $('att-code')?.value;
    const typing = document.activeElement?.id === 'att-code';
    $('attendance-body').innerHTML = bodyHtml();
    // Yazılırken gelen haber yarım kalan kodu silmesin
    if (!$('att-code') || !typed || S.error) return;
    $('att-code').value = typed;
    if (typing) $('att-code').focus();
  }

  function open() {
    if (!isOpen()) S.returnFocus = document.activeElement;
    $('attendance').classList.remove('hidden');
    render();
    $('attendance-close').focus({ preventScroll: true });
  }

  function close() {
    $('attendance').classList.add('hidden');
    S.error = '';
    S.code = '';
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  // ---- Sunucu ------------------------------------------------------------------
  /** Kod varsa geldiğini bildirir, yoksa yalnızca durumu okur. */
  async function send(code) {
    const waiting = () => {
      S.error = 'Sunucu uyanıyor, birazdan kendiliğinden denenecek.';
      render();
    };
    S.data = await window.ArcheryProfile.attendance(code, waiting);
  }

  async function submit(code) {
    if (S.busy) return;
    S.busy = true;
    S.error = '';
    S.code = '';
    render();
    let problem = '';
    try {
      await send(code);
      navigator.vibrate?.(120);
    } catch (err) {
      problem = err.message;
      if (err.status === 401) {
        S.code = code; // yeniden girince kendiliğinden gönderilir
        await window.ArcheryProfile.refresh();
      } else await send().catch(() => {
        S.data = S.data || { open: true, status: null };
      });
    }
    S.busy = false;
    S.error = problem;
    render();
  }

  /** Giriş, çıkış, yeniden bağlanma veya antrenörün yoklamayı açması */
  async function sync() {
    if (!signedIn()) {
      S.data = null;
      render();
      return;
    }
    if (S.code) {
      submit(S.code);
      return;
    }
    if (S.busy) return;
    try {
      S.data = await window.ArcheryProfile.attendance();
    } catch {
      return; // bağlantı gelince yeniden sorulur
    }
    render();
  }

  function init() {
    $('menu-attendance').addEventListener('click', open);
    $('attendance').addEventListener('click', (e) => {
      const act = e.target.closest('[data-att]')?.dataset.att;
      if (act === 'close') close();
      else if (act) window.ArcheryProfile.open(act);
    });
    $('attendance').addEventListener('submit', (e) => {
      e.preventDefault();
      submit($('att-code').value.replace(/\s/g, ''));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen() && $('profile-modal').classList.contains('hidden')) close();
    });
  }

  function listen(socket) {
    socket.on('connect', sync);
    socket.on('attendance:day', sync);
  }

  /** Karekodla açılan sayfa */
  function fromLink(code) {
    S.code = code;
    open();
    if (signedIn()) submit(code);
  }

  window.Attendance = { init, listen, sync, fromLink };
})();
