/* ==========================================================================
   Yönetici: toplu ve bireysel duyuru gönderme, kimin okuduğunu izleme
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, list: [], people: [], picked: new Set(), to: 'all', open: new Set(), timer: null };

  const isVisible = () => !$('adm-pane-announcements').classList.contains('hidden');
  const fold = (s) => s.toLocaleLowerCase('tr-TR');

  async function request(method, path = '', body) {
    const resp = await S.opts.adminFetch(`/api/admin/announcements${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'Duyuru işlemi tamamlanamadı.');
    S.list = data.announcements;
    S.people = data.people;
    // Artık listede olmayan sporcu seçili kalmasın
    S.picked = new Set(S.people.filter((p) => S.picked.has(p.id)).map((p) => p.id));
    render();
  }

  // ---- Alıcı seçimi --------------------------------------------------------------
  function renderAudience() {
    document.querySelectorAll('#ann-to button').forEach((b) => {
      b.classList.toggle('active', b.value === S.to);
      b.setAttribute('aria-pressed', String(b.value === S.to));
    });
    $('ann-people-box').classList.toggle('hidden', S.to === 'all');
    const query = fold($('ann-search').value.trim());
    const shown = S.people.filter((p) => fold(`${p.name} ${p.sub}`).includes(query));
    $('ann-people').innerHTML = shown.length
      ? shown
          .map(
            (p) => `
        <label class="ann-person">
          <input type="checkbox" value="${escapeHtml(p.id)}" ${S.picked.has(p.id) ? 'checked' : ''} />
          <span><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.sub)}</small></span>
        </label>`
          )
          .join('')
      : `<p class="empty-state">${S.people.length ? 'Bu ada uyan sporcu yok.' : 'Henüz kayıtlı veya atışta olan sporcu yok.'}</p>`;
    renderSubmit();
  }

  function renderSubmit() {
    const names = S.people.filter((p) => S.picked.has(p.id)).map((p) => p.name);
    $('ann-picked').textContent = names.length ? `Seçilen: ${names.join(', ')}` : 'Henüz sporcu seçmedin.';
    $('ann-submit').textContent = S.to === 'all' ? 'Herkese Gönder' : names.length > 1 ? `${names.length} Sporcuya Gönder` : names.length ? `${names[0]} İçin Gönder` : 'Sporcu Seç';
    $('ann-submit').disabled = S.to !== 'all' && names.length === 0;
  }

  // ---- Gönderilenler ---------------------------------------------------------------
  function itemHtml(a) {
    const date = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    const total = a.readers.length + a.unread.length;
    return `
      <li class="ann-item${a.active ? '' : ' is-over'}">
        <p class="ann-meta"><b>${a.targets ? escapeHtml(a.targets.join(', ')) : 'Herkese'}</b> ${date(a.createdAt)}, ${a.active ? `${date(a.expiresAt)} tarihine kadar görünür` : 'süresi doldu'}</p>
        <h3 translate="no">${escapeHtml(a.title)}</h3>
        <p class="ann-text" translate="no">${escapeHtml(a.text)}</p>
        <details data-id="${escapeHtml(a.id)}" ${S.open.has(a.id) ? 'open' : ''}>
          <summary>${a.readers.length} / ${total} sporcu okudu</summary>
          ${a.readers.length ? `<p><strong>Okuyan:</strong> ${a.readers.map((r) => `${escapeHtml(r.name)} (${date(r.at)})`).join(', ')}</p>` : ''}
          ${a.unread.length ? `<p><strong>Okumayan:</strong> ${escapeHtml(a.unread.join(', '))}</p>` : ''}
        </details>
        <button type="button" class="btn-secondary" data-delete="${escapeHtml(a.id)}">Duyuruyu Sil</button>
      </li>`;
  }

  function render() {
    renderAudience();
    $('ann-sent').innerHTML = S.list.length ? S.list.map(itemHtml).join('') : '<li class="empty-state">Henüz duyuru göndermedin.</li>';
  }

  const guard = (fn) => async (e) => {
    try {
      await fn(e);
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  };

  const load = guard(() => request('GET'));

  async function send(e) {
    e.preventDefault();
    const form = $('ann-form');
    $('ann-submit').disabled = true;
    try {
      await request('POST', '', {
        title: form.elements.title.value,
        text: form.elements.text.value,
        days: Number(form.elements.days.value),
        to: S.to === 'all' ? 'all' : [...S.picked],
      });
      form.elements.title.value = '';
      form.elements.text.value = '';
      S.picked.clear();
      S.opts.showToast('Duyuru gönderildi.', 'success');
    } finally {
      renderAudience();
    }
  }

  function init(opts) {
    S.opts = opts;
    $('ann-form').addEventListener('submit', guard(send));
    $('ann-to').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      S.to = btn.value;
      renderAudience();
    });
    $('ann-search').addEventListener('input', renderAudience);
    $('ann-people').addEventListener('change', (e) => {
      if (e.target.checked) S.picked.add(e.target.value);
      else S.picked.delete(e.target.value);
      renderSubmit();
    });
    $('ann-sent').addEventListener(
      'click',
      guard(async (e) => {
        const btn = e.target.closest('[data-delete]');
        if (!btn || !confirm('Bu duyuru silinsin mi? Sporcuların ekranından da kalkar.')) return;
        await request('DELETE', `/${encodeURIComponent(btn.dataset.delete)}`);
        S.opts.showToast('Duyuru silindi.', 'success');
      })
    );
    $('ann-sent').addEventListener(
      'toggle',
      (e) => {
        if (e.target.open) S.open.add(e.target.dataset.id);
        else S.open.delete(e.target.dataset.id);
      },
      true
    );
  }

  function listen(socket) {
    // Çok sporcu aynı anda okuyunca liste tek seferde yenilenir
    socket.on('announcements:changed', () => {
      clearTimeout(S.timer);
      S.timer = setTimeout(() => isVisible() && load(), 400);
    });
  }

  window.AdminAnnouncements = { init, listen, load };
})();
