/* ==========================================================================
   Yönetici: günün yoklaması. Karekod tam ekran gösterilir, gelenler anında
   listeye düşer; telefonu olmayan sporcu elle işaretlenir.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, avatarHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const RETRY_MS = 4000;
  const CHOICES = [['came', 'Geldi'], ['excused', 'İzinli'], ['absent', 'Gelmedi']];
  const S = { opts: null, data: null, day: '', timer: null, codeTimer: null };

  const isVisible = () => !$('adm-pane-attendance').classList.contains('hidden');
  const isShowing = () => !$('att-screen').classList.contains('hidden');
  const timeText = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const dayText = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' });

  async function request(method, path = '', body) {
    const resp = await S.opts.adminFetch(`/api/admin/attendance${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json();
    if (!data.ok) throw Object.assign(new Error(data.error || 'Yoklama işlemi tamamlanamadı.'), { closed: data.closed });
    return data;
  }

  function apply(data) {
    // Antrenör beklerken başka güne geçtiyse eski günün cevabı ekranı değiştirmesin
    if (S.day && data.day !== S.day) return;
    S.data = data;
    S.day = data.day;
    render();
  }

  // ---- Liste -------------------------------------------------------------------
  const count = (status) => S.data.athletes.filter((a) => a.status === status).length;

  function rowHtml(a) {
    const today = S.data.day === S.data.today;
    const note = a.scannedAt ? `Karekodla ${timeText(a.scannedAt)}` : a.marked ? 'Elle işaretlendi' : today ? 'Henüz gelmedi' : 'Karekod okutmadı';
    return `
      <li class="att-row is-${a.status}" data-id="${escapeHtml(a.id)}">
        <span class="att-face" aria-hidden="true">${avatarHtml(a.name, a.photo)}</span>
        <span class="att-name"><strong translate="no">${escapeHtml(a.name)}</strong><small>${note}</small></span>
        <span class="att-rate">${a.held ? `<b>${a.came} / ${a.held}</b><small>son 30 gün</small>` : ''}</span>
        <span class="att-choice" role="group" aria-label="${escapeHtml(a.name)}">
          ${CHOICES.map(([status, label]) => `<button type="button" value="${status}" aria-pressed="${a.status === status && (a.marked || !today)}">${label}</button>`).join('')}
        </span>
      </li>`;
  }

  function render() {
    const { day, today, oldest, opened, athletes, days } = S.data;
    const isToday = day === today;
    const editable = day >= oldest && day <= today;
    const input = $('att-day');
    input.max = today;
    if (document.activeElement !== input) input.value = day;
    $('att-days').innerHTML = days.slice(0, 8).map((d) => `<button type="button" class="chip-btn ${d === day ? 'active' : ''}" value="${d}" aria-pressed="${d === day}">${dayText(d)}</button>`).join('');
    $('att-title').textContent = isToday ? 'Bugünün yoklaması' : dayText(day);
    $('att-show').classList.toggle('hidden', !isToday);
    $('att-open').classList.toggle('hidden', isToday || opened || !editable);
    $('att-delete').classList.toggle('hidden', !opened || !editable);
    $('att-counts').classList.toggle('hidden', !opened);
    if (!opened) {
      $('att-list').innerHTML = `<li class="empty-state">${isToday ? 'Bugün henüz yoklama açmadın. Karekodu gösterince yoklama başlar.' : 'Bu gün yoklama alınmadı.'}</li>`;
    } else {
      $('att-counts').innerHTML = [['came', 'geldi'], ['excused', 'izinli'], ['absent', isToday ? 'henüz yok' : 'gelmedi']].map(([status, label]) => `<div class="is-${status}"><b>${count(status)}</b><span>${label}</span></div>`).join('');
      $('att-list').innerHTML = athletes.length ? athletes.map(rowHtml).join('') : '<li class="empty-state">Onaylı kayıtlı sporcu yok. Yoklamada yalnızca profili olan sporcular görünür.</li>';
      for (const btn of $('att-list').querySelectorAll('button')) btn.disabled = !editable;
    }
    if (isShowing()) renderScreen();
  }

  const guard = (fn) => async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  };

  const load = guard(async () => apply(await request('GET', S.day ? `?day=${S.day}` : '')));

  function pick(day) {
    if (!day) return;
    S.day = day;
    load();
  }

  // ---- Karekod ekranı ------------------------------------------------------------
  function renderScreen() {
    const came = S.data.athletes.filter((a) => a.status === 'came');
    const newest = came.filter((a) => a.scannedAt).sort((a, b) => b.scannedAt.localeCompare(a.scannedAt)).slice(0, 6);
    $('att-screen-count').innerHTML = `<b>${came.length}</b><span>/ ${S.data.athletes.length} sporcu geldi</span>`;
    $('att-screen-names').innerHTML = newest.map((a) => `<li translate="no">${icon('check')}${escapeHtml(a.name)}</li>`).join('');
  }

  async function refreshCode() {
    clearTimeout(S.codeTimer);
    if (!isShowing()) return;
    let next = RETRY_MS;
    try {
      const { day, code, qrDataUrl, refreshMs } = await request('GET', '/code');
      if (!isShowing()) return;
      if (day !== S.day) pick(day);
      $('att-qr').src = qrDataUrl;
      $('att-qr').classList.remove('hidden');
      $('att-screen-code').textContent = `${code.slice(0, 3)} ${code.slice(3)}`;
      $('att-screen-note').textContent = 'Telefonunun kamerasıyla okut. Kod sürekli yenilenir, eski fotoğrafı geçmez.';
      next = refreshMs + 200;
    } catch (err) {
      if (err.closed) {
        S.opts.showToast(err.message, 'error');
        hideScreen(); // gece yarısı geçti ya da yoklama başka cihazdan silindi
        S.day = '';
        load();
        return;
      }
      // Süresi dolacak kod ekranda kalmasın
      $('att-qr').classList.add('hidden');
      $('att-screen-code').textContent = '';
      $('att-screen-note').textContent = 'Bağlantı yok. Karekod bağlantı gelince yeniden görünür.';
    }
    S.codeTimer = setTimeout(refreshCode, next);
  }

  const showScreen = guard(async () => {
    S.day = '';
    apply(await request('POST', '/open')); // gün sunucunun saatine göre açılır
    $('att-screen').classList.remove('hidden');
    renderScreen();
    $('att-screen-close').focus({ preventScroll: true });
    window.ShotClock.keepAwake(true);
    await refreshCode();
  });

  function hideScreen() {
    if (!isShowing()) return;
    clearTimeout(S.codeTimer);
    $('att-screen').classList.add('hidden');
    window.ShotClock.keepAwake(false);
    $('att-show').focus({ preventScroll: true });
  }

  function init(opts) {
    S.opts = opts;
    $('att-show').addEventListener('click', showScreen);
    $('att-screen-close').addEventListener('click', hideScreen);
    $('att-day').addEventListener('change', (e) => pick(e.target.value));
    $('att-days').addEventListener('click', (e) => pick(e.target.closest('button')?.value));
    $('att-open').addEventListener('click', guard(async () => apply(await request('POST', '/open', { day: S.day }))));
    $('att-delete').addEventListener('click', guard(async () => {
      if (!confirm(`${dayText(S.day)} yoklaması silinsin mi? O günün bütün işaretleri silinir.`)) return;
      apply(await request('DELETE', `/days/${S.day}`));
      S.opts.showToast('Yoklama silindi.', 'success');
    }));
    $('att-list').addEventListener('click', guard(async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      apply(await request('PUT', `/marks/${encodeURIComponent(btn.closest('li').dataset.id)}`, { day: S.day, status: btn.value }));
    }));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideScreen();
    });
    // Uyuyan sekmede zamanlayıcı durur; geri dönünce eski kod kalmasın
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !isShowing()) return;
      window.ShotClock.keepAwake(true);
      refreshCode();
    });
  }

  function listen(socket) {
    socket.on('connect', () => (isVisible() || isShowing()) && load());
    // Çok sporcu aynı anda okutunca liste tek seferde yenilenir
    socket.on('attendance:changed', () => {
      clearTimeout(S.timer);
      S.timer = setTimeout(() => (isVisible() || isShowing()) && load(), 300);
    });
  }

  window.AdminAttendance = { init, listen, load };
})();
