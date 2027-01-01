/* ==========================================================================
   Duyurular (sporcu): üstte kalan haber bandı, zil ve duyuru listesi.
   Band atış tuşlarını kapatmaz; okunana kadar zilde sayı durur.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, socket: null, list: null, later: new Set(), returnFocus: null };

  const unread = () => S.list.filter((a) => !a.seen);
  const isOpen = () => !$('announcements').classList.contains('hidden');
  const dateText = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  /** Kaçışlı metindeki adresleri bağlantıya çevirir; cümle sonundaki noktalama dışarıda kalır. */
  const textHtml = (text) =>
    escapeHtml(text).replace(/https?:\/\/[^\s&<]+(?:&amp;[^\s&<]+)*/g, (match) => {
      const url = match.replace(/[.,;:!?)]+$/, '');
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${match.slice(url.length)}`;
    });

  function renderBadges() {
    const count = unread().length;
    document.querySelectorAll('.open-announcements').forEach((btn) => {
      btn.classList.toggle('hidden', S.list.length === 0);
      btn.setAttribute('aria-label', count ? `Duyurular, ${count} okunmamış` : 'Duyurular');
      btn.innerHTML = `${icon('bell')}${count ? `<b class="bell-count">${count}</b>` : ''}`;
    });
  }

  function renderBanner() {
    const waiting = isOpen() ? [] : unread().filter((a) => !S.later.has(a.id));
    const el = $('announcement-banner');
    el.classList.toggle('hidden', waiting.length === 0);
    if (!waiting.length) return;
    const [first] = waiting;
    $('announcement-banner-kicker').textContent =
      waiting.length > 1 ? `${waiting.length} yeni duyuru` : first.personal ? 'Sana özel duyuru' : 'Yeni duyuru';
    $('announcement-banner-title').textContent = first.title;
  }

  function renderList() {
    $('announcement-list').innerHTML = S.list.length
      ? S.list
          .map(
            (a) => `
        <li class="ann-item${a.fresh ? ' is-new' : ''}">
          <p class="ann-meta">${a.personal ? '<b>Sana özel</b> ' : ''}${dateText(a.createdAt)}</p>
          <h3 translate="no">${escapeHtml(a.title)}</h3>
          <p class="ann-text" translate="no">${textHtml(a.text)}</p>
        </li>`
          )
          .join('')
      : '<li class="empty-state">Şu anda duyuru yok.</li>';
  }

  function render() {
    renderBadges();
    renderBanner();
    if (isOpen()) renderList();
  }

  /** Açık listede görünen duyurular okundu sayılır */
  function markSeen() {
    const ids = unread().map((a) => a.id);
    if (ids.length) S.socket.emit('announcements:seen', ids);
  }

  function receive(list) {
    const known = S.list && new Set(S.list.map((a) => a.id));
    const fresh = new Set((S.list || []).filter((a) => a.fresh).map((a) => a.id));
    const arrived = known && list.some((a) => !a.seen && !known.has(a.id));
    S.list = list.map((a) => ({ ...a, fresh: isOpen() && (!a.seen || fresh.has(a.id)) }));
    render();
    if (arrived) {
      window.ArcherySound.playNotice();
      navigator.vibrate?.(180);
    }
    if (isOpen() && !document.hidden) markSeen();
  }

  function open() {
    S.returnFocus = document.activeElement;
    S.list.forEach((a) => {
      a.fresh = !a.seen;
    });
    $('announcements').classList.remove('hidden');
    $('announcements').scrollTop = 0;
    render();
    markSeen();
    $('announcements-close').focus({ preventScroll: true });
  }

  function close() {
    $('announcements').classList.add('hidden');
    render();
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  /** Kart açılınca veya profil değişince kimlik yenilenir; sunucu doğru listeyi yollar. */
  function sync() {
    if (S.socket?.connected) S.socket.emit('announcements:subscribe', { ...S.opts.ownershipProof(), push: window.OkzarApp?.pushDevice() });
  }

  function init(opts) {
    S.opts = opts;
    S.list = null;
    document.querySelectorAll('.open-announcements').forEach((btn) => btn.addEventListener('click', open));
    $('announcement-banner-open').addEventListener('click', open);
    $('announcement-banner-later').addEventListener('click', () => {
      unread().forEach((a) => S.later.add(a.id));
      renderBanner();
    });
    $('announcements-close').addEventListener('click', close);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) close();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && S.list && isOpen()) markSeen();
    });
  }

  function listen(socket) {
    S.socket = socket;
    socket.on('connect', sync);
    socket.on('announcements:mine', receive);
  }

  window.Announcements = { init, listen, sync };
})();
